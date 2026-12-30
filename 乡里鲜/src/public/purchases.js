import {goodsFree,warehouseOf} from './bins.js'
import {receive,plus,product,balanceRows,lineValue,syncSales} from './stock.js'
import {countable,capacity,stockQty,saleQty} from './packs.js'
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
const date=d=>{
  check(typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d,'采购日期无效')
  return d
}
const word=(s='',max=160,required=false)=>{
  check(typeof s==='string'&&s.trim().length<=max&&(!required||s.trim()),'请填写有效的文字说明，最多 '+max+' 字')
  return s.trim()
}
const price=n=>{
  check(Number.isSafeInteger(n)&&n>0&&n<=1e6,'进价应在 0.01 到 10000 元之间')
  return n
}
const amount=(n,p,zero=false)=>{
  check(Number.isFinite(n)&&n>=(zero?0:.001)&&n<=99999&&Math.round(n*1000)/1000===n,'请检查数量，最多三位小数')
  check(!countable(p.unit)||Number.isInteger(n),p.name+' 按'+p.unit+'采购，数量请填整数')
  return n
}
const rows=a=>{
  check(Array.isArray(a)&&a.length>0&&a.length<=100,'请选择 1 至 100 条采购明细')
  return a
}
const lookup=(xs,id)=>xs.find(x=>x.id===id)
const poNo=o=>'CG'+o.created.replaceAll('-','').slice(2)+'-'+String(o.id).padStart(4,'0')
const methods=['微信','银行转账','现金','支付宝','其他']
const sum=(a,f)=>a.reduce((s,x)=>s+f(x),0)
function termOf(term={cycle:'cash',day:0}){
  const {cycle,day}=term||{}
  const valid=cycle==='cash'?day===0:['week','month','next'].includes(cycle)&&day>=1&&day<=(cycle==='week'?7:31)
  check(Number.isInteger(day)&&valid,'供应商结算周期或结算日无效')
  return {cycle,day}
}
function termLabel(term){
  const {cycle,day}=termOf(term)
  if(cycle==='cash')return '现结'
  if(cycle==='week')return '周结 · 周'+'一二三四五六日'[day-1]
  return '月结 · '+(cycle==='next'?'次月':'每月')+(day===31?'末':day+' 日')
}
// 验收日当天到期也算本期。31 日表示当月最后一天，所有计算用自然日。
function dueDate(received,term){
  const {cycle,day}=termOf(term)
  const d=new Date(date(received))
  if(cycle==='cash')return received
  if(cycle==='week'){
    d.setUTCDate(d.getUTCDate()+(day-d.getUTCDay()+7)%7)
    return d.toISOString().slice(0,10)
  }
  const month=offset=>{
    const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+offset+1,0))
    last.setUTCDate(Math.min(day,last.getUTCDate()))
    return last.toISOString().slice(0,10)
  }
  return cycle==='next'||received>month(0)?month(1):month(0)
}
const byDue=(a,b)=>a.date.localeCompare(b.date)||a.receipt-b.receipt
function reminders(orders,day=today()){
  const end=new Date(Date.parse(day)+3*86400000).toISOString().slice(0,10)
  const r={late:0,now:0,soon:0,later:0,count:0,next:''}
  for(const o of orders){
    if(o.schedule[0]?.date<=end)r.count++
    for(const slot of o.schedule){
      if(!r.next||slot.date<r.next)r.next=slot.date
      r[slot.date<day?'late':slot.date===day?'now':slot.date<=end?'soon':'later']+=slot.amount
    }
  }
  return r
}
// 仅跟踪未结部分。退供先冲原验收批次，剩余差额与正常付款均先冲最早到期的货款。
function applyDebt(schedule,e,delta,o,lotReceipt){
  if(!delta)return
  if(delta>0){
    check(e.receipt,'结算产生了额外应付，请核对验收记录')
    schedule.push({receipt:e.receipt,received:e.date,date:dueDate(e.date,o.term),amount:delta})
    schedule.sort(byDue)
    return
  }
  const source=e.lot&&lotReceipt.get(e.lot)
  const items=source?schedule.filter(x=>x.receipt===source).concat(schedule.filter(x=>x.receipt!==source)):schedule
  for(const item of items){
    const used=Math.min(item.amount,-delta)
    item.amount-=used;delta+=used
    if(!delta)break
  }
  check(!delta,'未结货款与采购流水不一致')
}
const settlementNo=b=>'JS'+b.date.slice(2).replaceAll('-','')+'-'+String(b.id).padStart(4,'0')
// 先按每张单的上限取出可结的验收批次，再跨单按到期日分配，最终合并为每单金额。
function batchPlan(orders,supplier,items,amount,auto=true){
  const choices=new Map(),queue=[]
  const vendor=orders.filter(o=>o.supplier===supplier)
  const index=new Map(vendor.map(o=>[o.id,o]))
  check(Array.isArray(items)&&items.length>0,'请勾选有待付金额的采购单')
  for(const {id,limit} of items){
    const o=index.get(id)
    check(o&&o.due>0&&!choices.has(id),'请选择同一家供应商的待付采购单，不能重复')
    check(Number.isSafeInteger(limit)&&limit>0&&limit<=o.due,'单据结算上限应为正数且不超过本单待付')
    choices.set(id,limit)
    let left=limit
    for(const slot of o.schedule){
      if(!left)break
      const part=Math.min(slot.amount,left)
      queue.push({...slot,id,amount:part})
      left-=part
    }
    check(!left,'待付明细发生变化，请刷新')
  }
  const total=sum(items,x=>x.limit),balance=sum(vendor,o=>o.balance)
  check(Number.isSafeInteger(total)&&Number.isSafeInteger(balance)&&Number.isSafeInteger(amount)&&amount>0&&amount<=total,'本次结算金额应大于零且不超过所选金额')
  check(typeof auto==='boolean','抵扣选项无效')
  const credit=auto?Math.min(amount,balance):0
  const allocations=new Map()
  let left=amount,available=credit
  for(const slot of queue.sort(byDue)){
    if(!left)break
    const part=Math.min(left,slot.amount),used=Math.min(part,available)
    if(!allocations.has(slot.id))allocations.set(slot.id,{id:slot.id,credit:0,cash:0})
    const row=allocations.get(slot.id)
    row.credit+=used;row.cash+=part-used
    left-=part;available-=used
  }
  return {total,amount,balance,credit,cash:amount-credit,lines:[...allocations.values()]}
}
// 货损抵扣只结清验收后的货款。使用原采购账期队列，不动供应商预付余额。
export function offsetClaim(db,supplier,loss,p){
  const orders=purchaseStats(db),items=orders.filter(o=>o.supplier===supplier&&o.due>0).map(o=>({id:o.id,limit:o.due}))
  check(supplier&&sum(items,x=>x.limit)>=p.amount,'该供应商已验收待付货款不足，请减少抵扣金额')
  const plan=batchPlan(orders,supplier,items,p.amount,false)
  p.supplier=supplier
  p.lines=plan.lines.map(({id,cash})=>{
    const payment=++db.seq
    lookup(db.purchases,id).payments.push({id:payment,kind:'claim',claim:p.id,amount:cash,ref:p.ref,method:'货损抵扣',date:p.date,note:'配送货损 HD'+loss})
    return {po:id,payment,amount:cash}
  })
  purchaseStats(db)
}
function batchPay(db,a){
  const date=today(),supplier=a.supplier
  check(a.date===date,'批量结算按今天登记，请刷新后重新核对')
  const {credit,cash,lines}=batchPlan(purchaseStats(db),supplier,a.items,a.amount,a.auto)
  check(credit===a.credit&&cash===a.cash,'余额或实付金额已变化，请重新核对')
  const method=cash?a.method:'供应商余额',ref=cash?word(a.ref,60):'',note=word(a.note)
  check(!cash||methods.includes(method),'请选择实际付款方式')
  check(!ref||!db.purchases.some(o=>o.payments.some(x=>x.ref===ref&&x.method===method)),'相同方式的结算凭证号已登记')
  const batch=++db.seq,capture=new Set()
  const index=new Map(db.purchases.map(o=>[o.id,o]))
  for(const row of lines){
    const o=index.get(row.id)
    if(row.credit){
      const id=++db.seq
      capture.add(id)
      o.payments.push({id,date,amount:row.credit,method:'供应商余额',ref:'',note,kind:'use',batch})
    }
    if(row.cash)o.payments.push({id:++db.seq,date,amount:row.cash,method,ref,note,batch})
  }
  ;(db.settlements??=[]).unshift({id:batch,supplier,date,method,ref,note,cash,credit,lines})
  purchaseStats(db,capture)
}
// 批次头只作对账。资金仅来自每张采购单上的实际分摊流水，恢复时逐笔核实。
function readSettlements(input,db,unique){
  const groups=new Map()
  for(const o of db.purchases)for(const p of o.payments)if(p.batch!==undefined){
    check(Number.isSafeInteger(p.batch)&&p.batch>o.id&&p.id>p.batch&&p.amount>0&&(!p.kind||p.kind==='use'),'批量结算流水无效')
    if(!groups.has(p.batch))groups.set(p.batch,[])
    groups.get(p.batch).push({p,o})
  }
  if(input.settlements!==undefined){
    check(Array.isArray(input.settlements),'批量结算记录格式错误')
    db.settlements=input.settlements.map(b=>{
      const id=unique(b.id),date= b.date,supplier=b.supplier,method=b.method,ref=word(b.ref,60),note=word(b.note)
      const entries=groups.get(id)
      check(entries&&Array.isArray(b.lines),'批量结算缺少分摊流水')
      groups.delete(id)
      const map=new Map()
      let seq=id,cash=0,credit=0
      for(const {p,o} of entries.sort((a,b)=>a.p.id-b.p.id)){
        check(p.id===++seq&&o.supplier===supplier&&date===p.date&&note===p.note,'批量结算日期、供应商或顺序有误')
        if(!map.has(o.id))map.set(o.id,{id:o.id,credit:0,cash:0})
        const r=map.get(o.id)
        if(p.kind){
          check(!r.credit&&!r.cash,'重复抵扣余额')
          credit+=r.credit=p.amount
        }else{
          check(!r.cash&&p.method===method&&p.ref===ref,'批量结算方式或凭证错误')
          cash+=r.cash=p.amount
        }
      }
      const lines=[...map.values()]
      check(cash===b.cash&&credit===b.credit&&(cash||method==='供应商余额'&&!ref)&&lines.length===b.lines.length&&lines.every((l,i)=>{
        const x=b.lines[i]
        return x?.id===l.id&&x.cash===l.cash&&x.credit===l.credit
      }),'批量结算总额与分摊不一致')
      return {id,supplier,date,method,ref,note,cash,credit,lines}
    })
  }
  check(!groups.size,'备份缺少批量结算单')
}
function receiptMap(db){
  const m=new Map()
  for(const po of db.purchases||[])for(const r of po.receipts)for(const l of r.items)if(l.lot)m.set(l.lot,po)
  return m
}
// 每批只计一次应付。退供取同一批次的原进价，累计取整后再算本次差额。
const internal=k=>k==='hold'||k==='use'
const cashOf=x=>internal(x.kind)||x.kind==='claim'?0:x.amount
const creditOf=x=>internal(x.kind)?-x.amount:x.kind==='withdraw'?x.amount:0
const payName=x=>({claim:'货损抵扣',deposit:'定金',advance:'预付款',hold:'转入余额',use:'余额抵扣',withdraw:'余额退回'})[x.kind]||(x.amount<0?'收回退款':'付款')
const payKinds=['deposit','advance','hold','use','withdraw']
// 依流水编号重放同一采购单。货值只取验收和退供，现金和调拨分别累计。
// 每次到货先消耗这笔订单的预付，多出的在途预付单列，取消或到齐时释放。
function funding(o){
  let actual=0,paid=0,reserved=0,expected=o.ordered
  // 同一批多款商品按合计抵扣，避免某行降价提前释放另一行仍能使用的预付。
  const schedule=[],lotReceipt=new Map()
  const applied=new Map(),receipts=new Map(),events=[...o.payments]
  for(const row of o.ledger){
    if(!row.receipt){events.push({...row,ledger:true});continue}
    if(!receipts.has(row.receipt)){
      const e={id:row.receipt,date:row.date,receipt:row.receipt,ledger:true,amount:0,contract:0}
      receipts.set(row.receipt,e)
      events.push(e)
    }
    lotReceipt.set(row.lot,row.receipt)
    const e=receipts.get(row.receipt)
    e.amount+=row.amount
    e.contract+=row.contract
  }
  let releasedOn=o.created
  if(o.closed)events.push({id:o.closed.id??o.id+.5,release:true,date:o.closed.date})
  for(const e of events.sort((a,b)=>a.id-b.id)){
    const priorDebt=Math.max(0,actual-paid)
    const priorSurplus=Math.max(0,paid-actual-reserved)
    if(e.release){
      if(reserved)releasedOn=e.date
      expected=0;reserved=0;continue
    }
    if(e.ledger){
      actual+=e.amount
      if(e.receipt){
        expected=Math.max(0,expected-e.contract)
        const take=Math.min(e.amount,reserved)
        reserved-=take
        applied.set(e.receipt,(applied.get(e.receipt)||0)+take)
      }
    }else{
      const value=e.amount,diff=actual-paid
      const atDate=sum(o.ledger.filter(x=>x.id<e.id&&x.date<=e.date),x=>x.amount)-paid
      check(Number.isSafeInteger(value)&&value!==0,'结算金额应为正数且不能超过限额')
      if(e.batch!==undefined)check(value>0&&value<=diff,'批量结算不能超过已验收待付')
      if(e.kind==='advance'||e.kind==='deposit'){
        check(diff<=0&&value>0&&value<=expected+diff,'请先结清已验收尾款，预付不能超过未到货金额')
        reserved+=value
      }else if(e.kind==='use'){
        check(value>0&&value<=expected+diff,'抵扣不能超过采购单剩余金额')
        reserved+=Math.max(0,value-Math.max(diff,0))
      }else if(e.kind==='withdraw'){
        check(value<0,'余额退款方向错误')
      }else{
        check(!e.kind||e.kind==='claim'&&value>0||e.kind==='hold'&&value<0,'余额转入方向错误')
        const ok=value>0?value<=diff&&value<=atDate:value>=diff+reserved&&value>=atDate&&(!o.payments.some(x=>x.kind&&x.id<e.id)||e.date>=releasedOn)
        check(ok,'结算金额不能超过当前未付或应退金额，请核对日期')
      }
      if(e.kind!=='withdraw')paid+=value
    }
    applyDebt(schedule,e,Math.max(0,actual-paid)-priorDebt,o,lotReceipt)
    reserved=Math.max(0,Math.min(reserved,expected,paid-actual))
    if(e.ledger&&paid-actual-reserved>priorSurplus)releasedOn=e.date
    check(Number.isSafeInteger(actual)&&Number.isSafeInteger(paid)&&paid>=0&&actual>=0,'采购金额超出范围')
  }
  const due=actual-paid+reserved
  const capacity=Math.max(0,o.transit+actual-paid)
  const prepayLimit=o.active&&due<=0?capacity:0
  const prepaid=sum(o.payments.filter(e=>['deposit','advance'].includes(e.kind)),x=>x.amount)
  const used=sum(o.payments.filter(e=>e.kind==='use'),x=>x.amount)
  return {...o,schedule:schedule.filter(s=>s.amount),paid,actual,due,reserved,applied,prepaid,used,claims:sum(o.payments.filter(e=>e.kind==='claim'),x=>x.amount),prepayLimit,capacity,cash:sum(o.payments,cashOf),outgoing:[],balance:0,availableCredit:0}
}
// 留款按供应商隔离，抵扣先用最早留存的金额，逐笔记录来源。退回余额只走来源单。
function distributeCredit(orders,captureId,window){
  const entries=orders.flatMap(o=>o.payments.filter(x=>creditOf(x)).map(x=>({o,x}))).sort((a,b)=>a.x.id-b.x.id)
  const pools=new Map()
  for(const {o,x} of entries){
    if(!pools.has(o.supplier))pools.set(o.supplier,[])
    const pool=pools.get(o.supplier)
    if(x.kind==='hold'){
      const left=-x.amount-(window?.spent[x.id]||0)
      check(left>=0,'留款来源金额不足')
      pool.push({o,x,left})
      o.balance+=left
      continue
    }
    if(window&&x.id<=window.seq)continue
    const links=[]
    let need=Math.abs(x.amount)
    for(const source of pool){
      if(!need)break
      if(!source.left||source.x.date>x.date||(!x.batch&&(o===source.o)!==(x.kind==='withdraw')))continue
      const amount=Math.min(source.left,need)
      source.left-=amount;source.o.balance-=amount;need-=amount
      links.push({order:source.o.id,entry:source.x.id,amount})
      if(x.kind==='use')source.o.outgoing.push({date:x.date,order:o.id,amount})
    }
    check(!need,'该供应商可用余额不足，不能跨供应商抵扣或重复使用')
    if(captureId===x.id||captureId instanceof Set&&captureId.has(x.id))x.links=links
    check(Array.isArray(x.links)&&x.links.length===links.length&&links.every((l,i)=>{
      const v=x.links[i]
      return l.order===v?.order&&l.entry===v.entry&&l.amount===v.amount
    }),'余额流水与来源采购单不一致')
  }
  const totals=new Map()
  for(const o of orders)totals.set(o.supplier,(totals.get(o.supplier)||0)+o.balance)
  for(const o of orders)o.availableCredit=totals.get(o.supplier)-o.balance
  return orders
}
function purchaseStats(db,captureId=0,independent=false){
  const byLot=new Map()
  for(const m of db.poWindow?.returns||db.movements)if(m.type==='sendback'){
    if(!byLot.has(m.lot))byLot.set(m.lot,[])
    byLot.get(m.lot).push(m)
  }
  const orders=(db.purchases||[]).map(o=>{
    const lines=o.lines.map(l=>({...l,accepted:0,rejected:0,open:l.qty}))
    const index=new Map(lines.map(l=>[l.kind,l]))
    const ledger=[]
    for(const r of o.receipts)for(const x of r.items){
      const l=index.get(x.kind)
      l.accepted=plus(l.accepted,x.qty)
      l.rejected=plus(l.rejected,x.rejected)
      const prior=lineValue(l.cost,l.open)
      l.open=plus(l.open,-x.qty)
      if(!x.lot)continue
      let remain=x.qty
      ledger.push({date:r.date,id:x.lot,type:'入库',lot:x.lot,receipt:r.id,contract:prior-lineValue(l.cost,l.open),amount:lineValue(x.cost,x.qty)})
      for(const m of [...(byLot.get(x.lot)||[])].reverse()){
        const next=plus(remain,m.qty)
        check(next>=0,'退供累计数量超过该批采购验收数量')
        ledger.push({date:m.date,id:m.id,type:'退供',lot:x.lot,amount:lineValue(x.cost,next)-lineValue(x.cost,remain)})
        remain=next
      }
    }
    const ordered=sum(lines,l=>lineValue(l.cost,l.qty))
    const pending=lines.some(l=>l.open>0),accepted=lines.some(l=>l.accepted>0)
    const status=o.closed?(accepted?'已结单':'已取消'):!pending?'已到齐':accepted?'部分到货':'待到货'
    if(o.closed)for(const l of lines)l.open=0
    const transit=sum(lines,l=>lineValue(l.cost,l.open))
    return funding({...o,lines,ledger,ordered,transit,status,active:pending&&!o.closed})
  })
  if(independent)return orders
  if(db.poWindow)for(const o of orders)o.outgoing=[...(db.poWindow.outgoing[o.id]||[])]
  return distributeCredit(orders,captureId,db.poWindow)
}
function incoming(db){
  const result=new Map()
  for(const o of purchaseStats(db))if(o.active)for(const l of o.lines)if(l.open){
    if(!result.has(l.kind))result.set(l.kind,[])
    result.get(l.kind).push({date:o.eta,qty:l.open,inbound:true})
  }
  return result
}
function draftLine(db,l,restore){
  const p=product(db,l.kind)
  check(p&&(restore||p.enabled),'商品不存在或已停用')
  const qty=amount(l.qty,p),cost=price(l.cost)
  check(lineValue(cost,qty)>0,'采购金额不足一分')
  if(restore)check(l.unit===p.unit,'采购单位不符')
  return {kind:p.id,name:restore?word(l.name,40,true):p.name,unit:p.unit,qty,cost}
}
function create(db,a){
  const created=today(),eta=date(a.eta)
  check(eta>=created,'预计到货不能早于今天')
  const groups=new Map()
  for(const row of rows(a.lines)){
    const supplier=lookup(db.suppliers,row.supplier)
    check(supplier?.enabled,'请选择启用的供应商')
    if(!groups.has(supplier.id))groups.set(supplier.id,[])
    const lines=groups.get(supplier.id),l=draftLine(db,row,false)
    check(!lines.some(x=>x.kind===l.kind),'同一供应商的同一种商品请合并为一行')
    lines.push(l)
  }
  for(const [supplier,lines] of groups)db.purchases.unshift({
    id:++db.seq,created,eta,supplier,...(db.network?{wh:a.wh??1}:{}),term:termOf(lookup(db.suppliers,supplier).term),lines,note:word(a.note),range:[1,7,30].includes(a.range)?a.range:0,receipts:[],payments:[]
  })
}
function intake(db,o,a){
  const s=purchaseStats(db).find(r=>r.id===o.id)
  check(s.active,'采购单已关闭或已到齐')
  check(lookup(db.suppliers,o.supplier)?.enabled,'请先启用该供应商再验收')
  const day=date(a.date)
  check(day>=o.created&&day<=today(),'验收日应在采购日和今天之间')
  const r={id:++db.seq,date:day,inspector:word(a.inspector,30),note:word(a.note),items:[]}
  const kinds=new Set()
  for(const x of rows(a.items)){
    const l=s.lines.find(t=>t.kind===x.kind),p=product(db,x.kind)
    check(l&&p?.enabled&&!kinds.has(x.kind),'验收商品重复、已停用或不在该采购单中')
    kinds.add(x.kind)
    const qty=amount(x.qty,p,true),rejected=amount(x.rejected??0,p,true),cost=price(x.cost)
    const delivered=plus(qty,rejected)
    check(delivered>0&&delivered<=l.open,p.name+' 验收和拒收合计应大于零且不超过待到数量')
    check(!rejected||r.note,'拒收请注明原因')
    let lot=0
    if(qty){
      check(lineValue(cost,qty)>0,'验收金额不足一分')
      lot=db.seq+1
      receive(db,{wh:a.wh??o.wh,supplier:o.supplier,kind:l.kind,qty,cost,date:day,expiry:x.expiry,batch:x.batch,
        note:poNo(o)+' · 验收 '+r.id+(r.note?' · '+r.note:''),updateQuote:a.updateQuote===true},true)
    }
    r.items.push({kind:l.kind,qty,rejected,cost,lot})
  }
  o.receipts.push(r)
  if(a.allocate!==false&&r.items.some(x=>x.qty))allocateDirect(db,db.orders.filter(x=>x.status==='paid'),new Set(r.items.filter(x=>x.qty).map(x=>x.kind)),a.switchSupplier===true)
}
function settle(db,o,a){
  const d=date(a.date)
  check(d>=o.created&&d<=today()&&d>=(o.payments.at(-1)?.date||o.created),'结算日期不能早于上笔结算或晚于今天')
  const kind=a.kind
  check(kind===undefined||payKinds.includes(kind),'结算类型无效')
  if(kind){
    check(Number.isSafeInteger(a.amount)&&a.amount>0,'请输入有效金额')
    if(internal(kind)||kind==='withdraw')check(d===today(),'余额操作请按今天登记')
    if(kind==='deposit'||kind==='advance')check(!o.closed&&lookup(db.suppliers,o.supplier)?.enabled,'已关闭或停用的采购单不能预付')
  }
  const method=internal(kind)?'供应商余额':a.method
  check(internal(kind)||methods.includes(method),'结算方式无效')
  const ref=internal(kind)?'':word(a.ref,60)
  check(!ref||!db.purchases.some(p=>p.payments.some(x=>x.ref===ref&&x.method===method)),'相同方式的结算凭证号已登记')
  const value=kind==='hold'||kind==='withdraw'?-a.amount:a.amount
  const row={id:++db.seq,date:d,amount:value,method,ref,note:word(a.note)}
  if(kind)row.kind=kind
  o.payments.push(row)
  purchaseStats(db,row.id)
}
function openingFunds(db,newOrders,entries){
  if(entries===undefined)return
  check(Array.isArray(entries)&&entries.length<=newOrders.length,'请按供应商分别填写预付信息')
  const seen=new Set()
  for(const entry of entries){
    const o=newOrders.find(x=>x.supplier===entry.supplier)
    check(o&&!seen.has(o.supplier),'预付款未匹配供应商或存在重复')
    seen.add(o.supplier)
    const {credit=0,amount=0,kind,method,ref,note}=entry
    check(Number.isSafeInteger(credit)&&credit>=0&&Number.isSafeInteger(amount)&&amount>=0&&amount+credit>0,'请核对预付和余额抵扣金额')
    if(credit)settle(db,o,{kind:'use',amount:credit,date:o.created,note})
    if(amount){
      check(kind==='deposit'||kind==='advance','请选择定金或预付款')
      settle(db,o,{kind,amount,method,ref,date:o.created,note})
    }
  }
}
function purchaseChange(db,a){
  // 多个供应商或多行验收共用一次提交。失败时丢弃暂存的批次、流水和订单变化。
  const work=structuredClone(db)
  work.purchases??=[]
  if(a.action==='create'){
    const count=work.purchases.length
    create(work,a)
    openingFunds(work,work.purchases.slice(0,work.purchases.length-count),a.funding)
  }
  else if(a.action==='batch')batchPay(work,a)
  else if(a.action==='allocate')check(allocateDirect(work,work.orders.filter(o=>o.status==='paid'),null,a.switchSupplier===true),'没有可匹配的待分货订单，请核对供应商、批次数量及有效期')
  else{
    const o=lookup(work.purchases,a.id)
    check(o,'采购单不存在')
    if(a.action==='receive')intake(work,o,a)
    else if(a.action==='pay')settle(work,o,a)
    else if(['deposit','advance','hold','use','withdraw'].includes(a.action))settle(work,o,{...a,kind:a.action,date:a.date??today()})
    else if(a.action==='close'){
      check(purchaseStats(work).find(x=>x.id===o.id)?.active,'采购单已结束')
      o.closed={id:++work.seq,date:today(),note:word(a.note,160,true)}
      if(a.keep===true){
        const due=lookup(purchaseStats(work),o.id).due
        check(due<0,'没有可转入的多付款')
        settle(work,o,{kind:'hold',amount:-due,date:today(),note:'结单转入余额'})
      }
    }else throw Error('未知采购操作')
  }
  Object.assign(db,work)
}

