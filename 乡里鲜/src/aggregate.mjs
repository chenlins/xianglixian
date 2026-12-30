import {stats,total,dateStr} from './public/domain.js'
import {productSales,plus} from './public/stock.js'
import {swapCash} from './public/returns.js'
import {storeLedger} from './public/storefees.js'
import {profiles} from './public/customers.js'
import {pendingFor} from './public/after.js'
import {orderSource} from './stream.mjs'
import {records} from './history.mjs'

function addStats(dst,row){
  for(const k in row)if(k==='sold'){
    for(const [kind,n] of Object.entries(row.sold))dst.sold[kind]=plus(dst.sold[kind]||0,n)
  }else dst[k]=plus(dst[k],row[k])
}
function addSales(map,list){
  for(const x of list){
    const k=x.packed===undefined?x.kind:JSON.stringify([x.kind,x.label,x.size,x.packed]),z=map.get(k)
    if(!z)map.set(k,x)
    else for(const name of ['net','cost','packaging','qty','salesQty'])if(name in x)z[name]=plus(z[name],x[name])
  }
}
const sorted=m=>[...m.values()].sort((a,b)=>b.net-a.net)
export function aggregate(sql,id,p){
  const page=p.get('page'),home=page==='home',finance=page==='finance'
  if(page!=='orders')for(const k of ['filter','point','keyword','one'])p.delete(k)
  const orders=orderSource(sql,id,p),sum=stats([]),daily=new Map(),sales=new Map(),packs=new Map()
  const stores={},service={extra:0,refund:0,ship:false,recovery:0,reship:0,charged:0,estimate:0}
  let count=0,batch=[]
  function flush(){
    if(!batch.length)return
    addStats(sum,stats(batch))
    addSales(sales,productSales(batch))
    if(home||finance){
      const groups=new Map()
      if(finance)addSales(packs,productSales(batch,true))
      for(const o of batch){
        const key=home?o.date:o.store
        if(!groups.has(key))groups.set(key,[])
        groups.get(key).push(o)
        if(home)continue
        const cash=swapCash(o)
        service.extra+=cash.extra;service.refund+=cash.refund
        if(o.services?.some(c=>c.ship))service.ship=true
        service.recovery+=o.lossCredit||0;service.reship+=o.lossFee||0
        if(o.status==='done')service.charged+=total(o).fee
        if(o.status==='paid'||o.status==='packed')service.estimate+=total(o).fee
      }
      for(const [k,xs] of groups){
        if(home){
          if(!daily.has(k))daily.set(k,{date:k,...stats([])})
          addStats(daily.get(k),stats(xs))
        }else{
          const s=stores[k]??={...stats([]),reship:0,recovery:0}
          addStats(s,stats(xs))
          for(const o of xs){s.recovery+=o.lossCredit||0;s.reship+=o.lossFee||0}
        }
      }
    }
    batch=[]
  }
  for(const o of orders)if(o){count++;batch.push(o);if(batch.length===256)flush()}
  flush()
  return {sum,sales:sorted(sales),daily:[...daily.values()],count,...(finance?{stores,service,packs:sorted(packs)}:{})}
}
export function selectionPage(sql,id,p,aggregate){
  const home=p.get('page')==='home',size=home?6:12
  const number=home?1:Math.max(1,Math.min(Math.ceil(aggregate.count/size),Math.floor(+p.get('pn')||1)))
  if(home){p=new URLSearchParams(p);for(const k of ['filter','point','keyword','one'])p.delete(k)}
  const src=orderSource(sql,id,p),skip=(number-1)*size,rows=[]
  if(!src.filtered){
    const stmt=sql.prepare('SELECT payload FROM xl_records '+(p.get('one')?'':'INDEXED BY xl_admin_page ')+'WHERE '+src.where+src.sort+' LIMIT ? OFFSET ?')
    for(const x of stmt.iterate(...src.args,size,skip))rows.push(JSON.parse(x.payload))
  }else{
    let n=0
    for(const o of src)if(o&&n++>=skip){rows.push(o);if(rows.length===size)break}
  }
  return {orders:rows,selection:{...aggregate,size,number}}
}
export function customerSummary(sql,id,b){
  const counts=new Map(),pending=new Map(),last=new Map()
  function* read(){
    for(const o of records(sql,"INDEXED BY xl_list WHERE book=? AND kind='orders' AND ended IS NULL ORDER BY pos",[id])){
      const k=o.customerId
      counts.set(k,1+(counts.get(k)||0))
      if(pendingFor(o).length){
        if(!pending.has(k))pending.set(k,[])
        pending.get(k).push(o)
      }
      if(total(o).active&&o.date<=today){
        const x=last.get(k)
        if(!x||x.date<o.date||x.date===o.date&&x.id<o.id)last.set(k,{date:o.date,id:o.id,store:o.store})
      }
      yield o
    }
  }
  const today=dateStr()
  return profiles({customers:b.customers,orders:read()},today,false).map(c=>({...c,orderCount:counts.get(c.id)||0,lastStore:last.get(c.id)?.store,orders:pending.get(c.id)||[]}))
}
export function allOrders(sql,id){
  return records(sql,"INDEXED BY xl_list WHERE book=? AND kind='orders' AND ended IS NULL ORDER BY pos",[id])
}
export {accounts as paySummary} from './account-summary.mjs'
