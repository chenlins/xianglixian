import {existsSync} from 'node:fs'
import {DatabaseSync,backup} from 'node:sqlite'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {Failover} from './failover.mjs'
import {primary,standby,halt} from './ha-lab.mjs'
import {safeDir,insist} from './archive.mjs'
import {explanation} from './recovery.mjs'

const other=k=>k==='A'?'B':'A'
const faults={network:'主机断网',power:'主机断电',crash:'业务宕机',disk:'主盘不可用',link:'复制链路中断'}
const interval=2000

// 单一监督进程是本地双机的唯一提交者。业务节点只写临时工作库，备机进程只能准备候选副本。
// 不对外发布工作库的内容。只有成功持久化双份确认指针后，才可返回业务响应或执行下一次读取。
export class StrongFailover extends Failover{
  constructor(...args){
    super(...args)
    const d=this.d
    if((d.mode&&!['strict','async'].includes(d.mode))||(d.commit&&d.mode!=='strict')){
      this.invalid=true;this.phase='blocked';this.problem='同步模式或确认记录异常，已禁止自动降级'
    }
    this.strict=!!d.commit||d.mode==='strict'||(!d.mode&&!d.isolated&&!d.issue&&process.env.XLX_HA_STRONG!=='off')
    this.tail=Promise.resolve()
    this.waiters=0
    this.verified=0
    this.confirming=false
    this.configure()
  }
  configure(){
    this.gateway.confirm=this.strict?(node,exec,method)=>this.request(node,exec,method):null
  }
  serial(task){
    this.waiters++
    const done=async()=>{try{return await task()}finally{this.waiters--}}
    const call=this.tail.then(done)
    this.tail=call.catch(()=>{})
    return call
  }
  locked(label,task){
    return this.strict?this.serial(()=>super.locked(label,task)):super.locked(label,task)
  }
  available(){
    const d=this.d,m=this.main
    return !!(d.enabled&&!this.closing&&!d.issue&&!d.guard&&!d.isolated&&this.phase==='running'&&d.commit&&
      this.gateway.route===m&&m&&!m.dead&&!m.offline&&this.agent&&!this.agent.dead&&this.verified&&Date.now()-this.verified<=15000)
  }
  status(){
    const state=super.status()
    if(!this.strict)return {...state,strict:false}
    const d=this.d,c=d.commit
    return {...state,strict:true,writable:this.available(),blocked:d.guard||'',verified:this.verified,
      pending:Math.max(0,this.waiters-(this.busy?1:0)),confirming:this.confirming,
      commit:c&&{seq:c.seq,at:c.at,ms:c.ms,epoch:c.epoch,kind:c.kind,hash:c.hash.slice(0,12)},
      checks:d.checks||[],ledgerLocked:!this.available(),problem:this.problem||d.guard||''}
  }
  async verifySide(k){
    insist(this.d.commit?.hash===this.d.replica?.hash&&this.d.commit?.seq>0,'确认指针与副本不一致')
    return this.agent.call('verify',{file:this.fileOf(k),expected:this.d.replica})
  }
  async verifyWork(){
    insist(this.main&&!this.main.dead&&this.main.name===this.d.active&&this.work,'工作节点不可用')
    const r=await this.agent.call('audit',{file:this.work})
    insist(r.hash===this.d.replica?.hash,'工作库有未确认变动，请从已确认版本恢复')
  }
  async publish(kind,{force=false,prior=['A','B'],fresh=false}={}){
    const d=this.d,epoch=d.epoch,node=this.main,agent=this.agent,c=d.commit
    insist(node&&!node.dead&&node.name===d.active&&!node.offline,'节点已被隔离')
    const slot=fresh||!c?0:1-c.slot
    const prefix=fresh||!c?randomUUID():c.prefix
    insist(/^[0-9a-f-]{36}$/.test(prefix)&&[0,1].includes(slot),'确认槽无效')
    const dir='site-'+prefix+'-'+slot
    const targets=[d.active,other(d.active)].map(k=>join(this.root,k,dir))
    this.confirming=true
    try{
      const result=await agent.call('pair',{source:this.work,targets,prior:prior.map(k=>this.fileOf(k)),expected:c?d.replica:null,force:force||!c})
      insist(this.d===d&&d.epoch===epoch&&node===this.main&&!node.dead&&!node.offline&&agent===this.agent&&!agent.dead,'确认期间节点已切换')
      if(result.written){
        const commit={seq:(c?.seq||d.checks?.[0]?.seq||0)+1,epoch,prefix,slot,hash:result.hash,at:result.at,ms:result.ms,kind}
        const check={seq:commit.seq,epoch,active:d.active,at:result.at,kind,ms:result.ms,hash:result.hash.slice(0,12),
          orders:result.books.reduce((sum,b)=>sum+b.orders,0)}
        const before={dirs:d.dirs,commit:d.commit,replica:d.replica,written:d.written,checks:d.checks}
        Object.assign(d,{dirs:{A:dir,B:dir},commit,replica:result,written:result.at,checks:[check,...(d.checks||[])].slice(0,120)})
        // save 内先 flush 再原子替换。确认指针落盘失败则退回上一个版本，不能把候选槽当作已提交。
        try{this.save()}catch(e){Object.assign(d,before);throw e}
      }
      this.verified=Date.now()
      return {seq:d.commit.seq,epoch}
    }finally{this.confirming=false}
  }
  async protect(e){
    const d=this.d
    const lost=!!(this.main&&this.phase==='running'&&d.commit&&!d.guard&&!d.issue&&!d.isolated&&
      (this.main.dead||!existsSync(this.work)||!existsSync(this.fileOf(d.active))))
    this.verified=0
    this.gateway.route=null
    d.guard=this.problem=explanation(e)||'双机校验失败'
    await halt(this.main).catch(()=>{d.guard='原业务节点退出未确认，禁止再次启动'})
    if(lost&&this.main.dead){
      d.issue=!existsSync(this.fileOf(d.active))||!existsSync(this.work)?'disk':'crash'
      d.guard=''
    }
    try{this.log('停止写入',this.problem+'，上次确认序号 '+(d.commit?.seq||0))}catch{}
    try{this.alert('guard','双机写入保护',this.problem)}catch{}
  }
  async request(node,exec,method){
    const epoch=this.d.epoch
    insist(this.available()&&this.waiters<64,'暂不接受业务请求')
    return this.serial(async()=>{
      insist(this.available()&&this.main===node&&epoch===this.d.epoch,'节点已隔离')
      try{
        await this.verifyWork()
        const value=await exec()
        const ack=await this.publish(method==='TICK'?'后台任务':method==='GET'?'业务查询':'业务请求')
        return {value,...ack}
      }catch(e){await this.protect(e);throw e}
    })
  }
  // 从只读确认副本启动全新的工作库，不复用上一次崩溃时可能只写了一半的工作目录。
  async bootFrom(file){
    const d=this.d
    this.gateway.route=null
    await halt(this.main)
    const dir=join(this.root,d.active,'site-'+randomUUID())
    safeDir(dir)
    this.work=join(dir,'shop.sqlite')
    // 5.9 演练主库可能尚有已提交的 WAL 页。按 SQLite 一致快照导入，不能只复制主文件。
    if(file){
      const source=new DatabaseSync(file,{readOnly:true,timeout:2000})
      try{await backup(source,this.work,{rate:256})}finally{source.close()}
      if(d.commit)await this.agent.call('verify',{file:this.work,expected:d.replica})
    }
    this.main=await primary(d.active,dir,this.gateway.port,this.agent,false,true)
    this.lastProbe=this.main.initial
    this.heartbeat=this.lastProbe.at
  }
  ready(){
    const d=this.d
    d.issue='';d.guard='';d.isolated=null;this.failures=0
    this.phase='running';this.problem='';this.verified=Date.now()
    this.save()
    this.gateway.route=this.main
    for(const id of ['guard','observer','down','isolated','sync'])this.clear(id,'双份副本已核对')
  }
  async start(who){
    if(!this.strict)return super.start(who)
    const d=this.d,port=this.gateway.port
    insist(!this.invalid&&(!this.main||this.main.dead),'请先检查演练状态和旧进程')
    insist(Number.isInteger(port)&&port>1024&&port<=65512&&Math.abs(port-Number(process.env.XLX_PORT||5186))>24,'请检查演练端口')
    safeDir(this.root)
    for(const name of ['A','B'])safeDir(join(this.root,name))
    await this.gateway.open()
    this.agent=standby()
    this.phase='starting'
    d.mode='strict';d.enabled=true
    try{
      if(d.commit){
        if(d.isolated||d.guard||d.issue){
          this.phase='running'
          this.log('保持写入保护','启动后等待核对，不从工作目录恢复',who)
        }else{
          await this.verifySide('A')
          await this.verifySide('B')
          await this.bootFrom(this.fileOf(d.active))
          await this.publish('重启校验')
          this.ready()
        }
      }else{
        insist(!d.isolated&&!d.issue,'请先在异步演练中完成恢复核对')
        const source=d.initialized?this.fileOf(d.active):null
        if(d.initialized){
          insist(existsSync(source),'原主库不可用')
          if(d.replica)await this.agent.call('verify',{file:this.fileOf(other(d.active)),expected:d.replica})
        }
        await this.bootFrom(source)
        await this.publish('初始化双副本',{force:true,prior:[],fresh:true})
        d.initialized=true
        this.ready()
      }
      this.log('启动双机演练','强一致模式 · 当前节点 '+d.active+' · 确认序号 '+d.commit.seq,who)
    }catch(e){
      this.phase='running'
      await this.protect(e)
    }
    clearInterval(this.timer)
    this.timer=setInterval(()=>this.pulse(),interval)
  }
  async stop(who,quit=false){
    if(!this.strict)return super.stop(who,quit)
    this.verified=0
    await super.stop(who,true)
    if(!quit){
      this.d.enabled=false
      this.log('停止双机演练','保留确认版本、异常记录和写入保护状态',who)
      for(const key of ['down','guard','observer','sync','isolated'])this.clear(key,'已人工停止本次演练')
    }
  }
  async close(){
    if(!this.strict)return super.close()
    this.closing=true
    clearInterval(this.timer)
    await this.tail
    await this.stop('系统',true)
  }
  pulse(){
    if(!this.strict)return super.pulse()
    if(this.checking||this.closing||!this.d.enabled)return
    this.checking=true
    this.serial(async()=>{
      if(!this.d.enabled||this.closing||this.phase!=='running')return
      try{await this.probe()}catch(e){await this.protect(e)}
    }).finally(()=>{this.checking=false})
  }
  async probe(){
    if(!this.strict)return super.probe()
    const d=this.d,m=this.main
    if(!this.agent||this.agent.dead){
      this.agent=standby()
      this.log('探测重启','备机进程重新启动，重新校验前暂停业务')
      this.verified=0
    }
    if(d.guard||d.isolated||d.issue==='link')return
    if(m&&!m.dead&&!d.issue&&(!existsSync(this.work)||!existsSync(this.fileOf(d.active))))throw Error('主机数据库已不可读')
    if(m&&!m.dead&&!m.offline&&!d.issue){
      const rows=await this.agent.call('probe',{port:m.port,secret:m.secret})
      this.heartbeat=Date.now()
      this.lastProbe={at:this.heartbeat,rows,dbOk:false}
      if(rows.every(x=>x.ok)){
        await this.verifyWork()
        this.lastProbe.dbOk=true
        // 只有队列持有者能要求节点运行定时任务，网络异常时冻结全部后台写入。
        const r=await fetch('http://127.0.0.1:'+m.port+'/_ha-clock',{method:'POST',headers:{'x-xlx-lab':m.secret},signal:AbortSignal.timeout(7000)})
        insist(r.ok&&(await r.json()).ok,'后台任务未完成')
        await this.publish('后台任务')
        if(this.failures){this.log('探测恢复','主机和副本已重新校验');this.clear('down','双机重新确认')}
        this.failures=0
        this.gateway.route=m
        return
      }
    }
    this.gateway.route=null
    this.verified=0
    if(++this.failures===1){
      d.incidentAt=Date.now()
      this.log('探测异常','节点 '+d.active+' 不可用，停止对外写入')
    }
    if(this.failures===3)this.alert('down','主机失联','已阻止新交易，等待确认旧节点退出')
    if(this.failures>=3&&d.auto)await this.takeover('系统')
  }
  async takeover(who){
    const d=this.d,old=d.active,next=other(old)
    insist(!d.isolated&&d.commit&&this.failures>=3,'等待确认主机故障')
    this.gateway.route=null
    await halt(this.main)
    // 故障路径只读备机的上一份确认槽，允许整个旧盘消失。旧进程退出证据不可省略。
    await this.verifySide(next)
    d.isolated=old;d.active=next;d.epoch++;d.checked=null
    d.guard='已接管，等待补建第二份副本'
    this.verified=0
    this.lastProbe=null
    this.problem='';this.failures=0
    this.log('故障接管',old+' → '+next+'，确认序号 '+d.commit.seq+'，旧进程已退出，暂停接单',who)
    this.alert('isolated','单副本写入保护','已接管确认数据，请补建备机后继续交易')
  }
  async restore(who,planned=false){
    const d=this.d
    insist(d.commit,'缺少上次双机确认，请核实初始演练数据库')
    this.gateway.route=null;this.verified=0
    await halt(this.main)
    if(!this.agent||this.agent.dead)this.agent=standby()
    const prior=[],old=d.active,isolated=d.isolated
    for(const key of [old,other(old)]){
      if(key===isolated||key===old&&d.issue==='disk'&&!isolated)continue
      try{await this.verifySide(key);prior.push(key)}catch{}
    }
    insist(prior.length,'没有与上次确认一致的副本，已禁止启用旧数据')
    if(planned)insist(prior.length===2,'计划切换前必须核实两份副本')
    const source=planned?other(old):prior[0]
    if(source!==old){d.active=source;d.epoch++}
    // 先持久化关闸状态，防止重建过程中重启导致已隔离的原机重新接单。
    d.guard='正在从确认序号 '+d.commit.seq+' 恢复'
    this.save()
    const seq=d.commit.seq
    await this.bootFrom(this.fileOf(source))
    await this.publish(planned?'计划切换':'恢复双副本',{prior,force:true,fresh:true})
    this.ready()
    d.checked={at:Date.now(),old:isolated||old,active:d.active,ok:true,tables:Object.keys(d.replica.tables).length,current:d.replica.books,
      base:d.replica.books,former:[],diff:[],drift:[],retained:'保留原确认目录'}
    this.log(planned?'计划切换':'恢复写入','核实序号 '+seq+'，'+d.active+' 接单，主备均已持久化，最新序号 '+d.commit.seq,who)
  }
  async fault(a,who){
    const d=this.d
    insist(Object.hasOwn(faults,a.fault)&&this.available()&&a.confirm===d.active,'请先确认当前主机与双机写入状态')
    this.gateway.route=null;this.verified=0
    d.issue=a.fault
    this.log(faults[a.fault],'停止全部交易，最后确认序号 '+d.commit.seq,who)
    if(a.fault==='link'){
      this.alert('sync','复制链路中断','双机写入已暂停。恢复连接后重新核实两份副本')
    }else if(a.fault==='network'){
      this.main.offline=true
      this.main.child.send({type:'network',blocked:true},()=>{})
    }else await halt(this.main)
  }
  async mode(a,who){
    const d=this.d
    insist(!d.enabled&&!d.isolated&&!d.issue&&!d.guard&&!this.invalid&&!this.busy&&a.epoch===d.epoch,'请在双机正常时停止演练后再更换模式')
    const strict=a.mode==='strict'
    insist(strict||a.mode==='async'&&a.confirm==='切换异步演练','请确认切换模式')
    if(strict===this.strict)return this.status()
    if(!strict&&d.commit){
      const check=standby()
      try{
        for(const key of ['A','B'])await check.call('verify',{file:this.fileOf(key),expected:d.replica})
      }finally{await halt(check)}
    }
    insist(!d.enabled&&!this.busy&&a.epoch===d.epoch,'演练状态已改变')
    d.mode=a.mode;d.epoch++
    d.commit=null
    this.strict=strict
    this.configure()
    this.log('切换同步模式',strict?'强一致 · 双份确认':'异步 · 允许先响应后复制',who)
    return this.status()
  }
  async action(a,who){
    if(a.action==='consistency')return this.mode(a,who)
    if(!this.strict||['list','start','stop','auto'].includes(a.action))return super.action(a,who)
    insist(!this.invalid,'请检查演练元数据')
    return this.locked('双机确认中',async()=>{
      const d=this.d
      insist(a.epoch===d.epoch,'主备角色已改变，请刷新后重试')
      insist(d.enabled&&this.phase==='running','请先启动演练')
      if(a.action==='fail')await this.fault(a,who)
      else if(a.action==='sync'){
        insist(this.available(),'双机尚未就绪')
        try{
          await this.verifyWork()
          await this.publish('手动核对')
          this.log('双机核对','确认序号 '+d.commit.seq+'，两份数据库一致',who)
        }catch(e){await this.protect(e);throw e}
      }else if(a.action==='recover'||a.action==='reconnect'){
        insist(d.guard||d.isolated||d.issue==='link'||d.issue==='network','无需恢复或尚在确认故障')
        try{await this.restore(who)}catch(e){await this.protect(e);throw e}
      }else if(a.action==='switch'){
        insist(a.confirm===d.active,'请确认当前主机')
        const planned=this.available()
        insist(planned||!d.guard&&!d.isolated&&this.failures>=3,'等待确认主机故障')
        try{if(planned)await this.restore(who,true);else await this.takeover(who)}
        catch(e){await this.protect(e);throw e}
      }else throw Error('强一致模式禁止跳过双份确认')
      return {...this.status(),busy:''}
    })
  }
}
