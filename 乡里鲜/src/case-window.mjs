import {requestStream} from './support.mjs'
import {dateStr} from './public/domain.js'

function page(sql,get,query,args,sort){
  const size=get('batch')==='1'?120:12
  const {count}=sql.prepare('SELECT count(*) count '+query).get(...args)
  const number=Math.min(Math.max(1,Math.floor(Number(get('pn'))||1)),Math.max(1,Math.ceil(count/size)))
  const keys=sql.prepare('SELECT k.* '+query+' ORDER BY '+sort+' LIMIT ? OFFSET ?').all(...args,size,(number-1)*size)
  return {keys,count,number,size}
}
const search=(test)=>` AND EXISTS(SELECT 1 FROM xl_records o INDEXED BY xl_current
  LEFT JOIN xl_records p INDEXED BY xl_current ON p.book=o.book AND p.kind='customers' AND p.ended IS NULL AND p.entity=CAST(json_extract(o.payload,'$.customerId') AS TEXT)
  WHERE o.book=k.book AND o.kind='orders' AND o.ended IS NULL AND o.entity=CAST(${test?'k.order_id':'k.oid'} AS TEXT)
  AND (instr(lower(o.payload||' '||coalesce(p.payload,'')||' XL'||replace(substr(json_extract(o.payload,'$.date'),3),'-','')||printf('%04d',CAST(o.entity AS INTEGER))),lower(?))>0
  ${test?"OR instr(lower(k.product),lower(?))>0 OR EXISTS (SELECT 1 FROM xl_request_events e WHERE e.request=k.id AND instr(lower(e.note),lower(?))>0)":''}))`
export function casesPage(sql,id,db,get,request){
  const term=get('keyword').trim(),store=Number(get('point')),f=get('filter'),day=dateStr()
  let q=request?'FROM xl_requests k WHERE k.book=?':'FROM xl_cases k WHERE k.book=?'
  const args=[id],cutoff=new Date(Date.now()-86400000).toISOString()
  if(store){q+=' AND k.'+(request?'store_id':'store')+'=?';args.push(store)}
  if(term){q+=search(request);args.push(term);if(request)args.push(term,term)}
  let result
  if(request){
    const active="state IN ('open','working')"
    if(f==='active'||f==='aged'){q+=' AND '+active;if(f==='aged'){q+=' AND created<=?';args.push(cutoff)}}
    else if(f){q+=" AND (source=? OR state=?)";args.push(f,f)}
    result=page(sql,get,q,args,active+" DESC,CASE WHEN "+active+" THEN created END ASC,updated DESC,id DESC")
    db.queue=sql.prepare(`SELECT count(*) FILTER(WHERE ${active} AND source='customer') buyers,
      count(*) FILTER(WHERE ${active} AND source='store') stores,count(*) FILTER(WHERE ${active} AND created<=?) aged,
      count(*) FILTER(WHERE state='done') done FROM xl_requests WHERE book=?`).get(cutoff,id)
    db.requests=[...requestStream(sql,id,null,result.keys.map(k=>k.id))]
  }else{
    if(f==='due'){q+=" AND waiting=1 AND due<>'' AND due<=?";args.push(day)}
    else if(f){q+=" AND (state=? OR instr(kinds,?)>0)";args.push(f,'|'+f+'|')}
    result=page(sql,get,q,args,"waiting DESC,priority,day DESC,oid DESC,n")
    db.queue=sql.prepare(`SELECT count(*) FILTER(WHERE waiting AND instr(kinds,'|resend|')) resend,
      count(*) FILTER(WHERE waiting AND instr(kinds,'|exchange|')) exchange,
      count(*) FILTER(WHERE waiting AND due<>'' AND due<=?) due,count(*) FILTER(WHERE state='done') done,
      coalesce(sum(cost),0) cost FROM xl_cases WHERE book=?`).get(day,id)
    db.queue.cases=result.keys.map(k=>[k.oid,k.n])
  }
  const read=(kind,ids)=>sql.prepare("SELECT payload FROM xl_records INDEXED BY xl_current WHERE book=? AND kind=? AND ended IS NULL AND entity IN (SELECT value FROM json_each(?))").all(id,kind,JSON.stringify(ids.map(String))).map(r=>JSON.parse(r.payload))
  db.orders=read('orders',result.keys.map(x=>request?x.order_id:x.oid))
  db.customers=read('customers',db.orders.map(o=>o.customerId))
  const {keys,...selection}=result
  return selection
}
