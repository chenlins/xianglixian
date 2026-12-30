import {total,dateStr,lookup} from './public/domain.js'
import {ranked} from './public/routing.js'
import {dispatchText,localStock,route} from './public/network.js'
import {goodsFree} from './public/bins.js'
import {planSupplies} from './public/materials.js'
import {balanceRows,quote} from './public/stock.js'
import {supplyValues} from './public/materials.js'
import {buildLedger,fields} from './public/profit.js'
import {storeLedger} from './public/storefees.js'
import {purchaseStats} from './public/purchases.js'
import {pickupRows} from './public/pickup.js'
import {stateOf,labels} from './public/quality.js'
import {docsFor,tripNo} from './public/delivery.js'
import {fundState,balanceAt} from './public/funds.js'
import {countable} from './public/packs.js'

// 门店范围列为空代表全局业务。读模型和写入口共用同一份能力表。
export const catalog=[
  ['orders','订单管理','rcud','rcud'],['counter','门店签收与核销','ru','ru'],['dispatch','门店分货','ru','ru'],['after','售后退款','ru','ru'],
  ['requests','售后与异常','ru','ru'],['late','超时未提货','ru','ru'],['customers','客户管理','rcud','r'],
  ['groups','团购预售','r','r'],['fleet','配送清单','r','r'],['stores','门店管理','rcud','r'],
  ['products','商品管理','rcu','r'],['inventory','库存管理','rcu',''],['trace','质检溯源','ru',''],
  ['materials','包装耗材','rcu',''],['suppliers','供应商管理','rcud',''],
  ['purchase','采购及付款','rcu',''],['payout','门店结算','ru','r'],['expenses','日常支出','rcud',''],
  ['profit','成本与利润','r','r'],['cash','资金流水与对账','ru',''],['transfer','账户转账','ru',''],
  ['daily','AI 经营日报','r',''],['forecast','AI 销量预测','r',''],['care','AI 客户维护','r',''],['desk','AI 客服接待','ru','']
].map(([key,name,all,local])=>({key,name,all,local}))
function check(ok,msg='没有此操作或门店的权限',status=403){if(!ok)throw Object.assign(Error(msg),{status})}
export function grants(raw,stores,strict=false){
  check(raw&&typeof raw==='object'&&!Array.isArray(raw),'权限格式不正确',400)
  const rights={}
  if(strict)check(Object.keys(raw).every(k=>catalog.some(c=>c.key===k)),'未知权限',400)
  for(const c of catalog){
    const value=raw[c.key]??''
    if(strict)check(typeof value==='string'&&[...value].every(v=>c.all.includes(v))&&(!value||value.includes('r')),'操作必须包含查看权限',400)
    const grant=[...(stores?c.local:c.all)].filter(v=>value.includes(v)).join('')
    if(grant.includes('r'))rights[c.key]=grant
  }
  if(rights.care&&!rights.customers){if(strict)check(false,'AI 客户维护需要客户查看权限',400);delete rights.care}
  if(rights.transfer&&!rights.cash){if(strict)check(false,'转账需要查看资金流水',400);delete rights.transfer}
  // 日报含采购和利润摘要。
  if(rights.daily&&!rights.profit){if(strict)check(false,'经营日报需要成本与利润权限',400);delete rights.daily}
  return rights
}
const pick=(p,keys)=>Object.fromEntries(keys.split(' ').filter(k=>Object.hasOwn(p,k)).map(k=>[k,p[k]]))
const has=(u,k,verb='r')=>Object.hasOwn(u.rights,k)&&u.rights[k].includes(verb)
const shop=(u,id)=>!u.stores||u.stores.includes(id)
const facts=(book,u)=>book.orders.filter(o=>shop(u,o.store))
import {dealLabel} from './public/deals.js'
import {blockedWeight,scaleInfo} from './public/weight.js'
const scaleState=o=>{
  const w=scaleInfo(o)
  return !w?{}:{awaitWeight:o.status==='paid'&&blockedWeight(o),weightLabel:w.label+' · '+w.rows.map(r=>r.name+' '+(r.actual?'实称 '+r.actual:'预估 '+r.estimate)+r.unit).join('，')}
}
const lines=o=>o.lines.map(l=>({name:l.name,qty:l.pack?.count??l.qty,unit:l.pack?.label??l.unit,price:l.price,batch:l.batch}))
const detail=o=>({...scaleState(o),id:o.id,date:o.date,store:o.store,status:o.status,customer:o.customer,phone:o.phone,lines:lines(o)})
const catalogRow=p=>({...pick(p,'id name category unit price enabled tracked'),packs:p.packs.map(s=>pick(s,'label price size'))})
const productName=(db,id)=>lookup(db.products,id)?.name
export function staffView(u,{db:b,rev,all,period,window}){
  const can=(...keys)=>keys.some(k=>has(u,k))
  const rows=facts(b,u),out=window?{window}:{},cost=can('profit')&&!u.stores
  if(b.network&&can('inventory','materials','purchase'))out.warehouses=b.network.warehouses.map(w=>pick(w,'id name'))
  const mine=b.stores.filter(s=>shop(u,s.id))
  const needOrder=can('counter','orders','dispatch','after','requests','late','customers','groups','fleet','stores','profit','payout')
  out.shops=mine.map(s=>({id:s.id,name:s.name,enabled:s.enabled}))
  if(!needOrder&&!u.stores)out.shops=[]
  if(can('orders'))out.orders=rows.map(o=>{
    const t=total(o)
    return {...detail(o),dispatch:dispatchText(b,o),...(o.deal?{dealText:dealLabel(b,o)}:{}),online:!!o.web,note:o.note,returned:o.returned,sum:t.sum,net:t.net,editable:!o.weigh&&!o.web&&!o.campaign&&!o.returned&&!o.services?.length&&['unpaid','paid'].includes(o.status)}
  })
  if(can('dispatch'))out.dispatch=rows.filter(o=>['paid','packed'].includes(o.status)).map(o=>({...scaleState(o),...pick(o,'id date store status customer'),dispatch:dispatchText(b,o),goods:lines(o).map(x=>x.name+' × '+x.qty+x.unit+(x.batch?' · '+x.batch:'')).join('，')}))
  if(can('after')){
    const online=new Set((b.funds?.events||[]).filter(e=>e.method==='微信'&&/^P[0-9a-f]{28}$/.test(e.ref)).map(e=>e.key))
    out.after=rows.filter(o=>total(o).booked).map(o=>({...detail(o),returned:o.returned,net:total(o).net,online:online.has('sale:'+o.id)}))
  }
  if(can('late'))out.late=pickupRows(b).filter(x=>shop(u,x.o.store)).map(x=>({...pick(x.o,'id store customer phone'),date:x.o.date,due:x.due,status:x.status,late:x.late,note:x.contact?.note}))
  if(can('requests'))out.requests=(b.requests||[]).filter(x=>shop(u,x.store)).map(r=>({...pick(r,'id orderId store product label kind state active remaining'),note:r.events.at(-1)?.note||''}))
  if(can('customers')){
    const map=b.buyers||new Map()
    if(!b.buyers)for(const o of all||rows)if(o.customerId&&shop(u,o.store)){
      const c=map.get(o.customerId)||{count:0,net:0,date:'',stores:[]}
      if(!c.stores.includes(o.store))c.stores.push(o.store)
      const t=total(o)
      if(t.active){c.count++;c.net+=t.net;if(c.date<o.date)c.date=o.date}
      map.set(o.customerId,c)
    }
    out.customers=b.customers.filter(c=>!u.stores||map.has(c.id)).map(c=>({...pick(c,u.stores?'id name phone community':'id name phone community note quiet next'),...map.get(c.id)}))
  }
  if(can('groups'))out.groups=(b.campaigns||[]).flatMap(g=>g.stores.filter(id=>shop(u,id)).map(store=>({id:g.id,title:g.title,store,start:g.start,end:g.end,pickup:g.pickup,result:g.result,count:rows.filter(o=>o.campaign===g.id&&o.store===store&&total(o).active).length})))
  if(can('fleet'))out.fleet=docsFor(b).filter(d=>shop(u,d.store)).map(d=>({id:d.key,date:d.day,store:d.store,title:d.g.title,goods:d.goods,trip:d.trip?tripNo(d.trip):'未排车',received:d.received}))
  if(can('stores'))out.stores=mine.map(s=>pick(s,'id name enabled contact phone address hours'+(u.stores?'':' note')+(cost?' rate piece':'')))
  if(can('products'))out.products=b.products.map(p=>({...catalogRow(p),...pick(p,'threshold service'+(cost?' cost':''))}))
  if(has(u,'orders','c')||has(u,'purchase','c')||has(u,'inventory','c')){
    out.items=b.products.filter(p=>p.enabled).map(catalogRow)
    if(!u.stores&&(has(u,'purchase','c')||has(u,'inventory','c')))out.vendors=b.suppliers.filter(s=>s.enabled).map(s=>pick(s,'id name'))
  }
  if(can('inventory','trace')){
    const lots=balanceRows(b)
    if(can('inventory'))out.inventory=lots.map(l=>({...pick(l,'id batch date expiry qty'+(cost?' cost':'')),name:productName(b,l.kind),unit:lookup(b.products,l.kind).unit,quality:labels[stateOf(b,l.id)]}))
    if(can('trace'))out.trace=lots.map(l=>({...pick(l,'id batch date expiry'),name:productName(b,l.kind),quality:labels[stateOf(b,l.id)]}))
  }
  if(can('materials'))out.materials=supplyValues(b).map(m=>pick(m,'id name unit qty threshold note'+(cost?' cost':'')))
  if(b.network&&can('inventory','materials')){
    const stocks=localStock(b),owners=new Map(b.supplyMoves.map(x=>[x.lot,x.material]))
    for(const row of [...out.inventory||[],...out.materials||[]]){
      const byWh=stocks.filter(s=>(s.material?owners.get(s.lot):s.lot)===row.id)
      row.locations=byWh.map(s=>lookup(b.network.warehouses,s.wh).name+' × '+s.qty).join('，')
    }
  }
  if(can('suppliers'))out.suppliers=b.suppliers.map(s=>pick(s,'id name enabled contact phone address note'+(cost?' quotes':'')))
  if(can('purchase'))out.purchase=purchaseStats(b).map(p=>({...pick(p,'id created eta active due actual wh'),supplier:lookup(b.suppliers,p.supplier)?.name,lines:p.lines.map(l=>pick(l,'name qty unit open cost kind'))}))
  if(can('payout'))out.payout=(b.feeAccounts||storeLedger(all?Object.assign(Object.create(b),{orders:all}):b,total,0,undefined,!!all)).filter(x=>shop(u,x.id)).map(x=>({...pick(x,'id name due paid credit commission pickup'),items:(all?storeLedger(b,total,x.id)[0].rows:x.rows).filter(r=>r.remaining>0).map(r=>({id:r.id,limit:r.remaining}))}))
  if(can('expenses'))out.expenses=b.expenses.map(e=>pick(e,'id category date amount note'))
  if(can('profit')&&period){
    out.profit=period.rows.flatMap(({key,now})=>{
      const [date,store]=key.split('/')
      return shop(u,+store)?[{date,store:+store,...Object.fromEntries(Object.keys(fields).map(f=>[f,now[f]]))}]:[]
    }).sort((a,b)=>b.date.localeCompare(a.date))
  }else if(can('profit')){
    // 先按完整账本分摊，再取授权门店，避免把全公司费用转嫁给筛选后的门店。
    const days=new Map()
    for(const x of buildLedger(b))if(shop(u,x.store)){
      const k=x.date+'/'+x.store,p=days.get(k)||{date:x.date,store:x.store}
      for(const f in fields)p[f]=(p[f]||0)+x[f]
      days.set(k,p)
    }
    out.profit=[...days.values()].sort((x,y)=>y.date.localeCompare(x.date))
  }
  if(can('cash')){
    const s=b.cashState||fundState(b.funds)
    out.cash={accounts:s.accounts.map(a=>({...a,...balanceAt(s,a.id,dateStr())})),rows:(b.cashDetails?.rows||s.rows).map(r=>pick(r,'id date kind title account other amount note ref key')),checks:s.checks}
  }
  if(can('care'))out.care=b.customers.map(c=>pick(c,'id name phone note community quiet next visits'))
  return {rev,work:out}
}

