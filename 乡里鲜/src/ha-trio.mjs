import {existsSync,readFileSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {DatabaseSync,backup} from 'node:sqlite'
import {safeDir,regular,insist,inspect,atomic} from './archive.mjs'
import {audit} from './ha-copy.mjs'
import {LabProxy,standby,halt,primary} from './ha-lab.mjs'
import {explanation} from './recovery.mjs'

const keys=['A','B','C']
const faults={network:'网络隔离',crash:'进程宕机',disk:'磁盘不可用'}
const fresh=()=>({group:randomUUID(),enabled:false,revision:0,term:0,leader:'',commit:null,
  disks:Object.fromEntries(keys.map(k=>[k,randomUUID()])),faults:{},events:[],history:[]})
const distinct=a=>new Set(a).size===a.length&&a.every(k=>keys.includes(k))
export function majority(promises){
  return new Promise((resolve,reject)=>{
    const done=new Map()
    let left=promises.length
    if(left<2)return reject(Error('可用节点不足两台'))
    const finish=()=>{
      left--
      if(done.size>=2)resolve([...done.values()].slice(0,2))
      else if(done.size+left<2)reject(Error('未能获得两个独立节点确认'))
    }
    for(const p of promises)Promise.resolve(p).then(r=>{
      if(r&&keys.includes(r.id))done.set(r.id,r)
      finish()
    },finish)
  })
}

// 本机监督进程串行化选举、写请求和提交指针变更。三个独立子进程分别持久化投票和副本。
// 它们不监听公网，单个节点不能自行发布业务结果。网络分区按丢弃双向节点通信模拟。
export class Trio{
  constructor(folder,monitor,port=Number(process.env.XLX_TRIO_PORT||26186)){
    this.root=join(folder,'.ha-trio')
    this.file=join(this.root,'control.json')
    this.monitor=monitor
    this.gateway=new LabProxy(port)
    this.gateway.unavailable='三机集群正在选主或未取得多数确认，请恢复后先核实原订单和流水'
    this.gateway.confirm=(node,execute,method)=>this.request(node,execute,method)
    this.tail=Promise.resolve()
    this.queued=0
    this.d=fresh()
    this.agents={}
    this.nodes=Object.fromEntries(keys.map(k=>[k,{id:k,seq:0,at:0,error:'',busy:0}]))
    this.phase='stopped'
    this.problem=''
    this.lastCheck=0
    if(existsSync(this.root)){
      try{
        safeDir(this.root,false);regular(this.file)
        const d=JSON.parse(readFileSync(this.file,'utf8'))
        insist(/^[a-f0-9-]{36}$/.test(d.group)&&Number.isSafeInteger(d.term)&&d.term>=0&&
          keys.every(k=>/^[a-f0-9-]{36}$/.test(d.disks[k]))&&(!d.leader||keys.includes(d.leader))&&
          (!d.commit||d.commit.seq>0&&d.commit.acks.length>=2&&distinct(d.commit.acks)&&/^[a-f0-9]{64}$/.test(d.commit.hash)),'三机确认元数据无效')
        this.d=d
      }catch{
        this.invalid=true;this.phase='blocked';this.problem='三机控制记录缺失或异常，禁止创建空集群'
      }
    }
  }
  save(){
    safeDir(this.root)
    const body=JSON.stringify(this.d)
    for(let i=0;;i++)try{atomic(this.file,body);return}catch(e){
      if(!['EBUSY','EPERM','EACCES'].includes(e.code)||e.syscall!=='rename'||i>=4)throw e
      if(e.path?.startsWith(this.file+'.')&&e.path.endsWith('.tmp'))try{unlinkSync(e.path)}catch{}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20*2**i)
    }
  }
  log(kind,detail,who='系统'){
    const d=this.d
    d.events.unshift({at:Date.now(),kind,detail,who,term:d.term,leader:d.leader,seq:d.commit?.seq||0})
    d.events.length=Math.min(d.events.length,300)
    this.save()
  }
  alarm(id,on,reason){
    const key='trio:'+id
    try{
      if(on)this.monitor.raise(key,'三机演练 · '+(id==='quorum'?'停止交易':'节点 '+id+' 异常'),reason)
      else this.monitor.clear(key,reason)
      this.monitor.save();void this.monitor.flush()
    }catch{}
  }
  serial(task){
    this.queued++
    const run=async()=>{try{return await task()}finally{this.queued--}}
    const p=this.tail.then(run)
    this.tail=p.catch(()=>{})
    return p
  }
  dir(k){return join(this.root,k,'disk-'+this.d.disks[k])}
  path(k){return join(this.dir(k),'copy-'+this.nodes[k].slot+'.sqlite')}
  live(k){return !!(this.agents[k]&&!this.agents[k].dead&&!this.d.faults[k])}
  current(k){
    const n=this.nodes[k],d=this.d
    return this.live(k)&&!n.error&&n.seq===(d.commit?.seq||0)&&(!d.commit||n.hash===d.commit.hash)
  }
  authorized(k){return this.current(k)&&this.nodes[k].term===this.d.term&&this.nodes[k].vote===this.d.leader}
  writable(){
    const d=this.d,m=this.main
    return !!(!this.closing&&d.enabled&&d.commit&&this.phase==='running'&&m&&!m.dead&&!m.offline&&
      m===this.gateway.route&&m.name===d.leader&&this.live(d.leader)&&this.nodes[d.leader].term===d.term&&
      keys.filter(k=>this.authorized(k)).length>=2&&Date.now()-this.lastCheck<15000)
  }
  status(){
    const d=this.d,c=d.commit
    return {enabled:d.enabled,revision:d.revision,term:d.term,leader:d.leader,phase:this.phase,port:this.gateway.port,
      now:Date.now(),checked:this.lastCheck,writable:this.writable(),problem:this.problem,waiting:this.queued,
      commit:c&&{seq:c.seq,term:c.term,at:c.at,hash:c.hash.slice(0,12),acks:c.acks,orders:c.orders,ms:c.ms},
      nodes:keys.map(k=>{
        const n=this.nodes[k],up=this.live(k),matched=!!c&&this.current(k)
        return {id:k,role:d.leader===k?'主机':'备机',fault:d.faults[k]||'',up,matched,seq:n.seq,lag:Math.max(0,(c?.seq||0)-n.seq),
          term:n.term||0,vote:n.vote||'',at:n.at,ms:n.ms||0,busy:!!n.busy,error:n.error||''}
      }),events:d.events,history:d.history}
  }
  async spawn(k){
    if(this.d.faults[k]||this.live(k))return
    if(this.agents[k]?.dead){
      this.log('进程重启','节点 '+k+' 投票进程已退出，自动重连并核对')
      this.alarm(k,true,'投票进程已退出')
    }
    await halt(this.agents[k])
    safeDir(join(this.root,k))
    safeDir(this.dir(k))
    this.agents[k]=standby({folder:this.dir(k),id:k,group:this.d.group})
  }
  // 迟到的回执只能刷新它对应的任期、节点和序号，不能推进提交指针。
  async send(k,kind,args={}){
    const d=this.d,a=this.agents[k],n=this.nodes[k],term=d.term,leader=d.leader,commit=d.commit
    insist(this.live(k),'节点已隔离')
    const at=Date.now()
    n.busy++
    try{
      const r=await a.call('member',{group:d.group,kind,term,leader,commit,proof:commit,...args})
      insist(this.agents[k]===a&&this.live(k)&&this.d.term===term&&r.id===k,'节点回执已过期')
      if(kind!=='status')insist(r.term===term&&r.vote===leader,'节点投票无效')
      if(['prepare','catchup'].includes(kind))insist(r.current&&r.seq===args.next.seq,'副本尚未写入')
      const observed=kind==='prepare'?args.next:commit
      if(kind!=='prepare'||(d.commit&&d.commit.hash===observed.hash&&d.commit.seq===observed.seq)){
        if((observed?.seq||0)===(d.commit?.seq||0))this.mark(r,observed)
      }
      n.ms=Date.now()-at
      return r
    }catch(e){
      if(this.agents[k]===a&&this.d.term===term)n.error=explanation(e)
      throw e
    }finally{n.busy--}
  }
  mark(r,commit){
    const n=this.nodes[r.id]
    Object.assign(n,{at:Date.now(),seq:r.seq,hash:r.current?commit?.hash:'',slot:r.slot,term:r.term,vote:r.vote,error:''})
  }
  async pause(reason){
    const d=this.d,prior=this.problem
    this.gateway.route=null
    this.phase='protected'
    this.problem=reason
    this.lastCheck=0
    await halt(this.main)
    d.leader=''
    if(prior!==reason){
      this.log('暂停交易',reason)
      this.alarm('quorum',true,reason)
    }
  }
  async fail(e){
    try{await this.pause(explanation(e))}catch{
      this.gateway.route=null
      this.problem='未能完成隔离或保存控制记录，已禁止写入'
      this.phase='protected'
    }
  }
  async publish(kind){
    const d=this.d,term=d.term,leader=d.leader,m=this.main,start=Date.now(),before=d.commit
    insist(leader&&m&&!m.dead&&m.name===leader,'业务进程不可用')
    const auditNow=audit(this.work)
    const available=keys.filter(k=>this.live(k)&&this.nodes[k].term===term&&this.nodes[k].vote===leader)
    if(before?.hash===auditNow.hash){
      await majority(available.map(k=>this.send(k,'read')))
      this.lastCheck=Date.now()
      return before.seq
    }
    const next={seq:(before?.seq||0)+1,term,hash:auditNow.hash,orders:auditNow.books.reduce((s,b)=>s+b.orders,0)}
    const file=join(this.workDir,'send-'+randomUUID()+'.sqlite')
    let copies=[]
    try{
      const db=new DatabaseSync(this.work,{readOnly:true,timeout:2000})
      try{await backup(db,file,{rate:256})}finally{db.close()}
      inspect(file,true)
      const replies=[]
      copies=available.map(k=>this.send(k,'prepare',{next,source:file}).then(r=>{replies.push(r);return r}))
      const votes=await majority(copies)
      insist(d.term===term&&this.main===m&&d.leader===leader&&votes.every(r=>this.live(r.id)),'确认前角色或任期发生变化')
      const at=Date.now()
      Object.assign(next,{at,ms:at-start,acks:votes.map(r=>r.id)})
      const item={...next,kind,leader,hash:next.hash.slice(0,12)}
      const history=d.history
      d.commit=next;d.history=[item,...history].slice(0,120)
      try{this.save()}catch(e){d.commit=before;d.history=history;throw e}
      for(const r of replies)this.mark(r,next)
      this.lastCheck=at
      return next.seq
    }finally{
      // 不等第三台返回即可答复。传输文件保留到最后一个请求结束。
      void Promise.allSettled(copies).then(()=>{try{unlinkSync(file)}catch{}})
    }
  }
  async request(node,execute,method){
    const term=this.d.term
    insist(this.writable()&&this.queued<64,'集群暂时不可写')
    return this.serial(async()=>{
      insist(this.writable()&&term===this.d.term&&node===this.main,'旧任期请求已取消')
      try{
        insist(audit(this.work).hash===this.d.commit.hash,'工作库存在未确认写入')
        const value=await execute()
        const seq=await this.publish(method==='GET'?'查询变动':'业务提交')
        return {value,seq,epoch:term}
      }catch(e){await this.fail(e);throw e}
    })
  }
  async survey(){
    const seen=[]
    await Promise.all(keys.map(async k=>{
      if(this.d.faults[k])return
      try{
        await this.spawn(k)
        const r=await this.send(k,'status')
        if(r.current&&this.monitor.active('trio:'+k))this.alarm(k,false,'节点已核对')
        seen.push(r)
      }catch(e){this.nodes[k].error=explanation(e)}
    }))
    return seen.sort((a,b)=>a.id.localeCompare(b.id))
  }
  async catchUp(source,peers){
    const c=this.d.commit
    if(!c)return
    const from=this.path(source)
    await Promise.allSettled(peers.map(async k=>{
      if(this.authorized(k))return
      const before=this.nodes[k].seq
      if(this.nodes[k].vote!==this.d.leader||this.nodes[k].term!==this.d.term)await this.send(k,'vote')
      if(!this.current(k)){
        await this.send(k,'catchup',{next:c,source:from})
        this.log('副本追平','节点 '+k+' 从 '+source+' 恢复，序号 '+before+' → '+c.seq)
      }
      this.alarm(k,false,'已回到当前任期并核实数据')
    }))
  }
  async elect(seen,avoid=''){
    const d=this.d,old=d.leader
    this.gateway.route=null;this.phase='electing'
    await halt(this.main)
    const eligible=seen.filter(x=>x.current)
    const winner=eligible.find(x=>x.id!==avoid)||eligible[0]
    if(!winner||seen.length<2)return this.pause(winner?'可通信节点不足两台，停止业务请求':'没有节点持有最新确认版本，禁止使用旧副本')
    d.leader=winner.id
    d.term=Math.max(d.term,...seen.map(r=>r.term))+1
    this.save()
    const voters=await Promise.allSettled(seen.map(x=>this.send(x.id,'vote')))
    const yes=voters.filter(x=>x.status==='fulfilled').map(x=>x.value.id)
    insist(yes.length>=2&&yes.includes(winner.id),'没有取得主机和多数节点投票')
    this.log('选举主机',(old?old+' → ':'')+winner.id+'，赞成票 '+yes.join('、')+'，核实序号 '+(d.commit?.seq||0))
    await this.catchUp(winner.id,yes)
    insist(yes.filter(k=>this.authorized(k)).length>=2,'需要两份已核实副本')
    this.workDir=join(this.dir(winner.id),'work-'+randomUUID())
    safeDir(this.workDir)
    this.work=join(this.workDir,'shop.sqlite')
    if(d.commit){
      const source=new DatabaseSync(this.path(winner.id),{readOnly:true,timeout:1500})
      try{await backup(source,this.work)}finally{source.close()}
      insist(audit(this.work).hash===d.commit.hash,'恢复主机时数据不一致')
    }
    this.main=await primary(winner.id,this.workDir,this.gateway.port,this.agents[winner.id],false,true,true)
    await this.publish(d.commit?'选主核对':'首次建库')
    this.gateway.route=this.main
    this.phase='running';this.problem=''
    this.log('开放交易','节点 '+d.leader+' 已接单，多数确认序号 '+d.commit.seq)
    this.alarm('quorum',false,'已验证多数副本，恢复交易')
  }
  async maintain(runClock=false){
    const d=this.d,m=this.main,old=d.leader
    const lost=old&&(!this.live(old)||m?.dead||!this.work||!existsSync(this.work))
    if(lost)this.gateway.route=null
    const seen=await this.survey()
    const active=seen.find(x=>x.id===old)
    if(seen.length<2)return this.pause('可通信节点不足两台，停止业务请求')
    if(lost||!m||!active?.current||active.term!==d.term||active.vote!==old||
       seen.some(x=>x.term>d.term)||this.phase!=='running')return this.elect(seen,lost?old:'')
    await this.catchUp(old,seen.map(x=>x.id))
    if(keys.filter(k=>this.authorized(k)).length<2)return this.pause('最新数据未获得两份核实，暂停交易')
    insist(audit(this.work).hash===d.commit.hash,'工作库与已确认副本不一致')
    if(runClock){
      const r=await fetch('http://127.0.0.1:'+m.port+'/_ha-clock',{method:'POST',headers:{'x-xlx-lab':m.secret},signal:AbortSignal.timeout(7000)})
      insist(r.ok&&(await r.json()).ok,'业务时钟无响应，准备重新选主')
      await this.publish('后台任务')
    }
    this.lastCheck=Date.now()
    this.problem=''
  }
  pulse(){
    if(this.checking||this.closing||!this.d.enabled)return
    this.checking=true
    this.serial(async()=>{
      if(this.closing||!this.d.enabled)return
      try{await this.maintain(true)}catch(e){await this.fail(e)}
    }).finally(()=>{this.checking=false})
  }
  async start(who){
    const d=this.d,port=this.gateway.port
    insist(!this.invalid,'控制记录异常')
    insist(Number.isInteger(port)&&port>1024&&port<=65502&&Math.abs(port-Number(process.env.XLX_PORT||5186))>34&&
      Math.abs(port-Number(process.env.XLX_HA_PORT||25186))>34,'三机入口与现有服务端口冲突')
    await this.gateway.open()
    d.enabled=true;this.phase='starting'
    this.log('启动三机演练','固定入口 '+port+'，每次提交至少两票',who)
    try{await this.maintain()}catch(e){await this.fail(e)}
    clearInterval(this.timer)
    this.timer=setInterval(()=>this.pulse(),1800)
  }
  resume(){
    const init=process.env.XLX_TRIO_BOOTSTRAP==='on'&&!existsSync(this.file)&&process.env.XLX_CLOUD!=='live'
    if(!this.invalid&&(this.d.enabled||init))this.serial(()=>this.start('系统')).catch(e=>{this.problem=explanation(e);this.phase='blocked'})
  }
  async stop(who,quit=false){
    clearInterval(this.timer)
    this.gateway.close()
    await Promise.all([halt(this.main),...keys.map(k=>halt(this.agents[k]))])
    this.main=null;this.agents={};this.lastCheck=0;this.phase='stopped'
    if(!quit){
      this.d.enabled=false;this.d.leader=''
      this.log('停止三机演练','保留副本及故障状态',who)
      for(const k of [...keys,'quorum'])this.alarm(k,false,'已停止演练')
    }
  }
  async close(){
    this.closing=true
    clearInterval(this.timer)
    await this.tail
    await this.stop('系统',true)
  }
  async action(a,who){
    if(a.action==='list')return this.status()
    insist(!this.invalid&&!this.closing,'当前无法操作集群')
    return this.serial(async()=>{
      const d=this.d,k=a.node
      insist(a.term===d.term&&a.revision===d.revision,'集群状态已变化，请刷新并核对')
      if(a.action==='start'){
        insist(!d.enabled,'请勿重复启动')
        d.revision++
        await this.start(who)
      }else{
        insist(d.enabled,'请先启动三机演练')
        if(a.action==='stop'){
          d.revision++
          await this.stop(who)
        }else{
          if(a.action==='fail'){
            insist(keys.includes(k)&&!d.faults[k]&&Object.hasOwn(faults,a.fault)&&a.confirm===k,'请核对故障节点')
            if(d.leader===k)this.gateway.route=null
            d.faults[k]=a.fault;d.revision++
            this.log(faults[a.fault],'节点 '+k+' 已隔离，未修改其他节点',who)
            this.alarm(k,true,faults[a.fault])
            if(d.leader===k)await halt(this.main)
            if(a.fault!=='network')await halt(this.agents[k])
          }else if(a.action==='restore'){
            insist(keys.includes(k)&&d.faults[k],'请选择待恢复节点')
            const disk=d.faults[k]==='disk'
            if(disk){
              await halt(this.agents[k])
              d.disks[k]=randomUUID()
              Object.assign(this.nodes[k],{seq:0,slot:-1,hash:'',term:0,vote:''})
            }
            delete d.faults[k];d.revision++
            this.log('节点恢复',k+(disk?' 使用新模拟磁盘':' 恢复通信')+'，自动核实最新副本',who)
          }else insist(a.action==='check','无效集群操作')
          try{
            await this.maintain()
            if(k&&keys.includes(k)&&this.current(k))this.alarm(k,false,'副本已经追平')
            if(a.action==='check')this.log('手动核对','最新确认序号 '+(d.commit?.seq||0),who)
          }catch(e){await this.fail(e)}
        }
      }
      return this.status()
    })
  }
}
