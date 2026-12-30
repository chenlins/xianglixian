import {cashOf,payName,poNo,settlementNo,purchaseStats} from './purchases.js'
import {pendingRefund} from './campaigns.js'
import {storeLedger,billNo} from './storefees.js'
import {charges,motorCash,vehicleParts} from './motor.js'
import {tripNo,tripTotal} from './delivery.js'

// 业务键只记录累计实收付差额。成本和库存仍以业务单据为准，账户变动不反向生成支出。
export const financeDay=(t=Date.now())=>new Date(t+28800000).toISOString().slice(0,10)
export const fundTypes=['现金','微信','支付宝','银行卡','其他']
import {sharesOf,owedBy} from './liability.js'
export const fundLabels={claim:'货损赔偿',wage:'司机结算',vehicle:'车辆费用',transit:'未履约收退',sale:'订单收款',refund:'顾客退款',purchase:'采购收付',batch:'供应商批量结算',store:'门店结算',expense:'日常支出',trip:'车次支出',transfer:'内部转账',capital:'投入或取出'}
export const fundRoutes={sale:'订单收款',refund:'顾客退款',expense:'日常支出',trip:'车次费用',微信:'微信',支付宝:'支付宝',现金:'现金',银行转账:'银行转账',其他:'其他方式'}
const preset={sale:2,refund:2,expense:1,trip:1,微信:2,支付宝:3,现金:1,银行转账:4,其他:5}
const check=(v,msg)=>{if(!v)throw Error(msg)}
const word=(s,max=120,req=false)=>{
  check(typeof s==='string'&&s.trim().length<=max&&(!req||s.trim()),'请核对账户名、说明或凭证号长度')
  return s.trim()
}
const valid=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
const safe=n=>Number.isSafeInteger(n)&&Math.abs(n)<=1e13
const sum=(xs,fn=x=>x.amount)=>xs.reduce((s,x)=>s+fn(x),0)
const orderNo=o=>'XL'+o.date.replaceAll('-','').slice(2)+String(o.id).padStart(4,'0')
const recognized=key=>/^(sale|refund|purchase|batch|store|expense|trip|wage|vehicle|claim):[1-9]\d*$/.test(key)
export function streamOpening(db,total,emit){sources(db,total,emit)}
function sources(db,total,emit){
  const facts=new Map()
  const add=(kind,id,amount,title,date,method='',ref='',supplier=0)=>{
    if(!amount)return
    const key=kind+':'+id
    check(safe(amount)&&!facts.has(key),'实收付来源重复或金额异常')
    if(emit){
      emit({key,amount,title,date})
      if(kind!=='sale'||!familyIds.has(id))return
    }
    facts.set(key,{key,amount,title,date,method,ref,supplier})
  }
  const familyIds=emit?new Set((db.family?.bills||[]).map(b=>b.id)):null
  const prepaid=new Map()
  for(const b of db.family?.bills||[])if(b.status==='paid'){
    const title='定期订购 #'+b.sub+' · 收款单 #'+b.id
    add('sale',b.id,b.amount,title,b.paid)
    prepaid.set(b.id,{refund:b.back,title,date:b.paid})
  }
  for(const o of db.orders){
    if(!['paid','packed','done','refund'].includes(o.status))continue
    const no=orderNo(o)
    if(o.family){
      const bucket=prepaid.get(o.family.bill)
      check(bucket,'订购收款单缺失')
      bucket.refund+=o.returned-(pendingRefund(db,o)?.amount||0)
      continue
    }
    add('sale',o.id,total(o).gross,no,o.date)
    add('refund',o.id,-o.returned+(pendingRefund(db,o)?.amount||0),no,o.date)
  }
  for(const [id,v] of prepaid){
    check(v.refund<=facts.get('sale:'+id).amount,'订购退款超过原收款')
    add('refund',id,-v.refund,v.title,v.date)
  }
  for(const o of db.purchases||[])for(const p of o.payments){
    if(!p.batch&&p.kind!=='claim')add('purchase',p.id,-cashOf(p),poNo(o)+' · '+payName(p),p.date,p.method,p.ref,o.supplier)
  }
  for(const b of db.settlements||[])add('batch',b.id,-b.cash,settlementNo(b),b.date,b.method,b.ref)
  for(const b of db.storeBills||[])add('store',b.id,-b.cash,billNo(b),b.date,b.method,b.ref)
  const linked=new Set()
  const parts=db.motor&&vehicleParts(db.motor)
  for(const x of db.motor?.months||[])if(x.expense)linked.add(x.expense)
  for(const x of db.motor?.outlays||[]){
    if(x.expense)linked.add(x.expense)
    add('vehicle',x.id,-x.amount,db.motor.vehicles.find(v=>v.id===x.vehicle).name+' · '+x.kind,x.date,'',x.ref)
  }
  for(const x of db.losses||[])for(const p of x.payments)if(p.mode==='cash')add('claim',p.id,p.amount,'货损赔偿 HD'+x.id,p.date,'',p.ref)
  for(const b of db.motor?.bills||[])add('wage',b.id,-b.amount,'司机结算 · '+db.motor.drivers.find(d=>d.id===b.driver).name,b.date,'',b.ref)
  for(const t of db.trips||[])if(t.sent){
    for(const e of t.expenses)linked.add(e.id)
    add('trip',t.id,-motorCash(db,t,parts),tripNo(t)+' · '+t.vehicle,t.sent.slice(0,10))
  }
  for(const e of db.expenses)if(!linked.has(e.id))add('expense',e.id,-e.amount,e.category+' #'+e.id,e.date,'',e.note||'')
  return facts
}
const baseline=map=>({version:1,base:[...map.values()].map(({key,amount,title,date})=>({key,amount,title,date})),events:[]})
export const exportFunds=(db,total)=>db.funds||baseline(sources(db,total))
function freshState(){
  return {accounts:fundTypes.map((type,i)=>({id:i+1,name:type,type,opening:0,stamp:0})),defaults:{...preset},rows:[],checks:[],base:[],totals:new Map(),nonces:new Set(),last:0}
}
export function balanceAt(state,id,date){
  const account=state.accounts.find(x=>x.id===id)
  check(account&&valid(date),'账户或日期无效')
  if(state.balance)return state.balance(id,date)
  let balance=account.opening,stamp=account.stamp,plus=0,minus=0,count=0
  for(const row of state.rows){
    if(row.date>date||row.account!==id&&row.other!==id)continue
    const n=row.account===id?row.amount:-row.amount
    balance+=n
    stamp=Math.max(stamp,row.id,row.stamp||0)
    if(row.date===date){count+=row.copies||1;if(n>0)plus+=n;else minus-=n}
  }
  for(const m of state.moved||[])if(m.date<=date&&m.from===id)stamp=Math.max(stamp,m.stamp)
  check(Number.isSafeInteger(balance),'账户金额超出范围')
  return {balance,stamp,plus,minus,count}
}
const account=(s,id)=>{
  const x=s.accounts.find(a=>a.id===id)
  check(x,'资金账户不存在')
  return x
}
export function applyEvent(s,e){
  const {id,kind,at,date}=e
  check(id===s.last+1&&valid(at)&&at<=financeDay(),'资金事件编号或日期错误')
  const base={id,kind,at}
  s.last=id
  if(kind==='account'){
    check(e.account===undefined||Number.isSafeInteger(e.account)&&e.account>=0,'账户编号错误')
    const {type,opening}=e,name=word(e.name,30,true)
    check(fundTypes.includes(type)&&safe(opening)&&opening>=0,'请核对账户类型与期初余额')
    const a=e.account?account(s,e.account):null
    check(!s.accounts.some(x=>x!==a&&x.name===name),'账户名称重复')
    check(!a||a.type===type,'已有账户不能更改类型')
    if(!a)s.accounts.push({id:s.accounts.length+1,name,type,opening,stamp:id})
    else{
      check(a.name!==name||a.opening!==opening,'账户没有变化')
      if(a.opening!==opening)a.stamp=id
      Object.assign(a,{name,opening})
    }
    return {...base,account:a?.id||0,name,type,opening}
  }
  if(kind==='routes'){
    const defaults={}
    for(const key of Object.keys(preset)){
      const a=account(s,e.defaults?.[key])
      check(!fundTypes.includes(key)&&key!=='银行转账'||a.type===(key==='银行转账'?'银行卡':key),'支付方式与账户类型不匹配')
      defaults[key]=a.id
    }
    s.defaults=defaults
    return {...base,defaults}
  }
  const a=account(s,e.account)
  if(kind==='assign'){
    const row=s.rows.find(x=>x.id===e.row)
    check(row&&row.key&&row.account!==a.id,'请选择其他账户，内部转账和投入取出不能改归属')
    const note=word(e.note,120,true)
    const channel=row.method==='银行转账'?'银行卡':row.method
    check(!channel||channel===a.type,'原凭证已有支付方式，请选择同类型账户')
    // 费用更正属于同一张单据，重分配时连同冲销和调价一起移动。
    const linked=/^(expense|trip):/.test(row.key)?s.rows.filter(x=>x.key===row.key):[row]
    s.moved??=[]
    for(const item of linked){
      s.moved.push({from:item.account,to:a.id,stamp:id,date:item.date,row:item.id,note,at})
      item.account=a.id;item.stamp=id
    }
    return {...base,account:a.id,row:row.id,note}
  }
  check(valid(date),'资金日期无效')
  const common={...base,account:a.id,date}
  if(kind==='check'){
    const {balance,stamp}=balanceAt(s,a.id,date)
    check(date<=at&&safe(e.actual)&&e.actual>=0&&balance===e.expected&&stamp===e.stamp,'账面余额已更新或实点金额无效，请刷新核对')
    const note=word(e.note,160,e.actual!==balance)
    const row={...common,expected:balance,actual:e.actual,note,stamp}
    s.checks.push(row)
    return row
  }
  const {amount,key}=e
  check(safe(amount)&&amount!==0,'请核对流水金额')
  let row
  if(kind==='transit'){
    // 已付款却无法履约的订单。只改变微信账户余额，不增加销售收入或商品出库。
    const {ref,order,parent}=e
    check(a.type==='微信'&&date<=at&&Number.isSafeInteger(order)&&order>0&&/^[PR][0-9a-f]{28}$/.test(ref)&&!s.nonces.has(ref),'微信冲退凭证无效或重复')
    if(amount>0)check(!parent&&ref[0]==='P','微信待退款来源不符')
    else{
      const original=s.rows.find(x=>x.kind==='transit'&&x.ref===parent&&x.order===order&&x.account===a.id)
      check(ref[0]==='R'&&original?.amount===-amount&&!s.rows.some(x=>x.kind==='transit'&&x.parent===parent),'微信冲退未匹配')
    }
    s.nonces.add(ref)
    row={...common,amount,ref,order,parent,title:word(e.title,180,true),method:'微信'}
  }else if(kind==='transfer'||kind==='capital'){
    const nonce=word(e.nonce,80,true),note=word(e.note,160,kind==='capital')
    check(date<=at&&!s.nonces.has(nonce),'日期不能晚于今天，或该笔已登记')
    s.nonces.add(nonce)
    row={...common,nonce,amount,note}
    if(kind==='transfer'){
      const other=account(s,e.other)
      check(a.id!==other.id&&amount<0,'转出和转入账户必须不同，转账金额须大于零')
      row.other=other.id
    }
    if(amount<0)check(balanceAt(s,a.id,date).balance>=-amount,'该日转出账户可用余额不足')
  }else{
    check(kind==='auto'&&typeof key==='string'&&recognized(key),'账户流水来源错误')
    const prior=s.totals.get(key)||0
    check(e.prior===prior&&safe(prior+amount),'流水重复或关联金额不符')
    const tag=key.split(':')[0],next=prior+amount
    const channel=e.method==='银行转账'?'银行卡':e.method
    check(!channel||channel===a.type,'原凭证与账户类型不符')
    check(tag==='claim'?!prior&&amount>0:tag==='sale'?amount>0:tag==='refund'?amount<0:tag==='purchase'?!prior:['batch','store','vehicle','wage'].includes(tag)?!prior&&amount<0:next<=0,'流水方向有误')
    check(tag==='expense'||date<=at,'收付日期超出范围')
    s.totals.set(key,next)
    row={...common,amount,key,prior,title:word(e.title,180,true),ref:word(e.ref,200),method:word(e.method,30)}
  }
  s.rows.push({...row})
  return row
}
export function fundState(raw,clean){
  const s=freshState()
  if(!raw)return s
  check(raw.version===1&&Array.isArray(raw.base)&&Array.isArray(raw.events),'资金记录格式不正确')
  for(const x of raw.base){
    const {key,amount,date}=x
    check(typeof key==='string'&&recognized(key)&&!s.totals.has(key)&&safe(amount)&&amount&&valid(date),'期初来源无效或重复')
    const title=word(x.title,180,true)
    s.base.push({key,amount,date,title})
    s.totals.set(key,amount)
  }
  for(const e of raw.events){const entry=applyEvent(s,e);if(clean)clean.push(entry)}
  return s
}
function audit(s,map){
  for(const [key,n] of s.totals)check(n===(map.get(key)?.amount||0),'流水与原业务金额不符 '+key)
  for(const [key,v] of map)check(s.totals.get(key)===v.amount,'缺失资金流水 '+key)
}
export function readFunds(raw,db,total){
  if(raw===undefined)return
  check(raw&&raw.version===1,'缺少资金记录')
  const events=[],s=fundState(raw,events)
  audit(s,sources(db,total))
  db.funds={version:1,base:s.base,events}
}
const business=a=>a.op==='lossBatch'||a.op==='loss'||a.op==='relay'||a.op==='motor'||a.op==='family'||a.op==='move'&&a.to==='paid'||['save','delete'].includes(a.op)&&['expenses','orders'].includes(a.k)||['weigh','settleWeight','unweigh','purchase','refund','service','returnItems','storePay','campaign','pickupManage','trip'].includes(a.op)
// Only the server can attach a projection (a WeakMap entry on the book).
// A family bill includes all sibling periods, even across different dates.
export function projectedFacts(b,total,scope){
  if(!scope||scope==='linked')return sources(b,total)
  const x={orders:[],expenses:[]}
  if(scope==='purchase')Object.assign(x,{purchases:b.purchases,settlements:b.settlements})
  else if(scope==='store')x.storeBills=b.storeBills
  else if(scope==='driver')Object.assign(x,{motor:b.motor,trips:b.trips,losses:b.losses})
  else if(scope==='expenses')x.expenses=b.expenses
  else Object.assign(x,{orders:b.orders,campaigns:b.campaigns,pickup:b.pickup,family:b.family})
  return sources(x,total)
}
export function fundChange(db,a,total,apply,scope){
  const facts=b=>projectedFacts(b,total,scope)
  const manual=a.op==='funds'
  if(!manual&&!business(a))return apply(db,a)
  if(manual&&scope?.journal){
    check(['account','routes','transfer','capital','check','assign'].includes(a.action),'不支持手工填报业务流水')
    db.funds={...db.funds,events:[scope.journal(a)]}
    return
  }
  const initial=facts(db),at=financeDay()
  const f=db.funds||baseline(initial)
  const s=fundState(f)
  // Manual postings validate the complete ordered journal. They cannot
  // mutate a business source or introduce an automatic posting.
  if(!manual||scope!=='journal')audit(s,initial)
  const additions=[]
  const record=e=>{additions.push(applyEvent(s,{...e,id:s.last+1,at}))}
  if(manual){
    check(['account','routes','transfer','capital','check','assign'].includes(a.action),'不支持手工填报业务流水')
    record({...a,kind:a.action})
    db.funds={...f,events:[...f.events,...additions]}
    return
  }
  const work=structuredClone(db)
  apply(work,a)
  const current=facts(work)
  for(const key of new Set([...initial.keys(),...current.keys()])){
    const was=initial.get(key),now=current.get(key),v=now||was
    const tag=key.split(':')[0],amount=(now?.amount||0)-(was?.amount||0)
    const past=s.rows.findLast(x=>x.key===key)
    const redated=tag==='expense'&&past&&now&&was&&was.date!==now.date
    if(!amount&&!redated)continue
    const choice=a.fundAccount||((tag==='purchase'&&a.action==='create')?a.funding?.find(p=>p.supplier===v.supplier)?.fundAccount:0)
    const fixed=['expense','trip'].includes(tag)&&past&&was
    const id=fixed?past.account:choice||s.defaults[v.method||(['vehicle','wage'].includes(tag)?'trip':tag)]
    const expected=v.method==='银行转账'?'银行卡':v.method
    check(!expected||expected===account(s,id).type,'资金账户与付款方式不一致')
    const docDate=['expense','purchase','batch','store','wage','vehicle'].includes(tag)
    const date=docDate?v.date:at
    const post=(value,day)=>record({kind:'auto',key,prior:s.totals.get(key)||0,amount:value,date:day,account:id,title:v.title,method:v.method,ref:v.ref})
    if(redated){
      post(-was.amount,was.date)
      post(now.amount,now.date)
    }else post(amount,tag==='expense'&&was&&!past?at:date)
  }
  audit(s,current)
  if(additions.length)work.funds={...f,events:[...f.events,...additions]}
  Object.assign(db,work)
}
export function recordTransit(db,total,t,date){
  const f=exportFunds(db,total),s=fundState(f)
  const event=applyEvent(s,{kind:'transit',id:s.last+1,account:t.account,date,at:financeDay(),
    ref:t.number,parent:t.parent,order:t.oid,amount:t.kind==='pay'?t.amount:-t.amount,
    title:t.label+(t.kind==='pay'?' · 未履约暂收':' · 原路冲退')})
  db.funds={...f,events:[...f.events,event]}
}
export function reconcileDay(s,id,day){
  const book=balanceAt(s,id,day)
  const last=s.checks.findLast(x=>x.account===id&&x.date===day)
  const diff=last?last.actual-book.balance:null
  const status=!last?'未对账':last.stamp!==book.stamp||last.expected!==book.balance?'需复核':diff?'有差异':'已相符'
  return {...book,account:id,date:day,last,diff,status}
}
export function fundAlerts(s,day=financeDay()){
  const dates=new Map()
  const add=(id,date)=>{if(date<=day)dates.set(id+'/'+date,[id,date])}
  for(const x of s.checks)add(x.account,x.date)
  for(const r of s.rows){add(r.account,r.date);if(r.other)add(r.other,r.date)}
  return [...dates.values()].map(([id,d])=>reconcileDay(s,id,d)).filter(v=>v.status!=='已相符').sort((a,b)=>a.date.localeCompare(b.date))
}
export function cashSummary(s,from,to,id=0){
  let opening=0,income=0,outgo=0,incoming=0,outgoing=0,capital=0
  for(const a of s.accounts)if(!id||a.id===id)opening+=a.opening
  const rows=[]
  for(const x of s.rows){
    if(x.date>to||id&&x.account!==id&&x.other!==id)continue
    const amt=x.other&&id===x.other?-x.amount:x.amount
    if(x.date<from){
      if(!x.other||id)opening+=amt
      continue
    }
    rows.push({...x,value:amt,category:x.key?x.key.split(':')[0]:x.kind})
    if(x.other){
      if(!id||amt>0)incoming+=Math.abs(amt)
      if(!id||amt<0)outgoing+=Math.abs(amt)
    }else if(x.kind==='capital')capital+=amt
    else if(x.kind==='transit'){if(amt>0)income+=amt;else outgo-=amt}
    else if(x.key.startsWith('claim:')||x.key.startsWith('sale:')||x.key.startsWith('purchase:')&&amt>0)income+=amt
    else outgo-=amt
  }
  const net=income-outgo,closing=opening+net+incoming-outgoing+capital
  return {opening,income,outgo,net,capital,incoming,outgoing,closing,rows:rows.sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id)}
}
export function openItems(db,total){
  const receivable=[],payable=[],credit=[]
  for(const x of db.losses||[])for(const {party} of sharesOf(x)){
    const due=owedBy(x,party)
    const supplier=party==='supplier'&&db.orders.find(o=>o.id===x.order)?.lines[x.line].supplier
    if(due)receivable.push({kind:'货损赔偿',name:'HD'+x.id+' · '+(party==='driver'?db.motor.drivers.find(d=>d.id===x.driver).name:({store:'门店',supplier:db.suppliers.find(s=>s.id===supplier)?.name||'供应商',carrier:'承运方',warehouse:'仓库'})[party]),date:x.events[0].at.slice(0,10),page:'losses',amount:due})
  }
  for(const x of charges(db))if(x.due)payable.push({kind:x.ready?'司机应付':'司机待核实',name:db.motor.drivers.find(v=>v.id===x.driver).name+' · '+x.title,date:x.date,page:'motor',amount:x.due})
  for(const b of db.family?.bills||[]){
    const s=db.family.subs.find(s=>s.id===b.sub)
    const slots=s.slots.filter(x=>x.bill===b.id&&!x.order)
    const v={name:'定期订购 #'+s.id+' · '+s.name,page:'family',date:slots[0]?.date||b.date}
    if(b.status==='unpaid'&&!s.paused&&slots.length)receivable.push({...v,kind:'订购待收',amount:b.amount})
    if(b.released>b.back)payable.push({...v,kind:'订购待退款',amount:b.released-b.back})
  }
  for(const o of db.orders){
    const name=orderNo(o)+' · '+o.customer
    if(['due','back'].includes(o.weigh?.state)){
      const due=o.weigh.delta>0
      ;(due?receivable:payable).push({kind:due?'称重待补款':'称重待退款',name,amount:Math.abs(o.weigh.delta),date:o.date,id:o.id,page:'weigh'})
    }
    if(o.status==='unpaid')receivable.push({kind:'顾客待收',name,amount:total(o).sum,date:o.date,id:o.id,page:'orders'})
    const r=pendingRefund(db,o)
    if(r)payable.push({kind:'待退顾客',name,amount:r.amount,date:o.date,id:o.id,page:db.pickup?.runs.some(x=>x.order===o.id&&x.actions.some(a=>['stock','loss'].includes(a.kind)))?'late':'groups'})
  }
  const events=db.funds?.events||[]
  const returned=new Set(events.filter(e=>e.kind==='transit'&&e.parent).map(e=>e.parent))
  for(const e of events)if(e.kind==='transit'&&e.amount>0&&!returned.has(e.ref))
    payable.push({kind:'微信待冲退',name:e.title,amount:e.amount,date:e.date,id:e.order,page:'orders'})
  const orders=purchaseStats(db)
  for(const o of orders){
    const name=poNo(o)+' · '+db.suppliers.find(x=>x.id===o.supplier)?.name
    const data={name,page:'purchase'}
    if(o.due<0)receivable.push({...data,kind:'供应商应退',amount:-o.due})
    if(o.reserved)credit.push({...data,kind:'预付待抵',amount:o.reserved})
    if(o.balance)credit.push({...data,kind:'供应商留款',amount:o.balance})
    if(o.due>0)payable.push({...data,kind:'采购应付',amount:o.due,date:o.schedule[0]?.date||'',late:o.schedule.some(x=>x.date<financeDay())})
  }
  for(const x of db.feeAccounts||storeLedger(db,total,0,undefined,true)){
    if(x.netDue)payable.push({kind:'门店应付',name:x.name,page:'payout',date:x.next||'',amount:x.netDue,late:x.late>x.credit})
    if(x.credit>x.due)credit.push({kind:'门店待扣回',name:x.name,page:'payout',amount:x.credit-x.due})
  }
  return {receivable,payable,credit,due:sum(payable),expected:sum(receivable),held:sum(credit)}
}
