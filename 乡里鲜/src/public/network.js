import {ranked,candidates,quoteOf,readQuote} from './routing.js'
import {balances,goodsFree,warehouseOf} from './bins.js'
import {planSupplies,usageRows} from './materials.js'
import {balanceRows} from './stock.js'
import {countable} from './packs.js'
import {valid,dateStr} from './domain.js'

const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const find=(rows,id)=>rows.find(r=>r.id===id)
const text=(s='',n=40)=>{check(typeof s==='string'&&s.trim().length<=n,'请核对名称或备注长度');return s.trim()}
const distinct=a=>Array.isArray(a)&&new Set(a).size===a.length
export const emptyNetwork=()=>({warehouses:[{id:1,name:'默认仓',address:''}],areas:[],moves:[]})
export const network=db=>db.network||emptyNetwork()
export const warehouseName=(db,id=1)=>find(network(db).warehouses,id)?.name||'默认仓'
export const areaName=(db,id)=>find(network(db).areas,id)?.name||'未分区'
export const dispatchText=(db,o)=>db.network?[o.area?areaName(db,o.area):'',warehouseName(db,o.wh)].filter(Boolean).join(' · '):''
const tags=s=>s.split(/[、，,\s]+/).filter(Boolean)
export function route(db,store,community=''){
  const {warehouses,areas}=network(db)
  const point=find(db.stores,store)
  const match=value=>areas.flatMap(a=>tags(a.keywords).filter(k=>value.includes(k)).map(k=>({a,k})))
    .sort((l,r)=>r.k.length-l.k.length)[0]?.a
  const area=areas.find(a=>a.stores.includes(store))||match(point?.address||'')||match(String(community||''))
  return {area:area?.id||0,priority:area?.priority||warehouses.map(w=>w.id)}
}
function clean(db,key,p,id){
  const {warehouses,areas}=db.network
  const name=text(p.name)
  check(name&&!db.network[key].some(x=>x.id!==id&&x.name===name),'名称为空或已使用')
  if(key==='warehouses')return {id,name,address:text(p.address,160)}
  const {priority,stores}=p,keywords=text(p.keywords,240)
  check(distinct(priority)&&priority.length&&priority.every(n=>find(warehouses,n)),'按优先顺序选择仓库，不能重复')
  check(distinct(stores)&&stores.every(s=>find(db.stores,s)),'请检查区域内门店')
  for(const a of areas)if(a.id!==id){
    check(!a.stores.some(s=>stores.includes(s)),'门店已归属「'+a.name+'」，请先解除原绑定')
    check(!tags(keywords).some(k=>tags(a.keywords).includes(k)),'地址关键词与「'+a.name+'」重复')
  }
  return {id,name,priority:[...priority],stores:[...stores],keywords}
}
function transfer(db,p,id,date,restore=false){
  const {from,to,lot,material,qty}=p
  check(valid(date)&&date<=dateStr()&&typeof material==='boolean'&&from!==to&&[from,to].every(n=>find(db.network.warehouses,n)),'请核对调拨日期、调出仓和调入仓')
  const batch=material?db.supplyMoves.find(m=>m.lot===lot&&m.id===lot):find(balanceRows(db),lot)
  check(batch&&date>=batch.date&&(!batch.expiry||date<=batch.expiry),'批次不存在或已过期')
  check(restore||!batch.stopped,'该批次已暂停出库，不能调拨')
  const unit=material?'':find(db.products,batch.kind).unit
  check(typeof qty==='number'&&qty>0&&qty<=999999&&Math.round(qty*1000)/1000===qty&&(!(material||countable(unit))||Number.isInteger(qty)),'请输入有效的最小单位数量，件数须为整数')
  return {id,date,from,to,material,lot,qty,note:text(p.note,180)}
}
export function networkChange(db,a){
  db.network??=emptyNetwork()
  if(a.action==='transfer'){
    db.network.moves.unshift(transfer(db,a.p,++db.seq,dateStr()))
    return
  }
  check(['warehouses','areas'].includes(a.action),'未知仓库操作')
  const rows=db.network[a.action],old=find(rows,a.id)
  check(!a.id||old,'仓库或区域不存在')
  const row=clean(db,a.action,a.p,old?.id||rows.length+1)
  if(old)Object.assign(old,row)
  else rows.push(row)
}
export function localStock(db){
  const goods=balances(db),free=goodsFree(db),bags=balances(db,true),held=new Map()
  for(const o of db.orders)if(o.campaign&&o.status==='unpaid')for(const x of usageRows(o)){
    const k=warehouseOf(o)+'/'+x.material
    held.set(k,(held.get(k)||0)+x.qty)
  }
  const lots=balanceRows(db),rows=[]
  const supplies=db.supplyMoves.filter(m=>m.id===m.lot).sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id)
  for(const {id:wh} of network(db).warehouses){
    for(const l of lots){
      const qty=goods(wh,l.id),available=free(wh,l.id),p=find(db.products,l.kind)
      check(available>=0,p.name+' 已被团购预占，请先核对调出仓可用库存')
      if(!qty)continue
      rows.push({wh,lot:l.id,material:false,name:p.name,unit:p.unit,batch:l.batch,cost:l.cost,qty,free:available,expiry:l.expiry,
        stopped:l.stopped?'暂停出库':l.expiry&&l.expiry<dateStr()?'已过期':''})
    }
    for(const m of supplies){
      const qty=bags(wh,m.id)
      if(!qty)continue
      const p=find(db.materials,m.material),k=wh+'/'+m.material,n=held.get(k)||0,cut=Math.min(n,qty)
      held.set(k,n-cut)
      rows.push({wh,lot:m.id,material:true,name:p.name,unit:p.unit,batch:'耗材 #'+m.id,cost:m.cost,qty,free:qty-cut})
    }
  }
  check(![...held.values()].some(Boolean),'仓内耗材已被团购预占，请核对可用数量')
  return rows
}
export function assign(db,o,old,a){
  if(!db.network)return
  if(old&&(old.status!=='unpaid'||old.campaign||a.op==='move'&&a.to!=='paid')){
    if(old.wh){o.wh=old.wh;o.area=old.area||0}
    return
  }
  const region=route(db,o.store,o.community),area=region.area
  const priority=ranked(db,o.store,region.priority)
  const need=new Map(),free=goodsFree(db,o.id)
  for(const l of o.lines)if(l.lot)need.set(l.lot,(need.get(l.lot)||0)+Math.round(l.qty*1000))
  const wh=priority.find(id=>[...need].every(([lot,n])=>n<=Math.round(free(id,lot)*1000))&&
    !planSupplies(db,o.lines,old,a.p?.overrides,id).errors.length)
  check(wh,'配送区域内没有能整单发货的仓库，请核对所选批次、耗材或先调拨')
  o.wh=wh;o.area=area
  const offer=quoteOf(candidates(db,o.store,priority).find(x=>x.id===wh))
  if(offer)o.routeQuote=offer
  else delete o.routeQuote
}
export function auditNetwork(db){
  if(!db.network)return
  const {warehouses,areas}=db.network
  const validWh=id=>!!find(warehouses,id)
  for(const a of areas)check(a.stores.every(s=>find(db.stores,s)),'请先从配送区域解绑门店')
  for(const row of [...db.orders,...db.purchases||[],...db.movements,...db.supplyMoves]){
    check(validWh(warehouseOf(row))&&(!row.area||find(areas,row.area)),'仓库或配送区域不存在')
  }
  localStock(db)
}
export function restoreNetwork(input,db,ids){
  if(input.network===undefined)return
  const n=input.network
  check(n&&Array.isArray(n.warehouses)&&n.warehouses.length&&Array.isArray(n.areas)&&Array.isArray(n.moves),'仓库结构无效')
  db.network={warehouses:[],areas:[],moves:[]}
  for(const k of ['warehouses','areas'])for(const p of n[k]){
    check(p.id===db.network[k].length+1,'仓库或区域编号无效')
    db.network[k].push(clean(db,k,p,p.id))
  }
  for(const m of n.moves){
    check(Number.isSafeInteger(m.id)&&m.id>0&&m.id<=db.seq&&!ids.has(m.id),'调拨单编号无效或重复')
    ids.add(m.id)
    db.network.moves.push(transfer(db,m,m.id,m.date,true))
  }
  for(const k of ['orders','movements','supplyMoves','purchases']){
    const map=new Map((input[k]||[]).map(x=>[x.id,x]))
    for(const row of db[k]||[]){
      const raw=map.get(row.id)
      if(raw.wh!==undefined){
        check(Number.isInteger(raw.wh)&&!row.order,'无效仓库引用')
        row.wh=raw.wh
      }
      if(k==='orders'&&raw.routeQuote)row.routeQuote=readQuote(raw.routeQuote)
      if(k==='orders'&&raw.area!==undefined){
        check(Number.isInteger(raw.area),'无效配送区域')
        row.area=raw.area
      }
    }
  }
  auditNetwork(db)
}
