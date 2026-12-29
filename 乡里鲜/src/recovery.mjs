import {join} from 'node:path'
import {existsSync,readFileSync,renameSync,mkdirSync,readdirSync,lstatSync,unlinkSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import pkg from '../package.json' with {type:'json'}
import {paths,prepareRoot,atomic,regular,safeDir,insist,keyFor,manifest,cleanUnder,moving,idFor,validId,capture,mirrorCopy,unpack,inspect} from './archive.mjs'

const date=t=>new Date(t+28800000).toISOString().slice(0,16)
const day=t=>date(t).slice(0,10)
export const defaults={auto:true,time:'02:00',days:14,mirror:true}
const initial=()=>({settings:{...defaults,rev:0},records:[],events:[],alerts:[],day:'',tries:0})
const copy=x=>JSON.parse(JSON.stringify(x))
const codeText={ENOSPC:'存储空间不足',EROFS:'目标只读',EPERM:'目录无写入权限',EACCES:'无法访问目录或文件',ENOENT:'文件或挂载目录不存在',EBUSY:'文件正被占用',ENETUNREACH:'副本存储不可达',EIO:'存储读写失败'}
export const explanation=e=>codeText[e.code]||(/^[\u4e00-\u9fff]/.test(e.message)&&!e.code?e.message:'文件校验或读写失败，请核对密钥、空间与目录权限')
const types={auto:'每日备份',manual:'手动备份',safety:'恢复前保护备份',copy:'副本同步',drill:'恢复演练',restore:'整站恢复',settings:'备份设置',cleanup:'过期清理',ack:'确认告警'}
export class Recovery{
  constructor(p=paths(),clock=Date.now){
    this.p=p;this.clock=clock;this.busy=''
    safeDir(p.folder);safeDir(p.state)
    this.file=join(p.state,'records.json')
    this.journal=join(p.state,'switch.json')
    if(existsSync(this.file))regular(this.file)
    this.data=existsSync(this.file)?JSON.parse(readFileSync(this.file,'utf8')):initial()
  }
  save(){atomic(this.file,JSON.stringify(this.data))}
  event(type,state,id,detail,who='系统'){
    const e={type,label:types[type],state,id,detail,who,at:this.clock(),key:randomUUID()}
    this.data.events.unshift(e);this.data.events.length=Math.min(500,this.data.events.length)
    if(state==='error'){
      this.data.alerts.unshift(e)
      this.data.alerts.length=Math.min(100,this.data.alerts.length)
    }
    this.save()
  }
  async exclusive(label,task){
    insist(!this.busy,'已有备份或恢复任务执行中')
    this.busy=label
    try{return await task()}finally{this.busy=''}
  }
  status(){
    const p=this.p,d=this.data
    return {...copy(d),busy:this.busy,now:date(this.clock()),keyReady:existsSync(p.key),external:p.external,
      local:p.local,mirror:p.mirror,key:p.key,version:pkg.version}
  }
  update(s,who){
    insist(!this.busy,'请等待当前任务完成')
    const {auto,time,days,mirror,rev}=s||{}
    insist(rev===this.data.settings.rev,'设置已更新，请刷新')
    insist(typeof auto==='boolean'&&typeof mirror==='boolean'&&typeof time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time)&&Number.isInteger(days)&&days>=1&&days<=3650,'请检查每日时间和 1 至 3650 天的保留期')
    this.data.settings={auto,time,days,mirror,rev:rev+1}
    this.event('settings','ok','',(auto?'每日 '+time:'暂停自动')+' · 保留 '+days+' 天 · '+(mirror?'副本开启':'副本关闭'),who)
  }
  acknowledge(key,who){
    insist(!this.busy,'请等待当前任务完成')
    const d=this.data,e=d.alerts.find(a=>a.key===key)
    insist(e,'告警已处理或不存在')
    d.alerts=d.alerts.filter(a=>a!==e)
    this.event('ack','ok',e.id,e.label+' · '+e.detail,who)
  }
  async schedule(){
    const now=this.clock(),d=this.data,s=d.settings
    if(!s.auto||this.busy||date(now).slice(11)<s.time||d.day>=day(now))return
    if(d.attemptDay!==day(now)){d.attemptDay=day(now);d.tries=0;d.retryAt=0}
    if(d.tries>=3||d.retryAt>now)return
    d.tries++;d.retryAt=now+10*60000
    this.save()
    return this.take('auto')
  }
  async take(kind='manual',who='系统'){
    return this.exclusive(types[kind],async()=>{
      const at=this.clock(),id=idFor(at),p=this.p,d=this.data
      let item,key
      try{
        key=keyFor(p,true)
        item=await capture(p,key,id,{at,kind,version:pkg.version,settings:d.settings})
        Object.assign(item,{copy:d.settings.mirror?'pending':'off',who})
        d.records.unshift(item)
        if(kind==='auto'){d.day=day(at);d.retryAt=0}
        this.event(kind,'ok',id,'本地归档已校验',who)
      }catch(e){this.event(kind,'error',id,explanation(e),who);throw e}
      if(d.settings.mirror)await this.sync(item,who)
      if(kind!=='safety'&&item.copy!=='error'){
        try{this.prune(key,at)}catch(e){this.event('cleanup','error',id,explanation(e))}
      }
      return item
    })
  }
  get(id){
    const item=this.data.records.find(x=>x.id===id)
    insist(validId(id)&&item,'备份记录不存在或已过期')
    return item
  }
  async sync(item,who){
    try{
      await mirrorCopy(this.p,keyFor(this.p),item.id)
      item.copy='ok';item.copiedAt=this.clock();delete item.copyError
      this.event('copy','ok',item.id,'副本写入和校验完成',who)
    }catch(e){
      item.copy='error';item.copyError=explanation(e)
      this.event('copy','error',item.id,'本地备份已保留。'+item.copyError,who)
    }
  }
  prune(key,at){
    const p=this.p,d=this.data
    // 只清理由本机记录并能用本机密钥验证的目录，按北京时间自然日计算。
    const cutoff=day(at-(d.settings.days-1)*86400000)
    for(const item of [...d.records].reverse()){
      if(item===d.records[0]||day(item.at)>=cutoff||!validId(item.id))continue
      if(item.copy==='error'&&d.settings.mirror&&!d.records.some(r=>r.at>item.at&&r.copy==='ok'))continue
      const bases=[p.local]
      if(item.copy==='ok')bases.unshift(prepareRoot(p,'mirror'))
      for(const base of bases){
        const dir=join(base,item.id)
        if(!existsSync(dir))continue
        const m=manifest(dir,key,item.id)
        const allowed=new Set(['index.bin',...m.files.map((_,i)=>String(i).padStart(6,'0')+'.bin')])
        for(const file of readdirSync(dir)){insist(allowed.has(file),'归档包含额外文件，已跳过清理');regular(join(dir,file))}
        cleanUnder(base,dir)
      }
      d.records=d.records.filter(x=>x!==item)
      this.event('cleanup','ok',item.id,'按保留期限清理已过期归档')
    }
  }
  async stage(id,source,action,who){
    insist(['local','mirror'].includes(source),'请选择本地或副本')
    const p=this.p,item=this.get(id),ticket=randomUUID(),dir=join(p.state,ticket)
    mkdirSync(dir,{mode:0o700})
    try{
      const archive=join(prepareRoot(p,source),id)
      const m=await unpack(archive,keyFor(p),id,join(dir,'next'))
      insist(m.version.split('.')[0]===pkg.version.split('.')[0],'请使用与备份匹配的程序版本')
      const check={source,at:this.clock(),ok:true,detail:'完整性、文件校验、账本读取和事务回滚通过'}
      if(action==='drill')item.drill=check
      else{
        insist(m.version===pkg.version,'在线恢复需与当前版本一致，其他版本请使用离线还原')
        insist(process.env.XLX_PAY_LIVE!=='enabled'&&process.env.XLX_NOTICE_TRIAL!=='enabled','已启用真实外部收付或微信投递，请先停用并完成外部对账')
        insist(m.stats.owners>0,'该快照尚未创建店主，请先离线还原至独立目录')
      }
      this.event(action,action==='drill'?'ok':'pending',id,(source==='local'?'本地 · ':'副本 · ')+check.detail,who)
      return {ticket,id,source,who}
    }catch(e){
      const detail=explanation(e)
      if(action==='drill')item.drill={source,at:this.clock(),ok:false,detail}
      this.event(action,'error',id,detail,who)
      cleanUnder(p.state,dir)
      throw e
    }finally{if(action==='drill')cleanUnder(p.state,dir)}
  }
  async action(a,who){
    if(a.action==='settings')this.update(a.settings,who)
    else if(a.action==='ack')this.acknowledge(a.key,who)
    else if(a.action==='backup')await this.take('manual',who)
    else if(a.action==='copy')await this.exclusive('副本同步',()=>this.sync(this.get(a.id),who))
    else if(a.action==='drill'||a.action==='restore'){
      const req=await this.exclusive(types[a.action],()=>this.stage(a.id,a.source,a.action,who))
      if(a.action==='restore'){this.busy='恢复切换中';return req}
    }else insist(a.action==='list','无效的备份操作')
    return this.status()
  }
  working(t){
    insist(typeof t==='string'&&/^[a-f0-9-]{36}$/.test(t),'恢复事务编号有误')
    return safeDir(join(this.p.state,t),false)
  }
  async install(req){
    const p=this.p,dir=this.working(req.ticket),next=safeDir(join(dir,'next'),false)
    const previous=join(dir,'previous')
    this.get(req.id)
    try{
      // 所有监听与业务连接已关闭。此处再取一次离线保护快照，覆盖预检期间的变更。
      const saved=await this.take('safety',req.who)
      const meta=manifest(join(prepareRoot(p,req.source),req.id),keyFor(p),req.id)
      insist(JSON.stringify(inspect(join(next,'shop.sqlite')))===JSON.stringify(meta.stats),'待恢复数据库复核失败')
      const had=moving.filter(name=>existsSync(join(p.folder,name)))
      for(const name of had)insist(!lstatSync(join(p.folder,name)).isSymbolicLink(),'数据目录包含链接，已停止恢复')
      mkdirSync(previous,{mode:0o700})
      atomic(this.journal,JSON.stringify({...req,had,safety:saved.id,phase:'testing'}))
      for(const name of moving){
        if(had.includes(name))renameSync(join(p.folder,name),join(previous,name))
        if(existsSync(join(next,name)))renameSync(join(next,name),join(p.folder,name))
      }
      inspect(join(p.folder,'shop.sqlite'))
    }catch(e){
      if(existsSync(this.journal))this.finish(false)
      else{
        this.event('restore','error',req.id,'切换前已停止，保留原数据。'+explanation(e),req.who)
        cleanUnder(p.state,dir)
      }
      throw e
    }
  }
  // 启动健康检查前若被中断，下次启动按逐文件的旧副本回滚。此操作可以重复。
  finish(success){
    if(!existsSync(this.journal))return
    regular(this.journal)
    const x=JSON.parse(readFileSync(this.journal,'utf8')),p=this.p
    insist(validId(x.id)&&Array.isArray(x.had),'恢复日志格式有误')
    const dir=this.working(x.ticket)
    if(!success&&x.phase!=='committed'){
      const previous=safeDir(join(dir,'previous'),false)
      for(const name of moving){
        const old=join(previous,name),dest=join(p.folder,name)
        if(x.had.includes(name)&&!existsSync(old))continue
        if(existsSync(dest))cleanUnder(p.folder,dest)
        if(existsSync(old))renameSync(old,dest)
      }
      inspect(join(p.folder,'shop.sqlite'))
      this.event('restore','error',x.id,'恢复中断或启动未通过，已回滚原站点',x.who)
    }else{
      atomic(this.journal,JSON.stringify({...x,phase:'committed'}))
      this.event('restore','ok',x.id,'四项服务已启动。保护备份 '+x.safety,x.who)
    }
    unlinkSync(this.journal)
    cleanUnder(p.state,dir)
  }
}