// 员工使用常规业务写入路径，但只能提交各操作允许的字段。进价、归属、订单行和登录人以服务器为准。
function orderLines(b,p){
  if(!b.network)return makeLines(b,p)
  const free=goodsFree(b)
  let reason
  for(const wh of ranked(b,p.store,route(b,p.store,p.community).priority)){
    const used=new Map()
    try{
      const rows=makeLines(b,p,wh,free,used)
      if(!planSupplies(b,rows,null,[],wh).errors.length)return rows
    }catch(e){reason=e}
  }
  if(reason)throw reason
  check(false,'区域内没有能整单备齐的仓库',400)
}
function makeLines(b,p,wh,free,used){
  check(Array.isArray(p.lines)&&p.lines.length>0&&p.lines.length<=20,'请添加 1 至 20 行商品',400)
  const lots=balanceRows(b)
  return p.lines.map(l=>{
    const item=lookup(b.products,l.kind)
    check(item?.enabled,'商品已停用',400)
    const pack=l.pack?item.packs.find(s=>s.label===l.pack&&s.size===l.size):null
    check(!l.pack||pack,'包装规格已变更',400)
    check(Number.isFinite(l.count)&&l.count>0&&Math.round(l.count*1000)/1000===l.count&&(!(pack||countable(item.unit))||Number.isInteger(l.count)),'请检查数量和销售单位',400)
    const qty=pack?Math.round(l.count*pack.size*1000)/1000:l.count
    const lot=item.tracked&&lots.filter(x=>x.kind===item.id&&(wh?free(wh,x.id)-(used.get(x.id)||0):x.qty)>=qty&&!x.stopped&&(!x.expiry||x.expiry>=p.date)&&lookup(b.suppliers,x.supplier)?.enabled).sort((a,b)=>(a.expiry||'9999').localeCompare(b.expiry||'9999')||a.id-b.id)[0]
    check(!item.tracked||lot,'该商品没有可满足数量及有效期的单一批次，请联系仓库',400)
    if(wh&&lot)used.set(lot.id,(used.get(lot.id)||0)+qty)
    const vendor=lot?lookup(b.suppliers,lot.supplier):b.suppliers.find(s=>s.enabled&&s.id===item.preferred)||b.suppliers.find(s=>s.enabled&&s.quotes?.[item.id]!=null)||b.suppliers.find(s=>s.enabled)
    check(vendor,'没有可用的供应商',400)
    return {kind:item.id,qty,supplier:vendor.id,price:(pack||item).price,cost:lot?lot.cost:quote(item,vendor),batch:lot?lot.batch:'',lot:lot?lot.id:0,...(pack?{pack:{label:pack.label,size:pack.size,count:l.count}}:{})}
  })
}
export function restrict(u,b,a){
  if(u.owner)return a
  const {op,k,id,rev,action}=a
  const require=(key,verb='u')=>check(has(u,key,verb))
  const scoped=id=>check(shop(u,id)&&lookup(b.stores,id))
  const order=i=>{
    const o=lookup(b.orders,i)
    check(o);scoped(o.store)
    return o
  }
  const base={op,rev},p=a.p||{}
  const CRUD=key=>require(key,op==='delete'?'d':id?'u':'c')
  const cost=has(u,'profit')&&!u.stores
  if(op==='save'||op==='delete'){
    check(['orders','customers','stores','suppliers','expenses'].includes(k))
    CRUD(k)
    const old=id?lookup(b[k],id):null
    check(!id||old)
    const result={...base,k,id}
    if(k==='orders'&&id)order(id)
    if(op==='delete')return result
    if(k==='orders'){
      scoped(p.store)
      if(old){
        check(!old.web&&!old.campaign)
        // 改约和备注不允许通过替换行、伪造进价或改绑客户间接改账。
        return {...result,p:{...pick(old,'customerId customer phone lines status'),...pick(p,'store note date')}}
      }
      return {...result,p:{...pick(p,'store customer date phone note community'),lines:orderLines(b,p),status:'unpaid'}}
    }
    if(k==='expenses')return {...result,p:pick(p,'date category amount note')}
    if(k==='customers')return {...result,p:pick(p,'name phone community quiet note next')}
    const data={...old,...pick(p,'name contact phone address note enabled')}
    if(k==='stores'){
      data.hours=p.hours||''
      data.rate=cost?p.rate??0:old?.rate||0
      data.piece=cost?p.piece??0:old?.piece||0
    }
    return {...result,p:data}
  }
  if(op==='move'){
    check(Array.isArray(a.ids)&&a.ids.length>0)
    for(const i of a.ids){
      const o=order(i)
      if(a.to==='packed'&&o.status==='paid')check(has(u,'dispatch','u')||has(u,'orders','u'))
      else require('orders')
      check(['paid','packed','done','cancel'].includes(a.to))
      if(a.to==='done')check(!o.web,'线上订单请在门店端核验提货码',403)
    }
    return {...base,ids:a.ids,to:a.to}
  }
  if(op==='refund'){
    require('after');order(id)
    return {...base,id,...pick(a,'amount lost materialsLost')}
  }
  if(op==='pickupManage'){
    require('late');order(id)
    check(['contact','schedule','returning'].includes(action))
    return {...base,id,action,...pick(a,'note result until verified')}
  }
  if(op==='requestUpdate'){
    require('requests')
    const r=b.requests?.find(x=>x.id===a.requestId)
    check(r);scoped(r.store);order(r.orderId)
    return {...base,...pick(a,'requestId state note')}
  }
  if(op==='product'||op==='material'){
    const key=op+'s'
    CRUD(key)
    const old=id&&lookup(b[key],id)
    check(!id||old)
    const data={...old,...pick(p,op==='product'?'name category unit price enabled tracked threshold service':'name unit threshold note')}
    if(!id||cost)data.cost=p.cost
    return {...base,id,p:data}
  }
  if(op==='quality'){
    require('trace')
    check(p.type==='review'&&['hold','pass','recall'].includes(p.state))
    return {...base,p:{...pick(p,'type lot state origin made temp source proof note recheck'),actor:u.name.slice(0,30)}}
  }
  if(op==='receive'||op==='adjust'){
    require('inventory',op==='receive'?'c':'u')
    check(op!=='adjust'||['loss','gain'].includes(p.type))
    return {...base,p:pick(p,op==='receive'?'wh kind supplier qty cost date expiry batch note':'wh lot type qty note')}
  }
  if(op==='supply'){
    require('materials')
    return {...base,p:pick(p,'wh material type date note cost qty')}
  }
  if(op==='storePay'){
    require('payout');scoped(a.store)
    return {...base,...pick(a,'store date items amount cash credit method ref note')}
  }
  if(op==='purchase'){
    require('purchase',action==='create'?'c':'u')
    if(action==='create')return {...base,action,...pick(a,'wh eta lines note')}
    check(action==='receive'||action==='pay')
    return {...base,id,action,...pick(a,'wh date items note amount method ref'),inspector:u.name.slice(0,30)}
  }
  if(op==='funds'){
    check(['check','transfer'].includes(action))
    require(action==='check'?'cash':'transfer')
    return {...base,action,...pick(a,'date account actual expected stamp note nonce other amount')}
  }
  check(false)
}