function allocateDirect(db,orders,kinds=null,allowSwitch=false){
  if(!db.purchases?.length||!orders.length)return 0
  const lots=receiptMap(db),day=today(),pairs=[]
  const free=db.network&&goodsFree(db)
  const available=balanceRows(db).flatMap(l=>free?db.network.warehouses.map(({id:wh})=>({...l,wh,qty:free(wh,l.id)})):[l]).filter(l=>!l.stopped&&lots.has(l.id)&&l.qty>0&&(!l.expiry||l.expiry>=day)&&lookup(db.suppliers,l.supplier)?.enabled)
    .sort((a,b)=>(a.expiry||'9999').localeCompare(b.expiry||'9999')||a.id-b.id)
  const linked=new Map((db.campaigns||[]).flatMap(g=>g.purchases.map(id=>[id,g.id])))
  for(const o of [...orders].sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id)){
    if(o.status!=='paid'||o.weigh||o.services?.length||o.returns||o.returned||o.date<day)continue
    if(o.campaign&&lookup(db.campaigns,o.campaign)?.result!=='won')continue
    const original={...o},lines=[...o.lines]
    for(const [i,line] of o.lines.entries()){
      const p=product(db,line.kind)
      if(line.lot||line.batch||!p.enabled||p.tracked&&!o.campaign||kinds&&!kinds.has(p.id))continue
      const candidates=available.filter(l=>{
        const group=linked.get(lots.get(l.id).id)
        return warehouseOf(l)===warehouseOf(o)&&l.qty&&l.kind===line.kind&&l.date<=o.date&&(!l.expiry||l.expiry>=o.date)&&
          (group?group===o.campaign:!p.tracked&&(allowSwitch||l.supplier===line.supplier))
      })
        .sort((a,b)=>Number(linked.has(lots.get(b.id).id))-Number(linked.has(lots.get(a.id).id))||Number(b.supplier===line.supplier)-Number(a.supplier===line.supplier))
      // 优先整行配货。团购可按完整销售份拆分，常规订单沿用原拆分限制。
      const one=candidates.find(l=>l.qty>=line.qty)
      const split=o.campaign?Number.isInteger(saleQty(line)):!line.pack&&!line.uses?.length&&!o.sharedUses?.length&&!o.web&&countable(line.unit)&&Number.isInteger(line.qty)
      // 团购按整份拆分。每份耗材按原批次顺序分摊，整单共享用量留在订单上。
      function portion(qty,offset){
        const part={...line,qty}
        if(line.pack)part.pack={...line.pack,count:capacity(qty,line.pack.size)}
        if(!o.campaign||!line.uses||qty===line.qty)return part
        part.uses=line.uses.map(u=>{
          let skip=(line.pack?capacity(offset,line.pack.size):offset)*u.per,need=saleQty(part)*u.per
          const picks=[]
          for(const pick of u.picks){
            const used=Math.min(skip,pick.qty);skip-=used
            const take=Math.min(need,pick.qty-used)
            if(take)picks.push({...pick,qty:take})
            need-=take
          }
          return {...u,picks}
        })
        return part
      }
      let left=line.qty,first=true
      for(const l of one?[one]:candidates){
        const free=line.pack?stockQty(line.pack.size,capacity(l.qty,line.pack.size)):o.campaign?Math.floor(l.qty):l.qty
        const qty=Math.min(left,free)
        if(!qty)continue
        if(qty<left&&(!split||lines.length>=20))continue
        const filled={...portion(qty,plus(line.qty,-left)),lot:l.id,batch:l.batch,supplier:l.supplier,cost:l.cost}
        if(first)lines[i]=filled
        else lines[lines.length-1]=filled
        left=plus(left,-qty);l.qty=plus(l.qty,-qty);first=false
        if(!left)break
        lines.push(portion(left,plus(line.qty,-left)))
      }
    }
    if(lines.some((x,i)=>x!==o.lines[i])){o.lines=lines;pairs.push([original,o])}
  }
  if(pairs.length)syncSales(db,pairs)
  return pairs.length
}
function readPurchases(input,db,ids){
  if(input.purchases===undefined){check(input.settlements===undefined,'批量结算缺少采购单');return}
  check(Array.isArray(input.purchases),'采购单格式错误')
  const seen=new Set(),refs=new Map()
  const unique=id=>{
    check(Number.isSafeInteger(id)&&id>0&&id<=db.seq&&!ids.has(id),'采购编号重复或无效')
    ids.add(id)
    return id
  }
  const moves=new Map(db.movements.filter(m=>m.type==='receive').map(m=>[m.lot,m]))
  db.purchases=input.purchases.map(raw=>{
    const created=date(raw.created),eta=date(raw.eta),supplier=raw.supplier,id=unique(raw.id)
    check(created<=today()&&eta>=created&&lookup(db.suppliers,supplier)&&[0,1,7,30].includes(raw.range),'采购日期、来源或供应商错误')
    check(Array.isArray(raw.receipts)&&Array.isArray(raw.payments),'采购验收或结算记录缺失')
    const lines=rows(raw.lines).map(l=>draftLine(db,l,true))
    const open=new Map(lines.map(l=>[l.kind,l.qty]))
    check(open.size===lines.length,'采购商品重复')
    const o={id,created,eta,supplier,lines,note:word(raw.note),range:raw.range,receipts:[],payments:[]}
    if(raw.term!==undefined)o.term=termOf(raw.term)
    if(raw.closed){
      const d=date(raw.closed.date)
      check(d>=created&&d<=today(),'结单日期错误')
      o.closed={date:d,note:word(raw.closed.note,160,true)}
      if(raw.closed.id!==undefined){
        check(raw.closed.id>id,'采购关闭顺序有误')
        o.closed.id=unique(raw.closed.id)
      }
    }
    for(const rawR of raw.receipts){
      const d=date(rawR.date),seenKinds=new Set()
      const r={id:unique(rawR.id),date:d,inspector:word(rawR.inspector,30),note:word(rawR.note),items:[]}
      check((!o.closed?.id||o.closed.id>r.id)&&d>=created&&d<=(o.closed?.date||today())&&r.id>(o.receipts.at(-1)?.id||id),'验收顺序错误')
      for(const x of rows(rawR.items)){
        const p=product(db,x.kind)
        check(open.has(x.kind)&&!seenKinds.has(x.kind),'采购验收明细无效')
        seenKinds.add(x.kind)
        const qty=amount(x.qty,p,true),rejected=amount(x.rejected,p,true),cost=price(x.cost),lot=x.lot
        check(plus(qty,rejected)>0&&plus(qty,rejected)<=open.get(x.kind)&&(!rejected||r.note),'采购验收超量或缺少拒收说明')
        open.set(x.kind,plus(open.get(x.kind),-qty))
        if(qty){
          const l=lookup(db.lots,lot),m=moves.get(lot)
          check(l&&lot>r.id&&!seen.has(lot)&&l.kind===p.id&&l.supplier===supplier&&l.cost===cost&&l.date===d&&m?.qty===qty&&lineValue(cost,qty)>0,'采购与入库批次不一致')
          seen.add(lot)
        }else check(lot===0,'拒收商品不能入库')
        r.items.push({kind:p.id,qty,rejected,cost,lot})
      }
      o.receipts.push(r)
    }
    check(!o.closed||[...open.values()].some(v=>v>0),'已到齐采购单不应提前结单')
    for(const x of raw.payments){
      const d=date(x.date),ref=word(x.ref,60),method=x.method,kind=x.kind,key=method+'/'+ref+(kind==='claim'?'/'+o.id:'')
      check(kind==='claim'||kind===undefined||payKinds.includes(kind),'结算类型无效')
      check(d>=(o.payments.at(-1)?.date||created)&&d<=today()&&x.id>(o.payments.at(-1)?.id||id),'采购结算日期或顺序错误')
      check(kind==='claim'?method==='货损抵扣'&&ref&&Number.isSafeInteger(x.claim)&&x.batch===undefined:internal(kind)?method==='供应商余额'&&!ref:methods.includes(method),'采购结算方式错误')
      check(!ref||!refs.has(key)||(x.batch&&refs.get(key)===x.batch),'重复结算凭证')
      if(ref)refs.set(key,x.batch)
      const row={id:unique(x.id),date:d,amount:x.amount,method,ref,note:word(x.note)}
      if(kind==='claim')row.claim=x.claim
      if(x.batch!==undefined)row.batch=x.batch
      if(kind)row.kind=kind
      if(kind==='use'||kind==='withdraw'){
        check(Array.isArray(x.links)&&x.links.length,'缺少余额抵扣来源')
        row.links=x.links.map(({order,entry,amount})=>({order,entry,amount}))
      }else check(x.links===undefined,'不应包含余额来源')
      o.payments.push(row)
    }
    return o
  })
  readSettlements(input,db,unique)
  purchaseStats(db)
  for(const m of moves.values())if(/^CG\d{6}-\d+ · 验收 \d+/.test(m.note))check(seen.has(m.lot),'采购验收与库存缺少关联')
}

