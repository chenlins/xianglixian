// Historical detail is fetched by ID. Only open dispatches, orders needed
// by these dispatches, and one explicit history page travel to the caller.
export const freightDDL=`
 CREATE INDEX IF NOT EXISTS xl_done_store ON xl_sales(book,store,day DESC,oid DESC) WHERE status='done';
 CREATE INDEX IF NOT EXISTS xl_loss_counter ON xl_records(book,json_extract(payload,'$.store'),pos) WHERE kind='losses' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_lot_duplicate ON xl_records(book,json_extract(payload,'$.supplier'),json_extract(payload,'$.kind'),json_extract(payload,'$.batch')) WHERE kind='lots' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_goods_order ON xl_records(book,json_extract(payload,'$.lot'),json_extract(payload,'$.order')) WHERE kind='movements' AND ended IS NULL AND json_extract(payload,'$.order')>0;
 CREATE INDEX IF NOT EXISTS xl_live_sales ON xl_sales(book,status,day,oid) WHERE status IN ('paid','packed');
 CREATE INDEX IF NOT EXISTS xl_by_group ON xl_sales(book,grp,oid) WHERE grp>0;
 CREATE INDEX IF NOT EXISTS xl_trip_dates ON xl_records(book,substr(json_extract(payload,'$.start'),1,10),pos) WHERE kind='trips' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_planned ON xl_records(book,entity) WHERE kind='trips' AND ended IS NULL AND json_extract(payload,'$.sent') IS NULL AND json_extract(payload,'$.cancelled') IS NULL;
 CREATE INDEX IF NOT EXISTS xl_unfinished_loss ON xl_records(book,entity) WHERE kind='losses' AND ended IS NULL AND json_extract(payload,'$.state') NOT IN ('closed','rejected');
 CREATE INDEX IF NOT EXISTS xl_open_group ON xl_records(book,entity) WHERE kind='campaigns' AND ended IS NULL AND coalesce(json_extract(payload,'$.result'),'')='';
 CREATE TABLE IF NOT EXISTS xl_group_po AS SELECT r.book,r.entity,j.value oid FROM xl_records r,json_each(r.payload,'$.purchases') j WHERE r.kind='campaigns' AND r.ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_group_by_po ON xl_group_po(book,oid,entity);
 CREATE INDEX IF NOT EXISTS xl_group_source ON xl_group_po(book,entity);
 CREATE TRIGGER IF NOT EXISTS xl_group_new AFTER INSERT ON xl_records WHEN NEW.kind='campaigns' AND NEW.ended IS NULL BEGIN
  INSERT INTO xl_group_po SELECT NEW.book,NEW.entity,value FROM json_each(NEW.payload,'$.purchases');
 END;
 ${['UPDATE OF ended','DELETE'].map((event,i)=>`CREATE TRIGGER IF NOT EXISTS xl_group_drop_${i} AFTER ${event} ON xl_records WHEN OLD.kind='campaigns' AND OLD.ended IS NULL BEGIN
   DELETE FROM xl_group_po WHERE book=OLD.book AND entity=OLD.entity;
 END;`).join('\n')}
`
const nums=set=>JSON.stringify([...set].filter(Number.isSafeInteger))
const keys=set=>JSON.stringify([...set].filter(Number.isSafeInteger).map(String))
export function take(sql,id,kind,ids){
 if(!ids.size&&!ids.length)return []
 return sql.prepare(`SELECT rowid,entity,pos,payload FROM xl_records INDEXED BY xl_current WHERE book=? AND kind=? AND ended IS NULL AND entity IN (SELECT value FROM json_each(?)) ORDER BY pos`).all(id,kind,keys(ids))
}
export const values=rows=>rows.map(r=>JSON.parse(r.payload))
const entities=(sql,id,type,where,...args)=>sql.prepare('SELECT entity FROM xl_records WHERE book=? AND kind=? AND ended IS NULL AND '+where).iterate(id,type,...args)
export function dispatchRows(sql,id,b,{page,get,a={},po=[],allPaid=false,today=''}){
 const ops=a.op,planning=['trip','relay','schedule'].includes(ops)||ops==='campaign'&&a.action==='delivery'
 const orders=new Set(),trips=new Set(),groups=new Set(),expenses=new Set(),losses=new Set()
 const add=(set,iter)=>{for(const r of iter)set.add(Number(r.entity))}
 const selected=(k,ids)=>take(sql,id,k,ids)
 const open=page&&!['purchase','groups'].includes(page)||planning||ops==='pickupManage'||ops==='campaign'&&a.action==='buy'
 if(open||allPaid){
  let status=open?"status IN ('paid','packed')":"status IN ('paid','packed') AND status='paid' AND day>=?"
  const list=sql.prepare(`SELECT oid,grp FROM xl_sales INDEXED BY xl_live_sales WHERE book=? AND ${status}`)
  for(const r of list.iterate(id,...(open?[]:[today]))){orders.add(r.oid);if(r.grp)groups.add(r.grp)}
 }
 if(page==='groups'){
  const size=30,count=sql.prepare("SELECT count(*) n FROM xl_records WHERE book=? AND kind='campaigns' AND ended IS NULL").get(id).n
  const pages=Math.max(1,Math.ceil(count/size)),number=Math.max(1,Math.min(pages,Math.floor(+get('groupPage'))||1))
  const ids=sql.prepare("SELECT entity FROM xl_records INDEXED BY xl_list WHERE book=? AND kind='campaigns' AND ended IS NULL ORDER BY pos LIMIT ? OFFSET ?").all(id,size,(number-1)*size).map(r=>+r.entity)
  const target=Number(get('groupID'))
  if(target)groups.add(target)
  else for(const x of ids)groups.add(x)
  b.groupPage={count,pages,number,ids}
 }
 if(page==='drivers'){
  if(a.id)trips.add(a.id)
  const where="book=? AND kind='trips' AND ended IS NULL AND json_extract(payload,'$.cancelled') IS NULL"
  const count=sql.prepare('SELECT count(*) n FROM xl_records WHERE '+where).get(id).n
  const pages=Math.max(1,Math.ceil(count/40)),number=Math.min(pages,Math.max(1,Math.floor(+get('routePage'))||1))
  const ids=sql.prepare('SELECT entity FROM xl_records INDEXED BY xl_list WHERE '+where+' ORDER BY pos LIMIT 40 OFFSET ?').all(id,(number-1)*40).map(r=>Number(r.entity))
  for(const x of ids)trips.add(x)
  b.driverPage={pages,number,count}
 }
 if(page==='fleet'){
  const day=get('routeDay'),size=40
  const where="book=? AND kind='trips' AND ended IS NULL"+(day?" AND substr(json_extract(payload,'$.start'),1,10)=?":"")
  const args=day?[id,day]:[id]
  const count=sql.prepare('SELECT count(*) n FROM xl_records WHERE '+where).get(...args).n
  const pages=Math.max(1,Math.ceil(count/size)),number=Math.min(pages,Math.max(1,Math.floor(Number(get('routePage')))||1))
  const ids=sql.prepare('SELECT entity FROM xl_records WHERE '+where+' ORDER BY pos LIMIT ? OFFSET ?').all(...args,size,(number-1)*size).map(x=>+x.entity)
  b.routePage={number,pages,ids,count,day}
  for(const x of ids)trips.add(x)
  const m=/^PS(-?\d+)-/.exec(get('routeFocus'))
  if(m)(+m[1]>0?groups:orders).add(Math.abs(+m[1]))
 }
 if(ops==='campaign'&&a.id)groups.add(a.id)
 if(ops==='trip'||ops==='motor')trips.add(a.id)
 if(ops==='relay'){trips.add(a.p?.from);trips.add(a.p?.to)}
 if(['loss','lossBatch','lossResolve'].includes(ops)||a.lossId){
  losses.add(a.lossId||a.id)
  orders.add(a.id)
  if(a.batchId)add(losses,entities(sql,id,'losses',"json_extract(payload,'$.batchId')=?",a.batchId))
  if(a.action==='collect'&&a.ref){
   const dup=sql.prepare(`SELECT 1 FROM xl_records r,json_each(r.payload,'$.payments') p WHERE r.book=? AND r.kind='losses' AND r.ended IS NULL AND json_extract(p.value,'$.ref')=? LIMIT 1`).get(id,String(a.ref).trim())
   if(dup)throw Error('赔偿凭证号已登记')
  }
 }
 if(open||ops==='motor'){
  add(trips,entities(sql,id,'trips',"json_extract(payload,'$.sent') IS NULL AND json_extract(payload,'$.cancelled') IS NULL"))
  add(losses,entities(sql,id,'losses',"json_extract(payload,'$.state') NOT IN ('closed','rejected')"))
 }
 if(ops==='pickupManage')orders.add(a.id)
 if(ops==='quality'&&Number.isSafeInteger(a.p?.lot))add(orders,sql.prepare("SELECT entity FROM xl_refs WHERE book=? AND kind='orders' AND lot IS NOT NULL AND lot=?").iterate(id,a.p.lot))
 for(const r of b.motor?.runs||[])if(!r.done)trips.add(r.id)
 for(const r of b.transit?.moves||[])if(r.state==='pending'||r.id===a.id){trips.add(r.from);trips.add(r.to)}
 for(const r of values(selected('losses',losses))){orders.add(r.order);trips.add(r.trip)}
 if(po.length)add(groups,sql.prepare('SELECT entity FROM xl_group_po WHERE book=? AND oid IN (SELECT value FROM json_each(?))').iterate(id,nums(po)))
 if(page!=='groups')add(groups,entities(sql,id,'campaigns',"coalesce(json_extract(payload,'$.result'),'')=''"))
 // Expand the connected component in bounded key batches. The reached sets
 // prevent cycles across split shipments, relays and shared stops.
 const seenT=new Set(),seenO=new Set(),seenG=new Set()
 const delta=(from,seen)=>{
  const next=[]
  for(const k of from)if(!seen.has(k)){seen.add(k);if(Number.isSafeInteger(k))next.push(k);if(next.length===256)break}
  return next
 }
 const legs=sql.prepare("SELECT entity FROM xl_refs INDEXED BY xl_ref_target WHERE book=? AND tag='leg' AND ref IN (SELECT value FROM json_each(?))")
 const byGroup=sql.prepare("SELECT oid FROM xl_sales WHERE book=? AND grp>0 AND grp IN (SELECT value FROM json_each(?))")
 const byOrder=sql.prepare("SELECT grp FROM xl_sales WHERE book=? AND oid IN (SELECT value FROM json_each(?))")
 const costs=ops==='trip'&&a.action==='depart'||ops==='relay'||ops==='campaign'&&a.action==='delivery'
 while(seenT.size<trips.size||seenO.size<orders.size||seenG.size<groups.size){
  const ts=delta(trips,seenT),os=delta(orders,seenO),gs=delta(groups,seenG)
  if(os.length){
   for(const x of byOrder.iterate(id,nums(os)))if(x.grp)groups.add(x.grp)
   if(open||page==='groups'||losses.size||ops==='motor')add(trips,legs.iterate(id,nums(os)))
  }
  if(gs.length&&(open||page==='groups'||ops==='campaign'||losses.size))for(const x of byGroup.iterate(id,nums(gs)))orders.add(x.oid)
  if(ts.length){
   for(const t of values(selected('trips',ts))){
    for(const l of t.load||[])orders.add(l.id)
    for(const d of t.docs||[]){const g=Number(/^PS(-?\d+)-/.exec(d)?.[1]);if(g)(g>0?groups:orders).add(Math.abs(g))}
    for(const e of t.expenses||[])expenses.add(e.id)
    if(costs)for(const r of b.motor?.runs||[])if(r.mode==='salary'&&r.day.slice(0,7)===t.start.slice(0,7))trips.add(r.id)
   }
   for(const m of b.transit?.moves||[])if(trips.has(m.from)||trips.has(m.to)){trips.add(m.from);trips.add(m.to)}
  }
 }
 if(costs)for(const m of b.motor?.months||[])if(m.expense)expenses.add(m.expense)
 if(orders.size&&page!=='purchase')add(losses,entities(sql,id,'losses',"json_extract(payload,'$.order') IN (SELECT value FROM json_each(?))",nums(orders)))
 const campaigns=selected('campaigns',groups)
 if(page==='groups'||ops==='campaign')for(const g of values(campaigns))for(const k of g.expenses)expenses.add(k)
 return {trips:selected('trips',trips),campaigns,orders:selected('orders',orders),losses:selected('losses',losses),expenses:selected('expenses',expenses)}
}
export function counterIDs(sql,id,b,a){
 const page=Number(a.historyPage),size=40
 const cond="book=? AND store=? AND status='done'",args=[id,a.store]
 const count=sql.prepare('SELECT count(*) n FROM xl_sales WHERE '+cond).get(...args).n
 const pages=Math.max(1,Math.ceil(count/size)),number=Math.max(1,Math.min(pages,Number.isSafeInteger(page)?page:1))
 const done=sql.prepare('SELECT oid FROM xl_sales WHERE '+cond+' ORDER BY day DESC,oid DESC LIMIT ? OFFSET ?').all(...args,size,(number-1)*size).map(x=>x.oid)
 const orders=new Set(done)
 for(const x of sql.prepare("SELECT oid FROM xl_sales WHERE book=? AND store=? AND status IN ('paid','packed')").iterate(...args))orders.add(x.oid)
 if(Number.isSafeInteger(a.id)&&sql.prepare("SELECT 1 FROM xl_sales WHERE book=? AND store=? AND oid=?").get(...args,a.id))orders.add(a.id)
 b.counterPage={count,pages,number,done}
 return orders
}
export function counterRead(sql,id,row,a){
 const db=JSON.parse(row.body)
 delete db.__xlRows
 const ids=counterIDs(sql,id,db,a)
 const loss=sql.prepare("SELECT payload FROM xl_records WHERE book=? AND kind='losses' AND ended IS NULL AND json_extract(payload,'$.store')=? ORDER BY pos LIMIT 50").all(id,a.store)
 for(const x of values(loss))if(x.state!=='closed'&&x.state!=='rejected')ids.add(x.order)
 const all=nums(ids)
 const legs=sql.prepare("SELECT entity FROM xl_refs INDEXED BY xl_ref_target WHERE book=? AND tag='leg' AND ref IN (SELECT value FROM json_each(?))").all(id,all).map(r=>+r.entity)
 for(const x of entities(sql,id,'trips',"json_extract(payload,'$.sent') IS NULL AND json_extract(payload,'$.cancelled') IS NULL"))legs.push(+x.entity)
 db.trips=values(take(sql,id,'trips',legs))
 db.orders=values(take(sql,id,'orders',ids))
 const groups=new Set(db.orders.map(o=>o.campaign))
 for(const x of entities(sql,id,'campaigns',"coalesce(json_extract(payload,'$.result'),'')=''"))groups.add(+x.entity)
 db.campaigns=values(take(sql,id,'campaigns',groups))
 const related=sql.prepare("SELECT payload FROM xl_records WHERE book=? AND kind='losses' AND ended IS NULL AND json_extract(payload,'$.order') IN (SELECT value FROM json_each(?)) ORDER BY pos").all(id,all)
 db.losses=[...new Map(values([...loss,...related]).map(x=>[x.id,x])).values()]
 if(db.pickup)db.pickup.runs=db.pickup.runs.filter(r=>ids.has(r.order))
 if(db.deals)db.deals.plans=values(sql.prepare("SELECT payload FROM xl_records WHERE book=? AND kind='deals.plans' AND ended IS NULL ORDER BY pos").all(id))
 if(db.family){
   db.family.subs=values(sql.prepare("SELECT payload FROM xl_records WHERE book=? AND kind='family.subs' AND ended IS NULL AND json_extract(payload,'$.store')=? ORDER BY pos").all(id,a.store))
   db.family.bills=values(sql.prepare("SELECT payload FROM xl_records WHERE book=? AND kind='family.bills' AND ended IS NULL AND json_extract(payload,'$.sub') IN (SELECT value FROM json_each(?)) ORDER BY pos").all(id,nums(db.family.subs.map(x=>x.id))))
 }
 return {db,rev:row.rev}
}
