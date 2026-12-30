// A book is a small manifest plus ordered records. A half-open revision
// interval also reconstructs the last ten historical views without copying
// untouched orders into every snapshot.
import {factsDDL,refreshFacts} from './facts.mjs'
import {referencesDDL} from './references.mjs'
export const rowDDL=`
 CREATE TABLE IF NOT EXISTS xl_records (
   book TEXT NOT NULL, kind TEXT NOT NULL, entity TEXT NOT NULL, pos INTEGER NOT NULL,
   born INTEGER NOT NULL, ended INTEGER, payload TEXT NOT NULL,
   CHECK (ended IS NULL OR ended>born), UNIQUE(book,kind,entity,born)
 );
 CREATE UNIQUE INDEX IF NOT EXISTS xl_current ON xl_records(book,kind,entity) WHERE ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_list ON xl_records(book,kind,pos) WHERE ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_expire ON xl_records(book,ended) WHERE ended IS NOT NULL;
 CREATE INDEX IF NOT EXISTS xl_deal_rewards ON xl_records(book,json_extract(payload,'$.deal.link'),pos) WHERE kind='orders' AND ended IS NULL AND json_extract(payload,'$.deal.link')>0;
 CREATE INDEX IF NOT EXISTS xl_assignments ON xl_records(book,json_extract(payload,'$.row'),pos) WHERE kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.kind')='assign';
 CREATE INDEX IF NOT EXISTS xl_admin_page ON xl_records(book,json_extract(payload,'$.date') DESC,json_extract(payload,'$.id') DESC) WHERE kind='orders' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_date ON xl_records(book,json_extract(payload,'$.date') DESC,pos) WHERE kind='orders' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_state ON xl_records(book,json_extract(payload,'$.status'),pos) WHERE kind='orders' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_store ON xl_records(book,json_extract(payload,'$.store'),pos) WHERE kind='orders' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_owner ON xl_records(book,json_extract(payload,'$.web.owner'),pos) WHERE kind='orders' AND ended IS NULL AND json_extract(payload,'$.web.owner') IS NOT NULL;
 CREATE INDEX IF NOT EXISTS xl_pin ON xl_records(book,json_extract(payload,'$.web.code')) WHERE kind='orders' AND ended IS NULL AND json_extract(payload,'$.web.code') IS NOT NULL AND json_extract(payload,'$.status') NOT IN ('done','refund','cancel');
 CREATE INDEX IF NOT EXISTS xl_hold ON xl_records(book,json_extract(payload,'$.holdUntil')) WHERE kind='orders' AND ended IS NULL AND json_extract(payload,'$.status')='unpaid' AND json_extract(payload,'$.holdUntil') IS NOT NULL;
 CREATE INDEX IF NOT EXISTS xl_group ON xl_records(book,json_extract(payload,'$.campaign')) WHERE kind='orders' AND ended IS NULL AND json_extract(payload,'$.campaign') IS NOT NULL;
 CREATE INDEX IF NOT EXISTS xl_phone ON xl_records(book,json_extract(payload,'$.phone')) WHERE kind='customers' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_nonstandard ON xl_records(book,pos) WHERE kind='customers' AND ended IS NULL AND (length(json_extract(payload,'$.phone'))<>11 OR json_extract(payload,'$.phone') GLOB '*[^0-9]*');
 CREATE INDEX IF NOT EXISTS xl_balance ON xl_records(book,kind,json_extract(payload,'$.lot'),CAST(round(json_extract(payload,'$.qty')*1000) AS INTEGER)) WHERE kind IN ('movements','supplyMoves') AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_cash ON xl_records(book,json_extract(payload,'$.key'),pos) WHERE kind='funds.events' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_routes ON xl_records(book,pos) WHERE kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.kind') IN ('account','routes');
 CREATE INDEX IF NOT EXISTS xl_deal ON xl_records(book,pos) WHERE kind='orders' AND ended IS NULL AND json_extract(payload,'$.deal') IS NOT NULL;
 CREATE INDEX IF NOT EXISTS xl_family ON xl_records(book,json_extract(payload,'$.family.sub'),pos) WHERE kind='orders' AND ended IS NULL AND json_extract(payload,'$.family.sub') IS NOT NULL;
 CREATE INDEX IF NOT EXISTS xl_bill_sub ON xl_records(book,json_extract(payload,'$.sub'),pos) WHERE kind='family.bills' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_family_owner ON xl_records(book,json_extract(payload,'$.owner'),pos) WHERE kind='family.subs' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_order_phone ON xl_records(book,json_extract(payload,'$.phone')) WHERE kind='orders' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_legacy_phone ON xl_records(book,pos) WHERE kind='orders' AND ended IS NULL AND (length(json_extract(payload,'$.phone'))<>11 OR json_extract(payload,'$.phone') GLOB '*[^0-9]*') AND length(json_extract(payload,'$.phone'))>=11;
 CREATE INDEX IF NOT EXISTS xl_web_phone ON xl_records(book,json_extract(payload,'$.web.phone')) WHERE kind='orders' AND ended IS NULL AND json_extract(payload,'$.web.phone') IS NOT NULL;
 CREATE INDEX IF NOT EXISTS xl_services ON xl_records(book,pos) WHERE kind='orders' AND ended IS NULL AND (json_array_length(payload,'$.services')>0 OR json_array_length(payload,'$.returns')>0 OR json_extract(payload,'$.returned')>0);
 CREATE INDEX IF NOT EXISTS xl_customer ON xl_records(book,json_extract(payload,'$.customerId'),pos) WHERE kind='orders' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_store_bills ON xl_records(book,json_extract(payload,'$.store'),pos) WHERE kind='storeBills' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_purchase_supplier ON xl_records(book,json_extract(payload,'$.supplier'),pos) WHERE kind='purchases' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_return_move ON xl_records(book,json_extract(payload,'$.type'),pos) WHERE kind='movements' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_funds_reference ON xl_records(book,json_extract(payload,'$.ref'),pos) WHERE kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.ref') IS NOT NULL;
${referencesDDL}${factsDDL}`
export function indexPayments(sql){
  refreshFacts(sql)
  // Both the confirmed replica and the scratch business database execute
  // this upgrade before mesh-delta compares their schemas.
  if(sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='xl_requests'").get())
    sql.exec("CREATE INDEX IF NOT EXISTS xl_recent_requests ON xl_requests(book,updated DESC,id DESC)")
  if(sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wx_jobs'").get())sql.exec(`
    CREATE INDEX IF NOT EXISTS wx_by_document ON wx_jobs(book,oid,kind,status);
    CREATE INDEX IF NOT EXISTS wx_due ON wx_jobs(next) WHERE status IN ('wait','queued','pending','review');
    CREATE INDEX IF NOT EXISTS wx_refunds ON wx_jobs(parent,status) WHERE kind='refund';
    CREATE INDEX IF NOT EXISTS wx_recent ON wx_jobs(book,created DESC,number DESC);
  `)
}
export const rowEnabled=db=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='xl_records'").get()
export const nested=['deals.plans','deals.tickets','deals.links','family.plans','family.subs','family.bills','settlements']
export const names=[...nested,'orders','movements','supplyMoves','lots','customers','expenses','purchases','trips','losses','storeBills','campaigns','funds.events','funds.base']
const paths=new Set(names)
export const part=(b,k)=>k.includes('.')?b[k.split('.')[0]]?.[k.split('.')[1]]:b[k]
export const set=(b,k,v)=>{if(k.includes('.')){const [p,name]=k.split('.');b[p][name]=v}else b[k]=v}
export const key=(row,i)=>row?.id==null?(row?.key!=null?JSON.stringify(row.key):'#'+i):JSON.stringify(row.id)
function check(ok){if(!ok)throw Error('账本行不完整或顺序异常，请核对备份')}
export function hydrate(db,id,rev,body,history=false){
  const b=JSON.parse(body),manifest=b.__xlRows
  if(!manifest)return b
  delete b.__xlRows
  const args=history?[id,rev,rev]:[id]
  const q=db.prepare('SELECT kind,entity,payload FROM xl_records WHERE book=? AND '+
    (history?'born<=? AND (ended IS NULL OR ended>?)':'ended IS NULL')+' ORDER BY kind,pos')
  for(const {kind,entity,payload} of q.iterate(...args)){
    check(paths.has(kind)&&Object.hasOwn(manifest,kind))
    const list=part(b,kind),v=JSON.parse(payload)
    check(key(v,list.length)===entity)
    list.push(v)
  }
  for(const [k,n] of Object.entries(manifest))check(paths.has(k)&&part(b,k).length===n)
  return b
}
export function storeRows(db,id,rev,book){
  check(db.isTransaction&&Number.isSafeInteger(rev))
  const next=copyHeader(book),manifest={}
  // Spill identities to SQLite instead of retaining a second copy of every
  // order and historical movement. Positional rebasing handles middle deletes.
  db.exec('CREATE TEMP TABLE IF NOT EXISTS xl_seen(kind TEXT,entity TEXT,PRIMARY KEY(kind,entity)) WITHOUT ROWID; DELETE FROM temp.xl_seen')
  const mark=db.prepare('INSERT INTO temp.xl_seen VALUES(?,?)')
  const prior=db.prepare('SELECT rowid,pos,payload FROM xl_records WHERE book=? AND kind=? AND entity=? AND ended IS NULL')
  const insert=db.prepare('INSERT INTO xl_records(book,kind,entity,pos,born,payload) VALUES(?,?,?,?,?,?)')
  const end=db.prepare('UPDATE xl_records SET ended=? WHERE rowid=? AND ended IS NULL')
  for(const k of names){
    const list=part(book,k)
    if(!Array.isArray(list))continue
    set(next,k,[])
    manifest[k]=list.length
    let pos=0
    if(db.prepare('SELECT 1 FROM xl_records WHERE book=? AND kind=? AND ended IS NULL LIMIT 1').get(id,k)){
      for(let i=0;i<list.length;i++){
        const r=prior.get(id,k,key(list[i],i))
        if(r){pos=r.pos-i;break}
      }
    }
    for(let i=0;i<list.length;i++,pos++){
      const entity=key(list[i],i),payload=JSON.stringify(list[i])
      mark.run(k,entity)
      const r=prior.get(id,k,entity)
      if(r){
        if(r.pos===pos&&r.payload===payload)continue
        end.run(rev,r.rowid)
      }
      insert.run(id,k,entity,pos,rev,payload)
    }
  }
  db.prepare('UPDATE xl_records AS r SET ended=? WHERE book=? AND ended IS NULL AND born<? AND NOT EXISTS(SELECT 1 FROM temp.xl_seen s WHERE s.kind=r.kind AND s.entity=r.entity)').run(rev,id,rev)
  db.exec('DELETE FROM temp.xl_seen')
  db.prepare('DELETE FROM xl_records WHERE book=? AND ended IS NOT NULL AND ended<=?').run(id,rev-10)
  refreshFacts(db)
  next.__xlRows=manifest
  return JSON.stringify(next)
}
export function copyHeader(book){
  const next={...book}
  for(const k of ['funds','deals','family'])if(book[k])next[k]={...book[k]}
  return next
}
// The backup cursor stays in a single SQLite snapshot. Hold one payload at a time.
export function* scanBook(sql,id,rev,b){
  const counts=b.__xlRows
  check(counts&&Object.hasOwn(counts,'orders'))
  const q=sql.prepare('SELECT kind,entity,pos,born,payload FROM xl_records INDEXED BY xl_list WHERE book=? AND ended IS NULL ORDER BY kind,pos')
  let kind='',pos
  const seen=new Map()
  for(const r of q.iterate(id)){
    const n=seen.get(r.kind)||0
    check(paths.has(r.kind)&&n<counts[r.kind]&&r.born<=rev&&(r.kind!==kind||r.pos>pos)&&key(JSON.parse(r.payload),n)===r.entity)
    seen.set(r.kind,n+1);kind=r.kind;pos=r.pos
    yield r
  }
  for(const [k,n] of Object.entries(counts))check(paths.has(k)&&Array.isArray(part(b,k))&&part(b,k).length===0&&(seen.get(k)||0)===n)
}
export function migrateRows(db){
  db.exec(rowDDL)
  const ids=db.prepare('SELECT id,rev,body FROM books ORDER BY id').all()
  db.exec('BEGIN IMMEDIATE')
  let count=0
  try{
    for(const {id,rev,body} of ids){
      const raw=JSON.parse(body)
      if(raw.__xlRows)continue
      const encoded=storeRows(db,id,rev,raw)
      check(JSON.stringify(hydrate(db,id,rev,encoded))===JSON.stringify(raw))
      check(db.prepare('UPDATE books SET body=? WHERE id=? AND rev=?').run(encoded,id,rev).changes===1)
      count++
    }
    db.exec('COMMIT')
    return count
  }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e}
}
export const countOrders="coalesce(json_extract(body,'$.__xlRows.orders'),json_array_length(body,'$.orders'),0)"
export function bookStats(db){
  const page=db.prepare('PRAGMA page_size').get().page_size
  const pages=db.prepare('PRAGMA page_count').get().page_count
  const free=db.prepare('PRAGMA freelist_count').get().freelist_count
  return {allocated:page*pages,used:page*(pages-free),reusable:page*free,
    orders:db.prepare('SELECT sum('+countOrders+') AS n FROM books').get().n,
    rows:rowEnabled(db)?db.prepare("SELECT coalesce(sum(n.value),0) n FROM books b,json_each(b.body,'$.__xlRows') n").get().n:0}
}

// Read a collection only when a consumer touches it. If a long-lived reader
// spans a commit, preserve its revision instead of mixing two snapshots.
export function lazyBook(sql,id,rev,body){
  const book=JSON.parse(body),counts=book.__xlRows
  if(!counts)return book
  delete book.__xlRows
  for(const [k,n] of Object.entries(counts)){
    check(paths.has(k))
    const [obj,field]=k.includes('.')?[book[k.split('.')[0]],k.split('.')[1]]:[book,k]
    const put=value=>Object.defineProperty(obj,field,{value,enumerable:true,configurable:true,writable:true})
    Object.defineProperty(obj,field,{enumerable:true,configurable:true,set:put,get(){
      if(n>4096&&process.env.XLX_STRICT_PAGING==='1')throw Error('禁止整体加载 '+k+' '+n+' '+new Error().stack.slice(0,620))
      // During a write the active rows may already be staged at rev+1
      // while books.rev still identifies the origin being audited.
      const current=!sql.isTransaction&&sql.prepare('SELECT rev FROM books WHERE id=?').get(id)?.rev===rev
      const filter=current?'ended IS NULL':'born<=? AND (ended IS NULL OR ended>?)'
      const list=[]
      if(n)for(const r of sql.prepare('SELECT entity,payload FROM xl_records WHERE book=? AND kind=? AND '+filter+' ORDER BY pos').iterate(id,k,...(current?[]:[rev,rev]))){
        const v=JSON.parse(r.payload)
        check(key(v,list.length)===r.entity)
        list.push(v)
      }
      check(list.length===n)
      put(list)
      return list
    }})
  }
  return book
}