function supplierTotals(orders){
  const map=new Map()
  for(const o of orders){
    if(!map.has(o.supplier))map.set(o.supplier,{id:o.supplier,count:0,open:0,actual:0,claims:0,cash:0,prepaid:0,reserved:0,balance:0,used:0,due:0,refund:0})
    const t=map.get(o.supplier)
    t.count++;t.open+=Number(o.active)
    for(const key of ['actual','cash','prepaid','reserved','balance','used','claims'])t[key]+=o[key]
    t.due+=Math.max(o.due,0)
    t.refund+=Math.max(-o.due,0)
  }
  return [...map.values()].sort((a,b)=>b.due-a.due||b.balance-a.balance)
}
function supplierStatement(orders,id,sourceNo){
  const rows=[],byId=new Map(orders.map(o=>[o.id,o]))
  for(const o of orders.filter(o=>o.supplier===id)){
    for(const e of o.ledger)rows.push({id:e.id,po:o.id,date:e.date,type:e.type,lot:e.lot,cost:e.amount,cash:0,credit:0})
    for(const r of o.receipts){
      const offset=o.applied.get(r.id)
      if(offset)rows.push({id:Math.max(...r.items.map(x=>x.lot))+.5,po:o.id,date:r.date,type:'验收抵扣',applied:offset,cost:0,cash:0,credit:0,note:'验收 #'+r.id})
    }
    for(const x of o.payments)rows.push({id:x.id,po:o.id,date:x.date,type:payName(x),claim:x.kind==='claim'?x.amount:0,batch:x.batch,cost:0,cash:cashOf(x),credit:creditOf(x),
      method:x.method,ref:x.ref,note:x.note,source:x.links?.map(l=>(sourceNo?sourceNo(l.order):poNo(byId.get(l.order)))+' '+(l.amount/100).toFixed(2)).join('、')})
  }
  let balance=0
  return rows.sort((a,b)=>a.id-b.id).map(r=>({...r,balance:balance+=r.credit}))
}
export {termOf,termLabel,dueDate,reminders,batchPlan,settlementNo,poNo,methods,supplierTotals,supplierStatement,cashOf,creditOf,payName,receiptMap,purchaseStats,incoming,purchaseChange,allocateDirect,readPurchases}

