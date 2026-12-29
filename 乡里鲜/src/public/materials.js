import {isSwap,returnState} from './returns.js'
import {saleQty,sameSize} from './packs.js'

// 数量以最小耗材单位计，单价为分。每次入库产生一个独立批次。
import {balances} from './bins.js'
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max
const text=(s,n=200,req=false)=>{
  check(typeof s==='string'&&s.trim().length<=n&&(!req||s.trim()),'请检查耗材名称、单位和备注')
  return s.trim()
}
const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
const date=d=>{
  check(typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d,'耗材日期无效')
  return d
}
const byId=(db,id)=>db.materials.find(m=>m.id===id)
const price=n=>{check(integer(n,0,1000000),'耗材单价应为 0 至 10000 元');return n}
const pieces=n=>{check(integer(n,1,999999),'请按最小单位填写耗材数量，限 1 至 999999 的整数');return n}
export const supplyTypes={in:'采购入库',gain:'盘盈入库',loss:'报损出库',sale:'销售领用',amend:'改单调整',resend:'补发领用',exchange:'换货领用',exchangeIn:'换货回库',mixed:'混合售后领用',mixedIn:'混合售后回库',refund:'退款回库'}
export const emptySupplies=()=>({materials:[],supplyMoves:[],usageVersion:2})
function materialRecord(p,id){
  const threshold=p.threshold??0
  check(integer(threshold,0,999999),'耗材预警值应为非负整数')
  return {id,name:text(p.name,36,true),unit:text(p.unit,8,true),cost:price(p.cost),threshold,note:text(p.note??'')}
}
export function saveMaterial(db,id,p){
  const old=byId(db,id)
  check(!id||old,'耗材不存在')
  const item=materialRecord(p,id||db.seq+1),{name,unit}=item
  check(!db.materials.some(m=>m.id!==id&&m.name===name),'耗材名称重复，请在名称中区分规格')
  check(!old||old.unit===unit||!db.supplyMoves.some(x=>x.material===id)&&!references(db,id).length&&!db.orders.some(o=>allUses(o).some(u=>u.material===id)),'已使用的耗材不能更改单位')
  const opening=p.opening??0
  check(integer(opening,0,999999)&&(!id||!opening),'期初库存只能在新增时填写，限 0 至 999999 的整数')
  if(old)Object.assign(old,item)
  else{
    db.materials.push(item);db.seq++
    if(opening)pushMove(db,'in',item.id,0,opening,item.cost,0,'期初库存')
  }
}
export function references(db,id){
  const out=[]
  for(const p of db.products)for(const s of [p,...p.packs]){
    const use=s.recipe?.find(x=>x.material===id)
    if(use)out.push({p,s,per:use.per,mode:use.mode||'pack'})
  }
  return out
}
export function recipe(db,raw){
  if(raw===undefined)return {}
  check(Array.isArray(raw)&&raw.length<=20,'每种规格最多配置 20 种耗材')
  const seen=new Set()
  const list=raw.map(({material,per,mode='pack'})=>{
    check(mode==='pack'||mode==='order','无效的耗材扣减方式')
    check(byId(db,material),'请先选择已有耗材')
    check(!seen.has(material),'同一规格的耗材重复，请合并用量')
    check(integer(per,1,9999),'每份耗材用量须为 1 至 9999 的整数')
    seen.add(material)
    return mode==='order'?{material,per,mode}:{material,per}
  })
  return list.length?{recipe:list}:{}
}
function lotsOf(moves){
  const lots=new Map()
  for(let i=moves.length-1;i>=0;i--){
    const m=moves[i]
    if(m.type==='in'||m.type==='gain')lots.set(m.id,{...m,qty:0})
    const lot=lots.get(m.lot)
    check(lot&&lot.material===m.material&&lot.cost===m.cost,'耗材批次或进价不一致')
    lot.qty+=m.qty
    check(lot.qty>=0,'耗材结存不能为负')
  }
  return [...lots.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id)
}
export function supplyValues(db){
  const lots=lotsOf(db.supplyMoves)
  return db.materials.map(m=>{
    const rows=lots.filter(x=>x.material===m.id&&x.qty)
    const qty=rows.reduce((n,x)=>n+x.qty,0),value=rows.reduce((n,x)=>n+x.cost*x.qty,0)
    return {...m,qty,value,lots:rows,low:qty<=m.threshold}
  })
}
function pushMove(db,type,material,lot,qty,cost,order=0,note='',day=today(),wh=1){
  const id=++db.seq
  db.supplyMoves.unshift({id,material,lot:lot||id,type,qty,cost,order,note,date:day,...(db.network&&!order?{wh}:{})})
}
function localLots(db,wh){
  const rows=lotsOf(db.supplyMoves)
  if(db.network&&wh){
    const get=balances(db,true)
    for(const l of rows)l.qty=get(wh,l.id)
  }
  return rows
}
export function adjustMaterial(db,p){
  const m=byId(db,p.material),qty=pieces(p.qty),day=date(p.date)
  check(m&&['in','gain','loss'].includes(p.type),'请选择耗材和出入库类型')
  check(day<=today(),'耗材出入库日期不能在未来')
  const note=text(p.note??'',200,p.type!=='in')
  if(p.type==='loss'){
    const rows=localLots(db,p.wh??1).filter(l=>l.material===m.id&&l.date<=day&&l.qty)
    check(rows.reduce((s,l)=>s+l.qty,0)>=qty,'该日期可用耗材库存不足')
    let remaining=qty
    for(const l of rows){
      const count=Math.min(remaining,l.qty)
      pushMove(db,'loss',m.id,l.id,-count,l.cost,0,note,day,p.wh)
      if(!(remaining-=count))break
    }
  }else{
    const cost=price(p.cost)
    pushMove(db,p.type,m.id,0,qty,cost,0,note,day,p.wh)
    if(p.type==='in')m.cost=cost
  }
}
export const supplyLosses=db=>(db.supplyMoves??[]).filter(m=>m.type==='loss').map(m=>{
  const mat=byId(db,m.material)
  return {id:m.id,date:m.date,category:'耗材报损',amount:-m.qty*m.cost,automatic:true,note:[mat.name,-m.qty+mat.unit,m.note].join(' · ')}
})
const held=o=>!!o&&(['paid','packed','done'].includes(o.status)||o.status==='refund'&&o.materialsLost===true)
export const useCost=u=>u.picks.reduce((n,x)=>n+x.qty*x.cost,0)
export const packagingCost=l=>(l.uses||[]).reduce((n,u)=>n+useCost(u),0)
const allUses=o=>[...o.lines.flatMap(l=>[...l.uses||[],...l.swapUses||[]]),...o.sharedUses||[],...(o.groups||[]).flatMap(allUses)]
export const issuedUses=c=>c.targets?allUses(c.ship):c.ship.uses
const shippingUses=o=>(o?.services||[]).flatMap(c=>isSwap(c)?[]:c.ship?.uses||[])
export function orderPackaging(o){
  if(!o.returns&&!held(o))return 0
  return [...allUses(o.returns?returnState(o).costOrder:o),...shippingUses(o)].reduce((n,u)=>n+useCost(u),0)
}
export const hasPicks=o=>allUses(o).some(u=>u.picks.length)
export const manualUses=o=>(o?.sharedUses||[]).filter(u=>u.manual).map(({material,qty})=>({material,qty}))
const sameLine=(a,b)=>a.kind===b.kind&&(!a.pack&&!b.pack||sameSize(a.pack,b.pack))
const required=(l,u)=>Math.round((l.scale?.base??saleQty(l))*1000)*u.per/1000

