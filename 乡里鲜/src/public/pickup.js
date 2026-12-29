import {returnState,hasShipments,remainingLines} from './returns.js'
import {lotsOf,problem} from './quality.js'

const check=(ok,m)=>{if(!ok)throw Error(m)}
const by=(xs,id)=>xs?.find(x=>x.id===id)
const word=(v,n=200)=>{check(typeof v==='string'&&v.trim()&&v.trim().length<=n,'请填写经办人和处理说明，并检查长度');return v.trim()}
const valid=s=>typeof s==='string'&&/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(s)&&Number.isFinite(Date.parse(s+'Z'))&&new Date(s+'Z').toISOString().slice(0,16)===s
export const localMinute=(t=Date.now())=>new Date(t+28800000).toISOString().slice(0,16)
export const timeText=s=>s?.replace('T',' ')||''
export const contactLabels={missed:'未接通',reached:'已联系',later:'稍后再联系',cancel:'顾客要求退款'}
export const actionLabels={notice:'生成超时提醒',contact:'记录联系',ask:'顾客申请改约',schedule:'已改约',returning:'已发起退仓',resume:'取消退仓',stock:'退仓入库并全退',loss:'报损并全退',paid:'确认已退款'}
export const sources={customer:'顾客',store:'门店',admin:'后台',system:'系统'}
export const emptyPickup=()=>({rules:[],runs:[]})
const runs=db=>db.pickup?.runs||[]
const live=o=>o?.status==='packed'&&!!o.arrived
const current=(db,o)=>runs(db).findLast(r=>r.order===o.id&&(o.status==='refund'||r.arrival===o.arrived))
const last=(r,...k)=>r.actions.findLast(a=>k.includes(a.kind))
const dayPlus=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10)
function rulesFor(db,list){
  check(Array.isArray(list),'请选择商品规则')
  const seen=new Set()
  return list.map(({kind,days,time})=>{
    check(by(db.products,kind)&&!seen.has(kind),'规则商品不存在或重复')
    check(Number.isInteger(days)&&days>=0&&days<=365&&typeof time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time),'请设置有效的天数和截止时刻')
    seen.add(kind)
    return {kind,days,time}
  })
}
export function deadline(db,o){
  const rules=db.pickup?.rules
  if(!rules?.length)return ''
  const values=[]
  for(const l of remainingLines(o)){
    const rule=rules.find(x=>x.kind===l.kind)
    if(rule)values.push(dayPlus(o.date,rule.days)+'T'+rule.time)
  }
  if(!values.length)return ''
  for(const id of lotsOf(o)){
    const lot=by(db.lots,id)
    if(lot?.expiry)values.push(lot.expiry+'T23:59')
  }
  return values.sort()[0]
}
export function registerArrival(db,o){
  if(!live(o)||current(db,o))return
  const limit=deadline(db,o)
  if(limit)db.pickup.runs.push({order:o.id,arrival:o.arrived,limit,actions:[]})
}
export function progress(r){
  const schedule=last(r,'schedule'),due=schedule?.until||r.limit
  const transfer=last(r,'returning','resume','stock','loss')?.kind==='returning'
  const closed=last(r,'stock','loss'),paid=last(r,'paid')
  const ask=last(r,'ask','schedule','returning')
  const recent=last(r,'contact','schedule')
  const contact=recent?.kind==='contact'?recent:null
  return {due,schedule,transfer,closed,paid,ask:ask?.kind==='ask'?ask:undefined,contact,notified:last(r,'notice')?.due===due}
}
export function pendingPickup(db,o){
  if(o.status!=='refund')return
  const r=current(db,o)
  if(!r)return
  const s=progress(r)
  if(!s.paid&&s.closed)return {id:o.id,amount:s.closed.amount}
}
export function pickupRows(db,at=localMinute()){
  const index=new Map(db.orders.map(o=>[o.id,o]))
  return runs(db).map(r=>{
    const o=index.get(r.order),s=progress(r),active=live(o)&&o.arrived===r.arrival
    const late=active&&!s.transfer&&at>s.due
    const tab=s.closed&&!s.paid?'cash':!active?'history':s.transfer?'return':s.ask?'ask':late?'late':s.schedule?'moved':'ready'
    const status=({cash:'待退款',history:s.closed?'已退款':o.status==='done'?'已提货':'已结束',return:'退仓中',ask:'申请改约',late:s.contact?contactLabels[s.contact.result]:'待联系',moved:'已改约',ready:'待提货'})[tab]
    return {o,r,...s,active,late,tab,status}
  }).sort((a,b)=>a.due.localeCompare(b.due))
}
export function hasDuePickup(db,at=localMinute()){
  if(!db.pickup?.runs.length)return false
  return pickupRows(db,at).some(x=>x.late&&!x.notified)
}
export function remind(db,at=localMinute()){
  for(const x of pickupRows(db,at))if(x.late&&!x.notified)x.r.actions.push({kind:'notice',source:'system',at,due:x.due})
}
export function stopPickup(db,o,at=localMinute()){
  if(!live(o))return ''
  const r=current(db,o)
  if(!r)return ''
  const s=progress(r)
  if(s.transfer)return '退仓中，暂停提货'
  return at>s.due?'已超过最晚提货时间，请先联系并改约':''
}
export function guardPickup(db,a){
  if(!db.pickup)return
  if(a.k==='orders'&&a.id&&['save','delete'].includes(a.op))check(!runs(db).some(r=>r.order===a.id),'请保留已有提货跟进记录的原单')
  if(a.op==='move'&&['done','paid'].includes(a.to))for(const id of a.ids||[]){
    const msg=stopPickup(db,by(db.orders,id))
    check(!msg,msg)
  }
  if(['refund','service','returnItems'].includes(a.op)){
    const o=by(db.orders,a.id),r=o&&current(db,o)
    check(!r||!progress(r).transfer,'退仓中，请在超时未提货中完成或取消退仓')
  }
}
function batchInfo(db,o){
  const lots=[...lotsOf(o)].map(id=>by(db.lots,id))
  const missing=o.returns||hasShipments(o)?returnState(o).rows.some(r=>r.buckets.some(b=>b.available>0&&!b.lot)):o.lines.some(l=>!l.lot)
  return {unbound:missing||!lots.length||lots.some(l=>!l),unknown:lots.some(l=>!l?.expiry),end:lots.map(l=>l?.expiry).filter(Boolean).sort()[0]}
}
function validateTime(db,o,r,p,at,source){
  check(valid(p.until)&&p.until>at&&p.until>progress(r).due,'改约须晚于当前时间和原截止时间')
  const g=by(db.campaigns,o.campaign)
  check(!g||p.until>=g.pickup,'不能早于本团开始提货时间')
  const msg=problem(db,o,p.until.slice(0,10))
  check(!msg,msg)
  const info=batchInfo(db,o)
  check(!info.unbound,'缺少关联库存批次，不能改约')
  check(!info.unknown||source==='customer'||p.verified===true,'批次未填到期日，请先人工核实并登记依据')
}
export function pickupView(db,o,role,at=localMinute()){
  if(!db.pickup||!['unpaid','paid','packed','done','refund'].includes(o.status))return {}
  const r=current(db,o)
  if(!r){
    const due=['unpaid','paid','packed'].includes(o.status)&&deadline(db,o)
    return due?{pickupText:'预计最晚提货 '+timeText(due)}:{}
  }
  const s=progress(r),active=live(o),late=!!active&&!s.transfer&&at>s.due
  const data={cash:s.closed&&!s.paid?s.closed.amount:0,until:s.due,dueDay:s.due.slice(0,10),late,transfer:s.transfer,ask:s.ask?.until||'',moved:!!s.schedule}
  const text=s.closed?(s.paid?'已登记退款':'已取消交付，待商家退款'):!active?'':s.transfer?'退仓中，暂停提货':late?'提货已超时，原截止时间 '+timeText(s.due)+'，请联系门店':(s.schedule?'已改约 · 最晚提货':'最晚提货')+' '+timeText(s.due)
  if(!text)return {}
  if(active&&!s.transfer){
    const b=batchInfo(db,o)
    data.canAsk=!!late&&!b.unbound&&!problem(db,o)
    if(role==='store'){
      data.unknown=b.unknown;data.unbound=b.unbound;data.end=b.end||''
      data.contacts=r.actions.filter(e=>e.kind==='contact'&&e.source==='store').map(e=>({at:e.at,note:e.note,result:contactLabels[e.result]}))
      data.result=contactLabels[s.contact?.result]||'待联系'
    }
  }
  return {pickup:data,pickupText:text+(data.ask?' · 申请改至 '+timeText(data.ask)+'，待确认':''),...(late||s.transfer?{blocked:true}:{})}
}
export function pickupAction(db,p,source='admin',at=localMinute()){
  const {action}=p
  if(action==='rules'){
    check(source==='admin','只能在后台设置规则')
    const rules=rulesFor(db,p.rules)
    db.pickup={rules,runs:runs(db)}
    for(const o of db.orders)registerArrival(db,o)
    remind(db,at)
    return
  }
  const o=by(db.orders,p.id),r=o&&current(db,o)
  check(r,'该订单没有生效中的提货期限')
  const s=progress(r)
  const append=(kind,props={})=>r.actions.push({kind,at,source,...props})
  if(action==='paid'){
    check(source==='admin'&&o.status==='refund'&&s.closed&&!s.paid&&s.closed.amount===p.amount,'退款记录已变化，请刷新')
    append('paid',{amount:p.amount,note:word(p.note)})
    return
  }
  check(live(o)&&at>s.due&&!s.closed,'请刷新后选择已超时且尚未提货的订单')
  if(action==='resume'){
    check(source==='admin'&&s.transfer,'没有可取消的退仓')
    append('resume',{note:word(p.note)})
    return
  }
  check(!s.transfer||action==='resolve','订单正在退仓')
  if(action==='resolve'){
    check(source==='admin'&&['stock','loss'].includes(p.mode)&&Number.isSafeInteger(p.amount)&&p.amount>0,'请核对退仓、报损和退款金额')
    append(p.mode,{amount:p.amount,note:word(p.note),materials:!!p.materials})
    return
  }
  if(action==='ask'||action==='schedule'){
    check(action==='ask'?source==='customer':source==='admin'||source==='store','不能自行确认改约')
    validateTime(db,o,r,p,at,source)
    if(action==='ask'){
      check(s.ask?.until!==p.until,'已经提交本次申请')
      append(action,{until:p.until})
    }else append(action,{until:p.until,note:word(p.note),verified:p.verified===true})
    return
  }
  check(['admin','store'].includes(source),'无门店权限')
  if(action==='contact'){
    check(typeof p.result==='string'&&Object.hasOwn(contactLabels,p.result),'请核对联系结果')
    append(action,{result:p.result,note:word(p.note)})
  }else if(action==='returning')append(action,{note:word(p.note)})
  else throw Error('未知提货操作')
}

