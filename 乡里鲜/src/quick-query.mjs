import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads'
import {DatabaseSync} from 'node:sqlite'
import {dateStr,total,valid} from './public/domain.js'
import {stopped} from './public/quality.js'
import {reservations} from './public/campaigns.js'

const requireValue=(ok,message='请检查查询条件',status=400)=>{if(!ok)throw Object.assign(Error(message),{status})}
const stale='账本已更新，请从第一页重新查询'
const select=" FROM xl_records WHERE book=? AND kind='orders' AND ended IS NULL"
const number=o=>'XL'+o.date.replaceAll('-','').slice(2)+String(o.id).padStart(4,'0')
function condition(id,p){
  let q=select
  const args=[id]
  const add=(s,v)=>{q+=' AND '+s;args.push(v)}
  if(p.id){
    const match=/^(?:XL\d{6}|#)?(\d{1,16})$/.exec(p.id)
    requireValue(match&&Number.isSafeInteger(+match[1]),'请输入完整 XL 订单号或数字编号')
    add('entity=?',String(+match[1]))
    if(p.id.startsWith('XL'))add("replace(substr(json_extract(payload,'$.date'),3),'-','')=?",p.id.slice(2,8))
  }
  if(p.state){
    requireValue(['paid','unpaid','packed','done','cancel','refund'].includes(p.state))
    add("json_extract(payload,'$.status')=?",p.state)
  }
  if(p.store){
    requireValue(Number.isSafeInteger(+p.store))
    add("json_extract(payload,'$.store')=?",+p.store)
  }
  for(const [field,op] of [['from','>='],['to','<=']])if(p[field]){
    requireValue(valid(p[field]))
    add("json_extract(payload,'$.date')"+op+'?',p[field])
  }
  requireValue(!p.to||!p.from||p.to>=p.from,'结束日期应晚于或等于开始日期')
  return {q,args}
}
export function rollup(sql,id,p){
  const {q,args}=condition(id,p)
  const s={orders:0,active:0,gross:0,returned:0,net:0,fee:0,purchase:0,packaging:0,profit:0}
  for(const r of sql.prepare('SELECT payload'+q).iterate(...args)){
    const order=JSON.parse(r.payload),t=total(order)
    s.orders++
    s.active+=Number(t.active)
    s.returned+=order.returned
    for(const k of ['gross','net','fee','purchase','packaging','profit'])s[k]+=t[k]
  }
  return s
}
if(!isMainThread&&workerData?.xlReport){
  const {path,id,rev,p}=workerData,sql=new DatabaseSync(path,{readOnly:true,timeout:4000})
  try{
    sql.exec('BEGIN')
    if(sql.prepare('SELECT rev FROM books WHERE id=?').get(id)?.rev!==rev)parentPort.postMessage({stale:true})
    else parentPort.postMessage({summary:rollup(sql,id,p)})
  }finally{sql.close()}
}
function cash(sql,id,p,limit){
  const args=[id]
  let q='SELECT number,oid,label,kind,amount,status,created,updated,err FROM wx_jobs WHERE book=?'
  if(p.after){
    const [stamp,no]=p.after.split('|')
    requireValue(stamp&&no)
    q+=' AND (created,number)<(?,?)';args.push(stamp,no)
  }
  const rows=sql.prepare(q+' ORDER BY created DESC,number DESC LIMIT ?').all(...args,limit+1)
  const last=rows[limit-1]
  return {next:rows.length>limit?last.created+'|'+last.number:null,rows:rows.slice(0,limit)}
}
function stock(sql,id,b,rows){
  const held=sql.prepare(`SELECT payload FROM xl_records WHERE book=? AND kind='orders' AND ended IS NULL AND json_extract(payload,'$.status')='unpaid'
     AND json_extract(payload,'$.holdUntil') IS NOT NULL UNION SELECT payload FROM xl_records WHERE book=? AND kind='orders' AND ended IS NULL
     AND json_extract(payload,'$.status')='unpaid' AND json_extract(payload,'$.campaign') IS NOT NULL`)
  const {lots}=reservations({orders:held.all(id,id).map(x=>JSON.parse(x.payload))})
  const sum=sql.prepare(`SELECT sum(CAST(round(json_extract(payload,'$.qty')*1000) AS INTEGER)) n
    FROM xl_records INDEXED BY xl_balance WHERE book=? AND kind='movements' AND kind IN ('movements','supplyMoves') AND ended IS NULL AND json_extract(payload,'$.lot')=?`)
  return rows.map(({payload})=>{
    const l=JSON.parse(payload),p=b.products.find(x=>x.id===l.kind),reserved=lots.get(l.id)||0
    const qty=(sum.get(id,l.id).n||0)/1000
    const state=stopped(b,l.id)?'已停用或隔离':l.expiry&&l.expiry<dateStr()?'已过期':'可用'
    return {id:l.id,batch:l.batch,date:l.date,expiry:l.expiry,name:p.name,unit:p.unit,qty,reserved,state,
      free:state==='可用'?Math.round((qty-reserved)*1000)/1000:0,cost:l.cost}
  })
}
export function quickQueries(sql,path){
  let generation=0,running=0
  const cache=new Map(),jobs=new Map()
  function clear(){cache.clear();generation++}
  function remember(k,result){
    if(cache.size>=48)cache.delete(cache.keys().next().value)
    cache.set(k,result)
    return result
  }
  async function query(id,params){
    const p=Object.fromEntries(params),kind=p.kind||'orders',limit=Number(p.limit||20)
    requireValue(['orders','cash','stock','summary'].includes(kind)&&[20,50,100].includes(limit))
    const {rev,body}=sql.prepare('SELECT rev,body FROM books WHERE id=?').get(id),b=JSON.parse(body)
    requireValue(b.__xlRows,'此演练环境尚未启用行级存储',409)
    requireValue((!p.after&&p.rev===undefined)||Number(p.rev)===rev,stale,409)
    const key=JSON.stringify([generation,id,rev,dateStr(),p])
    if(cache.has(key))return {...cache.get(key),cached:true}
    const info={rev,stores:b.stores.map(({id,name})=>({id,name})),kind}
    if(kind==='cash')return {...info,...cash(sql,id,p,limit)}
    if(kind==='summary'){
      condition(id,p)
      if(jobs.has(key))return jobs.get(key)
      requireValue(!running,'统计任务执行中，请稍后重试',429)
      const gen=generation
      const worker=new Worker(new URL(import.meta.url),{workerData:{xlReport:true,path,id,rev,p},execArgv:[]})
      running++
      const job=new Promise((ok,fail)=>{
        worker.once('message',ok)
        worker.once('error',fail)
        worker.once('exit',()=>fail(Error('统计线程已结束')))
      }).then(data=>{
        requireValue(!data.stale&&gen===generation&&sql.prepare('SELECT rev FROM books WHERE id=?').get(id).rev===rev,stale,409)
        return remember(key,{...info,...data})
      }).finally(()=>{running--;jobs.delete(key)})
      jobs.set(key,job)
      return job
    }
    let {q,args}=kind==='stock'?{q:" FROM xl_records WHERE book=? AND kind='lots' AND ended IS NULL",args:[id]}:condition(id,p)
    if(p.after!==undefined){
      requireValue(p.after!==''&&Number.isSafeInteger(+p.after))
      q+=' AND pos>?';args.push(+p.after)
    }
    const list=sql.prepare('SELECT pos,payload'+q+' ORDER BY pos LIMIT ?').all(...args,limit+1)
    const next=list.length>limit?String(list[limit-1].pos):null,page=list.slice(0,limit)
    const rows=kind==='stock'?stock(sql,id,b,page):page.map(({payload})=>{
      const o=JSON.parse(payload),t=total(o)
      return {id:o.id,no:number(o),date:o.date,customer:o.customer,store:o.store,status:o.status,amount:t.sum,
        returned:o.returned,net:t.net,profit:t.profit,cost:t.cost,fee:t.fee,lines:o.lines.map(l=>{
          const product=b.products.find(p=>p.id===l.kind)
          return (product?.name||l.kind)+' × '+l.qty+(product?.unit||'')
        })}
    })
    return remember(key,{...info,rows,next})
  }
  return {query,clear}
}
