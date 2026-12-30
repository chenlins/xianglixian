import {DatabaseSync} from 'node:sqlite'
import {pipeline} from 'node:stream/promises'
import {setImmediate as pause} from 'node:timers/promises'
import {exportPurchases} from './purchase-window.mjs'
import {settlementLine,billNo} from './public/storefees.js'
import {allOrders} from './aggregate.mjs'
import {streamOpening} from './public/funds.js'
import {lazyBook} from './book-rows.mjs'
import {emptyNetwork} from './public/network.js'
import {emptyStrategy} from './public/strategy.js'
import {emptyFamily} from './public/family.js'
import {emptyPartners} from './public/partnership.js'
import {emptyDeals} from './public/deals.js'
import {emptyPickup} from './public/pickup.js'
import {emptySchedule} from './public/scheduler.js'
import {emptyMotor} from './public/motor.js'
import {requestStream} from './support.mjs'
import {matches} from './panel.mjs'
import {total,valid} from './public/domain.js'

export const legacy=Symbol('legacy snapshot')
const cell=v=>'"'+(typeof v==='string'&&/^\s*[=+@\-\t\r]/.test(v)?"'":'')+String(v??'').replaceAll('"','""')+'"'
const csv=values=>values.map(cell).join(',')+'\r\n'
const list="SELECT payload FROM xl_records INDEXED BY xl_list WHERE book=? AND kind=? AND ended IS NULL ORDER BY pos"
const check=(ok,message)=>{if(!ok)throw Error(message)}
function legacyDefaults(db){
  return {...db,losses:db.losses||[],transit:db.transit||{moves:[],splits:[]},schedule:db.schedule||emptySchedule(),motor:db.motor||emptyMotor(),routing:db.routing||null,network:db.network||emptyNetwork(),strategy:db.strategy||emptyStrategy(),family:db.family||emptyFamily(),partners:db.partners||emptyPartners(),deals:db.deals||emptyDeals(),channels:db.channels||[],funds:db.funds,pickup:db.pickup||emptyPickup(),quality:db.quality||{gate:false,events:[]},trips:db.trips||[],campaigns:db.campaigns||[],storeVersion:1,storeBills:db.storeBills||[],termsVersion:1,settlements:db.settlements||[],settlementVersion:1,purchases:db.purchases||[]}
}
function* whole(sql,id,db,meta){
  const counts=db.__xlRows||{}
  delete db.__xlRows
  if(meta.version===36){
    db=legacyDefaults(db)
    if(!db.funds){
      const source=lazyBook(sql,id,meta.rev,sql.prepare('SELECT body FROM books WHERE id=?').get(id).body)
      if(counts.orders!==undefined)source.orders=allOrders(sql,id)
      sql.exec('CREATE TEMP TABLE opening(payload TEXT)')
      const put=sql.prepare('INSERT INTO opening VALUES (?)')
      streamOpening(source,total,x=>put.run(JSON.stringify(x)))
      db.funds={version:1,base:[],events:[]}
      counts['funds.base']=-1
    }
  }
  const statement=sql.prepare(list)
  function* object(obj,prefix=''){
    yield '{'
    let sep=''
    for(const [k,v] of Object.entries(obj)){
      const key=prefix+k
      yield sep+JSON.stringify(k)+':'
      sep=','
      if(Object.hasOwn(counts,key)){
        yield '['
        let n=0
        for(const {payload} of counts[key]===-1?sql.prepare('SELECT payload FROM opening ORDER BY rowid').iterate():statement.iterate(id,key))yield (n++?',':'')+payload
        check(counts[key]===-1||n===counts[key],'账本行数异常')
        yield ']'
      }else if(!prefix&&Object.keys(counts).some(p=>p.startsWith(key+'.')))yield* object(v,key+'.')
      else yield JSON.stringify(v)
    }
    if(!prefix){
      let n=0
      for(const row of requestStream(sql,id))yield (n++?',':sep+'"requests":[')+JSON.stringify(row)
      if(n)yield ']'
    }
    yield '}'
  }
  yield JSON.stringify(meta).slice(0,-1)+',"db":'
  yield* object(db)
  yield '}'
}
export function orderSource(sql,id,p){
  const get=k=>p.get(k)||''
  const from=get('from')||'2000-01-01',to=get('to')||'2099-12-31'
  check(valid(from)&&valid(to)&&from<=to,'请检查日期')
  const point=Number(get('point')),one=Number(get('one')),f=get('filter'),q=get('keyword').trim().toLowerCase()
  check([point,one].every(n=>Number.isSafeInteger(n)&&n>=0),'筛选条件无效')
  const status=['paid','packed','done','refund','cancel','unpaid'].includes(f)
  const args=[id,from,to,...(point?[point]:[]),...(one?[String(one)]:[]),...(status?[f]:[])]
  const where=`book=? AND kind='orders' AND ended IS NULL AND json_extract(payload,'$.date') BETWEEN ? AND ?
    ${point?"AND json_extract(payload,'$.store')=?":''} ${one?'AND entity=?':''} ${status?"AND json_extract(payload,'$.status')=?":''}`
  const sort=" ORDER BY json_extract(payload,'$.date') DESC,json_extract(payload,'$.id') DESC"
  return {where,args,sort,filtered:!!q||!!f&&!status,
    *[Symbol.iterator](){
      const stmt=sql.prepare('SELECT payload FROM xl_records '+(one?'':'INDEXED BY xl_admin_page ')+'WHERE '+where+sort)
      for(const {payload} of stmt.iterate(...args)){
        const o=JSON.parse(payload)
        yield matches(o,f,q)?o:null
      }
    }}
}
function* output(sql,id,db,p){
  const counts=db.__xlRows||{}
  const kind=p.get('kind')||'orders'
  if(['purchaseList','supplierStatement'].includes(kind)){
    yield '\uFEFF'
    for(const line of exportPurchases(sql,id,db,k=>p.get(k)||'',kind==='supplierStatement'))yield line?csv(line):''
  }else if(kind==='payout'){
    const store=Number(p.get('store')||0),names=new Map(db.stores.map(s=>[s.id,s.name]))
    const bills=()=>counts.storeBills===undefined?(db.storeBills||[]):(function*(){for(const row of sql.prepare(list).iterate(id,'storeBills'))yield JSON.parse(row.payload)})()
    sql.exec('CREATE TEMP TABLE paid(oid INTEGER PRIMARY KEY,n INTEGER)')
    const inc=sql.prepare('INSERT INTO paid VALUES(?,?) ON CONFLICT(oid) DO UPDATE SET n=n+excluded.n')
    const find=sql.prepare('SELECT n FROM paid WHERE oid=?')
    const applied={get:oid=>find.get(oid)?.n}
    yield '\uFEFF'+csv(['门店','结算单','结算日','方式','凭证','实际付款','扣回','关联订单明细'])
    for(const b of bills())if(!store||b.store===store){
      for(const x of b.lines)inc.run(x.id,x.amount)
      yield csv([names.get(b.store),billNo(b),b.date,b.method,b.ref,b.cash/100,b.credit/100,JSON.stringify(b.lines)])
    }
    yield csv(['门店','订单号','核销日','账期','到期日','净收款','比例（%）','佣金','提货单价','提货费','已结净额','待结','待扣回','来源','佣金及售后记录'])
    function* earned(){
      if(counts.orders===undefined){yield* db.orders;return}
      const query=sql.prepare(`SELECT r.payload FROM xl_earned f CROSS JOIN xl_records r INDEXED BY xl_current ON r.book=f.book AND r.kind='orders' AND r.ended IS NULL AND r.entity=CAST(f.oid AS TEXT) WHERE f.book=? ${store?'AND f.store=?':''} ORDER BY (f.remain<>0) DESC,f.day DESC,f.oid DESC`)
      for(const record of query.iterate(id,...(store?[store]:[])))yield JSON.parse(record.payload)
    }
    for(const o of earned()){
      if(store&&o.store!==store){yield '';continue}
      const x=settlementLine(o,total,applied)
      yield x?csv([names.get(o.store),x.no,x.day,x.term,x.due,x.net/100,x.rate/100,x.commission/100,x.piece/100,x.pickup/100,x.paid/100,Math.max(0,x.remaining)/100,Math.max(0,-x.remaining)/100,x.legacy?'历史订单':'核销',JSON.stringify(x.history)]):''
    }
  }else if(kind==='batch'){
    const find=sql.prepare("SELECT payload FROM xl_records INDEXED BY xl_current WHERE book=? AND kind='customers' AND ended IS NULL AND entity IN (SELECT value FROM json_each(?))")
    const pack=orders=>JSON.stringify({orders,customers:find.all(id,JSON.stringify([...new Set(orders.map(o=>String(o.customerId)))])).map(x=>JSON.parse(x.payload))})+'\n'
    let batch=[]
    for(const o of orderSource(sql,id,p)){
      if(!o){yield '';continue}
      batch.push(o)
      if(batch.length===64){yield pack(batch);batch=[]}
    }
    if(batch.length)yield pack(batch)
    yield '{"end":true}\n'
  }else if(kind==='orders'){
    yield '\uFEFF'+csv(['交付日','订单ID','客户','门店ID','状态','实收（分）','退款（分）','净收（分）','采购（分）','包装（分）','门店费（分）','扣其他支出前利润（分）','订单原文'])
    for(const o of orderSource(sql,id,p)){
      if(!o){yield '';continue}
      const t=total(o)
      yield csv([o.date,o.id,o.customer,o.store,o.status,t.gross,o.returned,t.net,t.purchase,t.packaging,t.fee,t.profit,JSON.stringify(o)])
    }
  }else{
    check(Object.hasOwn(counts,kind),'不支持的导出类型')
    yield '\uFEFF'+csv(['类型','序号','记录原文'])
    let n=0
    for(const {payload} of sql.prepare(list).iterate(id,kind))yield csv([kind,++n,payload])
    check(n===counts[kind],'导出记录不完整')
  }
}
// Avoid holding the application writer or a complete serialized response. A slow
// download pins one WAL snapshot until completion, disconnect or timeout.
let active=0
export async function sendStream(filename,res,id,p,meta){
  if(active>=3)throw Object.assign(Error('已有三个下载任务，请稍后再试'),{status:429})
  const sql=new DatabaseSync(filename,{readOnly:true})
  active++
  const timer=setTimeout(()=>res.destroy(),30*60000).unref()
  try{
    sql.exec('PRAGMA busy_timeout=3000;PRAGMA cache_size=-4096;PRAGMA temp_store=FILE;BEGIN')
    const {body,rev}=sql.prepare('SELECT body,rev FROM books WHERE id=?').get(id)
    const db=JSON.parse(body)
    check(db.__xlRows||meta?.version===36||p?.get('kind')==='payout','该账本暂不支持分行导出')
    if((meta?meta.rev:p.has('rev')?Number(p.get('rev')):rev)!==rev)throw Object.assign(Error('账本已更新，请刷新后重试'),{status:409})
    if(!meta&&['orders','batch'].includes(p.get('kind')||'orders'))orderSource(sql,id,p)
    const source=meta?whole(sql,id,db,meta):output(sql,id,db,p)
    const first=source.next(),type=meta?'application/json':p.get('kind')==='batch'?'application/x-ndjson':'text/csv'
    res.writeHead(200,{'Content-Type':type+'; charset=utf-8','X-Book-Revision':String(rev),'X-Accel-Buffering':'no'})
    await pipeline(async function*({signal}){
      let buf=first.value||'',n=0
      for(const chunk of source){
        if(signal.aborted)return
        buf+=chunk
        if(buf.length>=65536||++n>=256){
          if(buf)yield buf
          buf='';n=0;await pause()
        }
      }
      if(buf)yield buf
    },res)
  }finally{
    clearTimeout(timer);active--
    sql.close()
  }
}
