import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {existsSync,readFileSync,statSync} from 'node:fs'
import {safeDir,regular,atomic,insist} from './archive.mjs'
import {roles} from './probe.mjs'
import {channels,deliver} from './alert-channel.mjs'

const defaults={cpu:90,memory:90,disk:90,slow:3000,auto:true,email:true,wecom:true,rev:0}
const initial=()=>({settings:{...defaults},incidents:[],events:[],outbox:[],history:[],restarts:[],backupCursor:''})
const stamp=t=>new Date(t+28800000).toISOString().slice(0,19).replace('T',' ')
const recent=(a,x,n)=>{a.unshift(x);if(a.length>n)a.length=n}
const transportName={email:'邮件',wecom:'企业微信'}
const MAX_RESTARTS=3
const windowMs=600000
export class Monitor {
  constructor(folder,opt={}){
    this.clock=opt.clock||Date.now
    this.channel=opt.channel||channels()
    this.send=opt.send||deliver
    this.folder=safeDir(join(folder,'.monitor'))
    this.file=join(this.folder,'state.json')
    this.backup=join(folder,'.recovery','records.json')
    this.d=initial()
    this.streak=new Map()
    this.current=null
    this.service={state:'starting',since:this.clock(),pid:0}
    this.started=this.clock()
    this.requests={all:0,failed:0,slow:0,callbacks:0}
    this.flushing=false
    this.dirty=false
    this.storageFailed=false
    this.lastSave=0
    this.recoveryStamp=''
    this.lastNotice=0
    if(existsSync(this.file)){
      try{
        regular(this.file)
        const d=JSON.parse(readFileSync(this.file,'utf8'))
        insist(d.settings&&['incidents','events','outbox','history','restarts'].every(k=>Array.isArray(d[k])),'监控记录格式异常')
        this.d=d
      }catch{
        this.file=join(this.folder,'state-fallback-'+randomUUID()+'.json')
        this.raise('monitorStore','监控记录读取失败','已保留原文件，检查监控目录并修复记录')
      }
    }
    for(const j of this.d.outbox)if(j.status==='sending')j.status='unknown'
    if(this.channel.mode==='live'&&this.d.settings.rev===0&&(this.channel.ready.email||this.channel.ready.wecom)){
      this.d.settings.email=this.channel.ready.email
      this.d.settings.wecom=this.channel.ready.wecom
    }
    if(this.channel.mode==='live'&&!Object.keys(transportName).some(k=>this.d.settings[k]&&this.channel.ready[k]))
      this.raise('channel','提醒通道不可用','未找到已启用并配置完整的提醒通道')
    else this.clear('channel','通道配置已就绪')
  }
  save(force=false){
    if(!force&&!this.dirty&&this.clock()-this.lastSave<60000)return
    try{
      atomic(this.file,JSON.stringify(this.d))
      this.storageFailed=false;this.dirty=false;this.lastSave=this.clock()
    }catch{
      if(!this.storageFailed)console.error('监控记录写入失败，请检查磁盘空间与权限')
      this.storageFailed=true
    }
  }
  log(action,detail,who='系统',id=''){
    recent(this.d.events,{action,detail,who,id,at:this.clock()},400)
    this.dirty=true
  }
  notify(x,stage){
    const at=this.clock()
    const text=['乡里鲜 · '+stage+' · '+x.title,stamp(at)+' 北京时间',x.detail,'请在管理后台的服务器监控中查看。'].join('\n')
    for(const channel of Object.keys(transportName)){
      if(!this.d.settings[channel])continue
      const job={id:randomUUID(),ref:x.id,channel,mode:this.channel.mode,text,at,next:at,attempts:0,status:'queued'}
      const q=this.d.outbox
      q.unshift(job)
      if(q.length>400){
        const i=q.findLastIndex(j=>!['queued','retry','sending'].includes(j.status))
        if(i>=0)q.splice(i,1)
        else{q.pop();this.log('提醒队列已满','最早一条待发提醒未发送，请检查通知通道')}
      }
    }
    this.dirty=true
  }
  async flush(){
    if(this.flushing)return
    this.flushing=true
    try{
      for(const job of [...this.d.outbox].reverse()){
        const now=this.clock()
        if(!['queued','retry'].includes(job.status)||job.next>now)continue
        if(!this.d.settings[job.channel]||job.mode!==this.channel.mode){
          job.status='cancelled';this.dirty=true;continue
        }
        if(this.channel.mode==='live'&&now-this.lastNotice<4000)break
        job.attempts++;job.last=now;job.status='sending';this.lastNotice=now
        if(job.mode==='live')this.save(true)
        const name=transportName[job.channel]
        try{
          await this.send(this.channel,job)
          job.status=job.mode==='live'?'sent':'mock'
          delete job.error
          if(job.mode==='live')this.clear('delivery:'+job.channel,name+'已恢复投递')
        }catch{
          job.error=this.channel.ready[job.channel]?'投递失败，请核对服务连接和凭据':'通道未配置或格式有误'
          job.status=job.attempts<3?'retry':'failed'
          if(job.status==='retry')job.next=this.clock()+(job.attempts===1?60000:300000)
          this.log(name+'提醒失败',job.error+' · 第 '+job.attempts+' 次','系统',job.ref)
          if(job.status==='failed')this.raise('delivery:'+job.channel,name+'提醒投递失败',job.error,false)
        }
        this.dirty=true
      }
    }finally{this.flushing=false;this.save()}
  }
  active(key){return this.d.incidents.find(x=>x.key===key&&x.status!=='resolved')}
  raise(key,title,detail,send=true){
    const at=this.clock(),existing=this.active(key)
    if(existing){
      existing.last=at;existing.detail=detail;existing.count++
      return existing
    }
    const x={id:randomUUID(),key,title,detail,status:'open',at,last:at,count:1}
    this.d.incidents.unshift(x)
    const i=this.d.incidents.findLastIndex(a=>a.status==='resolved')
    if(this.d.incidents.length>250&&i>=0)this.d.incidents.splice(i,1)
    this.log('发现异常',title+' · '+detail,'系统',x.id)
    if(send)this.notify(x,'告警')
    return x
  }
  clear(key,detail,who='系统'){
    const x=this.active(key)
    if(!x)return
    x.status='resolved';x.closed=this.clock();x.solution=detail;x.by=who
    this.log('已恢复',x.title+' · '+detail,who,x.id)
    if(!key.startsWith('delivery:'))this.notify({...x,detail},'恢复')
  }
  threshold(key,title,value,limit){
    if(!Number.isFinite(value))return
    const n=value>=limit?(this.streak.get(key)||0)+1:0
    this.streak.set(key,n)
    if(n>=3)this.raise(key,title,'当前 '+value+'%，阈值 '+limit+'%，已连续 3 次超限')
    if(value<=limit-3)this.clear(key,'已降至 '+value+'%')
  }
  sample(m){
    this.current=m
    this.clear('sampling','系统指标已重新采集')
    const s=this.d.settings
    this.d.history.push({at:m.at,cpu:m.cpu,memory:m.memory.used,disk:m.disk?.used??null,db:m.db.ok})
    if(this.d.history.length>120)this.d.history.shift()
    this.threshold('cpu','CPU 使用率过高',m.cpu,s.cpu)
    this.threshold('memory','内存使用率过高',m.memory.used,s.memory)
    if(m.disk){
      this.clear('volume','已读取数据盘容量')
      this.threshold('disk','数据盘可用空间不足',m.disk.used,s.disk)
    }else this.raise('volume','无法读取数据盘','请检查数据目录所在磁盘')
    if(!m.db.ok)this.raise('db','数据库读取异常','无法读取 SQLite 账本，请检查文件、占用与权限')
    else this.clear('db','数据库查询已恢复')
    let restart=false
    for(const x of m.services){
      const k='service:'+x.role,n=x.ok?0:(this.streak.get(k)||0)+1
      this.streak.set(k,n)
      if(x.ok)this.clear(k,'健康探测已通过')
      if(n>=2)this.raise(k,roles[x.role]+'不可用','连续 '+n+' 次健康检查失败')
      if(n>=3)restart=true
    }
    if(m.services.every(x=>x.ok)){
      this.clear('process','四个服务均已就绪')
      this.clear('restartLimit','健康检查已通过')
    }
    this.save()
    return restart
  }
  request(a){
    const {role,code,ms,path,callback,fault}=a
    if(!Object.hasOwn(roles,role))return
    this.requests.all++
    const name=roles[role]+' · '+path+' · HTTP '+code+' · '+ms+' 毫秒'
    if(callback&&code>=400){
      this.requests.callbacks++
      this.raise('callback:'+callback,callback==='pay'?'微信支付回调失败':'微信退款回调失败',name+'，请在微信支付中查单并对账')
    }else if(code>=500||fault){
      this.requests.failed++
      this.raise('api:'+role+':'+path,'接口异常',name)
    }
    if(ms>=this.d.settings.slow){
      this.requests.slow++
      this.raise('slow:'+role+':'+path,'接口响应超时',name)
    }
  }
  checkBackup(){
    try{
      if(!existsSync(this.backup)){
        if(this.d.backupCursor)this.raise('backupRead','备份记录丢失','请检查备份记录文件')
        return
      }
      const stat=statSync(this.backup),etag=stat.ino+'-'+stat.mtimeMs+'-'+stat.size
      if(etag===this.recoveryStamp)return
      const {events,alerts}=JSON.parse(readFileSync(this.backup,'utf8'))
      const index=events.findIndex(x=>x.key===this.d.backupCursor)
      const list=index<0?alerts:events.slice(0,index)
      for(const e of [...list].reverse()){
        const k='backup:'+e.type
        if(e.state==='error')this.raise(k,e.label+'失败','请在备份与恢复中核对记录 '+e.id)
        else if(e.state==='ok'&&['manual','auto','safety'].includes(e.type)){
          for(const t of ['manual','auto','safety'])this.clear('backup:'+t,'已成功生成新的本地归档')
        }else if(e.state==='ok')this.clear(k,'后续'+e.label+'已完成，请复核原记录')
      }
      if(events[0]?.key&&events[0].key!==this.d.backupCursor){
        this.d.backupCursor=events[0].key;this.dirty=true
      }
      this.recoveryStamp=etag
      this.clear('backupRead','已能读取备份记录')
    }catch{this.raise('backupRead','无法读取备份记录','检查备份元数据及存储空间')}
  }
  // 只对业务进程故障执行自动重启，支付、资源告警等不触发重启。
  restart(reason){
    const now=this.clock(),d=this.d
    if(!d.settings.auto){
      this.log('自动重启已关闭',reason)
      this.save()
      return null
    }
    d.restarts=d.restarts.filter(t=>now-t<windowMs)
    if(d.restarts.length>=MAX_RESTARTS){
      this.raise('restartLimit','已暂停自动重启','10 分钟内已重启 3 次，需检查故障原因')
      this.save()
      return null
    }
    const delay=[1000,5000,15000][d.restarts.length]
    d.restarts.push(now)
    this.log('准备自动重启',reason+' · '+delay/1000+' 秒后执行')
    this.save()
    return delay
  }
  change(s,who){
    const {cpu,memory,disk,slow,auto,email,wecom,rev}=s||{}
    insist(rev===this.d.settings.rev,'设置已变更，请刷新')
    insist([cpu,memory,disk].every(x=>Number.isInteger(x)&&x>=10&&x<=100),'使用率阈值应在 10 到 100 之间')
    insist(Number.isInteger(slow)&&slow>=100&&slow<=60000,'接口耗时应为 100 至 60000 毫秒')
    insist([email,wecom,auto].every(x=>typeof x==='boolean')&&(email||wecom),'请至少选择一种通知方式')
    insist((!email||this.channel.ready.email)&&(!wecom||this.channel.ready.wecom),'所选通道还未在服务端配置')
    this.d.settings={cpu,memory,disk,slow,auto,email,wecom,rev:rev+1}
    this.streak.clear()
    this.log('更新监控设置','CPU '+cpu+'%，内存 '+memory+'%，磁盘 '+disk+'%，慢接口 '+slow+' 毫秒，自动重启'+(auto?'开启':'关闭')+'，'+[email?'邮件':'',wecom?'企业微信':''].filter(Boolean).join('、'),who)
    this.clear('channel','提醒通道设置已更新',who)
  }
  action(a,who){
    const d=this.d
    if(a.action==='badge')return {count:d.incidents.filter(x=>x.status!=='resolved').length+(this.storageFailed?1:0)}
    if(a.action==='settings')this.change(a.settings,who)
    else if(a.action==='ack'||a.action==='resolve'){
      const x=d.incidents.find(x=>x.id===a.id)
      insist(x&&x.status!=='resolved','异常已处理或不存在')
      const note=typeof a.note==='string'?a.note.trim():''
      insist(note&&note.length<=180,'请填写 1 至 180 字的处理说明')
      if(a.action==='ack'){
        x.status='ack';x.ackAt=this.clock();x.by=who;x.note=note
        this.log('跟进异常',x.title+' · '+note,who,x.id)
      }else{
        // 人工备注仅在后台保存，外部提醒不含备注。
        x.note=note
        this.log('处理说明',x.title+' · '+note,who,x.id)
        this.clear(x.key,'已由店主确认处理',who)
      }
    }else if(a.action==='test'){
      insist(this.channel.mode==='mock'||a.confirm===true,'请确认向已配置的通道发送测试提醒')
      insist(!d.lastTest||this.clock()-d.lastTest>=30000,'请在 30 秒后再测试')
      d.lastTest=this.clock()
      this.notify({id:randomUUID(),title:'测试提醒',detail:'用于验证告警通道，无需处理业务数据。'},'测试')
      this.log('测试提醒','已加入通知队列',who)
    }else if(a.action==='retry'){
      const j=d.outbox.find(x=>x.id===a.id)
      insist(j?.status==='failed'&&j.mode===this.channel.mode&&d.settings[j.channel],'该条记录不可重试')
      j.status='queued';j.attempts=0;j.next=this.clock()
      this.log('手动重试',transportName[j.channel],who,j.ref)
    }else insist(a.action==='list','不支持的监控操作')
    if(a.action!=='list')this.save(true)
    const {mode,ready}=this.channel
    return {now:this.clock(),started:this.started,settings:d.settings,current:this.current,history:d.history,service:this.service,
      requests:this.requests,channels:{mode,ready},storageFailed:this.storageFailed,events:d.events,incidents:d.incidents,outbox:d.outbox}
  }
}