// 逐条重放状态，拒绝跨订单、重复通知、未退款却记已付款等损坏的备份。
export function readPickup(raw,db){
  if(raw===undefined)return
  check(Array.isArray(raw?.runs),'缺少提货跟进记录')
  const rules=rulesFor(db,raw.rules),seen=new Set(),settled=new Set()
  const list=raw.runs.map(v=>{
    const {order,arrival,limit}=v,o=by(db.orders,order),key=order+'/'+arrival
    check(o&&typeof arrival==='string'&&Number.isFinite(Date.parse(arrival))&&new Date(arrival).toISOString()===arrival&&valid(limit)&&Array.isArray(v.actions)&&!seen.has(key)&&!settled.has(order),'提货期限或关联订单无效')
    seen.add(key)
    const r={order,arrival,limit,actions:[]}
    for(const a of v.actions){
      const {kind,at,source}=a,s=progress(r)
      check(valid(at)&&Object.hasOwn(actionLabels,kind)&&Object.hasOwn(sources,source),'提货处理时间或类型有误')
      const event={kind,at,source}
      if(kind==='notice'){
        check(source==='system'&&!s.notified&&a.due===s.due&&at>s.due&&!s.transfer&&!s.closed,'超时提醒重复或日期有误')
        event.due=a.due
      }else{
        check(at>s.due&&(kind==='ask'?source==='customer':source==='store'&&['schedule','contact','returning'].includes(kind)||source==='admin'),'提货处理来源或期限有误')
        if(kind!=='ask')event.note=word(a.note)
        check(!s.paid&&(!s.closed||kind==='paid')&&(!s.transfer||['resume','stock','loss'].includes(kind)),'退仓或退款状态不一致')
        if(kind==='schedule'||kind==='ask'){
          check(valid(a.until)&&a.until>s.due&&a.until>at,'改约日期无效')
          event.until=a.until
          if(kind==='schedule')event.verified=a.verified===true
        }
        if(kind==='contact'){check(Object.hasOwn(contactLabels,a.result),'联系类型无效');event.result=a.result}
        if(kind==='resume')check(s.transfer,'无退仓记录')
        if(kind==='loss'||kind==='stock'){
          check(o.status==='refund'&&Number.isSafeInteger(a.amount)&&a.amount>0&&a.amount<=o.returned&&typeof a.materials==='boolean','退款金额或处置结果错误')
          if(!o.returns)check(o.lost===(kind==='loss'),'商品回库与报损状态不符')
          event.amount=a.amount;event.materials=a.materials;settled.add(order)
        }
        if(kind==='paid'){check(s.closed&&s.closed.amount===a.amount,'实际退款金额不一致');event.amount=a.amount}
      }
      r.actions.push(event)
    }
    if(progress(r).transfer)check(live(o)&&arrival===o.arrived,'退仓订单状态有误')
    return r
  })
  db.pickup={rules,runs:list}
  for(const o of db.orders)if(live(o)&&deadline(db,o))check(current(db,o),'缺少到店订单提货期限')
}
