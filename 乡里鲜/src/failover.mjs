import {existsSync,readFileSync,copyFileSync,constants,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {safeDir,regular,atomic,insist} from './archive.mjs'
import {LabProxy,standby,primary,halt} from './ha-lab.mjs'
import {changed} from './ha-copy.mjs'
import {explanation} from './recovery.mjs'
import {database} from './probe.mjs'

const opposite=n=>n==='A'?'B':'A'
const initial=()=>({enabled:false,auto:true,active:'A',epoch:1,dirs:{A:'site-0',B:'site-0'},events:[],checked:null,replica:null,isolated:null,initialized:false})
const tags={power:'模拟断电',network:'模拟断网',crash:'模拟崩溃'}
const maxAge=15000
const cooldown=3
export class Failover{
  constructor(folder,monitor,port=Number(process.env.XLX_HA_PORT||25186)){
    this.root=join(folder,'.ha-lab')
    this.file=join(this.root,'cluster.json')
    this.monitor=monitor
    this.gateway=new LabProxy(port)
    this.d=initial()
    this.busy='';this.failures=0;this.lastProbe=null;this.problem=''
    this.phase='stopped';this.heartbeat=0;this.ticks=0
    if(existsSync(this.file)){
      try{
        safeDir(this.root,false);regular(this.file)
        const d=JSON.parse(readFileSync(this.file,'utf8'))
        insist(['A','B'].includes(d.active)&&['A','B'].every(k=>/^site-[0-9a-f-]+$/.test(d.dirs[k]))&&Array.isArray(d.events),'演练元数据无效')
        this.d=d
      }catch{this.invalid=true;this.phase='blocked';this.problem='双机状态文件读取失败，请先检查演练目录'}
    }
  }
  dir(name){return join(this.root,name,this.d.dirs[name])}
  fileOf(name){return join(this.dir(name),'shop.sqlite')}
  save(){
    safeDir(this.root)
    const content=JSON.stringify(this.d)
    for(let retry=0;;retry++){
      try{atomic(this.file,content);return}catch(e){
        // Windows 上短时间被读取的状态文件可能无法原子替换。只清理此次写入的临时文件。
        if(e.syscall!=='rename'||!['EBUSY','EPERM','EACCES'].includes(e.code))throw e
        if(e.path?.startsWith(this.file+'.')&&e.path.endsWith('.tmp'))try{unlinkSync(e.path)}catch{}
        if(retry>=5)throw e
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20*2**retry)
      }
    }
  }
  log(kind,detail,who='系统'){
    this.d.events.unshift({at:Date.now(),kind,detail,who,epoch:this.d.epoch,active:this.d.active})
    this.d.events.length=Math.min(this.d.events.length,300)
    this.save()
  }
  alert(key,label,detail){
    this.monitor.raise('ha:'+key,'双机演练 · '+label,detail)
    this.monitor.save();void this.monitor.flush()
  }
  clear(key,text){
    this.monitor.clear('ha:'+key,text)
    this.monitor.save();void this.monitor.flush()
  }
  bindCommits(){
    const m=this.main
    this.progress={received:0,confirmed:0,lastCommit:0,latency:0,copying:false}
    m.child.on('message',event=>{
      if(event.type!=='commit'||m!==this.main||m.dead)return
      this.progress.received++
      this.progress.lastCommit=event.at
      this.wake()
    })
  }
  wake(){
    if(this.queue||this.closing||this.paused||this.d.isolated||!this.d.enabled||this.phase!=='running')return
    this.queue=setTimeout(()=>{
      this.queue=null
      if(this.closing||this.paused||this.d.isolated||!this.d.enabled||this.phase!=='running'||this.main?.dead||this.main?.offline)return
      if(this.busy||this.probing)return this.wake()
      if(this.progress.received<=this.progress.confirmed)return
      this.probing=this.sync().catch(e=>this.syncError(e)).finally(()=>{this.probing=null})
    },55)
  }
  payments(locked){
    if(this.main?.child.connected)this.main.child.send({type:'ledger',locked},()=>{})
  }
  status(){
    const d=this.d,r=d.replica
    const alerts=this.monitor.d.incidents.filter(e=>e.key.startsWith('ha:'))
    const ids=new Set(alerts.map(e=>e.id))
    return {progress:this.progress,paused:!!this.paused,ledgerLocked:!!d.isolated,repairs:d.repairs||[],enabled:d.enabled,auto:d.auto,active:d.active,epoch:d.epoch,standby:opposite(d.active),
      phase:this.phase,now:Date.now(),busy:this.busy||this.probing&&'健康探测中'||'',port:this.gateway.port,
      online:!!this.gateway.route&&!this.main?.dead&&!this.main?.offline,
      watching:!!this.agent&&!this.agent.dead,failures:this.failures,lastProbe:this.lastProbe,heartbeat:this.heartbeat,
      isolated:d.isolated,problem:this.problem,maxAge,threshold:cooldown,issue:d.issue||'',incidentAt:d.incidentAt,
      sync:r&&{at:r.at,bytes:r.bytes,ms:r.ms,books:r.books,tables:Object.keys(r.tables).length,hash:r.hash.slice(0,12),written:d.written},
      checked:d.checked,events:d.events,alerts,channel:this.monitor.channel.mode,
      notices:this.monitor.d.outbox.filter(j=>ids.has(j.ref)).slice(0,60)}
  }
  async locked(label,task){
    insist(!this.busy&&!this.closing,'已有演练任务执行中')
    this.busy=label
    try{
      if(this.probing)await this.probing
      return await task()
    }finally{this.busy=''}
  }
  resume(){
    if(this.invalid)return this.alert('guard','状态异常',this.problem)
    const firstRun=process.env.XLX_HA_BOOTSTRAP==='on'&&!existsSync(this.file)&&process.env.XLX_CLOUD!=='live'
    if(this.d.enabled||firstRun)this.locked('恢复演练进程',()=>this.start('系统')).catch(e=>this.block(e))
  }
  block(e){
    this.phase='blocked'
    this.problem=explanation(e)
    this.gateway.route=null
    this.alert('guard','已阻止接管',this.problem)
    try{if(!this.invalid)this.log('安全拦截',this.problem)}catch{}
  }
  async start(who){
    insist(!this.invalid,'请修复演练状态文件')
    const d=this.d,port=this.gateway.port
    insist(Number.isInteger(port)&&port>1024&&port<=65512&&Math.abs(port-Number(process.env.XLX_PORT||5186))>24,'请检查演练端口')
    insist(!this.main||this.main.dead,'演练已在运行')
    safeDir(this.root)
    for(const name of ['A','B'])safeDir(join(this.root,name))
    if(d.initialized)regular(this.fileOf(d.active))
    safeDir(this.dir(d.active))
    await this.gateway.open()
    this.phase='starting'
    this.agent=standby()
    try{
      this.main=await primary(d.active,this.dir(d.active),port,this.agent,!!d.isolated)
      this.bindCommits()
      d.initialized=true;d.enabled=true;d.issue='';this.failures=0
      this.gateway.route=this.main
      this.lastProbe=this.main.initial
      this.heartbeat=this.lastProbe.at
      this.phase='running';this.problem=''
      this.log('启动双机演练','节点 '+d.active+' 接单，固定入口 '+port,who)
      if(!d.isolated&&!this.paused)await this.sync().catch(e=>this.syncError(e))
      this.clear('guard','演练服务恢复')
      clearInterval(this.timer)
      this.timer=setInterval(()=>this.pulse(),2000)
      this.pulse()
    }catch(e){
      this.gateway.close()
      await Promise.all([halt(this.main),halt(this.agent)])
      this.phase='stopped'
      throw e
    }
  }
  async stop(who,quit=false){
    clearTimeout(this.queue);this.queue=null;this.paused=false
    clearInterval(this.timer)
    this.gateway.close()
    await Promise.all([halt(this.main),halt(this.agent)])
    this.main=null;this.agent=null;this.phase='stopped';this.failures=0
    if(!quit){
      this.d.enabled=false;this.d.issue=''
      this.log('停止演练','保留双机数据和记录',who)
      for(const k of ['down','guard','observer','sync'])this.clear(k,'已人工停止本次演练')
    }
  }
  async close(){
    this.closing=true
    clearInterval(this.timer)
    if(this.probing)await this.probing
    while(this.busy)await new Promise(resolve=>setTimeout(resolve,40))
    await this.stop('系统',true)
  }
  syncError(e){
    const text=explanation(e)
    // 健康副本还在时，让持续写入合并为下一批重试，超过安全时限仍要告警。
    if(text.includes('同步期间有新写入')&&this.d.replica&&Date.now()-this.d.replica.at<maxAge){
      this.wake()
      return
    }
    if(this.problem!==text)this.log('同步失败',text)
    this.problem=text
    this.alert('sync','副本同步失败',text)
  }
  async sync(who,offline=false){
    const d=this.d,name=opposite(d.active)
    insist(!d.isolated,'原节点尚未恢复核对')
    if(!offline)insist(this.main&&!this.main.dead&&!this.main.offline,'主机不可用')
    const seq=this.progress?.received||0,time=this.progress?.lastCommit
    if(this.progress)this.progress.copying=true
    let r
    try{r=await this.agent.call('copy',{source:this.fileOf(d.active),target:this.dir(name),expected:d.replica})}
    finally{if(this.progress)this.progress.copying=false}
    if(this.progress&&seq>this.progress.confirmed){
      this.progress.confirmed=seq
      this.progress.latency=Math.max(0,r.at-time)
    }
    d.replica=r
    if(r.written)d.written=r.at
    if(who)this.log('手动同步',d.active+' → '+name+' · '+Object.keys(r.tables).length+' 张表校验通过',who)
    else if(r.written||this.ticks%5===0)this.save()
    this.problem=''
    if(this.monitor.active('ha:sync')){this.log('同步恢复','副本已重新通过校验');this.clear('sync','副本已校验')}
    return r
  }
  pulse(){
    if(this.busy||this.probing||this.closing||!this.d.enabled||this.phase==='blocked')return
    this.probing=this.probe().catch(e=>this.block(e)).finally(()=>{this.probing=null})
  }
  async probe(){
    const d=this.d,m=this.main
    this.ticks++
    if(!this.agent||this.agent.dead){
      this.alert('observer','备机探测进程离线','重启探测进程，暂不切换')
      this.agent=standby()
      this.log('重启探测','重新启动备机探测进程')
    }
    let rows
    try{
      rows=await this.agent.call('probe',{port:m.port,secret:m.secret})
      this.heartbeat=Date.now()
      this.clear('observer','探测通信正常')
    }catch{
      this.alert('observer','备机监测超时','无法确认主机故障，不切换')
      await halt(this.agent)
      return
    }
    if(m.offline||m.dead)for(const r of rows)r.ok=false
    const dbOk=!m.offline&&!m.dead&&database(this.dir(d.active)).ok
    this.lastProbe={at:Date.now(),rows,dbOk}
    if(rows.every(x=>x.ok)&&dbOk){
      if(this.failures){this.log('探测恢复','节点 '+d.active+' 在接管前恢复');this.clear('down','原主机已恢复')}
      this.failures=0
      if(!d.isolated&&!this.paused)await this.sync().catch(e=>this.syncError(e))
      return
    }
    if(++this.failures===1){
      d.incidentAt=Date.now()
      this.log('探测异常','节点 '+d.active+' 存在不可用服务')
    }
    if(this.failures<cooldown)return
    if(this.failures===cooldown){
      this.log('主机失联','节点 '+d.active+' 连续三次探测失败')
      this.alert('down','节点 '+d.active+' 失联','连续三次探测失败，'+(d.auto?'正在检查备机':'自动接管已关闭'))
    }
    if(d.auto)await this.promote(false,'系统')
  }
  async promote(planned,who){
    const d=this.d,old=d.active,next=opposite(old),began=Date.now()
    insist(!d.isolated&&d.replica,'没有经过核对的可用备机')
    if(!planned)insist(Date.now()-d.replica.at<=maxAge,'副本超过 15 秒未校验，禁止自动接管')
    await this.agent.call('verify',{file:this.fileOf(next),expected:d.replica})
    this.phase='switching'
    await this.gateway.drain()
    // 只有监督进程创建的业务子进程可以被终止。必须看到旧进程的 exit 事件。
    await halt(this.main)
    this.log('隔离旧主机','节点 '+old+' 已退出，网关已暂停转发',who)
    if(planned)await this.sync(null,true)
    else insist(Date.now()-d.replica.at<=maxAge,'切换等待超过副本允许时限')
    const base=d.replica
    await this.agent.call('verify',{file:this.fileOf(next),expected:base})
    // 在新主机首次写入前，冻结一份两端共有的快照，作为恢复时的比较基准。
    const checkpoint='base-'+randomUUID()+'.sqlite'
    copyFileSync(this.fileOf(next),join(this.root,checkpoint),constants.COPYFILE_EXCL)
    await this.agent.call('verify',{file:join(this.root,checkpoint),expected:base})
    d.checkpoint=checkpoint
    this.paused=false
    d.isolated=old;d.baseline=base;d.replica=null;d.checked=null
    d.active=next;d.epoch++;d.issue='';d.switchedAt=Date.now()
    this.save()
    if(!planned)await this.agent.call('reserve',{file:this.fileOf(next)})
    this.main=await primary(next,this.dir(next),this.gateway.port,this.agent,true)
    this.bindCommits()
    this.gateway.route=this.main
    this.phase='running';this.failures=0;this.problem='';this.lastProbe=this.main.initial
    this.heartbeat=this.lastProbe.at
    const duration=Date.now()-(planned?began:d.incidentAt||began)
    const detail=old+' → '+next+' · 用时 '+(duration/1000).toFixed(1)+' 秒 · 接管数据校验时间 '+new Date(base.at+28800000).toISOString().slice(11,19)
    this.log(planned?'计划切换':'故障接管',detail,who)
    this.clear('down','节点 '+next+' 已接管，原节点保持隔离')
    this.clear('guard','已验证接管节点')
    this.clear('sync','已验证接管节点')
    if(planned)await this.rejoin(who,false).catch(e=>this.syncError(e))
    else this.alert('isolated','当前为单机运行','请恢复 '+old+' 机并执行数据核对，核对前禁止再次切换')
  }
  async rejoin(who,approved,a={}){
    const d=this.d,old=d.isolated
    insist(old&&d.baseline,'没有待恢复的节点')
    insist(this.phase==='running'&&!this.main?.dead&&!this.main?.offline,'当前主机不可用，不能重建')
    const get=async name=>this.agent.call('audit',{file:this.fileOf(name)})
    const source=await get(d.active)
    let former
    try{former=await get(old)}catch{former=null}
    const diff=changed(d.baseline,former)
    const drift=changed(former,source)
    const oldDir=d.dirs[old]
    const report={at:Date.now(),old,active:d.active,diff,drift,base:d.baseline.books,former:former?.books||[],current:source.books,retained:old+'/'+oldDir,ok:false}
    let resultPlan
    if(!approved&&former&&former.hash!==d.baseline.hash&&/^base-[a-f0-9-]+\.sqlite$/.test(d.checkpoint||'')){
      const token=a.action==='resolve'?a.token:undefined
      if(a.action==='resolve')insist(token&&a.choices&&typeof a.choices==='object','请确认差异选择')
      try{
        await this.gateway.drain()
        resultPlan=await this.agent.call('merge',{base:join(this.root,d.checkpoint),former:this.fileOf(old),active:this.fileOf(d.active),
          baselineHash:d.baseline.hash,oldHash:former.hash,epoch:d.epoch,token,choices:a.choices,who})
      }finally{if(!this.main.dead)this.gateway.route=this.main}
      report.plan=resultPlan;d.checked=report
      d.repairs??=[]
      d.repairs=[resultPlan,...d.repairs.filter(x=>x.epoch!==d.epoch)].slice(0,12)
      if(resultPlan.applied)this.log(resultPlan.repeated?'跳过重复补齐':token?'人工处理差异':'自动补齐',
        '补齐 '+resultPlan.filled+' 项 · 已存在 '+resultPlan.skipped+' 项 · 人工选择 '+resultPlan.conflicts+' 项',who)
    }
    d.checked=report
    if(!approved&&!resultPlan?.applied&&(!former||former.hash!==d.baseline.hash)){
      report.conflict=true
      this.log('发现分歧',old+' 与接管基线不同，已隔离原库。'+(former?'涉及 '+diff.length+' 张表':'原库无法完整读取'),who)
      this.alert('conflict','旧主机数据待核实','检测到未同步变化或损坏，保留旧库，等待店主处理')
      return
    }
    const next='site-'+randomUUID()
    // 永远在新目录反向同步。原节点文件保留，人工确认也不覆盖旧站。
    const target=join(this.root,old,next)
    const result=await this.agent.call('copy',{source:this.fileOf(d.active),target})
    await this.agent.call('verify',{file:join(target,'shop.sqlite'),expected:result})
    d.dirs[old]=next;d.replica=result;d.written=result.at
    report.ok=true;report.current=result.books;report.tables=Object.keys(result.tables).length
    report.manual=approved
    d.isolated=null;d.baseline=null
    this.payments(false)
    if(this.progress)this.progress.confirmed=this.progress.received
    if(approved&&d.repairs?.[0]?.epoch===d.epoch){
      const previous=d.repairs[0]
      Object.assign(previous,{kept:true,by:who,decidedAt:Date.now()})
      this.log('人工保留当前主机','保留旧库待查，未补入旧机差异',who)
    }
    this.log('核对完成',old+' 以备机身份重新加入，'+report.tables+' 张表一致，旧库保留于 '+report.retained,who)
    this.clear('conflict','保留原库并以当前主机完成重建')
    this.clear('isolated','恢复核对完成，双机同步已恢复')
    this.clear('sync','备机数据已重新核对')
    this.problem=''
  }
  async action(a,who){
    if(a.action==='list')return this.status()
    insist(!this.invalid,'演练状态文件异常')
    return this.locked('正在执行演练操作',async()=>{
      const d=this.d
      insist(a.epoch===d.epoch,'主备状态已改变，请刷新后重试')
      if(a.action==='start'){
        insist(!d.enabled,'请勿重复启动')
        await this.start(who)
      }else if(a.action==='stop'){
        insist(d.enabled,'演练未启动')
        await this.stop(who)
      }else if(a.action==='auto'){
        insist(typeof a.auto==='boolean','开关参数无效')
        d.auto=a.auto;this.log('调整策略','自动接管'+(d.auto?'已开启':'已关闭'),who)
      }else{
        insist(d.enabled&&this.phase==='running','请先启动演练并确认节点状态')
        if(a.action==='pause'){
          insist(!d.isolated&&this.main&&!this.main.dead&&typeof a.paused==='boolean','当前不可调整同步')
          if(a.paused)await this.sync()
          this.paused=a.paused
          this.log(this.paused?'暂停复制':'恢复复制','仅限本次演练，服务重启自动恢复',who)
          if(!this.paused)await this.sync(who)
        }else if(a.action==='sync'){
          try{await this.sync(who)}catch(e){this.syncError(e);throw e}
        }else if(a.action==='repair'){
          insist(!d.isolated&&this.problem&&a.confirm==='重建备机','请确认重建备机')
          const other=opposite(d.active),original=d.dirs[other]
          const next='site-'+randomUUID()
          const result=await this.agent.call('copy',{source:this.fileOf(d.active),target:join(this.root,other,next)})
          d.dirs[other]=next;d.replica=result;d.written=result.at
          this.log('重建备机',other+' 机已校验，原副本留存于 '+other+'/'+original,who)
          this.problem='';this.clear('sync','已保留原副本并完成重建')
        }else if(a.action==='fail'){
          insist(Object.hasOwn(tags,a.fault)&&a.confirm===d.active,'请确认测试故障和当前节点')
          insist(!d.isolated&&d.replica&&!d.issue,'请先核对并恢复备机')
          d.issue=a.fault
          this.log(tags[a.fault],'仅影响演练节点 '+d.active,who)
          if(a.fault==='network'){
            this.main.offline=true
            if(this.main.child.connected)this.main.child.send({type:'network',blocked:true},()=>{})
          }
          else await halt(this.main)
        }else if(a.action==='switch'){
          const planned=!this.failures&&!d.issue
          insist(a.confirm===d.active&&!d.isolated&&d.replica,'请确认当前主机并检查备机')
          insist(planned||this.failures>=cooldown,'请等待探测确认')
          try{await this.promote(planned,who)}
          catch(e){
            if(planned&&this.phase==='running'&&this.gateway.route)this.syncError(e)
            else this.block(e)
            throw e
          }
        }else if(a.action==='recover'||a.action==='rebuild'||a.action==='resolve'){
          if(a.action==='resolve')insist(d.checked?.plan&&!d.checked.plan.applied&&d.checked.plan.token===a.token,'差异记录已过期，请重新核对')
          if(a.action==='rebuild')insist(d.checked?.conflict&&a.confirm==='保留原库并重建'&&a.checked===d.checked.at,'请核对原库分歧后确认重建')
          await this.rejoin(who,a.action==='rebuild',a)
        }else if(a.action==='reconnect'){
          insist(d.issue==='network'&&!this.main.dead,'当前没有可恢复的网络中断')
          this.main.child.send({type:'network',blocked:false},()=>{})
          this.main.offline=false;d.issue=''
          this.log('恢复网络','演练节点 '+d.active+' 已解除网络隔离',who)
        }else throw Error('无效的演练操作')
      }
      return {...this.status(),busy:''}
    })
  }
}