// 从服务器上的商品档案读取用量。保留原单规格的快照，忽略客户端提交的成本或领用信息。
function planned(db,line,before){
  const prev=before?.lines?.find(x=>sameLine(x,line))
  if(prev)return (prev.uses||[]).map(u=>({...u,picks:[]}))
  const p=db.products.find(p=>p.id===line.kind)
  const s=line.pack?p.packs.find(x=>sameSize(x,line.pack)):p
  return (s?.recipe||[]).map(rule=>{
    const {material}=rule
    const {name,unit}=byId(db,material)
    return {...rule,name,unit,picks:[]}
  })
}
function picksByLot(o){
  const totals=new Map()
  if(o?.returns||held(o))for(const u of allUses(o.returns?returnState(o).costOrder:o))for(const x of u.picks)
    totals.set(x.lot,(totals.get(x.lot)||0)+x.qty)
  for(const u of shippingUses(o))for(const p of u.picks)totals.set(p.lot,(totals.get(p.lot)||0)+p.qty)
  return totals
}
function rulesByMaterial(lines){
  const rows=new Map()
  for(const [i,l] of lines.entries())for(const u of l.uses||[]){
    const row=rows.get(u.material)||{material:u.material,name:u.name,unit:u.unit,packQty:0,perOrder:0,parts:[]}
    const perOrder=u.mode==='order'
    const qty=perOrder?u.per:required(l,u)
    if(perOrder)row.perOrder=Math.max(row.perOrder,qty)
    else row.packQty+=qty
    row.parts.push({i,u,qty,perOrder})
    rows.set(u.material,row)
  }
  return rows
}
// 一种耗材在整单只有一行汇总。手动值替换该耗材总量，0 表示本单不用。
export function usageRows(o){
  const rows=rulesByMaterial(o.lines)
  for(const u of o.sharedUses||[]){
    const row=rows.get(u.material)||{material:u.material,name:u.name,unit:u.unit,packQty:0,perOrder:0,parts:[]}
    row.shared=u
    rows.set(u.material,row)
  }
  return [...rows.values()].map(row=>{
    const manual=!!row.shared?.manual,auto=row.packQty+row.perOrder
    const qty=manual?row.shared.qty:auto
    const picks=[...row.parts.flatMap(p=>p.u.picks),...row.shared?.picks||[]]
    const cost=picks.reduce((n,x)=>n+x.qty*x.cost,0)
    return {...row,auto,manual,qty,cost,picks}
  })
}
// 按包装领用的成本归该行。共享或手改的成本按相关行成交金额比例分摊，差额落到最后一行。
export function linePackagingCosts(o){
  const shipments=o.services||[]
  if(o.returns)o=returnState(o).costOrder
  const costs=o.lines.map(l=>packagingCost(l)+(l.swapUses||[]).reduce((n,u)=>n+useCost(u),0))
  for(const x of shipments)if(x.ship&&!isSwap(x))for(const u of x.ship.uses)costs[x.index]+=useCost(u)
  for(const group of o.groups||[])linePackagingCosts(group).forEach((value,i)=>{costs[group.indices[i]]+=value})
  if(!o.sharedUses?.length)return costs
  const sales=o.lines.map(l=>Math.round(l.price*Math.round(saleQty(l)*1000)/1000))
  const rules=rulesByMaterial(o.lines)
  for(const u of o.sharedUses){
    const cost=useCost(u)
    if(!cost)continue
    const parts=rules.get(u.material)?.parts.filter(p=>u.manual||p.perOrder)
    const indices=parts?.length?parts.map(p=>p.i):(o.originalLines||o.lines).map((_,i)=>i)
    let weights=sales
    if(o.originalLines&&indices.every(i=>!sales[i]))weights=o.originalLines.map(l=>Math.round(l.price*Math.round(saleQty(l)*1000)/1000))
    const base=indices.reduce((n,i)=>n+weights[i],0)
    let assigned=0,subtotal=0
    for(const i of indices){
      subtotal+=weights[i]
      const acc=subtotal===base?cost:Math.round(cost*(subtotal/base))
      costs[i]+=acc-assigned
      assigned=acc
    }
  }
  return costs
}
function sharedPlan(db,lines,before,overrides){
  check(Array.isArray(overrides)&&overrides.length<=db.materials.length,'手动耗材清单格式有误')
  const shared=new Map()
  for(const r of rulesByMaterial(lines).values())if(r.perOrder){
    const {material,name,unit}=r
    shared.set(material,{material,name,unit,qty:r.perOrder,manual:false,picks:[]})
  }
  for(const {material,qty} of overrides){
    const m=byId(db,material)
    check(m,'请选择有效的耗材')
    check(!shared.get(material)?.manual,'手动耗材重复，请合并用量')
    check(integer(qty,0,999999),'手动耗材用量须为 0 至 999999 的整数')
    const {name,unit}=before?.sharedUses?.find(u=>u.material===material)||m
    shared.set(material,{material,name,unit,qty,manual:true,picks:[]})
  }
  return [...shared.values()]
}
export function planSupplies(db,lines,before,overrides=manualUses(before),wh=before?.wh){
  const prior=picksByLot(before),lots=localLots(db,wh)
  const index=new Map(lots.map(l=>[l.id,l]))
  for(const [id,qty] of prior)index.get(id).qty+=qty
  const plannedLines=lines.map(l=>{
    const uses=planned(db,l,before),out={...l}
    delete out.uses
    if(uses.length)out.uses=uses
    return out
  })
  const sharedUses=sharedPlan(db,plannedLines,before,overrides)
  const needs=[],errors=[],result={lines:plannedLines,sharedUses}
  const rows=usageRows(result)
  for(const row of rows){
    if(!row.manual)for(const part of row.parts)if(!part.perOrder){
      if(!integer(part.qty,1,99999*9999)){errors.push(row.name+' 的用量须折合为整数，可手动填写本单数量');continue}
      needs.push({l:plannedLines[part.i],u:part.u,left:part.qty})
    }
    if(row.shared?.qty)needs.push({u:row.shared,left:row.shared.qty})
  }
  function take(need,lot,max){
    const qty=Math.min(need.left,lot.qty,max)
    if(!qty)return 0
    lot.qty-=qty;need.left-=qty
    const pick=need.u.picks.find(x=>x.lot===lot.id)
    if(pick)pick.qty+=qty
    else need.u.picks.push({lot:lot.id,qty,cost:lot.cost})
    return qty
  }
  // 先保留原行原批次，再复用本单退下的同种耗材，新增部分按先进先出领取。
  if(held(before)){
    const saved=[]
    for(const l of before.lines)for(const u of l.uses||[])for(const x of u.picks)saved.push({l,material:u.material,...x})
    for(const u of before.sharedUses||[])for(const x of u.picks)saved.push({material:u.material,...x})
    for(const exact of [true,false])for(const x of saved)if(x.qty)for(const n of needs){
      if(!n.left||n.u.material!==x.material)continue
      if(exact&&!(x.l&&n.l?sameLine(x.l,n.l):x.l===n.l))continue
      x.qty-=take(n,index.get(x.lot),x.qty)
      if(!x.qty)break
    }
  }
  for(const n of needs)for(const lot of lots){
    if(!n.left)break
    if(lot.material===n.u.material&&lot.qty)take(n,lot,lot.qty)
  }
  const invalid=errors.length>0,usage=usageRows(result)
  for(const row of usage){
    row.available=lots.reduce((n,l)=>n+(l.material===row.material?l.qty:0),0)+row.picks.reduce((n,x)=>n+x.qty,0)
    if(wh&&db.network)for(const other of db.orders)if(other.id!==before?.id&&other.campaign&&other.status==='unpaid'&&(other.wh??1)===wh)
      row.available-=usageRows(other).find(x=>x.material===row.material)?.qty||0
    row.missing=Math.max(0,row.qty-row.available)
    if(row.missing)errors.push(row.name+' 库存不足，还缺 '+row.missing+' '+row.unit)
  }
  return {...result,usage,errors,invalid}
}
export function syncSupplies(db,pairs,action){
  const {op}=action
  for(const [old,o] of pairs){
    const was=held(old),active=held(o)
    if(op==='save'||(!was&&active)){
      const plan=planSupplies(db,o.lines,old,op==='save'?action.p.overrides:undefined,db.network?o.wh??1:undefined)
      check(!plan.invalid&&(!active||!plan.errors.length),plan.errors.join('，'))
      o.lines=plan.lines
      if(plan.sharedUses.length)o.sharedUses=plan.sharedUses
      else delete o.sharedUses
      if(!active)for(const u of allUses(o))u.picks=[]
    }
    const sent=o.services?.find(x=>x.ship&&!old?.services?.[x.id-1]?.ship)
    const a=picksByLot(old),b=picksByLot(o)
    const receipts=new Map(db.supplyMoves.filter(m=>m.lot===m.id).map(m=>[m.id,m]))
    // 换货的旧包装回库和新包装领用分别记账，即使取自同一批次也不相互抵消。
    const issued=new Map()
    if(isSwap(sent))for(const u of issuedUses(sent))for(const p of u.picks)issued.set(p.lot,(issued.get(p.lot)||0)+p.qty)
    for(const lot of new Set([...a.keys(),...b.keys()])){
      const delta=(a.get(lot)||0)-(b.get(lot)||0)+(issued.get(lot)||0)
      if(!delta)continue
      const r=receipts.get(lot)
      pushMove(db,sent?.kind==='mixed'?'mixedIn':isSwap(sent)?'exchangeIn':sent?sent.kind:!was?'sale':!active||o.returns?'refund':'amend',r.material,lot,delta,r.cost,o.id,sent?'售后 #'+sent.id:'')
    }
    for(const [lot,qty] of issued){
      const r=receipts.get(lot)
      pushMove(db,sent.kind==='mixed'?'mixed':'exchange',r.material,lot,-qty,r.cost,o.id,'售后 #'+sent.id)
    }
  }
}
export function readSupplies(input,db,ids){
  if(input.materials===undefined&&input.supplyMoves===undefined)return
  check(Array.isArray(input.materials)&&Array.isArray(input.supplyMoves),'缺少耗材资料或出入库流水')
  const unique=id=>{
    check(integer(id,1,db.seq)&&!ids.has(id),'耗材编号无效或重复')
    ids.add(id)
    return id
  }
  for(const raw of input.materials){
    const m=materialRecord(raw,unique(raw.id))
    check(!db.materials.some(x=>x.name===m.name),'耗材名称重复')
    db.materials.push(m)
  }
  for(const raw of input.supplyMoves){
    const {material,lot,type,qty,order}=raw,id=unique(raw.id)
    const incoming=type==='in'||type==='gain',link=['sale','refund','amend','resend','exchange','exchangeIn','mixed','mixedIn'].includes(type)
    check(Object.hasOwn(supplyTypes,type)&&byId(db,material)&&integer(lot,1,db.seq)&&incoming===(lot===id),'无效的耗材记录')
    check(link?integer(order,1,db.seq):order===0,'耗材关联订单错误')
    check(integer(Math.abs(qty),1,link?40*99999*9999:999999)&&(type==='amend'||(qty>0)===(incoming||type==='refund'||type==='exchangeIn'||type==='mixedIn')),'耗材出入库数量错误')
    db.supplyMoves.push({id,material,lot,type,qty,order,cost:price(raw.cost),date:date(raw.date),note:text(raw.note)})
  }
  lotsOf(db.supplyMoves)
}
function restoredPicks(db,u,status,expected){
  check(Array.isArray(u.picks)&&u.unit===byId(db,u.material)?.unit,'耗材单位或批次错误')
  const picks=u.picks.map(x=>{
    const lot=db.supplyMoves.find(m=>m.id===x.lot&&m.id===m.lot)
    check(lot&&lot.material===u.material&&lot.cost===x.cost,'耗材进价或批次不一致')
    return {lot:x.lot,cost:x.cost,qty:pieces(x.qty)}
  })
  check(integer(expected,0,99999*9999)&&picks.reduce((n,x)=>n+x.qty,0)===(['cancel','unpaid'].includes(status)?0:expected),'订单耗材用量不匹配')
  return picks
}
export function restoreUses(db,raw,line,order){
  if(raw.uses===undefined)return
  check(Array.isArray(raw.uses)&&raw.uses.length,'耗材清单错误')
  const rules=recipe(db,raw.uses).recipe
  line.uses=raw.uses.map((u,i)=>{
    const skip=u.mode==='order'||order.sharedUses?.some(x=>x.material===u.material&&x.manual===true)
    const expected=skip?0:required(line,u)
    const picks=restoredPicks(db,u,order.status,expected)
    return {...rules[i],name:text(u.name,36,true),unit:u.unit,picks}
  })
}
export function restoreShared(db,raw,o){
  const rows=raw.sharedUses===undefined?[]:raw.sharedUses
  check(Array.isArray(rows)&&rows.length<=db.materials.length,'整单耗材清单错误')
  const rules=rulesByMaterial(o.lines),seen=new Set()
  if(rows.length)o.sharedUses=[]
  for(const u of rows){
    check(byId(db,u.material)&&!seen.has(u.material)&&typeof u.manual==='boolean','整单耗材无效或重复')
    seen.add(u.material)
    check(u.manual?integer(u.qty,0,999999):u.qty>0&&u.qty===rules.get(u.material)?.perOrder,'整单耗材用量与规则不一致')
    const picks=restoredPicks(db,u,o.status,u.qty)
    o.sharedUses.push({material:u.material,name:text(u.name,36,true),unit:u.unit,qty:u.qty,manual:u.manual,picks})
  }
  for(const row of rules.values())check(!row.perOrder||seen.has(row.material),'缺少按订单扣减的耗材')
}
export function auditSupplies(db){
  const remaining=new Map(),orders=new Set()
  const add=(id,lot,qty)=>{
    const key=id+'/'+lot
    remaining.set(key,(remaining.get(key)||0)+qty)
  }
  for(const o of db.orders){
    orders.add(o.id)
    for(const [lot,qty] of picksByLot(o))add(o.id,lot,qty)
  }
  for(const m of db.supplyMoves)if(m.order){
    check(orders.has(m.order),'耗材流水关联的订单不存在')
    add(m.order,m.lot,m.qty)
  }
  check([...remaining.values()].every(n=>!n),'订单与耗材流水不一致')
}
export function withDemoSupplies(db){
  const egg=db.products.find(x=>x.id==='egg')
  if(db.materials.length||!egg?.packs.some(x=>x.label==='盒'&&x.size===10))return db
  const refs=[]
  for(const [name,cost,qty,threshold] of [['鸡蛋盒（10枚）',80,100,20],['蛋托（30枚）',50,40,10],['手提袋',20,150,30]]){
    saveMaterial(db,0,{name,cost,threshold,unit:'个',note:'演示耗材'})
    const material=db.seq
    refs.push(name==='手提袋'?{material,per:1,mode:'order'}:{material,per:1})
    adjustMaterial(db,{material,type:'in',qty,cost,date:today(),note:'演示期初库存'})
  }
  for(const s of egg.packs){
    if(s.label==='盒'&&s.size===10)s.recipe=[refs[0],refs[2]]
    if(s.label==='盘'&&s.size===30)s.recipe=[refs[1],refs[2]]
  }
  return db
}
