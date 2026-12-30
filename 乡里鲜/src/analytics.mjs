import {Worker} from 'node:worker_threads'
import {largeBook} from './history.mjs'
import {panel} from './panel.mjs'
const busy=()=>Object.assign(Error('分析请求较多，请稍后重试'),{status:429})
export function analytics(filename,sql,requests){
  let generation=0,active=0
  const jobs=new Map(),cache=new Map(),waiting=[]
  const read=sql.prepare('SELECT rev,body FROM books WHERE id=?')
  function run(){
    while(active<2&&waiting.length){
      const {task,resolve,reject}=waiting.shift()
      active++
      const worker=new Worker(new URL('./report-worker.mjs',import.meta.url),{workerData:{...task,filename}})
      const timer=setTimeout(()=>{reject(busy());worker.terminate()},300000)
      worker.once('message',m=>m.error?reject(Object.assign(Error(m.error),{status:m.status})):resolve(m.data))
      worker.once('error',reject)
      worker.once('exit',()=>{
        clearTimeout(timer);active--;run()
        reject(Error('统计线程中断'))
      })
    }
  }
  function schedule(key,task){
    if(cache.has(key))return Promise.resolve(cache.get(key))
    if(jobs.has(key))return jobs.get(key)
    if(waiting.length>=16)return Promise.reject(busy())
    const token=generation
    const job=new Promise((resolve,reject)=>{waiting.push({task,resolve,reject});run()}).then(data=>{
      if(token!==generation)throw Object.assign(Error('账本已刷新，请重新查询'),{status:409})
      if(!task.noCache&&data.rev===task.rev&&JSON.stringify(data).length<400000){
        if(cache.size>=24)cache.delete(cache.keys().next().value)
        cache.set(key,data)
      }
      return data
    }).finally(()=>jobs.delete(key))
    jobs.set(key,job)
    return job
  }
  async function view(id,p){
    const row=read.get(id),{rev}=row,page=p.get('page')
    if(!largeBook(row))return panel(sql,id,p,requests)
    if(page==='customers'&&p.get('customer')){
      const customer=Number(p.get('customer')),offset=Math.max(0,Math.floor(+p.get('cp')||1)-1)*25
      const list=sql.prepare("SELECT payload FROM xl_records INDEXED BY xl_customer WHERE book=? AND kind='orders' AND ended IS NULL AND json_extract(payload,'$.customerId')=? ORDER BY json_extract(payload,'$.date') DESC,json_extract(payload,'$.id') DESC LIMIT 25 OFFSET ?")
      return {rev,db:{orders:list.all(id,customer,offset).map(x=>JSON.parse(x.payload))}}
    }
    const paging=page==='home'||page==='orders'
    const args=new URLSearchParams(p)
    if(paging)args.delete('pn')
    if(paging&&p.get('one')||paging&&p.get('from')&&p.get('to')&&p.get('from')===p.get('to')&&
      !sql.prepare("SELECT 1 FROM xl_records INDEXED BY xl_admin_page WHERE book=? AND kind='orders' AND ended IS NULL AND json_extract(payload,'$.date')=? LIMIT 1 OFFSET 1024").get(id,p.get('from')))return panel(sql,id,p,requests)
    const key=JSON.stringify([generation,id,rev,args.toString()])
    if(!paging)return schedule(key,{id,rev,query:args.toString()})
    // Cache counters independently of page number. Cold reads return their own
    // pinned page even when a new order has committed in the meantime.
    if(cache.has(key))return panel(sql,id,p,requests,cache.get(key))
    const data=await schedule(key+'#'+(p.get('pn')||1),{id,rev,query:p.toString(),noCache:true,paging:true})
    if(data.rev===rev&&read.get(id).rev===rev&&JSON.stringify(data.selection).length<400000){
      if(cache.size>=24)cache.delete(cache.keys().next().value)
      cache.set(key,data.selection)
    }
    return data
  }
  function special(task){
    const rev=read.get(task.id).rev
    return schedule(JSON.stringify([generation,task.type,task.id,task.part,task.user,task.from,task.to,task.days,task.depth,rev,task.plan?.version]),{...task,rev,noCache:true})
  }
  return {view,special,clear(){generation++;cache.clear()},schedule}
}
