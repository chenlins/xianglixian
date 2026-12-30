import {createHash,randomUUID} from 'node:crypto'
import {ownerFor} from './portal.mjs'
import {total} from './public/domain.js'
import {pendingRefund,campaign,winning} from './public/campaigns.js'
import {pickupView,localMinute,timeText} from './public/pickup.js'
import {blockedWeight} from './public/weight.js'
import {problem} from './public/quality.js'
import {lossHold} from './public/loss.js'
import {templateData} from './notice-trial.mjs'

const kinds={
  order:['下单成功','订单 {order} 已提交，金额 {amount}，自提点 {store}。'],
  paid:['付款成功','订单 {order} 已收款 {amount}，请留意备货进度。'],
  group:['团购成团','订单 {order} 所在团购已成团，预计 {pickup} 起提货，请等待通知。'],
  arrived:['配送到店','订单 {order} 已送达 {store}，请以可以提货通知和订单状态为准。'],
  ready:['可以提货','订单 {order} 现在可到 {store} 自提，请出示提货码。{limit}'],
  soon:['即将超时','请在 {deadline} 前到 {store} 领取订单 {order}。'],
  late:['超时未提货','订单 {order} 已超过 {deadline} 的提货期限，请联系 {store} 或申请改约。'],
  refund:['退款进度','订单 {order} 已登记退款 {amount}，到账以原支付渠道为准。'],
  service:['售后进度','订单 {order} 的售后进度已更新。{status}，请查看订单详情。']
}
const timed=['ready','soon','late']
const check=(ok,message)=>{if(!ok)throw Error(message)}
const by=(xs,id)=>xs?.find(x=>x.id===id)
const digest=s=>createHash('sha256').update(s).digest('hex')
const bound=o=>o?.web?.owner&&o.web.phone===digest(o.phone)
const active=o=>['paid','packed','done'].includes(o?.status)
const params=['order','amount','store','deadline','pickup','limit','status','time','event']
const money=n=>(n/100).toFixed(2)+'元'
const stamp=t=>timeText(localMinute(t))
const format=(text,v)=>text.replace(/\{([a-z]+)\}/g,(_,k)=>v[k]||'')
const initial=()=>({rev:0,lead:60,grace:0,delay:0,retry:5,rules:Object.entries(kinds).map(([kind,[label,text]])=>({kind,label,text,enabled:true,template:'',mapping:''}))})
function validate(x,old){
  const cfg=initial()
  check(x?.rev===old.rev,'设置已变更，请刷新')
  cfg.rev=old.rev+1
  for(const [k,min,max] of [['lead',1,10080],['grace',0,1440],['delay',0,1440],['retry',1,120]])
    {check(Number.isInteger(x[k])&&x[k]>=min&&x[k]<=max,'请核对提醒时间和重试间隔');cfg[k]=x[k]}
  const ids=new Set()
  for(const r of cfg.rules){
    const row=x.rules?.find(s=>s.kind===r.kind)
    check(row&&typeof row.enabled==='boolean'&&typeof row.text==='string'&&row.text.trim()&&row.text.length<=180,'请填写 1 至 180 字的消息模板')
    const rest=row.text.replace(/\{([a-z]+)\}/g,(v,k)=>params.includes(k)?'':v)
    check(!/[{}]/.test(rest),'模板变量无效')
    const template=row.template?.trim()||'',mapping=row.mapping?.trim()||''
    if(template||mapping){
      check(/^[\w-]{8,100}$/.test(template)&&!ids.has(template)&&mapping.length<=350,'请检查模板 ID 和映射，事件间不能共用 ID')
      templateData(mapping);ids.add(template)
    }
    Object.assign(r,{enabled:row.enabled,text:row.text.trim(),template,mapping})
  }
  return cfg
}
function serviceState(b,o){
  const requests=(b.requests||[]).filter(x=>x.orderId===o.id&&x.source==='customer').map(x=>[x.id,x.state,x.events?.length])
  const losses=(b.losses||[]).filter(x=>x.order===o.id).map(x=>[x.id,x.state])
  const service=(o.services||[]).map(x=>[x.id,x.state])
  return JSON.stringify([requests,losses,service])
}
function context(b,o,now){
  const group=campaign(b,o.campaign),at=localMinute(now)
  const p=pickupView(b,o,'customer',at).pickup
  const deadline=p?.until||''
  const arrived=o.status==='packed'&&!!o.arrived
  const base=arrived&&winning(b,o)&&!p?.transfer&&!blockedWeight(o)&&!lossHold(b,o.id)&&!problem(b,o,at.slice(0,10))&&
    !b.requests?.some(x=>x.orderId===o.id&&x.source==='store'&&x.active)
  const eligible=base&&(!group||group.pickup<=at)
  const cycle=[o.store,o.arrived,deadline,group?.pickup].join('/')
  return {deadline,group,cycle,arrived,eligible,late:p?.late,at}
}
function inWindow(kind,o,c,cfg,now){
  if(!c.eligible)return false
  const due=Date.parse(c.deadline+'+08:00')
  if(kind==='late')return c.late&&now>=due+(cfg.grace+1)*60000
  if(c.late)return false
  if(kind==='soon')return !!c.deadline&&now>=due-cfg.lead*60000
  const arrived=Date.parse(o.arrived)
  return Number.isFinite(arrived)&&now>=arrived+cfg.delay*60000
}
function values(b,o,c,kind,amount,status){
  return {event:kinds[kind][0],time:timeText(c.at),order:'XL'+o.date.replaceAll('-','').slice(2)+String(o.id).padStart(4,'0'),
    amount:money(amount??total(o).sum),store:by(b.stores,o.store)?.name||'原自提点',pickup:timeText(c.group?.pickup)||o.date,
    deadline:timeText(c.deadline),limit:c.deadline?'最晚提货 '+timeText(c.deadline)+'。':'',status:status||kinds[kind][0]}
}

