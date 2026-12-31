import {Worker} from 'node:worker_threads'
import {dateStr,shift} from './public/domain.js'
import {profiles} from './public/customers.js'
import {serviceRows} from './public/after.js'
import {requestStream} from './support.mjs'
import {balances} from './trade-window.mjs'

export const largeBook=row=>Object.values(JSON.parse(row.body).__xlRows||{}).some(n=>n>4096)
export const serviceTest="(json_array_length(payload,'$.services')>0 OR json_array_length(payload,'$.returns')>0 OR json_extract(payload,'$.returned')>0)"
const orders="book=? AND kind='orders' AND ended IS NULL"
const active="json_extract(payload,'$.status') IN ('paid','packed','done')"
const date="json_extract(payload,'$.date')"
export function records(sql,where,args){
  const stmt=sql.prepare("SELECT payload FROM xl_records "+where)
  return {
    *[Symbol.iterator](){for(const x of stmt.iterate(...args))yield JSON.parse(x.payload)},
    find(fn){for(const o of this)if(fn(o))return o},
    some(fn){for(const o of this)if(fn(o))return true;return false},
    reduce(fn,val){for(const o of this)val=fn(val,o);return val},
    filter(fn){const out=[];for(const o of this)if(fn(o))out.push(o);return out}
  }
}
export function historyView(sql,id,{rev,body},day,type){
  const db=JSON.parse(body)
  delete db.__xlRows
  if(type==='care'&&!day)day=dateStr()
  if(!day)return {rev,db}
  const rows=(kind,test='1',...args)=>records(sql,'WHERE book=? AND kind=? AND ended IS NULL AND '+test+' ORDER BY pos',[id,kind,...args])
  const interval=(a,b)=>records(sql,`INDEXED BY xl_admin_page WHERE ${orders} AND ${date} BETWEEN ? AND ?`,[id,a,b])
  db.lots=[...rows('lots')]
  db.movements=balances(sql,id,'movements',rev)
  if(type==='care'){
    db.requests=[]
    const hasRequests=!!sql.prepare('SELECT 1 FROM xl_requests WHERE book=? LIMIT 1').get(id)
    db.eachProfile=function*(today,collect){
      for(const c of rows('customers')){
        const list=records(sql,`INDEXED BY xl_customer WHERE ${orders} AND json_extract(payload,'$.customerId')=? ORDER BY pos`,[id,c.id])
        const collected=collect()
        const requestOrders=sql.prepare("SELECT DISTINCT CAST(o.entity AS INTEGER) oid FROM xl_records o INDEXED BY xl_customer CROSS JOIN xl_requests r INDEXED BY xl_history ON r.book=o.book AND r.order_id=CAST(o.entity AS INTEGER) WHERE o.book=? AND o.kind='orders' AND o.ended IS NULL AND json_extract(o.payload,'$.customerId')=? ORDER BY o.pos")
        let batch=[]
        const apply=()=>{for(const r of requestStream(sql,id,batch))collected.issue(r.orderId,r);batch=[]}
        if(hasRequests)for(const {oid} of requestOrders.iterate(id,c.id)){batch.push(oid);if(batch.length===128)apply()}
        if(batch.length)apply()
        const [r]=profiles({customers:[c],orders:list},today,false,collected.add)
        r.collected=collected
        r.servicesForCare=(function*(){
          const queue=sql.prepare("SELECT o.payload,k.n FROM xl_cases k CROSS JOIN xl_records o INDEXED BY xl_current ON o.book=k.book AND o.kind='orders' AND o.ended IS NULL AND o.entity=CAST(k.oid AS TEXT) WHERE k.book=? AND k.buyer=? ORDER BY k.waiting DESC,k.priority,k.day DESC,k.oid DESC,k.n")
          for(const x of queue.iterate(id,c.id))yield serviceRows([JSON.parse(x.payload)])[x.n]
        })()
        yield r
      }
    }
    return {rev,db}
  }
  db.customers=[...rows('customers')]
  const forecast=type==='forecast'
  db.orders=interval(shift(day,forecast?-160:-42),shift(day,forecast?30:1))
  const services=records(sql,`INDEXED BY xl_current WHERE ${orders} AND entity IN (
    SELECT CAST(oid AS TEXT) FROM xl_cases WHERE book=? AND waiting=1
    ${forecast?'':' UNION SELECT CAST(oid AS TEXT) FROM xl_cases WHERE book=? AND closed>=? UNION SELECT CAST(oid AS TEXT) FROM xl_cases WHERE book=? AND day=?'})`,
    forecast?[id,id]:[id,id,id,day,id,day])
  function* matching(){
    for(const o of services)for(const x of serviceRows([o])){
      const c=x.c
      if(forecast?c.state==='pending':c.date<=day&&(c.state==='pending'||c.closed>=day||(c.closed||c.date)===day))yield x
    }
  }
  db.serviceHistory=matching()
  if(!forecast){
    db.forDay=d=>interval(d,d)
    db.requests=requestStream(sql,id,null,null,new Date(Date.parse(day)-28800000).toISOString())
    db.expenses=[...rows('expenses',date+' BETWEEN ? AND ?',shift(day,-6),day)]
    for(const kind of ['movements','supplyMoves']){
      const list=[],sums=new Map()
      for(const m of rows(kind,date+'<=?',day)){
        if(m.type==='loss'){list.push(m);continue}
        const k=kind==='movements'?m.lot:m.material
        const item=sums.get(k)||{...m,qty:0}
        item.qty=Math.round((item.qty+m.qty)*1000)/1000
        sums.set(k,item)
      }
      db[kind]=list.concat([...sums.values()])
    }
    db.priorBuyers=buyers=>{
      const stmt=sql.prepare(`SELECT 1 FROM xl_records INDEXED BY xl_customer WHERE ${orders} AND json_extract(payload,'$.customerId')=? AND ${date}<? AND ${active} LIMIT 1`)
      return new Set([...buyers].filter(c=>stmt.get(id,c,day)))
    }
    db.lastSale=()=>sql.prepare(`SELECT ${date} d FROM xl_records INDEXED BY xl_admin_page WHERE ${orders} AND ${date}<? AND ${active} ORDER BY ${date} DESC LIMIT 1`).get(id,day)?.d||null
  }
  return {rev,db}
}
// The worker may finish while a supervisor is comparing a private database.
// Only the serialized clock (or an explicit foreground request) may persist
// a result in an HA process. Stale results never replace a newer plan.
export function careInbox(sql,care,dayNow=dateStr){
  const pending=new Map()
  function save(id,day,{rev,body},strict=false){
    const current=sql.prepare('SELECT rev FROM books WHERE id=?').get(id)
    if(!current||current.rev!==rev||dayNow()!==day){
      if(strict)throw Object.assign(Error('分析期间账本已更新，请刷新'),{status:409})
      return
    }
    const prev=care.state.get(id)
    if(prev?.day===day&&prev.rev===rev)return
    care.save.run(id,day,rev,new Date().toISOString(),body)
  }
  return {
    stage(id,day,result){pending.set(id,{day,result})},
    flush(){
      for(const [id,{day,result}] of pending){
        save(id,day,result)
        pending.delete(id)
      }
    },
    save
  }
}
const running=new Map()
export async function planCare(filename,sql,id,care,inbox=careInbox(sql,care),defer=false){
  const row=sql.prepare('SELECT body,rev FROM books WHERE id=?').get(id)
  if(!largeBook(row))return care.update(id)
  const day=dateStr(),prev=care.state.get(id)
  if(prev?.day===day&&prev.rev===row.rev)return
  const key=JSON.stringify([filename,id,day])
  let job=running.get(key)
  if(!job){
    job=new Promise((ok,fail)=>{
      const worker=new Worker(new URL('./care-worker.mjs',import.meta.url),{workerData:{filename,id,day}})
      worker.once('message',ok)
      worker.once('error',fail)
      worker.once('exit',()=>fail(Error('客户分析线程已退出')))
      worker.unref()
    }).finally(()=>running.delete(key))
    running.set(key,job)
  }
  const result=await job
  if(defer)inbox.stage(id,day,result)
  else inbox.save(id,day,result,true)
}
export {cashOpening} from './opening.mjs'
