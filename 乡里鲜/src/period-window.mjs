import {previousRange} from './public/profit.js'
import {records} from './history.mjs'

// Limit the order set by delivery day. A legacy group voucher may predate
// delivery, and a posted freight voucher may require multiple recipients.
// Select those additional recipients by reference only, never by whole book.
export function periodWindow(sql,id,book,from,to){
  const start=previousRange(from,to)?.[0]||from
  sql.exec(`DROP TABLE IF EXISTS temp.x_period;
    CREATE TEMP TABLE x_period(entity TEXT PRIMARY KEY,oid INTEGER,customer INTEGER,campaign INTEGER) WITHOUT ROWID;`)
  const fields=`entity,json_extract(payload,'$.id'),json_extract(payload,'$.customerId'),json_extract(payload,'$.campaign')`
  const current="book=? AND kind='orders' AND ended IS NULL"
  const add=where=>sql.prepare(`INSERT OR IGNORE INTO x_period SELECT ${fields} FROM xl_records ${where}`)
  add(`INDEXED BY xl_date WHERE ${current} AND json_extract(payload,'$.date') BETWEEN ? AND ?`).run(id,start,to)
  const dates=`book=? AND ended IS NULL AND kind IN ('expenses','movements','supplyMoves','storeBills') AND json_extract(payload,'$.date') BETWEEN ? AND ?`
  const list=(k,filter='1')=>sql.prepare(`SELECT payload FROM xl_records INDEXED BY xl_biz_day WHERE ${dates} AND kind='${k}' AND ${filter} ORDER BY pos`).all(id,start,to).map(x=>JSON.parse(x.payload))
  const expenseIds=`SELECT CAST(entity AS INTEGER) FROM xl_records INDEXED BY xl_biz_day WHERE ${dates} AND kind='expenses'`
  const fee=`SELECT entity FROM xl_refs WHERE book=? AND tag='fee' AND ref IN (${expenseIds})`
  const posted=`SELECT entity FROM xl_refs WHERE book=? AND tag='posted' AND ref IN (${expenseIds})`
  const args=[id,id,start,to]
  add(`INDEXED BY xl_group WHERE ${current} AND json_extract(payload,'$.campaign') IS NOT NULL
    AND json_extract(payload,'$.campaign') IN (SELECT CAST(entity AS INTEGER) FROM (${fee}))`).run(id,...args)
  add(`INDEXED BY xl_current WHERE ${current} AND entity IN (SELECT CAST(ref AS TEXT) FROM xl_refs
    WHERE book=? AND kind='trips' AND tag='leg' AND entity IN (${posted}))`).run(id,id,...args)
  const pick=(k,q,...p)=>sql.prepare(`SELECT payload FROM xl_records INDEXED BY xl_current
    WHERE book=? AND kind='${k}' AND ended IS NULL AND entity IN (${q}) ORDER BY pos`).all(id,...p).map(x=>JSON.parse(x.payload))
  const tripIds="SELECT entity FROM xl_refs WHERE book=? AND tag='leg' AND ref IN (SELECT oid FROM x_period)"
  const trips=pick('trips',tripIds+' UNION '+posted,id,...args)
  const expenses=list('expenses'),seen=new Set(expenses.map(e=>e.id))
  // Keep out-of-period vouchers available for validation of the other legs.
  for(const e of pick('expenses',`SELECT CAST(ref AS TEXT) FROM xl_refs WHERE book=? AND kind='trips' AND tag='posted' AND entity IN (${tripIds})`,id,id))if(!seen.has(e.id))expenses.push(e)
  const campaigns=pick('campaigns',fee+' UNION SELECT CAST(campaign AS TEXT) FROM x_period WHERE campaign IS NOT NULL',...args)
  const losses=sql.prepare("SELECT payload FROM xl_records INDEXED BY xl_loss_link WHERE book=? AND kind='losses' AND ended IS NULL AND json_extract(payload,'$.order') IN (SELECT oid FROM x_period)").all(id).map(x=>JSON.parse(x.payload))
  const damaged="json_extract(payload,'$.type')='loss'"
  const movements=list('movements',damaged),supplyMoves=list('supplyMoves',damaged)
  const lots=pick('lots',"SELECT CAST(value AS TEXT) FROM json_each(?)",JSON.stringify(movements.map(x=>x.lot)))
  const customers=pick('customers',"SELECT CAST(customer AS TEXT) FROM x_period WHERE customer IS NOT NULL")
  const orders=records(sql,"INDEXED BY xl_current WHERE "+current+" AND entity IN (SELECT entity FROM x_period)",[id])
  return {products:book.products,materials:book.materials,transit:book.transit,stores:book.stores,
    orders,customers,lots,movements,supplyMoves,expenses,losses,trips,campaigns,periodStart:start}
}
