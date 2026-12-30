import {dateStr,total} from './public/domain.js'
import {settlementLine,storeStatement} from './public/storefees.js'
import {accounts} from './account-summary.mjs'

const decode=r=>JSON.parse(r.payload)
const num=x=>Number.isSafeInteger(+x)&&+x>0?+x:0
const ids=xs=>JSON.stringify(xs.map(String))
function linked(sql,id,kind,select,params){
  return sql.prepare(`SELECT payload FROM xl_records INDEXED BY xl_current WHERE book=? AND kind=? AND ended IS NULL AND entity IN (${select}) ORDER BY pos`)
    .all(id,kind,...params).map(decode)
}
function fetchRows(sql,id,keys){
  const index=new Map(keys.map(x=>[x.oid,x.paid]))
  const orders=linked(sql,id,'orders','SELECT value FROM json_each(?)',[ids([...index.keys()])])
  const rows=orders.map(o=>settlementLine(o,total,index))
  if(rows.length!==index.size||rows.some(x=>!x))throw Error('订单与结算索引不一致')
  return {orders,rows:new Map(rows.map(r=>[r.id,r]))}
}
// Store credit is consumed in the same order as planStore, with no reload of
// closed invoices. The tail outside the chosen amount cannot affect a payment.
function creditRows(sql,id,store,amount){
  const result=[]
  for(const x of sql.prepare('SELECT oid,paid,remain FROM xl_earned WHERE book=? AND store=? AND remain<0 ORDER BY changed,oid').iterate(id,store)){
    if(amount<=0)break
    result.push(x)
    amount+=x.remain
  }
  return result
}
export function payScope(sql,id,a){
  if(!Number.isSafeInteger(a.store)||!Number.isSafeInteger(a.amount)||a.amount<=0||!Array.isArray(a.items))throw Error('请核对门店与本次结算金额')
  const keys=sql.prepare('SELECT oid,paid FROM xl_earned WHERE book=? AND store=? AND oid IN (SELECT value FROM json_each(?))')
    .all(id,a.store,JSON.stringify(a.items.map(x=>x.id)))
  keys.push(...creditRows(sql,id,a.store,a.amount))
  if(typeof a.ref==='string'&&a.ref.trim()&&sql.prepare("SELECT 1 FROM xl_records INDEXED BY xl_bill_ref WHERE book=? AND kind='storeBills' AND ended IS NULL AND json_extract(payload,'$.method')=? AND json_extract(payload,'$.ref')=? LIMIT 1").get(id,a.method||'',a.ref.trim()))throw Error('该门店结算凭证已登记')
  const {rows}=fetchRows(sql,id,keys)
  const sorted=[...rows.values()].sort((x,y)=>x.due.localeCompare(y.due)||x.id-y.id)
  return {id:a.store,rows:sorted,credit:sorted.reduce((n,r)=>n+Math.max(0,-r.remaining),0)}
}

export function feePage(sql,id,db,get,size=100,client=false){
  const store=num(get('store')),status=get('status'),bill=num(get('bill')),term=String(get('q')||'').trim().toLowerCase()
  const list=accounts(sql,id,db,store),map=new Map(list.map(a=>[a.id,a]))
  const page={start:0,count:0,size},bills=[]
  const range=(where,params,order)=>{
    page.count=sql.prepare('SELECT count(*) n FROM '+where).get(...params).n
    page.start=Math.min(num(get('offset')),Math.max(0,Math.floor((page.count-1)/size)*size))
    return sql.prepare('SELECT '+(status==='bills'?'payload':'oid,paid,remain')+' FROM '+where+' ORDER BY '+order+' LIMIT ? OFFSET ?').all(...params,size,page.start)
  }
  if(status==='bill'||status==='bills'){
    const where="xl_records WHERE book=? AND kind='storeBills' AND ended IS NULL"+(store?" AND json_extract(payload,'$.store')=?":"")
    const params=store?[id,store]:[id]
    const selected=status==='bill'?sql.prepare('SELECT payload FROM '+where+' AND entity=?').all(...params,String(bill)):range(where,params,'pos')
    for(const item of selected){
      const b=decode(item)
      if(!map.has(b.store))throw Error('门店账单不匹配')
      map.get(b.store).bills.push(b);bills.push(b)
    }
  }
  const params=store?[id,store]:[id]
  let where='xl_earned WHERE book=?'+(store?' AND store=?':'')
  if(status==='bill'||status==='bills'){
    where+=' AND oid IN (SELECT value FROM json_each(?))'
    params.push(JSON.stringify(bills.flatMap(b=>b.lines.map(x=>x.id))))
  }else if(['open','pay','due'].includes(status)){
    where+=' AND remain>0'
    if(status==='due'){where+=' AND due<=?';params.push(dateStr())}
  }else if(status==='credit')where+=' AND remain<0'
  else if(status==='closed')where+=' AND remain=0'
  if(term&&!['pay','bill','bills'].includes(status)){
    where+=" AND instr(lower(no||' '||coalesce((SELECT json_extract(value,'$.name') FROM json_each(?) WHERE json_extract(value,'$.id')=xl_earned.store),'')),?)>0"
    params.push(JSON.stringify(list.map(({id,name})=>({id,name}))),term)
  }
  const keys=status==='bill'||status==='bills'?sql.prepare('SELECT oid,paid FROM '+where).all(...params):
    range(where,params,status==='pay'?'due,oid':'(remain<>0) DESC,day DESC,oid DESC')
  if(status==='pay')keys.push(...creditRows(sql,id,store,keys.reduce((n,x)=>n+x.remain,0)))
  const loaded=fetchRows(sql,id,keys)
  for(const x of keys){
    const r=loaded.rows.get(x.oid)
    if(!r)throw Error('没有找到对应的核销单')
  }
  const source=new Map(loaded.orders.map(o=>[o.id,o]))
  for(const x of keys)map.get(source.get(x.oid).store).rows.push(loaded.rows.get(x.oid))
  if(client){
    const trips=linked(sql,id,'trips',"SELECT entity FROM xl_refs WHERE book=? AND tag='leg' AND ref IN (SELECT value FROM json_each(?))",[id,JSON.stringify(keys.map(x=>x.oid))])
    const campaigns=linked(sql,id,'campaigns','SELECT value FROM json_each(?)',[ids(loaded.orders.map(o=>o.campaign).filter(Boolean))])
    const statement=storeStatement({orders:loaded.orders,trips,campaigns},total,store,map.get(store))
    if(status==='bills')statement.rows=[]
    return {...statement,page:{...page,mode:status==='bills'?'bills':'orders'}}
  }
  return {payout:list,feeWindow:page,bills}
}
