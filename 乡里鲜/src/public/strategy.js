// 店主维护的采价、交付条件和候选区域。只保存原始依据，建议随账本实时重算。
import {dateStr,valid} from './domain.js'
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const find=(rows,id)=>rows.find(x=>x.id===id)
const num=(x,min,max)=>{
  check(Number.isSafeInteger(x)&&x>=min&&x<=max,'请输入 '+min+' 至 '+max+' 范围内的整数')
  return x
}
const text=(s,n=50,optional=false)=>{
  check(typeof s==='string'&&s.trim().length<=n&&(optional||s.trim())&&!/[\0\r\n]/.test(s),'请核对来源、小区或候选地址')
  return s.trim()
}
export const areaKey=s=>(s||'').trim().replace(/\s+/g,'')
export const emptyStrategy=()=>({policy:{margin:15,marketDays:14,lead:2,batch:3,minBuyers:8,minOrders:20},markets:[],terms:[],sites:[],applied:[]})
function policy(p){
  return {margin:num(p.margin,0,60),marketDays:num(p.marketDays,1,90),lead:num(p.lead,0,30),
    batch:num(p.batch,1,30),minBuyers:num(p.minBuyers,1,10000),minOrders:num(p.minOrders,1,100000)}
}
function checkKind(db,p){
  const item=find(db.products,p.kind)
  check(item&&item.unit===p.unit,'商品或计量单位已改变，请刷新')
  return {kind:item.id,unit:item.unit}
}
function market(db,p){
  check(valid(p.date)&&p.date<=dateStr(),'采价日期不可晚于今天')
  return {...checkKind(db,p),date:p.date,price:num(p.price,1,1000000),source:text(p.source,60)}
}
function condition(db,p,restore=false){
  const vendor=find(db.suppliers,p.supplier)
  check(vendor&&(restore||vendor.enabled),'请核对供应商')
  check(valid(p.date)&&p.date<=dateStr()&&valid(p.until)&&p.until>=p.date&&(restore||p.until>=dateStr()),'请核对报价日期和有效期')
  return {...checkKind(db,p),supplier:p.supplier,cost:num(p.cost,1,1000000),date:p.date,until:p.until,
    lead:num(p.lead,0,30),life:num(p.life,1,3650),minimum:num(p.minimum,1,99999)}
}
function site(db,p){
  const area=areaKey(text(p.area,50))
  check(p.store===0||find(db.stores,p.store),'对应门店不存在')
  return {area,store:p.store,address:text(p.address,100,true),share:num(p.share,1,100),fixed:num(p.fixed,0,100000000),
    trip:num(p.trip,0,10000000),frequency:num(p.frequency,0,100)}
}
const keys={markets:x=>JSON.stringify([x.kind,x.date,x.source]),terms:x=>x.kind+'/'+x.supplier,sites:x=>x.area}
const limits={markets:5000,terms:4000,sites:3000}
function put(data,k,x){
  const key=keys[k],rows=data[k]
  const i=rows.findIndex(r=>key(r)===key(x))
  if(i<0)check(rows.length<limits[k],'记录过多，请先清理旧数据')
  if(i>=0)rows.splice(i,1)
  rows.unshift(x)
}
export function strategyChange(db,{action,p}){
  const data=structuredClone(db.strategy||emptyStrategy())
  if(action==='policy')data.policy=policy(p)
  else if(action==='markets'){
    check(Array.isArray(p)&&p.length>0&&p.length<=200,'一次录入 1 至 200 条行情')
    for(const row of p)put(data,'markets',market(db,row))
  }else if(action==='terms'){
    const x=condition(db,p)
    put(data,'terms',x)
    find(db.suppliers,x.supplier).quotes[x.kind]=x.cost
  }else if(action==='sites')put(data,'sites',site(db,p))
  else if(action==='remove'){
    check(Object.hasOwn(limits,p.table)&&Array.isArray(data[p.table]),'未知资料类型')
    const rows=data[p.table]
    rows.splice(num(p.index,0,rows.length-1),1)
  }else throw Error('未知优化设置')
  db.strategy=data
}
export function guardStrategy(db,a){
  const data=db.strategy
  if(!data)return
  if(a.op==='product'&&a.id&&a.p.unit!==find(db.products,a.id)?.unit)
    check(![...data.terms,...data.markets].some(x=>x.kind===a.id),'请先清除该商品的行情和交付条件，再修改单位')
  if(a.op==='delete'&&a.k==='suppliers')check(!data.terms.some(t=>t.supplier===a.id),'请先清除关联的供应商交付条件')
  if(a.op==='delete'&&a.k==='stores')check(!data.sites.some(s=>s.store===a.id),'请先解除选址资料中的门店覆盖关系')
}
// 当日重算仍使用首次调整前的售价，避免反复确认导致同一组信号叠加。
const stamp=x=>JSON.stringify([x.kind,x.unit,x.label,x.size])
export function logPrice(db,entry){
  const data=db.strategy??=emptyStrategy()
  data.applied=[entry,...(data.applied||[]).filter(x=>x.day===entry.day&&stamp(x)!==stamp(entry))]
}
export function readStrategy(input,db){
  if(input.strategy===undefined)return
  const src=input.strategy,data={policy:policy(src.policy)}
  check(Array.isArray(src.applied)&&src.applied.length<=100000,'缺少调价记录')
  data.applied=src.applied.map(x=>{
    check(valid(x.day)&&x.day<=dateStr()&&find(db.products,x.kind)&&Number.isFinite(x.size)&&x.size>=0&&x.size<=99999,'调价记录无效')
    return {day:x.day,kind:x.kind,unit:text(x.unit,10),label:text(x.label,10),size:x.size,old:num(x.old,1,1000000),price:num(x.price,1,1000000)}
  })
  check(new Set(data.applied.map(stamp)).size===data.applied.length,'调价记录重复')
  for(const [k,parse] of Object.entries({markets:market,terms:condition,sites:site})){
    check(Array.isArray(src[k])&&src[k].length<=limits[k],'优化资料备份无效')
    data[k]=src[k].map(x=>parse(db,x,true))
    check(new Set(data[k].map(keys[k])).size===data[k].length,'优化资料存在重复项')
  }
  db.strategy=data
}