export function notices(sql,read,{clock=Date.now,trial=false,deliver,busy=()=>false}={}){
  sql.exec(`
    CREATE TABLE IF NOT EXISTS notice_rules(book TEXT PRIMARY KEY,body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notice_grants(book TEXT,owner TEXT,kind TEXT,version TEXT,channel TEXT,template TEXT,appid TEXT,openid TEXT,enabled INTEGER,updated INTEGER,PRIMARY KEY(book,owner,kind));
    CREATE TABLE IF NOT EXISTS notice_jobs(id INTEGER PRIMARY KEY AUTOINCREMENT,book TEXT,owner TEXT,oid INTEGER,kind TEXT,tag TEXT,version TEXT,channel TEXT,cycle TEXT,body TEXT,state TEXT,created INTEGER,next INTEGER,attempts INTEGER DEFAULT 0,reason TEXT DEFAULT '',finished INTEGER,UNIQUE(book,owner,tag));
    CREATE INDEX IF NOT EXISTS notice_due ON notice_jobs(state,next);
    CREATE INDEX IF NOT EXISTS notice_inbox ON notice_jobs(book,owner,id);
    CREATE TABLE IF NOT EXISTS notice_attempts(job INTEGER,attempt INTEGER,at INTEGER,state TEXT,reason TEXT,PRIMARY KEY(job,attempt));
    CREATE TABLE IF NOT EXISTS notice_faults(book TEXT PRIMARY KEY,kind TEXT);
  `)
  const run=(q,...p)=>sql.prepare(q).run(...p)
  const one=(q,...p)=>sql.prepare(q).get(...p)
  const all=(q,...p)=>sql.prepare(q).all(...p)
  const channel=(book,identity)=>trial&&book==='demo'&&identity?.mode==='wechat'?'trial':'mock'
  const config=book=>JSON.parse(one('SELECT body FROM notice_rules WHERE book=?',book)?.body||'null')||initial()
  const grant=(book,owner,kind)=>one('SELECT * FROM notice_grants WHERE book=? AND owner=? AND kind=?',book,owner,kind)
  const job=id=>one('SELECT * FROM notice_jobs WHERE id=?',id)
  const table=book=>book.startsWith('demo')
  function atomic(fn){
    if(sql.isTransaction)return fn()
    sql.exec('BEGIN IMMEDIATE')
    try{const out=fn();sql.exec('COMMIT');return out}catch(e){sql.exec('ROLLBACK');throw e}
  }
  function revoke(book,owner,kind,reason){
    run("UPDATE notice_grants SET enabled=0,version=?,openid='',updated=? WHERE book=? AND owner=? AND kind=?",randomUUID(),clock(),book,owner,kind)
    run("UPDATE notice_jobs SET state='cancelled',reason=?,finished=? WHERE book=? AND owner=? AND kind=? AND state IN ('queued','retry','failed')",reason,clock(),book,owner,kind)
  }
  function reset(book){
    run('DELETE FROM notice_attempts WHERE job IN (SELECT id FROM notice_jobs WHERE book=?)',book)
    for(const t of ['notice_grants','notice_jobs','notice_faults','notice_rules'])run('DELETE FROM '+t+' WHERE book=?',book)
  }
  function customer(book,identity,a){
    check(table(book),'通知演练仅开放给演示公司')
    const owner=ownerFor(identity.owner),cfg=config(book),mode=channel(book,identity)
    if(a.action==='grant'||a.action==='revoke')atomic(()=>{
      check(a.rev===cfg.rev&&Array.isArray(a.items)&&a.items.length&&a.items.length<=3,'模板有更新或选择无效，请刷新')
      for(const item of a.items){
        const r=cfg.rules.find(x=>x.kind===item.kind)
        check(r,'消息类型无效')
        const g=grant(book,owner,r.kind)
        check((g?.version||'')===item.version,'订阅状态已变化，请刷新')
        if(a.action==='revoke'){revoke(book,owner,r.kind,'顾客已取消订阅');continue}
        check(!g?.enabled&&r.enabled&&item.accept===true&&a.channel===mode,'请先确认订阅，已有授权无需重复领取')
        if(mode==='trial')check(identity.openid&&identity.appid&&r.template&&item.template===r.template,'请确认微信授权和模板')
        run('INSERT OR REPLACE INTO notice_grants VALUES(?,?,?,?,?,?,?,?,1,?)',book,owner,r.kind,randomUUID(),mode,r.template,
          mode==='trial'?identity.appid:'',mode==='trial'?identity.openid:'',clock())
      }
    })
    else check(a.action==='list','未知订阅操作')
    const rows=cfg.rules.map(r=>{
      const g=grant(book,owner,r.kind)
      return {kind:r.kind,label:r.label,template:mode==='trial'?r.template:'',version:g?.version||'',active:!!g?.enabled,
        enabled:r.enabled&&(mode==='mock'||!!r.template),channel:g?.channel||mode}
    })
    const inbox=all("SELECT id,oid,kind,finished,body,channel FROM notice_jobs WHERE book=? AND owner=? AND state='sent' ORDER BY finished DESC,id DESC LIMIT 50",book,owner)
      .map(x=>({id:x.id,oid:x.oid,label:kinds[x.kind][0],at:stamp(x.finished),text:JSON.parse(x.body).text,channel:x.channel}))
    return {channel:mode,rev:cfg.rev,rows,inbox,lead:cfg.lead,grace:cfg.grace,delay:cfg.delay}
  }
  // 订单变化与待发送任务共享事务。一个通知绑定一次授权，失败重试不再申请第二次授权。
  function enqueue(book,b,o,c,cfg,kind,token,amount,status){
    const owner=o.web.owner,g=grant(book,owner,kind),rule=cfg.rules.find(x=>x.kind===kind)
    if(!g?.enabled||!rule.enabled)return
    const tag=digest([o.id,o.web.nonce,kind,token].join('|'))
    if(one('SELECT 1 FROM notice_jobs WHERE book=? AND owner=? AND tag=?',book,owner,tag))return
    const v=values(b,o,c,kind,amount,status),body=JSON.stringify({values:v,text:format(rule.text,v),nonce:o.web.nonce})
    // 同一份授权优先保障最早的订单。若同一售后在投递前连续更新，只发最新进度。
    const reserved=one("SELECT id,oid,attempts,state FROM notice_jobs WHERE book=? AND owner=? AND kind=? AND version=? AND state IN ('queued','sending','retry','failed') LIMIT 1",book,owner,kind,g.version)
    if(reserved){
      if(kind==='service'&&reserved.oid===o.id&&reserved.state==='queued'&&!reserved.attempts)
        run('UPDATE notice_jobs SET tag=?,body=? WHERE id=?',tag,body,reserved.id)
      return
    }
    run("INSERT OR IGNORE INTO notice_jobs(book,owner,oid,kind,tag,version,channel,cycle,body,state,created,next) VALUES(?,?,?,?,?,?,?,?,?,'queued',?,?)",
      book,owner,o.id,kind,tag,g.version,g.channel,c.cycle,body,clock(),clock())
  }
  function observe(book,prev,b,rev,op){
    if(!table(book))return
    if(['restore','reset'].includes(op)){reset(book);return}
    const owners=new Set(all('SELECT DISTINCT owner FROM notice_grants WHERE book=? AND enabled=1',book).map(g=>g.owner))
    if(!owners.size)return
    const cfg=config(book),old=new Map(prev.orders.map(o=>[o.id,o]))
    for(const o of b.orders){
      if(!owners.has(o.web?.owner)||!bound(o))continue
      const p=old.get(o.id),c=context(b,o,clock())
      if(p&&(p.web?.owner!==o.web.owner||!bound(p)))continue
      const emit=(kind,key='',amount,status)=>enqueue(book,b,o,c,cfg,kind,key,amount,status)
      if(!p)emit('order')
      if(active(o)&&!active(p))emit('paid','',total(o).gross)
      else if(o.weigh?.state==='settled'&&p?.weigh?.state==='due'&&o.weigh.delta>0)
        emit('paid','weight-'+o.weigh.at,o.weigh.delta,'称重补款成功')
      if(active(o)&&!o.family&&o.campaign&&winning(b,o)&&(!p||!winning(prev,p)))emit('group',o.campaign)
      if(c.arrived&&p?.arrived!==o.arrived)emit('arrived',o.arrived)
      const refunded=x=>x?.returned||0
      const previous=p&&!pendingRefund(prev,p)?refunded(p):0
      if(p&&!pendingRefund(b,o)&&refunded(o)>previous)emit('refund',refunded(o),refunded(o)-previous)
      if(p&&serviceState(prev,p)!==serviceState(b,o)){
        const r=b.requests?.find(x=>x.orderId===o.id&&x.source==='customer')
        const recovery=b.losses?.filter(x=>x.order===o.id)||[]
        const detail=recovery.some(x=>x.state==='sent')?'补送已发出':recovery.some(x=>x.state==='delivered')?'补送待门店签收':
          lossHold(b,o.id)?'配送异常处理中':r?.label||'请核对最新处理结果'
        emit('service',rev,undefined,detail)
      }
    }
  }
  function reminders(book,b,now){
    const grants=all("SELECT owner,kind FROM notice_grants WHERE book=? AND enabled=1 AND kind IN ('ready','soon','late')",book)
    if(!grants.length)return
    // 超过重试上限的消息保留可人工重试的窗口，超期后自动释放授权。
    const cfg=config(book),owners=new Map()
    for(const g of grants){
      if(!owners.has(g.owner))owners.set(g.owner,[])
      owners.get(g.owner).push(g.kind)
    }
    for(const o of b.orders){
      const keys=owners.get(o.web?.owner)
      if(!keys||!o.arrived||o.status!=='packed'||!bound(o)||busy(book,o))continue
      const c=context(b,o,now)
      for(const kind of keys)if(inWindow(kind,o,c,cfg,now))enqueue(book,b,o,c,cfg,kind,c.cycle)
    }
  }
  function invalid(j,b,cfg,g,r){
    if(!g?.enabled||j.version!==g.version||!r?.enabled||g.template!==r.template)return '授权已使用、已撤回或模板已变更'
    if(j.channel==='trial'&&(!trial||j.book!=='demo'))return '体验版通道未启用'
    const o=by(b.orders,j.oid)
    if(!bound(o)||o.web.owner!==j.owner||o.web.nonce!==JSON.parse(j.body).nonce)return '订单已变化'
    if(!['refund','service'].includes(j.kind)&&['refund','cancel'].includes(o.status))return '订单已退款或取消'
    if(j.kind==='paid'&&!active(o)||j.kind==='group'&&!winning(b,o))return '订单进度已变化'
    if(timed.includes(j.kind)||j.kind==='arrived'){
      const c=context(b,o,clock())
      if(!c.arrived||busy(j.book,o)||c.cycle!==j.cycle||j.kind!=='arrived'&&!inWindow(j.kind,o,c,cfg,clock()))return '已提货、改约、超出提醒时段或暂停交付'
    }
    if(clock()-j.created>86400000)return '消息超过 24 小时'
    return ''
  }
  function cancel(j,why){
    run("UPDATE notice_jobs SET state='cancelled',reason=?,finished=? WHERE id=?",why,clock(),j.id)
  }
  function verify(j){
    const cfg=config(j.book),g=grant(j.book,j.owner,j.kind),rule=cfg.rules.find(x=>x.kind===j.kind)
    const why=invalid(j,read(j.book,j.oid),cfg,g,rule)
    return {why,g,rule,cfg}
  }
  function complete(j,result){
    atomic(()=>{
      if(job(j.id)?.state!=='sending')return
      const attempt=j.attempts+1,at=clock()
      const match=grant(j.book,j.owner,j.kind)?.version===j.version
      const state=result.ok?'sent':result.unknown?'unknown':!match||result.cancel?'cancelled':result.expired?'expired':
        result.fatal||attempt>=3?'failed':'retry'
      const reason=result.error||(state==='cancelled'?'授权或订单已变化':'')
      const next=state==='retry'?at+config(j.book).retry*60000*attempt:0
      run('UPDATE notice_jobs SET attempts=?,state=?,next=?,reason=?,finished=? WHERE id=?',attempt,state,next,reason,at,j.id)
      run('INSERT INTO notice_attempts VALUES(?,?,?,?,?)',j.id,attempt,at,state,reason)
      if(match&&['sent','expired','unknown'].includes(state))revoke(j.book,j.owner,j.kind,'该次授权已使用或失效')
    })
  }
  // 上次进程若停在微信请求中间，不能假设微信未收到。
  for(const j of all("SELECT * FROM notice_jobs WHERE state='sending'"))
    complete(j,j.channel==='trial'?{unknown:true,error:'服务重启，微信投递结果待核实'}:{error:'服务重启，将重试模拟投递'})
  async function send(j){
    if(!['queued','retry'].includes(job(j.id)?.state))return
    const {why,g,rule}=verify(j)
    if(why)return cancel(j,why)
    if(!run("UPDATE notice_jobs SET state='sending' WHERE id=? AND state IN ('queued','retry')",j.id).changes)return
    let result
    if(j.channel==='mock'){
      const fail=run('DELETE FROM notice_faults WHERE book=? AND kind=?',j.book,j.kind).changes
      result=fail?{error:'测试演练，模拟微信服务暂不可用'}:{ok:true}
    }else{
      try{
        result=await deliver({appid:g.appid,openid:g.openid,rule,values:JSON.parse(j.body).values,
          page:'pages/detail/index?id='+j.oid+'&company='+j.book,valid:()=>job(j.id)?.state==='sending'&&!verify(j).why})
      }catch{result={unknown:true,error:'体验版发送结果不明，需人工核实'}}
    }
    complete(j,result)
  }
  let working=false
  async function tick(){
    if(working)return
    working=true
    try{
      for(const j of all("SELECT * FROM notice_jobs WHERE state IN ('failed','retry')")){
        const {why}=verify(j)
        if(why)cancel(j,why)
      }
      for(const {book} of all("SELECT DISTINCT book FROM notice_grants WHERE enabled=1 AND kind IN ('ready','soon','late')")){
        if(table(book))atomic(()=>reminders(book,read(book),clock()))
      }
      for(const j of all("SELECT * FROM notice_jobs WHERE state IN ('queued','retry') AND next<=? ORDER BY next,id LIMIT 60",clock()))await send(j)
    }finally{working=false}
  }
  function admin(book,a){
    check(table(book),'请切换至演示公司，当前版本仅开放通知测试')
    const old=config(book)
    if(a.action==='save'){
      const cfg=validate(a.config,old)
      for(const rule of cfg.rules){
        const prev=old.rules.find(x=>x.kind===rule.kind)
        if(!rule.enabled||prev.template!==rule.template)
          for(const {owner} of all('SELECT owner FROM notice_grants WHERE book=? AND kind=? AND enabled=1',book,rule.kind))
            revoke(book,owner,rule.kind,'模板停用或更换，须重新订阅')
      }
      run('INSERT OR REPLACE INTO notice_rules VALUES(?,?)',book,JSON.stringify(cfg))
    }else if(a.action==='fault'){
      if(a.kind==='')run('DELETE FROM notice_faults WHERE book=?',book)
      else{
        check(Object.hasOwn(kinds,a.kind),'通知类型错误')
        run('INSERT OR REPLACE INTO notice_faults VALUES(?,?)',book,a.kind)
      }
    }else if(a.action==='retry'){
      const j=job(a.id)
      check(j?.book===book&&['retry','failed'].includes(j.state)&&j.attempts===a.attempts,'任务已变化或不可重复投递')
      const {why}=verify(j)
      if(why)cancel(j,why)
      else run("UPDATE notice_jobs SET state='queued',next=?,reason='' WHERE id=?",clock(),j.id)
    }else check(a.action==='list','未知通知操作')
    const filter=a.filter||'all',kind=a.kindFilter||'',q=String(a.q||'').trim()
    const params=[book]
    let where='book=?'
    if(filter!=='all'){
      if(filter==='issues')where+=" AND state IN ('failed','unknown','retry','expired')"
      else{where+=' AND state=?';params.push(filter)}
    }
    if(kind){where+=' AND kind=?';params.push(kind)}
    if(q){where+=' AND oid=?';params.push(Number.isSafeInteger(+q)?+q:-1)}
    const count=one('SELECT COUNT(*) n FROM notice_jobs WHERE '+where,...params).n
    const page=Math.min(Math.max(0,Math.floor(+a.page||0)),Math.max(0,Math.ceil(count/20)-1))
    const rows=all('SELECT id,oid,kind,channel,state,created,finished,reason,attempts,next,body FROM notice_jobs WHERE '+where+' ORDER BY id DESC LIMIT 20 OFFSET ?',...params,page*20)
      .map(({body,...x})=>({...x,text:JSON.parse(body).text,label:kinds[x.kind][0],at:stamp(x.created),updated:x.finished?stamp(x.finished):'',retryAt:x.state==='retry'?stamp(x.next):'',
        history:all('SELECT attempt,at,state,reason FROM notice_attempts WHERE job=? ORDER BY attempt',x.id).map(y=>({...y,at:stamp(y.at)}))}))
    const counts=Object.fromEntries(all('SELECT state,COUNT(*) n FROM notice_jobs WHERE book=? GROUP BY state',book).map(r=>[r.state,r.n]))
    const subscribers=one('SELECT COUNT(DISTINCT owner) n FROM notice_grants WHERE book=? AND enabled=1',book).n
    return {rows,count,page,counts,subscribers,config:config(book),trial:trial&&book==='demo',fault:one('SELECT kind FROM notice_faults WHERE book=?',book)?.kind||''}
  }
  return {customer,admin,observe,tick,config}
}
