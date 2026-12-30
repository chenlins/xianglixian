import {policy} from './partnership.js'
import {tripNo} from './delivery.js'
import {dueDate,termLabel,methods} from './purchases.js'
const check=(v,m)=>{if(!v)throw Error(m)}
const today=(d=Date.now())=>new Date(d+28800000).toISOString().slice(0,10)
const sum=(xs,f)=>xs.reduce((a,x)=>a+f(x),0)
const cents=n=>Number.isSafeInteger(n)&&n>=0
const text=(s='',length=160)=>{
  check(typeof s==='string'&&s.trim().length<=length,'请核对门店结算凭证和备注长度')
  return s.trim()
}
const number=o=>'XL'+o.date.replaceAll('-','').slice(2)+String(o.id).padStart(4,'0')
export const billNo=b=>'MD'+b.date.slice(2).replaceAll('-','')+'-'+String(b.id).padStart(4,'0')
const value=x=>x.commission+x.pickup
function snapshot(o,total,day){
  const t=total(o),commission=t.active?Math.round(t.net*o.rate/10000):0
  return {day,net:t.net,commission,pickup:t.fee-commission}
}
// 历史单没有独立的核销快照。用核销时间或原交付日建立期初数，不写回旧账本。
function trail(o,total){
  if(o.earning)return o.earning
  if(o.status!=='done')return []
  const d=o.picked?today(Date.parse(o.picked)):o.date
  return [{...snapshot(o,total,d>today()?today():d),legacy:true}]
}
export function syncEarnings(db,pairs,total){
  for(const [old,o] of pairs){
    if(!old)continue
    if(old.status==='done'&&o.status==='packed'){
      check(!(db.storeBills||[]).some(b=>b.lines.some(l=>l.id===o.id)),'该订单已有门店结算记录，不能撤销提货。请通过售后处理')
      delete o.earning
      continue
    }
    if(o.status==='done'&&old.status!=='done'){
      o.earning=[snapshot(o,total,today())]
    }else if(old.status==='done'){
      const history=trail(old,total),prev=history.at(-1),next=snapshot(o,total,today())
      if(next.net!==prev.net||next.commission!==prev.commission||next.pickup!==prev.pickup||o.status==='refund'){
        o.earning=[...history,next]
      }
    }
  }
}
export function restoreEarnings(o,raw,total){
  if(raw===undefined)return
  check(['done','refund'].includes(o.status)&&Array.isArray(raw)&&raw.length,'门店核销计费记录错误')
  let last=''
  o.earning=raw.map(({day,net,commission,pickup,legacy},i)=>{
    check(typeof day==='string'&&day>=last&&day<=today()&&cents(net)&&net<=2e12&&cents(commission)&&cents(pickup)&&commission===Math.round(net*o.rate/10000)&&(!o.piece?!pickup:true),'佣金或提货费记录有误')
    dueDate(day)
    last=day
    return {day,net,commission,pickup,...(!i&&legacy===true?{legacy:true}:{})}
  })
  const x=o.earning.at(-1),t=total(o)
  check(x.net===t.net&&value(x)===t.fee,'门店计费与订单不一致')
}
const priority=(a,b)=>a.due.localeCompare(b.due)||a.id-b.id
export function settlementLine(o,total,applied){
    const history=trail(o,total)
    if(!history.length)return null
    const x=history.at(-1),first=history[0],fee=value(x),paid=applied.get(o.id)||0
    const remaining=fee-paid,due=dueDate(first.day,o.storeTerm)
    const r={id:o.id,no:number(o),status:o.status,day:first.day,term:termLabel(o.storeTerm),due,rate:o.rate,piece:o.piece,
      net:x.net,commission:x.commission,pickup:x.pickup,fee,paid,remaining,history,legacy:!!first.legacy}
    return r
}
export function storeLedger(db,total,store=0,day=today(),summaryOnly=false,visit){
  const map=new Map(),to=new Date(Date.parse(day)+3*86400000).toISOString().slice(0,10)
  for(const s of db.stores)if(!store||store===s.id){
    const p=policy(db,s,day)
    map.set(s.id,{id:s.id,name:s.name,term:termLabel(p.term),rate:p.rate,piece:p.piece,rows:[],bills:[],
    estimate:0,commission:0,pickup:0,paid:0,due:0,credit:0,late:0,now:0,soon:0,later:0,offset:0})
  }
  const applied=new Map()
  for(const b of db.storeBills||[]){
    const account=map.get(b.store)
    if(!account)continue
    if(!summaryOnly)account.bills.push(b)
    account.paid+=b.cash
    account.offset+=b.credit
    for(const l of b.lines)applied.set(l.id,(applied.get(l.id)||0)+l.amount)
  }
  for(const o of db.orders){
    const a=map.get(o.store)
    if(!a)continue
    if(['paid','packed'].includes(o.status))a.estimate+=total(o).fee
    const r=settlementLine(o,total,applied)
    if(!r)continue
    const {due,remaining}=r,x=r.history.at(-1)
    if(visit)visit(a,r)
    if(!summaryOnly)a.rows.push(r)
    else if(remaining>0&&(!a.next||r.due<a.next))a.next=r.due
    a.commission+=x.commission;a.pickup+=x.pickup
    if(remaining>0){
      a.due+=remaining
      a[due<day?'late':due===day?'now':due<=to?'soon':'later']+=remaining
    }else a.credit-=remaining
  }
  for(const a of map.values()){
    a.rows.sort(priority)
    a.next=a.next||a.rows.find(r=>r.remaining>0)?.due||''
    a.netDue=Math.max(0,a.due-a.credit)
    a.urgent=Math.max(0,a.now+a.late-a.credit)
    check(a.commission+a.pickup-a.paid===a.due-a.credit,'门店费用和结算流水不一致')
  }
  return [...map.values()].sort((a,b)=>(a.next||'9999').localeCompare(b.next||'9999')||b.due-a.due)
}
export function planStore(account,items,amount){
  check(account&&Array.isArray(items)&&items.length,'请选择本店尚未结清的订单')
  const choices=new Map(),index=new Map(account.rows.map(x=>[x.id,x]))
  for(const {id,limit} of items){
    const r=index.get(id)
    check(r&&r.remaining>0&&!choices.has(id),'不可跨店、重复或结算未核销订单')
    check(cents(limit)&&limit>0&&limit<=r.remaining,'本次上限不能超过订单待结金额')
    choices.set(id,limit)
  }
  const cap=sum(items,x=>x.limit)
  check(cents(cap)&&cents(amount)&&amount>0&&amount<=cap,'结算总额应大于零且不超过勾选金额')
  const credit=Math.min(amount,account.credit),lines=[]
  let offset=credit,left=amount
  for(const r of account.rows.filter(r=>r.remaining<0).sort((a,b)=>a.history.at(-1).day.localeCompare(b.history.at(-1).day)||a.id-b.id)){
    if(!offset)break
    const n=Math.min(-r.remaining,offset)
    lines.push({id:r.id,rev:r.history.length,amount:-n})
    offset-=n
  }
  for(const r of account.rows){
    if(!left)break
    if(!choices.has(r.id))continue
    const n=Math.min(left,choices.get(r.id))
    lines.push({id:r.id,rev:r.history.length,amount:n})
    left-=n
  }
  return {credit,cash:amount-credit,lines}
}
export function settleStore(db,a,total,selected){
  const store=a.store,date=today()
  check(a.date===date&&Number.isSafeInteger(store)&&store>0,'请选择门店，跨日请刷新后重新结算')
  const account=selected||storeLedger(db,total,store)[0]
  check(account?.id===store,'门店结算范围已变化')
  const {credit,cash,lines}=planStore(account,a.items,a.amount)
  check(a.cash===cash&&a.credit===credit,'实付或应扣回已变化，请刷新重试')
  const method=cash?a.method:'售后抵扣',ref=cash?text(a.ref,60):'',note=text(a.note)
  check(!cash||methods.includes(method),'请选择门店付款方式')
  check(!ref||!(db.storeBills||[]).some(b=>b.method===method&&b.ref===ref),'该门店结算凭证已登记')
  const bill={id:db.seq+1,store,date,method,ref,note,credit,cash,lines}
  // 首次结算历史单时固定期初计费日，后续退款和跨日恢复仍可重放。
  const affected=new Set(lines.map(l=>l.id))
  const opening=db.orders.filter(o=>affected.has(o.id)&&!o.earning).map(o=>[o,trail(o,total)])
  for(const [o,history] of opening)o.earning=history
  db.storeBills=[bill,...(db.storeBills||[])]
  db.seq=bill.id
}
// 按结算时对应的核销或售后版本重放，已结金额不得超过当时应得。
export function readStoreBills(input,db,ids,total){
  if(input.storeBills===undefined)return
  check(Array.isArray(input.storeBills),'门店结算表缺失')
  const refs=new Set(),index=new Map(db.orders.map(o=>[o.id,o])),balances=new Map()
  let previous=0
  db.storeBills=[...input.storeBills].reverse().map(b=>{
    const {id,store,date,method,cash,credit}=b,ref=text(b.ref,60),note=text(b.note)
    check(Number.isSafeInteger(id)&&id>previous&&id<=db.seq&&!ids.has(id)&&date<=today(),'门店结算单编号或日期无效')
    previous=id;ids.add(id);dueDate(date)
    check(cents(cash)&&cents(credit)&&cash+credit>0&&(cash?methods.includes(method):method==='售后抵扣'&&!ref),'门店结算金额或方式错误')
    check(!ref||!refs.has(method+'/'+ref),'重复的门店付款凭证')
    if(ref)refs.add(method+'/'+ref)
    check(Array.isArray(b.lines)&&b.lines.length,'缺少门店结算分摊')
    const seen=new Set()
    const lines=b.lines.map(({id:order,rev,amount})=>{
      const o=index.get(order),prior=balances.get(order)||{rev:0,paid:0}
      check(o&&o.store===store&&order<id&&!seen.has(order),'结算关联的订单重复或门店错误')
      seen.add(order)
      const history=trail(o,total)
      check(Number.isInteger(rev)&&rev>=1&&rev>=prior.rev&&history[rev-1]?.day<=date&&(!history[rev]||history[rev].day>=date),'门店结算与核销、调整时间不符')
      const due=value(history[rev-1])-prior.paid
      check(Number.isSafeInteger(amount)&&amount&&Math.sign(amount)===Math.sign(due)&&Math.abs(amount)<=Math.abs(due),'结算或扣回超过当时可用金额')
      balances.set(order,{rev,paid:prior.paid+amount})
      return {id:order,rev,amount}
    })
    check(sum(lines,l=>l.amount)===cash&&sum(lines,l=>Math.max(0,-l.amount))===credit,'门店结算总额与订单分摊不一致')
    return {id,store,date,method,ref,note,credit,cash,lines}
  }).reverse()
  storeLedger(db,total)
}
// 只返回本店计费与对账字段。内部备注、凭证和客户资料不出后台。
export function storeStatement(db,total,id,selected){
  const a=selected||storeLedger(db,total,id)[0]
  check(a&&a.id===id,'门店不存在')
  const {name,term,rate,piece,commission,pickup,paid,due,credit,netDue,late,now,soon,urgent}=a
  const index=new Map(a.rows.map(r=>[r.id,r.no]))
  const labels=new Map((db.campaigns||[]).map(g=>[g.id,g.title]))
  const trips=new Map((db.trips||[]).flatMap(t=>(t.load||[]).filter(l=>l.store===id).map(l=>[l.id,tripNo(t)])))
  const titles=new Map(db.orders.filter(o=>o.store===id&&o.campaign).map(o=>[o.id,labels.get(o.campaign)]))
  const rows=a.rows.map(({id,no,day,due,net,commission,pickup,paid,remaining,rate,piece,history,legacy,term})=>({no,day,due,net,commission,pickup,paid,remaining,rate,piece,history,legacy,term,...(trips.has(id)?{tripNo:trips.get(id)}:{}),...(titles.has(id)?{groupTitle:titles.get(id)}:{})}))
  const bills=a.bills.map(b=>({no:billNo(b),date:b.date,cash:b.cash,credit:b.credit,method:b.method,
    lines:b.lines.map(l=>({no:index.get(l.id),amount:l.amount}))}))
  return {name,term,rate,piece,commission,pickup,paid,due,credit,netDue,late,now,soon,urgent,rows,bills}
}
