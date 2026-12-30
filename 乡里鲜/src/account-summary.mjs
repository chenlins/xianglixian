import {total,dateStr,shift} from './public/domain.js'
import {storeLedger} from './public/storefees.js'
import {records} from './history.mjs'
import {channelFacts} from './public/channelstats.js'
import {storeReport} from './public/storestats.js'
import {periodProfit} from './period-profit.mjs'
import {periodWindow} from './period-window.mjs'
import {previousRange} from './public/profit.js'

export function accounts(sql,id,db,only=0,day=dateStr()){
  const empty=storeLedger({stores:db.stores,partners:db.partners,orders:[],storeBills:[]},total,only,day,true)
  const amounts=sql.prepare(`WITH adjustments AS (SELECT store,due day,paid,credit FROM xl_cleared WHERE book=?),
    amounts AS (SELECT s.store,s.day due,s.commission,s.pickup,s.estimate,coalesce(p.paid,0) paid,coalesce(p.credit,0) credit,
      s.commission+s.pickup-coalesce(p.paid,0)+coalesce(p.credit,0) remain
      FROM xl_fee_day s LEFT JOIN adjustments p ON p.store=s.store AND p.day=s.day
      WHERE s.book=? ${only?'AND s.store=?':''})
    SELECT store,sum(commission) commission,sum(pickup) pickup,sum(estimate) estimate,sum(paid) paid,
      sum(remain) due,sum(credit) credit,min(due) FILTER(WHERE remain>0) next,
      sum(CASE WHEN remain>0 AND due<? THEN remain ELSE 0 END) late,
      sum(CASE WHEN remain>0 AND due=? THEN remain ELSE 0 END) now,
      sum(CASE WHEN remain>0 AND due>? AND due<=? THEN remain ELSE 0 END) soon
    FROM amounts GROUP BY store`).all(id,id,...(only?[only]:[]),day,day,day,shift(day,3))
  const bills=sql.prepare('SELECT store,cash,credit FROM xl_paid_store WHERE book=?').all(id)
  for(const a of empty){
    const b=bills.find(b=>b.store===a.id)
    const entry=amounts.find(r=>r.store===a.id)
    if(entry){const {store,...rest}=entry;Object.assign(a,rest)}
    if(a.paid!==(b?.cash||0)||a.commission+a.pickup-a.paid!==a.due-a.credit)throw Error('门店费用和结算流水不一致')
    a.next||='';a.offset=b?.credit||0;a.later=a.due-a.late-a.now-a.soon
    a.netDue=Math.max(0,a.due-a.credit);a.urgent=Math.max(0,a.now+a.late-a.credit)
  }
  return empty.sort((a,b)=>(a.next||'9999').localeCompare(b.next||'9999')||b.due-a.due)
}
function orders(sql,id,from,to){
  return records(sql,"INDEXED BY xl_date WHERE book=? AND kind='orders' AND ended IS NULL AND json_extract(payload,'$.date') BETWEEN ? AND ? ORDER BY pos",[id,from,to])
}
export function partnerFacts(sql,id,db,from,to,period){
  const now=new Date(),end=to<dateStr(now)?to:dateStr(now)
  const groups=JSON.stringify((db.campaigns||[]).filter(g=>g.result==='won').map(g=>g.id))
  const where="AND day<=? AND (grp=0 OR grp IN (SELECT value FROM json_each(?)))"
  const first=sql.prepare("SELECT oid id,day date FROM xl_sales WHERE book=? AND buyer=? AND status='done' "+where+" ORDER BY day,oid LIMIT 1")
  const visits=sql.prepare("SELECT DISTINCT day FROM xl_sales WHERE book=? AND store=? AND buyer=? AND status='done' "+where+" ORDER BY day LIMIT 2")
  const historyFor=o=>({first:first.get(id,o.customerId,end,groups),days:new Set(visits.all(id,o.store,o.customerId,end,groups).map(x=>x.day))})
  return storeReport({...db,historyFor,orders:orders(sql,id,previousRange(from,to)?.[0]||from,to),feeAccounts:accounts(sql,id,db)},from,to,0,now,period)
}
export function reviewFor(sql,id,db,from,to){
  const period=periodProfit(sql,periodWindow(sql,id,db,from,to),from,to,'store')
  return partnerFacts(sql,id,db,from,to,period)
}

// Pending receipts, supplemental charges and unclosed return obligations.
// The independent all-time commission summary uses the fee index instead.
export function openOrders(sql,id,b){
  const refs=[...(b.losses||[]).map(x=>x.order),...(b.pickup?.runs||[]).map(x=>x.order),
    ...(b.campaigns||[]).flatMap(g=>(g.refunds||[]).filter(r=>!r.at).map(r=>r.id))]
  const pred="book=? AND kind='orders' AND ended IS NULL"
  const where="(json_extract(payload,'$.status')='unpaid' OR json_extract(payload,'$.weigh.state') IN ('due','back'))"
  const linked=records(sql,"INDEXED BY xl_current WHERE "+pred+" AND entity IN (SELECT value FROM json_each(?)) AND NOT coalesce("+where+",0)",[id,JSON.stringify(refs.map(String))])
  return {
    *[Symbol.iterator](){
      yield* records(sql,"INDEXED BY xl_history_pending WHERE "+pred+" AND "+where,[id])
      yield* linked
    },
    find(fn){for(const o of this)if(fn(o))return o}
  }
}

export function channelPeriod(sql,id,db,from,to){
  const facts=channelFacts({...db,orders:orders(sql,id,from,to)},from,to)
  const first=sql.prepare('SELECT min(created) first FROM xl_sales WHERE book=? AND buyer=?')
  const days=sql.prepare('SELECT DISTINCT day FROM xl_sales WHERE book=? AND buyer=? AND active=1 ORDER BY day LIMIT 2')
  const created=new Map(facts.created)
  facts.paidByClient=[]
  for(const c of db.customers){
    const min=first.get(id,c.id).first
    if(min)created.set(c.id,min)
    const values=days.all(id,c.id).map(x=>x.day)
    if(values.length)facts.paidByClient.push([c.id,values])
  }
  facts.created=[...created]
  facts.ordered=sql.prepare('SELECT DISTINCT promo FROM xl_sales WHERE book=? AND promo IS NOT NULL').all(id).map(x=>x.promo)
  return facts
}
