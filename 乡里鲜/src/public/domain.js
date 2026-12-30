import {strategyChange,guardStrategy,readStrategy} from './strategy.js'
import {guardFamily,readFamily,changeFamily} from './family.js'
import {partnerChange,readPartners,policy} from './partnership.js'
import {storeReport} from './storestats.js'
import {grossValue,blockedWeight,hasWeight,changeWeight,readWeight} from './weight.js'
import {relayChange} from './relay.js'
import {docsFor} from './delivery.js'
import {scheduleChange,enforceSchedule,readSchedule,gramsPerUnit} from './scheduler.js'
import {readLosses,guardLoss,lossChange,checkAction,finishAction,processLossBatch} from './loss.js'
import {readMotor,motorGuard,motorChange,motorDepart} from './motor.js'
import {fundChange,readFunds} from './funds.js'
import {guardPickup,pickupAction,readPickup,remind} from './pickup.js'
import {recordQuality,readQuality,requireClear,events} from './quality.js'
import {restoreTrips,tripChange,guardTrip,quickTrip} from './delivery.js'
import {holdsStock} from './bins.js'
import {readCampaigns,groupChange,guardGroup,auditReservations} from './campaigns.js'
import {syncEarnings,restoreEarnings,settleStore,readStoreBills} from './storefees.js'
import {termOf,allocateDirect,purchaseChange,readPurchases,purchaseStats,receiptMap} from './purchases.js'
import {readServices,servicePlan,pendingFor,caseCosts} from './after.js'
import {isSwap,swapSize,originalLines,swapCash,hasShipments,rowPurchase,planReturn,refundRemainder,validateReturns,remainingLines,returnState} from './returns.js'
import {mapChange,readRouting} from './routing.js'
import {emptyNetwork,networkChange,auditNetwork,restoreNetwork,assign} from './network.js'
import {emptySupplies,saveMaterial,adjustMaterial,readSupplies,restoreUses,restoreShared,hasPicks,auditSupplies,orderPackaging,syncSupplies,withDemoSupplies} from './materials.js'
import {saleQty} from './packs.js'
import {plus,lineValue,initialStock,parseQuotes,saveProduct,stockLine,receive,adjust,syncSales,readInventory,auditStock,seedStock} from './stock.js'
import {saveDeal,restoreOffer,restoreDeals,syncRewards} from './deals.js'
import {readChannels,saveChannel,checkChannelLinks,origin} from './channels.js'
export const stages={unpaid:'待收款',paid:'待分货',packed:'待提货',done:'已完成',cancel:'已取消',refund:'已退款'}
export const categories=['运输冷藏','包装物料','人工帮工','营销推广','损耗补差','场地设备','其他费用']
export const fresh=()=>({...initialStock(),...emptySupplies(),returnVersion:1,serviceVersion:1,swapVersion:1,multiVersion:1,mixedVersion:1,seq:0,trips:[],campaigns:[],stores:[],suppliers:[],orders:[],expenses:[],customers:[]})
export function dateStr(d=new Date()){
  return new Date(+d+8*3600000).toISOString().slice(0,10)
}
export const shift=(d,days)=>new Date(Date.parse(d)+days*86400000).toISOString().slice(0,10)
export const valid=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&shift(d,0)===d
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const string=(x,max=50,required=false)=>{
  check(typeof x==='string'&&x.trim().length<=max&&(!required||x.trim()),'请检查文字内容和长度')
  return x.trim()
}
const number=(n,max=1e8,min=0)=>{
  check(Number.isSafeInteger(n)&&n>=min&&n<=max,'数值或金额超出范围')
  return n
}
const date=d=>{check(valid(d),'日期无效，请使用 2000 到 2099 年的有效日期');return d}
export const lookup=(xs,id)=>xs.find(x=>x.id===id)
export function total(o){
  let sum=0,count=0,goods=0,chargeable=0
  const changed=o.returns||hasShipments(o)?returnState(o).rows:null
  for(const [i,l] of o.lines.entries()){
    const r=changed?.[i]
    sum+=grossValue(o,l);count=plus(count,r?r.base:l.qty);goods+=r?rowPurchase(r):lineValue(l.cost,l.qty)
    if(l.service!==false)chargeable=plus(chargeable,r?r.remaining:saleQty(l))
  }
  const cash=swapCash(o),original=originalLines(o)
  if(original.length!==o.lines.length)sum=original.reduce((n,l)=>n+grossValue(o,l),0)+cash.extra
  const booked=['paid','packed','done','refund'].includes(o.status)
  const active=booked&&o.status!=='refund'
  const gross=booked?sum:0, net=gross-o.returned
  const fee=active?Math.round(net*o.rate/10000)+lineValue(o.piece,chargeable):0
  const purchase=changed||active||o.lost?goods:0
  const packaging=orderPackaging(o),cost=purchase+packaging
  const serviceCost=(o.services||[]).reduce((n,c)=>n+caseCosts(o,c).net,0)
  return {sum,count,active,booked,gross,net,fee,purchase,packaging,cost,serviceCost,profit:net-fee-cost+(o.lossCredit||0)-(o.lossFee||0)}
}
export function stats(orders,expenses=[]){
  const s={gross:0,returned:0,net:0,purchase:0,packaging:0,cost:0,serviceCost:0,fee:0,extra:0,profit:0,count:0,sold:{},pendingOrders:0,waitingOrders:0,quantity:0,chicken:0,duck:0,pending:0,waiting:0}
  for(const o of orders){
    let t=total(o)
    for(const k of ['gross','net','purchase','packaging','cost','serviceCost','fee'])s[k]+=t[k]
    s.returned+=o.returned
    if(t.active){
      s.count++
      for(const l of remainingLines(o)){
        s.sold[l.kind]=plus(s.sold[l.kind]||0,l.qty)
        if(['chicken','duck'].includes(l.kind))s[l.kind]=s.sold[l.kind]
      }
      s.quantity=plus(s.quantity,t.count)
      if(o.status==='paid')s.pendingOrders++
      if(o.status==='packed')s.waitingOrders++
      if(o.status==='paid')s.pending+=t.count
      if(o.status==='packed')s.waiting+=t.count
    }
  }
  s.extra=expenses.reduce((a,e)=>a+e.amount,0)+orders.reduce((a,o)=>a+(o.lossFee||0)-(o.lossCredit||0),0)
  s.profit=s.net-s.cost-s.fee-s.extra
  return s
}
function partner(p,id,type,products){
  const base={id,name:string(p.name,36,true),contact:string(p.contact??'',25),phone:string(p.phone??'',24),address:string(p.address??'',100),note:string(p.note??'',200),enabled:p.enabled!==false}
  if(p.term!==undefined)base.term=termOf(p.term)
  if(type==='stores')return {...base,...(p.hours?{hours:string(p.hours,100,true)}:{}),rate:number(p.rate,10000),piece:number(p.piece,1000000)}
  const quotes=p.quotes??Object.fromEntries(['chicken','duck'].filter(k=>p[k]!=null).map(k=>[k,number(p[k],1e6)]))
  return {...base,quotes:products?parseQuotes(quotes,products):quotes}
}
function order(db,p,id,prev,restore=false){
  let store=lookup(db.stores,p.store)
  check(store&&(restore||store.enabled||prev?.store===p.store),'请选择可用门店')
  check(Array.isArray(p.lines)&&p.lines.length>0&&p.lines.length<=20+(restore&&Array.isArray(p.services)?p.services.reduce((n,c)=>n+swapSize(c),0):0),'每单需要 1 至 20 行商品')
  const lines=p.lines.map(l=>{
    const sup=lookup(db.suppliers,l.supplier)
    check(sup&&(restore||sup.enabled||prev?.lines.some(x=>x.supplier===l.supplier)),'请选择可用供应商')
    const line=stockLine(db,l,prev,restore)
    if(restore)restoreUses(db,l,line,p)
    return line
  })
  const fees=restore?p:prev?.store===p.store?prev:policy(db,store)
  const status=restore?p.status:prev?.status??p.status
  check(restore?Object.hasOwn(stages,status):['paid','unpaid'].includes(status),'当前状态不支持修改')
  const o={id,date:date(p.date),store:store.id,customer:string(p.customer,32,true),phone:string(p.phone??'',24),note:string(p.note??'',200),
    rate:number(fees.rate,10000),piece:number(fees.piece,1000000),status,lines,returned:restore?number(p.returned,2e12):0,lost:restore&&p.lost===true}
  if(restore){if(p.storeTerm!==undefined)o.storeTerm=termOf(p.storeTerm)}
  else o.storeTerm=termOf(prev?.store===p.store?prev.storeTerm:fees.term)
  if(fees.agreement!==undefined)o.agreement=number(fees.agreement,db.seq,1)
  if(restore){
    restoreShared(db,p,o)
    const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x
    if(p.web!==undefined){
      const {owner,phone,nonce,created,code}=p.web
      const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
      check(hash(owner)&&hash(phone)&&typeof nonce==='string'&&/^[a-f0-9-]{36}$/.test(nonce)&&stamp(created)&&typeof code==='string'&&/^[1-9]\d{5}$/.test(code),'预订凭据错误')
      o.web={owner,phone,nonce,created,code}
      if(p.web.promo!==undefined)o.web.promo=number(p.web.promo,db.seq,1)
      if(p.web.ticket!==undefined){
        check(typeof p.web.ticket==='string'&&/^[\w-]{32}$/.test(p.web.ticket),'二维码凭据无效')
        o.web.ticket=p.web.ticket
      }
    }
    for(const key of ['arrived','picked'])if(p[key]!==undefined){
      check(stamp(p[key])&&(status==='done'||key==='arrived'&&status==='packed'),'门店交付记录错误')
      o[key]=p[key]
    }
    check(!o.picked||o.arrived,'缺少门店到货记录')
  }
  if(restore&&p.materialsLost===true){
    check(status==='refund'&&hasPicks(o),'耗材退款状态错误')
    o.materialsLost=true
  }
  if(restore&&(p.returns!==undefined||p.priorCredit!==undefined)){
    check(Array.isArray(p.returns),'退货明细缺失')
    o.returns=p.returns;o.priorCredit=number(p.priorCredit,2e12)
  }
  if(restore){restoreOffer(o,p);readWeight(o,p.weigh);readServices(db,p.services,o);check(originalLines(o).length>0,'缺少换货前的原单商品');validateReturns(o);restoreEarnings(o,p.earning,total)}
  const t=total(o)
  if(prev?.status==='paid')check(total(prev).sum===t.sum,'已收款订单不能直接改总额。退差价请登记退款，新增购买请另开订单。')
  check(o.returned<=t.gross&&(status==='refund'?o.returned===t.sum:o.returned<t.sum)&&(!o.lost||status==='refund'),'退款信息有误')
  return o
}
function expense(p,id){
  check(categories.includes(p.category),'请选择支出分类')
  if(p.channel)check(p.category==='营销推广','请使用营销推广类别')
  return {id,date:date(p.date),category:p.category,...(p.channel?{channel:number(p.channel,99999999,1)}:{}),amount:number(p.amount,100000000,1),note:string(p.note??'',200)}
}
// 只有完整的大陆手机号用于提示重复。零散号码、尾号、掩码和称呼不能证明两笔订单属于同一个人。
export function mobileKey(value){
  const phone=String(value||'').replace(/[()（）\s-]/g,'').replace(/^(?:\+86|0086|86)(?=1\d{10}$)/,'')
  return /^1[3-9]\d{9}$/.test(phone)?phone:''
}
export const visitOutcomes={replied:'已沟通',interest:'有复购意向',silent:'未回复',later:'暂时不需要',support:'跟进售后',quiet:'不再联系'}
function visit(p){
  const item={date:date(p.date),text:string(p.text,300,true)}
  if(p.outcome!==undefined){
    check(typeof p.outcome==='string'&&Object.hasOwn(visitOutcomes,p.outcome),'请选择有效的跟进结果')
    item.outcome=p.outcome
    item.next=p.next?date(p.next):''
    check(!item.next||(item.next>item.date&&item.outcome!=='quiet'),'请检查下次联系日期')
  }
  return item
}
function customer(p,id,history=[]){
  check(Array.isArray(history),'回访记录格式不正确')
  const quiet=p.quiet===true
  return {id,name:string(p.name,32,true),phone:string(p.phone??'',24),community:string(p.community??'',50),
    note:string(p.note??'',200),quiet,next:quiet||!p.next?'':date(p.next),visits:history.map(visit)}
}
function duplicate(db,c){
  const key=mobileKey(c.phone)
  return key&&db.customers.find(x=>x.id!==c.id&&mobileKey(x.phone)===key)
}
// 在校验订单成功后才创建新档案。保存顾客编号与原单称呼快照，不重写其他订单。
function linkOrder(db,o,p,old){
  let id=p.customerId===undefined?old?.customerId:p.customerId
  if(id){
    const c=find(db,'customers',id)
    o.customerId=c.id
    if(old?.customerId===id){o.customer=old.customer;o.phone=old.phone}
    else {o.customer=c.name;o.phone=c.phone}
    return
  }
  const c=customer({name:o.customer,phone:o.phone,community:p.community},Math.max(db.seq,o.id)+1)
  const match=duplicate(db,c)
  if(match){
    check(match.name===c.name&&(!c.community||c.community===match.community),'此手机号已有档案，请查找并选择老客户，核对小区和称呼')
    o.customerId=match.id
    return
  }
  o.customerId=c.id
  c.joined=dateStr()
  if(p.origin)c.origin=origin(db,p.origin)
  db.customers.unshift(c)
  db.seq=c.id
}
// 老账本按完整手机号与称呼共同匹配。已知的初始演示数据单独生成虚构小区和回访计划。
export function upgradeCustomers(db,example=false){
  if(Array.isArray(db.customers))return db
  check(db.customers===undefined,'客户数据格式不正确')
  db.customers=[]
  const communities=['茜草花园','张坝书院','黄舣新城','泰安锦苑','滨江小区','江阳雅居']
  const seen=new Map(),today=dateStr()
  for(let [i,o] of db.orders.entries()){
    const key=mobileKey(o.phone)
    const identity=example?'sample-'+o.customer+(i%11===1?'-'+i:''):key?key+'-'+o.customer:'single-'+o.id
    let c=seen.get(identity)
    if(!c){
      c=customer({name:o.customer,phone:o.phone},++db.seq)
      if(example){
        const j=seen.size
        c.community=communities[j%communities.length]
        if(j%8===0){
          c.next=shift(today,j%3-1)
          c.visits.push({date:shift(today,-3),text:'演示记录 · 已询问下次提货时间'})
        }
        if(j%5===0)c.note='周末方便自提'
      }
      db.customers.push(c);seen.set(identity,c)
    }
    o.customerId=c.id
  }
  return db
}
export function restoreBook(input){
  const db=fresh()
  db.seq=number(input.seq,99999999)
  let ids=new Set()
  for(const k of ['stores','suppliers','orders','expenses']){
    if(k==='orders'){readSupplies(input,db,ids);readInventory(input,db,ids)}
    check(Array.isArray(input[k]),'备份缺少数据表')
    for(const p of input[k]){
      const id=number(p.id,db.seq,1)
      check(!ids.has(id),'备份存在重复编号')
      ids.add(id)
      db[k].push(k==='orders'?order(db,p,id,null,true):k==='expenses'?expense(p,id):partner(p,id,k))
    }
    if(['stores','suppliers'].includes(k))check(new Set(db[k].map(x=>x.name)).size===db[k].length,'名称重复')
  }
  const online=db.orders.filter(o=>o.web)
  const tickets=online.map(o=>o.web.ticket).filter(Boolean)
  check(new Set(tickets).size===tickets.length,'提货二维码重复')
  const open=online.filter(o=>o.status==='packed')
  check(new Set(online.map(o=>o.web.owner+o.web.nonce)).size===online.length,'预订编号重复')
  check(new Set(open.map(o=>o.web.code)).size===open.length,'在用提货码重复')
  readPurchases(input,db,ids)
  readPartners(input,db,ids)
  readStoreBills(input,db,ids,total)
  readCampaigns(input,db,ids)
  restoreTrips(input,db,ids)
  readQuality(input.quality,db)
  readPickup(input.pickup,db)
  readFamily(input,db,ids)
  readStrategy(input,db)
  readLosses(input,db,ids)
  readMotor(input,db,ids)
  readFunds(input.funds,db,total)
  auditStock(db)
  auditSupplies(db)
  readChannels(input,db,ids)
  checkChannelLinks(db)
  if(input.customers===undefined){
    check(!input.orders.some(o=>o.customerId!==undefined),'备份缺少客户档案')
    delete db.customers
    return upgradeCustomers(db)
  }
  check(Array.isArray(input.customers),'客户档案格式错误')
  const customerIds=new Set()
  for(const c of input.customers){
    const id=number(c.id,db.seq,1)
    check(!ids.has(id),'备份存在重复客户编号')
    ids.add(id);customerIds.add(id)
    const entry=customer(c,id,c.visits)
    if(c.joined!==undefined)entry.joined=date(c.joined)
    if(c.origin!==undefined)entry.origin=origin(db,c.origin,0,true)
    db.customers.push(entry)
  }
  db.orders.forEach((o,i)=>{
    const cid=input.orders[i].customerId
    check(customerIds.has(cid),'备份中订单关联的客户不存在')
    o.customerId=cid
  })
  restoreDeals(input,db,ids)
  restoreNetwork(input,db,ids)
  readRouting(db,input.routing)
  readSchedule(input,db)
  for(const t of db.trips)if(t.journey){
    check(db.routing&&t.journey.warehouses.every(id=>db.network?.warehouses.some(w=>w.id===-id)),'缺少车次发货仓库')
    const orders=t.sent?t.load.map(x=>lookup(db.orders,x.id)):docsFor(db,true).filter(d=>t.docs.includes(d.key)).flatMap(d=>d.live)
    check(orders.every(o=>t.journey.warehouses.includes(-(o.wh??1))),'装车订单发货仓不匹配')
  }
  return db
}
function find(db,k,id){
  let x=lookup(db[k],id)
  check(x,'记录不存在，请刷新')
  return x
}
// The server marks a verified transaction view out of band. Neither JSON
// imports nor an API payload can opt out of the full reconciliation.
const projections=new WeakMap()
export function tradeProjection(db,mode="orders"){projections.set(db,mode);return db}
export function cloneTrade(db){const copy=structuredClone(db);return projections.has(db)?tradeProjection(copy,projections.get(db)):copy}
export function change(db,a,trackFunds=false){
  if(a.op==='storePay'&&projections.get(db)?.settle){
    const selected=projections.get(db).settle
    return fundChange(db,a,total,(work,action)=>settleStore(work,action,total,selected),'store')
  }
  if(a.op==='partner'&&a.action==='review'&&projections.get(db)?.review)return partnerChange(db,a,projections.get(db).review)
  if(a.op==='funds'&&projections.get(db)?.journal)return fundChange(db,a,total,changeBusiness,projections.get(db))
  if(a.op==='schedule'){
    const draft=structuredClone(db)
    scheduleChange(draft,a,changeCore,total)
    auditReservations(draft)
    if(draft.network)auditNetwork(draft)
    Object.assign(db,draft)
    return
  }
  if(a.op==='routing'){
    const draft=structuredClone(db)
    draft.network??=emptyNetwork()
    mapChange(draft,a)
    auditNetwork(draft)
    Object.assign(db,draft)
    return
  }
  if(!db.network&&a.op!=='network'){
    check(!a.wh&&!a.p?.wh||(!a.wh||a.wh===1)&&(!a.p?.wh||a.p.wh===1),'请先设置仓库')
    return performChange(db,a,trackFunds)
  }
  const draft=cloneTrade(db)
  const result=a.op==='network'?networkChange(draft,a):performChange(draft,a,trackFunds)
  auditNetwork(draft)
  Object.assign(db,draft)
  return result
}
function performChange(db,a,trackFunds){
  if(a.op==='strategy')return strategyChange(db,a)
  guardStrategy(db,a)
  if(a.op==='partner')return partnerChange(db,a,storeReport)
  if(a.op==='deal')return saveDeal(db,a)
  if((a.k==='orders'&&['save','delete'].includes(a.op)||a.op==='relink')&&a.id){
    const o=lookup(db.orders,a.id)
    check(!o?.deal&&!db.deals?.links.some(l=>l.order===a.id),'该单关联营销记录，请保留原单，按流程取消或售后')
  }
  const result=a.op==='funds'||db.funds||trackFunds||a.fundAccount?fundChange(db,a,total,changeBusiness,projections.get(db)):changeBusiness(db,a)
  syncRewards(db)
  return result
}
// 仅供已核实的订购期次调用。资金记在收款单，出单时只处理实物和成本。
export function savePeriod(db,p){
  changeBusiness(db,{op:'save',k:'orders',p})
  auditNetwork(db)
}
export const previewLossBatch=(db,a)=>processLossBatch(db,a,changeBusiness,true)
function changeBusiness(db,a){
  if(a.op==='lossBatch')return processLossBatch(db,a,changeBusiness)
  guardLoss(db,a)
  if(a.op==='loss')return lossChange(db,a)
  if(a.lossId&&['service','returnItems'].includes(a.op))checkAction(db,a)
  motorGuard(db,a)
  if(a.op==='relay')return relayChange(db,a,changeCore,total)
  if(a.op==='motor')return motorChange(db,a,changeCore)
  if(a.op==='family')return changeFamily(db,a)
  guardFamily(db,a)
  guardPickup(db,a)
  if(a.op==='pickupManage'){
    const work=structuredClone(db)
    if(a.action==='tick')remind(work)
    else{
      pickupAction(work,a)
      if(a.action==='resolve'){
        const o=lookup(work.orders,a.id)
        check(a.amount===total(o).net,'本单待退款金额已变化，请刷新')
        changeBusiness(work,{op:'refund',id:a.id,amount:a.amount,lost:a.mode==='loss',materialsLost:a.materials!==true})
        delete lookup(work.orders,a.id).arrived
      }
    }
    Object.assign(db,work)
    return
  }
  if(a.op==='quality')return recordQuality(db,a.p)
  if(a.k==='orders'&&a.id&&['delete','save'].includes(a.op))check(!events(db).some(e=>e.orders?.includes(a.id)),'该订单有召回记录，请保留原单并通过售后处理')
  guardTrip(db,a)
  guardGroup(db,a)
  // 预占不进入实物流水。每种消耗路径都在同一暂存账本复核余量，失败时不提交。
  if(a.op==='trip'||a.op==='campaign'||db.orders.some(holdsStock)){
    const work=structuredClone(db)
    if(a.op==='trip'){
      if(a.action==='depart'&&work.schedule&&lookup(work.trips,a.id))enforceSchedule(work,lookup(work.trips,a.id),true)
      if(a.action==='plan'&&a.id&&work.schedule?.jobs.some(j=>j.id===a.id))throw Error('请从智能排车调整该调度车次')
      tripChange(work,a,changeCore,total)
      if(a.action==='plan')enforceSchedule(work,a.id?lookup(work.trips,a.id):work.trips[0])
      if(a.action==='depart')motorDepart(work,lookup(work.trips,a.id),changeCore)
    }
    else if(a.op==='campaign'&&a.action==='delivery')quickTrip(work,a,changeCore,total)
    else if(a.op==='campaign')groupChange(work,a,changeCore,total)
    else changeCore(work,a)
    auditReservations(work)
    Object.assign(db,work)
    return
  }
  return changeCore(db,a)
}
function changeCore(db,a){
  if(a.op==='channel')return saveChannel(db,a)
  if(['weigh','settleWeight','unweigh'].includes(a.op)){
    const old=find(db,'orders',a.id)
    const work={...db,orders:db.orders.slice(),movements:db.movements.slice()}
    const o=structuredClone(old)
    if(a.op==='weigh')requireClear(work,o)
    changeWeight(work,o,a)
    work.orders[work.orders.indexOf(old)]=o
    syncSales(work,[[old,o]])
    auditReservations(work)
    Object.assign(db,work)
    return
  }
  if(a.op==='storePay')return settleStore(db,a,total)
  if(a.op==='purchase')return purchaseChange(db,a)
  if(a.op==='adjust'&&a.p.type==='sendback'&&receiptMap(db).has(a.p.lot)){
    const staged={...db,movements:db.movements.slice()}
    adjust(staged,a.p)
    purchaseStats(staged)
    db.seq=staged.seq;db.movements=staged.movements
    return
  }
  if(a.op==='delete'&&a.k==='suppliers')check(!db.purchases?.some(o=>o.supplier===a.id),'供应商有关联采购单，请保留记录')
  if(a.op==='product'&&a.id&&db.purchases?.some(o=>o.lines.some(l=>l.kind===a.id))){
    const old=find(db,'products',a.id)
    check(a.p.unit===old.unit,'已有采购记录，不能修改基本单位')
    if(a.p.tracked!==old.tracked)check(!purchaseStats(db).some(o=>o.lines.some(l=>l.kind===a.id&&l.open)),'请先处理待到货的采购单再切换库存方式')
  }
  if(a.op==='material')return saveMaterial(db,a.id,a.p)
  if(a.op==='supply')return adjustMaterial(db,a.p)
  if(a.op==='product'){
    const cargo=db.schedule?.products.find(x=>x.id===a.id)
    const saved=saveProduct(db,a.id,a.p)
    if(cargo&&(cargo.unit!==a.p.unit||!cargo.grams&&!a.p.scale&&!gramsPerUnit(a.p.unit)))db.schedule.products=db.schedule.products.filter(x=>x!==cargo)
    return saved
  }
  if(a.op==='receive')return receive(db,a.p)
  if(a.op==='adjust')return adjust(db,a.p)
  if(a.op==='service'||a.op==='move'||a.op==='refund'||a.op==='returnItems'||(a.op==='save'&&a.k==='orders')){
    // 先校验整单和各批次数量，成功后再一次性提交库存及客户变化。
    const touched=new Set(a.op==='move'?a.ids:[a.id])
    for(const o of db.orders)if(touched.has(o.id)&&hasWeight(o)){
      if(a.op==='save')check(!o.weigh&&!(o.status==='paid'&&o.web),'已称重或已付款的线上订单不可编辑')
      if(!blockedWeight(o))continue
      if(a.op==='move'&&['packed','done'].includes(a.to))check(false,'订单 #'+o.id+' 须先完成称重和差价结算')
      if(['service','returnItems','refund'].includes(a.op))check(!o.weigh&&a.op==='refund'&&a.amount===total(o).net,'请先完成称重结算。未称重时仅可全退')
    }
    const staged={...db,orders:db.orders.map(o=>touched.has(o.id)?{...o}:o),customers:db.customers.slice(),movements:db.movements.slice(),supplyMoves:db.supplyMoves.slice()}
    apply(staged,a)
    if(a.lossId&&['service','returnItems'].includes(a.op)){
      staged.losses=structuredClone(db.losses)
      finishAction(staged,a)
    }
    const ids=a.op==='move'?a.ids:[a.id||staged.orders[0].id]
    const pairs=ids.map(id=>[lookup(db.orders,id),lookup(staged.orders,id)])
    if(a.op==='move'&&['paid','packed','done'].includes(a.to))for(const [old,o] of pairs){
      // 收款仍允许预售缺货行，交付前才强制匹配。以变更前的订单判断，避免完成状态跳过检查。
      if(old.status==='unpaid'||old.status==='paid'||a.to==='done')requireClear(staged,old)
    }
    for(const [old,o] of pairs)if(old?.family)check(total(o).gross===total(old).gross,'订购单不能另加收款，补差商品请单独下单')
    if(a.op==='save'||a.op==='move')for(const [old,o] of pairs)assign(staged,o,old,a)
    syncEarnings(staged,pairs,total)
    syncSales(staged,pairs)
    syncSupplies(staged,pairs,a)
    if(a.op==='save'||a.op==='move'&&a.to==='paid')allocateDirect(staged,pairs.map(([,o])=>o))
    for(const [old,updated] of pairs)if(old){
      if(!updated.agreement)delete old.agreement
      if(!updated.earning)delete old.earning
      if(!updated.sharedUses)delete old.sharedUses
      Object.assign(old,updated)
      staged.orders[staged.orders.indexOf(updated)]=old
    }
    Object.assign(db,staged)
    return
  }
  return apply(db,a)
}
function apply(db,a){
  const {op,k,id,p}=a
  if(op==='visit'){
    const c=find(db,'customers',id),item=visit(p)
    check(!c.quiet,'客户已标记为不打扰')
    check(item.date<=dateStr(),'回访记录不能晚于今天')
    const next=p.next?date(p.next):''
    check(!next||next>=item.date,'下次回访不能早于本次回访')
    if(item.outcome){
      check(item.date===dateStr(),'日期已经改变，请刷新今日清单')
      check(!c.visits.some(v=>v.date===item.date),'今天已记录跟进，请勿重复提交')
      if(item.outcome==='quiet')c.quiet=true
    }
    c.visits.unshift(item);c.next=next
    return
  }
  if(op==='relink'){
    const o=find(db,'orders',id),c=find(db,'customers',a.customerId)
    o.customerId=c.id
    return
  }
  if(op==='merge'){
    const source=find(db,'customers',id),target=find(db,'customers',a.target)
    check(source!==target,'请选择另一个客户')
    check(!mobileKey(source.phone)||!mobileKey(target.phone)||mobileKey(source.phone)===mobileKey(target.phone),'手机号码不一致，请先核实客户身份并更正')
    const note=[...new Set([target.note,source.note].filter(Boolean))].join(' / ')
    check(note.length<=200,'合并后备注超过 200 字，请先精简备注')
    if(!target.origin&&source.origin)target.origin=source.origin
    if(source.joined&&target.joined&&source.joined<target.joined)target.joined=source.joined
    target.note=note
    target.phone||=source.phone;target.community||=source.community
    target.quiet||=source.quiet
    target.next=target.quiet?'':[source.next,target.next].filter(Boolean).sort()[0]||''
    target.visits.push(...source.visits)
    for(const order of db.orders)if(order.customerId===id)order.customerId=target.id
    db.customers=db.customers.filter(c=>c.id!==id)
    return
  }
  if(k==='customers'&&['save','delete'].includes(op)){
    const old=id?find(db,k,id):null
    if(op==='delete'){
      check(old&&!old.visits.length&&!db.orders.some(o=>o.customerId===id),'关联过订单或回访的客户不能直接删除，可标记不打扰')
      db.customers=db.customers.filter(c=>c.id!==id)
      return
    }
    const c=customer(p,id||db.seq+1,old?.visits)
    check(!duplicate(db,c)||(old&&mobileKey(old.phone)===mobileKey(c.phone)),'手机号码已登记，请在列表中查找该客户')
    if(p.origin!==undefined)c.origin=origin(db,p.origin,old?.origin)
    if(!old)c.joined=dateStr()
    if(old)Object.assign(old,c)
    else{db.seq=c.id;db.customers.unshift(c)}
    return
  }
  if(op==='save'||op==='delete'){
    check(['orders','expenses','stores','suppliers'].includes(k),'未知表格')
    const old=id?find(db,k,id):null
    if(op==='delete'){
      check(old,'请选择记录')
      if(k==='orders') check(['unpaid','cancel'].includes(old.status),'请保留收款及退款历史')
      if(k==='suppliers')check(!db.lots.some(l=>l.supplier===id)&&!db.products.some(p=>p.preferred===id),'已有批次或商品关联，请改用停用')
      if(k==='stores')check(!db.partners?.contracts.some(x=>x.store===id)&&!db.partners?.reviews.some(x=>x.store===id),'已有合作协议或考核记录，请改用停用')
      if(k==='stores')check(!db.channels?.some(x=>x.store===id),'已有推广渠道关联，请改用停用')
      if(k==='stores'||k==='suppliers')check(!db.orders.some(o=>k==='stores'?o.store===id:o.lines.some(l=>l.supplier===id)||o.services?.some(x=>x.ship?.supplier===id)),'已有关联订单，请改用停用')
      db[k]=db[k].filter(x=>x.id!==id)
      return
    }
    const key=id||db.seq+1
    if(old&&k==='orders')check(!old.services?.length&&!old.returned&&['paid','unpaid'].includes(old.status),'仅可修改尚未分货且无售后记录的订单')
    const item=k==='orders'?order(db,p,key,old):k==='expenses'?expense(p,key):partner(p,key,k,db.products)
    if(k==='expenses'){
      if(p.channel===undefined&&old?.channel&&p.category==='营销推广')item.channel=old.channel
      if(item.channel){
        origin(db,item.channel,old?.channel,true)
        check(!db.campaigns?.some(g=>g.expenses.includes(item.id)),'团购费用不可另行关联渠道')
      }else if(old?.channel)delete old.channel
    }
    if(k==='orders'){
      linkOrder(db,item,p,old)
      if(old&&!item.agreement)delete old.agreement
    }
    if(item.name)check(!db[k].some(x=>x.id!==key&&x.name===item.name),'该名称已使用')
    if(old)Object.assign(old,item)
    else{db.seq=Math.max(key,db.seq);db[k].unshift(item)}
  }else if(op==='move'){
    const next={unpaid:['paid','cancel'],paid:['packed'],packed:['done','paid'],done:['packed']}
    check(Array.isArray(a.ids)&&a.ids.length&&a.ids.length===new Set(a.ids).size,'请选择订单，不能重复')
    const records=a.ids.map(i=>find(db,'orders',i))
    for(const o of records){
      check(next[o.status]?.includes(a.to),'状态已更新，请核对后操作')
      if(o.status==='unpaid'&&a.to==='paid'&&o.deal?.ticket)check(!lookup(db.deals.tickets,o.deal.ticket)?.revoked,'邀请奖励已撤回，请取消该订单并重新预订')
    }
    for(const o of records)o.status=a.to
  }else if(op==='service'){
    const o=find(db,'orders',id)
    const {updated,record}=servicePlan(db,o,a)
    if(isSwap(record)&&record.state!=='cancel'){
      check(record.delta===a.delta&&record.credit===a.credit,'售后金额已变化，请重新核对补退差价')
      check(total(updated).sum<=2e12,'订单累计金额超出上限')
    }
    if(record.kind==='damage')check(a.amount===record.amount,'退款金额已变化，请重新核对')
    Object.assign(o,updated)
  }else if(op==='returnItems'){
    const o=find(db,'orders',id)
    const {updated,event}=planReturn(o,a)
    check(a.amount===event.amount,'退款金额不一致，请重新核对')
    Object.assign(o,updated)
  }else if(op==='refund'){
    let o=find(db,'orders',id),t=total(o)
    check(t.active,'订单不能退款')
    const amount=number(a.amount,t.net,1)
    if(amount===t.net)check(!pendingFor(o).length,'请先处理待补发或换货记录')
    if(o.returns||hasShipments(o)&&amount===t.net){
      Object.assign(o,refundRemainder(o,amount,!!a.lost,a.materialsLost??(o.status!=='paid')))
      return
    }
    o.returned+=amount
    if(o.returned===t.sum){
      if(hasPicks(o)&&(a.materialsLost??(o.status!=='paid')))o.materialsLost=true
      o.lost=a.lost===true;o.status='refund'
    }
  }else throw Error('未知操作')
}
export function demo(today=dateStr()){
  const db=fresh()
  function add(k,p){
    if(k==='orders'){db.orders.unshift(order(db,p,++db.seq));return db.seq}
    change(db,{op:'save',k,p});return db.seq
  }
  const s=[['茜草邻里店',600,0,'茜草街道'],['张坝鲜选店',500,0,'张坝街道'],['泰安自提点',0,400,'泰安街道'],['黄舣镇店',0,300,'黄舣镇']].map(([name,rate,piece,address],i)=>add('stores',{name,rate,piece,address,contact:['李姐','刘师傅','周姐','陈姐'][i]}))
  const v=[['黄舣家庭农场',9600,7600],['分水岭林下养殖场',9100,7400],['纳溪禽业合作社',9300,7100]].map(([name,chicken,duck],i)=>add('suppliers',{name,chicken,duck,contact:['陈师傅','许叔','邓姐'][i],address:['江阳区黄舣镇','江阳区分水岭镇','纳溪区'][i],note:'模拟供货方'}))
  const names='陈王李周许胡唐刘张赵孙吴徐高罗何杨林蒋任'
  for(let j=20;j>=0;j--){
    const date=shift(today,-j)
    const n=[13,8,11,6,10,5,7][j%7]
    for(let i=0;i<n;i++){
      const m=i+5*j
      const line=kind=>{
        let supplier=v[(m+(kind==='duck'?1:0))%3]
        return {kind,supplier,qty:m%5===0?2:1,cost:lookup(db.suppliers,supplier).quotes[kind],price:kind==='duck'?10800:13800,batch:'LX'+date.replaceAll('-','').slice(2)}
      }
      const lines=m%7===3?[line('chicken'),line('duck')]:[line(m%3===1?'duck':'chicken')]
      const id=add('orders',{date,store:s[m%4],customer:names[m%names.length]+(m%3?'女士':'先生'),status:'paid',lines})
      let order=lookup(db.orders,id)
      order.status=j?'done':['done','done','paid','packed','paid','paid','done','packed','unpaid','paid','packed','done','paid'][i]
      if(j===3&&i===0){order.returned=total(order).sum;order.status='refund'}
    }
    add('expenses',{date,category:'运输冷藏',amount:(j%3+7)*1000,note:'当日冷鲜配送'})
    if(j%2===0)add('expenses',{date,category:'包装物料',amount:2400,note:'保温袋和冰袋'})
  }
  delete db.customers
  return withDemoSupplies(seedStock(upgradeCustomers(db,true)))
}
