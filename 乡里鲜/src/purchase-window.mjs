import {cashOf,purchaseStats,poNo,termLabel,supplierStatement,settlementNo} from './public/purchases.js'
import {dateStr} from './public/domain.js'
export const purchaseTables=['xl_po','xl_po_queue','xl_receipt','xl_spent','xl_voucher','xl_po_flow']
const keys=values=>JSON.stringify([...new Set(values.filter(Number.isSafeInteger).map(String))])
export const purchaseDDL=`
 CREATE TABLE IF NOT EXISTS xl_po(book TEXT,oid INTEGER,pos INTEGER,supplier INTEGER,active INTEGER,eta TEXT,status TEXT,actual INTEGER,cash INTEGER,prepaid INTEGER,reserved INTEGER,held INTEGER,used INTEGER,claims INTEGER,due INTEGER,search TEXT,PRIMARY KEY(book,oid)) WITHOUT ROWID;
 CREATE INDEX IF NOT EXISTS xl_po_list ON xl_po(book,pos);
 CREATE INDEX IF NOT EXISTS xl_po_vendor ON xl_po(book,supplier,pos);
 CREATE INDEX IF NOT EXISTS xl_po_pending ON xl_po(book,supplier) WHERE active OR reserved OR due;
 CREATE INDEX IF NOT EXISTS xl_po_pool ON xl_po(book,supplier) WHERE held>0;
 CREATE TABLE IF NOT EXISTS xl_receipt(book TEXT,lot INTEGER,oid INTEGER,PRIMARY KEY(book,lot)) WITHOUT ROWID;
 CREATE INDEX IF NOT EXISTS xl_receipt_po ON xl_receipt(book,oid,lot);
 CREATE TABLE IF NOT EXISTS xl_spent(book TEXT,oid INTEGER,source INTEGER,entry INTEGER,amount INTEGER,day TEXT,kind TEXT);
 CREATE INDEX IF NOT EXISTS xl_spent_from ON xl_spent(book,source,entry);
 CREATE INDEX IF NOT EXISTS xl_spent_to ON xl_spent(book,oid);
 CREATE TABLE IF NOT EXISTS xl_po_flow(book TEXT,oid INTEGER,day TEXT,cost INTEGER,cash INTEGER);
 CREATE INDEX IF NOT EXISTS xl_po_flow_src ON xl_po_flow(book,oid);
 CREATE INDEX IF NOT EXISTS xl_po_flow_date ON xl_po_flow(book,day,cost,cash);
 CREATE TABLE IF NOT EXISTS xl_voucher(book TEXT,oid INTEGER,method TEXT,ref TEXT);
 CREATE INDEX IF NOT EXISTS xl_voucher_src ON xl_voucher(book,oid);
 CREATE INDEX IF NOT EXISTS xl_voucher_lookup ON xl_voucher(book,method,ref);
 CREATE INDEX IF NOT EXISTS xl_sent_back ON xl_records(book,json_extract(payload,'$.lot'),pos)
 WHERE kind='movements' AND ended IS NULL AND json_extract(payload,'$.type')='sendback';
 CREATE TABLE IF NOT EXISTS xl_po_queue AS SELECT book,entity FROM xl_records WHERE kind='purchases' AND ended IS NULL;
 CREATE UNIQUE INDEX IF NOT EXISTS xl_po_one ON xl_po_queue(book,entity);
 ${['INSERT','UPDATE OF ended','DELETE'].map((evt,i)=>{
   const p=i?'OLD':'NEW'
   return `CREATE TRIGGER IF NOT EXISTS xl_po_dirty_${i} AFTER ${evt} ON xl_records WHEN ${p}.ended IS NULL AND ${p}.kind IN ('purchases','movements') BEGIN
    INSERT OR IGNORE INTO xl_po_queue SELECT ${p}.book,${p}.entity WHERE ${p}.kind='purchases';
    INSERT OR IGNORE INTO xl_po_queue SELECT ${p}.book,CAST(oid AS TEXT) FROM xl_receipt
      WHERE ${p}.kind='movements' AND json_extract(${p}.payload,'$.type')='sendback' AND book=${p}.book AND lot=json_extract(${p}.payload,'$.lot');
   END;`
 }).join('\n')}
`
const returns=`SELECT payload FROM xl_records INDEXED BY xl_sent_back WHERE book=? AND kind='movements' AND ended IS NULL AND json_extract(payload,'$.type')='sendback' AND json_extract(payload,'$.lot') IN (SELECT value FROM json_each(?)) ORDER BY pos`
const lots=o=>o.receipts.flatMap(r=>r.items.map(x=>x.lot).filter(Boolean))
const payload=r=>JSON.parse(r.payload)
export function refreshPurchases(sql){
 if(!sql.prepare("SELECT 1 FROM sqlite_master WHERE name='xl_po_queue'").get()||!sql.prepare('SELECT 1 FROM xl_po_queue LIMIT 1').get())return
 const batch=sql.prepare(`SELECT q.book,q.entity,r.payload,r.pos FROM xl_po_queue q LEFT JOIN xl_records r INDEXED BY xl_current ON r.book=q.book AND r.entity=q.entity AND r.kind='purchases' AND r.ended IS NULL LIMIT 256`)
 const del=['xl_po','xl_receipt','xl_spent','xl_voucher','xl_po_flow'].map(t=>sql.prepare('DELETE FROM '+t+' WHERE book=? AND oid=?'))
 const done=sql.prepare('DELETE FROM xl_po_queue WHERE book=? AND entity=?')
 const flow=sql.prepare('INSERT INTO xl_po_flow VALUES(?,?,?,?,?)')
 const po=sql.prepare('INSERT INTO xl_po VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'),receive=sql.prepare('INSERT INTO xl_receipt VALUES(?,?,?)')
 const spend=sql.prepare('INSERT INTO xl_spent VALUES(?,?,?,?,?,?,?)'),voucher=sql.prepare('INSERT INTO xl_voucher VALUES(?,?,?,?)')
 const returned=sql.prepare(returns),own=!sql.isTransaction
 try{
  for(;;){
   if(own)sql.exec('BEGIN IMMEDIATE')
   const rows=batch.all()
   for(const {book,entity,payload:raw,pos} of rows){
    for(const q of del)q.run(book,Number(entity))
    if(raw){
     const o=JSON.parse(raw),ids=lots(o)
     for(const id of ids)receive.run(book,id,o.id)
     const movements=ids.length?returned.all(book,JSON.stringify(ids)).map(payload):[]
     const [r]=purchaseStats({purchases:[o],movements},0,true)
     for(const e of r.ledger)flow.run(book,o.id,e.date,e.amount,0)
     let held=0
     for(const p of o.payments){
      if(cashOf(p))flow.run(book,o.id,p.date,0,cashOf(p))
      if(p.kind==='hold')held-=p.amount
      if(p.ref)voucher.run(book,o.id,p.method,p.ref)
      for(const l of p.links||[])spend.run(book,o.id,l.order,l.entry,l.amount,p.date,p.kind)
     }
     po.run(book,o.id,pos,o.supplier,+r.active,o.eta,r.status,r.actual,r.cash,r.prepaid,r.reserved,held,r.used,r.claims,r.due,[poNo(o),o.note,...o.lines.map(l=>l.name)].join(' ').toLowerCase())
    }
    done.run(book,entity)
   }
   if(own)sql.exec('COMMIT')
   if(rows.length<256)break
  }
 }catch(e){if(own&&sql.isTransaction)sql.exec('ROLLBACK');throw e}
}
const leftCredit='held-coalesce((SELECT sum(amount) FROM xl_spent s WHERE s.book=p.book AND s.source=p.oid),0)'
export function purchaseIDs(sql,id,suppliers=null,active=true){
 const ids=[],clause=suppliers?' AND supplier IN (SELECT value FROM json_each(?))':'',params=suppliers?[id,JSON.stringify(suppliers)]:[id]
 for(const where of [active?'(active OR reserved OR due)':null,'held>0 AND '+leftCredit+'>0'].filter(Boolean))
  for(const x of sql.prepare('SELECT oid FROM xl_po p WHERE book=? AND '+where+clause).iterate(...params))ids.push(x.oid)
 return ids
}
// Prior credit uses are immutable. Keep the remaining FIFO amounts of the
// source deposits without reading every invoice that once used them.
export function attachCredits(sql,id,db){
 const owners=db.purchases||[],ids=JSON.stringify(owners.filter(o=>o.payments.some(x=>x.kind==='hold')).map(o=>o.id))
 const spent={},outgoing={}
 if(ids!=='[]'){
  for(const r of sql.prepare('SELECT entry,sum(amount) n FROM xl_spent WHERE book=? AND source IN (SELECT value FROM json_each(?)) GROUP BY entry').iterate(id,ids))spent[r.entry]=r.n
  for(const r of sql.prepare("SELECT source,oid AS 'order',day AS date,amount FROM xl_spent WHERE book=? AND source IN (SELECT value FROM json_each(?)) AND kind='use' ORDER BY rowid").iterate(id,ids))(outgoing[r.source]??=[]).push(r)
 }
 db.poWindow={seq:db.seq,spent,outgoing}
 // This separate list is only used for costing. Synthetic stock balances
 // already include the returns, so never add these movements to inventory.
 const targets=owners.flatMap(lots)
 if(targets.length)db.poWindow.returns=sql.prepare(returns).all(id,JSON.stringify(targets)).map(payload)
}
export function checkVouchers(sql,id,a){
 const q=sql.prepare('SELECT 1 FROM xl_voucher WHERE book=? AND method=? AND ref=? LIMIT 1')
 for(const p of [a,...(Array.isArray(a.funding)?a.funding:[])])
  if(typeof p?.ref==='string'&&p.ref.trim()&&q.get(id,p.method||'',p.ref.trim()))throw Error('相同方式的结算凭证号已登记')
}
export function poFilter(id,get,db){
 const args=[id],supplier=+get('vendor'),status=get('poStatus'),term=(get('poQ')||'').trim().toLowerCase()
 let where='p.book=?'
 if(supplier){where+=' AND p.supplier=?';args.push(supplier)}
 if(status){
  if(status==='late'){where+=' AND p.active AND p.eta<?';args.push(dateStr())}
  else if(status==='open')where+=' AND p.active'
  else if(status==='due')where+=' AND p.due<>0'
  else{where+=' AND p.status=?';args.push(status)}
 }
 if(term){
  where+=` AND (instr(search,?) OR supplier IN (SELECT value FROM json_each(?)) OR EXISTS(SELECT 1 FROM xl_receipt l JOIN xl_records r INDEXED BY xl_current ON r.book=l.book AND r.kind='lots' AND r.ended IS NULL AND r.entity=CAST(l.lot AS TEXT) WHERE l.book=p.book AND l.oid=p.oid AND instr(lower(json_extract(r.payload,'$.batch')),?)))`
  args.push(term,JSON.stringify(db.suppliers.filter(v=>v.name.toLowerCase().includes(term)).map(v=>v.id)),term)
 }
 return {where,args}
}
const related=(sql,id,k,ids)=>sql.prepare(`SELECT payload FROM xl_records INDEXED BY xl_current WHERE book=? AND kind='${k}' AND ended IS NULL AND entity IN (SELECT value FROM json_each(?)) ORDER BY pos`).all(id,keys(ids)).map(payload)
export function purchasePage(sql,id,db,get,full=true){
 const ids=purchaseIDs(sql,id)
 if(full){
  const {where,args}=poFilter(id,get,db),size=50
  const slice=(from,p,args)=>{
   const count=sql.prepare('SELECT count(*) n FROM '+from).get(...args).n
   const pages=Math.max(1,Math.ceil(count/size)),page=Math.min(pages,Math.max(1,Math.floor(Number(get(p)))||1))
   const rows=sql.prepare('SELECT * FROM '+from+' ORDER BY pos LIMIT ? OFFSET ?').all(...args,size,(page-1)*size)
   return {count,page,pages,ids:rows.map(x=>x.oid||Number(x.entity))}
  }
  const list=slice('xl_po p WHERE '+where,'poPage',args)
  const bills=slice("xl_records WHERE book=? AND kind='settlements' AND ended IS NULL",'poBills',[id])
  const totals=sql.prepare(`SELECT supplier id,count(*) count,sum(active) open,sum(actual) actual,sum(cash) cash,sum(prepaid) prepaid,sum(reserved) reserved,sum(held) balance,sum(used) used,sum(claims) claims,sum(max(0,due)) due,sum(max(0,-due)) refund FROM xl_po p WHERE book=? GROUP BY supplier ORDER BY due DESC,balance DESC`).all(id)
  const spent=sql.prepare('SELECT coalesce(sum(s.amount),0) n FROM xl_spent s JOIN xl_po p ON p.book=s.book AND p.oid=s.source WHERE p.book=? AND p.supplier=?')
  for(const t of totals)t.balance-=spent.get(id,t.id).n
  db.purchasePage={list,bills,totals}
  ids.push(...list.ids,Number(get('poDetail')))
  db.settlements=related(sql,id,'settlements',bills.ids)
  for(const x of db.settlements)for(const l of x.lines)ids.push(l.id)
 }
 db.purchases=related(sql,id,'purchases',ids)
 attachCredits(sql,id,db)
 if(full){
  const refs=new Set(db.settlements.map(x=>x.id)),batch=[],seen=new Set(ids)
  for(const o of db.purchases)for(const p of o.payments){
   if(p.batch&&!refs.has(p.batch))batch.push(p.batch)
   for(const l of p.links||[])seen.add(l.order)
  }
  for(const links of Object.values(db.poWindow.outgoing))for(const x of links)seen.add(x.order)
  db.settlements.push(...related(sql,id,'settlements',batch))
  for(const t of db.settlements)for(const l of t.lines)seen.add(l.id)
  db.purchasePage.refs=Object.fromEntries(sql.prepare('SELECT oid,substr(search,1,instr(search,\' \')-1) no FROM xl_po WHERE book=? AND oid IN (SELECT value FROM json_each(?))').all(id,JSON.stringify([...seen])).map(x=>[x.oid,x.no.toUpperCase()]))
 }
}
// One purchase at a time. The chronological merge is disk-backed on the
// dedicated read-only stream connection, never a JS history array.
export function* exportPurchases(sql,id,db,get,statement){
 const {where,args}=poFilter(id,get,db),vendor=Number(get('vendor'))
 const names=new Map(db.suppliers.map(x=>[x.id,x.name]))
 if(statement&&!names.has(vendor))throw Error('请选择供应商')
 const lookup=sql.prepare("SELECT payload FROM xl_records INDEXED BY xl_current WHERE book=? AND kind=? AND ended IS NULL AND entity=?")
 const row=(k,n)=>JSON.parse(lookup.get(id,k,String(n)).payload)
 const query=sql.prepare(`SELECT p.oid,p.held,r.payload FROM xl_po p CROSS JOIN xl_records r INDEXED BY xl_current
 ON r.book=p.book AND r.kind='purchases' AND r.ended IS NULL AND r.entity=CAST(p.oid AS TEXT) WHERE ${where} ORDER BY p.pos`)
 const returned=sql.prepare(returns)
 const used=sql.prepare('SELECT coalesce(sum(amount),0) n FROM xl_spent WHERE book=? AND source=?')
 let put,slot
 if(statement){
  sql.exec('CREATE TEMP TABLE lines(n REAL PRIMARY KEY,details TEXT); CREATE TEMP TABLE slots(details TEXT)')
  put=sql.prepare('INSERT INTO lines VALUES(?,?)')
  slot=sql.prepare('INSERT INTO slots VALUES(?)')
  yield ['供应商','采购单','日期','类型','批次或凭证','采购成本变动（元）','实际净付变动（元）','余额变动（元）','余额结余（元）','验收抵扣（元）','货损抵扣（元）','方式','留款来源及金额','备注','批量结算单号','采购账期']
 }else yield ['采购单','供应商','下单日','预计到货','状态','订货金额','实际成本','实际净付','累计预付','待抵预付','已用余额','本单留款余额','本单已结算','其中货损抵扣','待付','应退','备注','结算账期','最早到期日']
 let actual=0,cash=0,reserved=0,due=0,refund=0,balance=0
 for(const x of query.iterate(...args)){
  const raw=payload(x),movements=returned.all(id,JSON.stringify(lots(raw))).map(payload)
  const [o]=purchaseStats({purchases:[raw],movements},0,true),name=names.get(o.supplier)
  if(!statement){
   yield [poNo(o),name,o.created,o.eta,o.status,o.ordered/100,o.actual/100,o.cash/100,o.prepaid/100,o.reserved/100,o.used/100,(x.held-used.get(id,o.id).n)/100,o.paid/100,o.claims/100,Math.max(o.due,0)/100,Math.max(-o.due,0)/100,o.note,termLabel(o.term),o.schedule[0]?.date||'']
   continue
  }
  actual+=o.actual;cash+=o.cash;reserved+=o.reserved;due+=Math.max(o.due,0);refund+=Math.max(-o.due,0)
  for(const e of supplierStatement([o],vendor,key=>poNo(row('purchases',key)))){
   put.run(e.id,JSON.stringify([name,poNo(o),e.date,e.type,e.lot?row('lots',e.lot).batch:e.ref||'',e.cost/100,e.cash/100,e.credit,e.applied/100||0,e.claim/100||0,e.method||'',e.source||'',e.note||'',e.batch?settlementNo(row('settlements',e.batch)):'',termLabel(o.term)]))
  }
  for(const s of o.schedule)slot.run(JSON.stringify([poNo(o),termLabel(o.term),s.received,s.date,s.amount/100,s.date<dateStr()?'逾期':s.date===dateStr()?'今日到期':'未到期']))
  yield null
 }
 if(!statement)return
 for(const r of sql.prepare('SELECT details FROM lines ORDER BY n').iterate()){
  const line=JSON.parse(r.details)
  balance+=line[7];line.splice(7,1,line[7]/100,balance/100)
  yield line
 }
 yield ['供应商','实际采购','净付款','待抵预付','可用余额','待付','应退']
 yield [names.get(vendor),actual/100,cash/100,reserved/100,balance/100,due/100,refund/100]
 yield ['采购单','结算账期','验收日','到期日','未付（元）','提醒']
 for(const r of sql.prepare('SELECT details FROM slots').iterate())yield JSON.parse(r.details)
}
