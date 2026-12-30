// A transaction reads target records plus the stock reservations it must validate.
// All selectors are internal. No client fields become SQL expressions or row keys.
import {counterIDs,dispatchRows,take} from './dispatch-window.mjs'
import {purchaseIDs,checkVouchers,attachCredits} from './purchase-window.mjs'
import {feePage,payScope} from './fee-page.mjs'
import {refreshFacts} from './facts.mjs'
import {cashOpening} from './opening.mjs'
import {mobileKey,tradeProjection,total,dateStr} from './public/domain.js'
import {part,set,key,names,nested,copyHeader,lazyBook} from './book-rows.mjs'
import {reviewFor} from './account-summary.mjs'
import {manualPosting} from './journal.mjs'
import {projectedFacts,streamOpening} from './public/funds.js'
import {ownerFor,digest} from './portal.mjs'
const active="kind='orders' AND ended IS NULL"
const held="json_extract(payload,'$.status')='unpaid' AND json_extract(payload,'$.holdUntil') IS NOT NULL"
const openPin="json_extract(payload,'$.web.code') IS NOT NULL AND json_extract(payload,'$.status') NOT IN ('done','refund','cancel')"
const oddPhone="(length(json_extract(payload,'$.phone'))<>11 OR json_extract(payload,'$.phone') GLOB '*[^0-9]*')"
const check=v=>{if(!v)throw Error('局部账本校验失败，已中止写入')}
const keys=ids=>JSON.stringify([...new Set(ids.filter(Number.isSafeInteger).map(String))])
const byKey='entity IN (SELECT value FROM json_each(?))'
const row=r=>{const v=JSON.parse(r.payload);check(JSON.stringify(v.id)===r.entity);return v}
const moves=['movements','supplyMoves']
export function expiredHold(sql,id,at){
  return !!sql.prepare(`SELECT 1 FROM xl_records INDEXED BY xl_hold WHERE book=? AND ${active} AND ${held} AND json_extract(payload,'$.holdUntil')<=? LIMIT 1`).get(id,at)
}
// The covering index stores integer thousandths. A synthetic balance can only
// be consumed in memory. The writer persists the prepended physical deltas.
const balancesByConnection=new WeakMap()
export function balances(sql,id,kind,rev){
  const version=sql.prepare('PRAGMA data_version').get().data_version
  let cache=balancesByConnection.get(sql)
  if(!cache||cache.version!==version){
    cache={version,values:new Map()}
    balancesByConnection.set(sql,cache)
  }
  const key=id+'/'+kind,prev=cache.values.get(key)
  if(prev?.rev===rev)return structuredClone(prev.list)
  const list=buildBalances(sql,id,kind)
  if(cache.values.size>=32)cache.values.clear()
  cache.values.set(key,{rev,list:structuredClone(list)})
  return list
}
function buildBalances(sql,id,kind){
  const sums=sql.prepare(`SELECT json_extract(payload,'$.lot') lot,
    sum(CAST(round(json_extract(payload,'$.qty')*1000) AS INTEGER)) n
    FROM xl_records INDEXED BY xl_balance WHERE book=? AND kind=? AND kind IN ('movements','supplyMoves') AND ended IS NULL
    GROUP BY json_extract(payload,'$.lot')`).all(id,kind)
  const receipt=sql.prepare("SELECT payload FROM xl_records WHERE book=? AND kind='supplyMoves' AND entity=? AND ended IS NULL")
  return sums.map(({lot,n})=>{
    check(Number.isSafeInteger(n)&&n>=0)
    const m=kind==='supplyMoves'?JSON.parse(receipt.get(id,String(lot)).payload):{lot,id:lot}
    check(m.lot===lot&&m.id===lot)
    return {...m,qty:n/1000}
  }).sort((a,b)=>b.id-a.id)
}
// A service action never edits old transfers. Fold them into the balance of
// each lot at each warehouse. Only actual new issue/return rows can be saved.
export function warehouseBalances(sql,id,db){
  const transfers=db.network.moves
  for(const k of moves){
    const groups=new Map(),material=k==='supplyMoves'
    const add=(lot,wh,n)=>{
      if(!groups.has(lot))groups.set(lot,new Map())
      const balances=groups.get(lot)
      balances.set(wh,(balances.get(wh)||0)+n)
    }
    const amounts=sql.prepare(`SELECT json_extract(m.payload,'$.lot') lot,
      coalesce(json_extract(o.payload,'$.wh'),json_extract(m.payload,'$.wh'),1) wh,
      sum(CAST(round(json_extract(m.payload,'$.qty')*1000) AS INTEGER)) qty
      FROM xl_records m LEFT JOIN xl_records o INDEXED BY xl_current
        ON o.book=m.book AND o.kind='orders' AND o.ended IS NULL AND o.entity=CAST(json_extract(m.payload,'$.order') AS TEXT)
      WHERE m.book=? AND m.kind=? AND m.ended IS NULL GROUP BY 1,2`)
    for(const r of amounts.iterate(id,k))add(r.lot,r.wh,r.qty)
    for(const t of transfers)if(t.material===material){
      const n=Math.round(t.qty*1000)
      add(t.lot,t.from,-n);add(t.lot,t.to,n)
    }
    const read=sql.prepare("SELECT payload FROM xl_records INDEXED BY xl_current WHERE book=? AND kind='supplyMoves' AND entity=? AND ended IS NULL")
    const rows=[]
    let next=0
    for(const [lot,byWarehouse] of groups){
      const receipt=material?JSON.parse(read.get(id,String(lot)).payload):{lot,id:lot}
      check(receipt.lot===lot&&receipt.id===lot)
      let first=true
      for(const [wh,n] of byWarehouse){
        check(Number.isSafeInteger(n)&&n>=0)
        if(first)rows.push({...receipt,qty:n/1000,wh})
        else if(n)rows.push({...receipt,id:--next,type:'balance',qty:n/1000,wh})
        first=false
      }
    }
    db[k]=rows.reverse()
  }
  db.network={...db.network,moves:[]}
  return transfers
}
const dueClause=`NOT coalesce(json_extract(payload,'$.paused'),0) AND NOT coalesce(json_extract(payload,'$.cancelled'),0) AND EXISTS (
  SELECT 1 FROM json_each(payload,'$.slots') s WHERE NOT coalesce(json_extract(s.value,'$.order'),0)
  AND NOT coalesce(json_extract(s.value,'$.cancelled'),0) AND coalesce(json_extract(s.value,'$.checked'),'')<>?
  AND json_extract(s.value,'$.date')<=date(?,'+'||json_extract(s.value,'$.lead')||' days')
  AND EXISTS(SELECT 1 FROM xl_records f WHERE f.book=xl_records.book AND f.kind='family.bills' AND f.ended IS NULL
    AND f.entity=CAST(json_extract(s.value,'$.bill') AS TEXT) AND json_extract(f.payload,'$.status')='paid'))`
export function dueSubscriptions(sql,id){
  const raw=sql.prepare("SELECT json_extract(body,'$.__xlRows.\"family.subs\"') n FROM books WHERE id=?").get(id)
  if(raw?.n==null)return null
  const day=dateStr()
  return raw.n>0&&!!sql.prepare(`SELECT 1 FROM xl_records WHERE book=? AND kind='family.subs' AND ended IS NULL AND ${dueClause} LIMIT 1`).get(id,day,day)
}
const shopperOps=['browse','submit','cancel','subscribe','subscription','claimTicket','createInvite','askTime','apply','withdraw','lossReport']
const managerOps=['requestUpdate','move','refund','returnItems','service','receive','adjust','supply','paymentRead',
  'deal','family','issuePeriods','storePay','purchase','weigh','unweigh','settleWeight','channel','partner','visit','relink','funds']
const wageOps=['pay','batch','receipt','resolve','vehicle','driver']
const promoTables=['deals.plans','deals.tickets','deals.links']
const ordered=rows=>rows.sort((x,y)=>x.pos-y.pos)
const unique=rows=>ordered([...new Map(rows.map(r=>[r.entity,r])).values()])
export function tradeWindow(sql,id,a,role){
  const customer=role==='customer',storePortal=role==='store',op=a.op
  const linked=['lossBatch','loss','lossResolve','pickupManage','campaign','trip','schedule','relay','quality'].includes(op)||a.lossId||op==='motor'&&!wageOps.includes(a.action)
  const catalog=['network','routing','material','product','strategy'].includes(op)||['save','delete'].includes(op)&&['suppliers','stores'].includes(a.k)
  if(customer?!shopperOps.includes(op):storePortal?!['pickup','arrive','lateWork','latePhone','lossReport','lossSign','report','withdraw','earnings'].includes(op)||!Number.isSafeInteger(a.store):role!=='admin'||!(
    linked||catalog||['save','delete'].includes(op)&&['orders','expenses','customers'].includes(a.k)||op==='merge'||managerOps.includes(op)||op==='motor'))return
  const {body,rev}=sql.prepare('SELECT body,rev FROM books WHERE id=?').get(id)
  const b=JSON.parse(body),counts=b.__xlRows
  if(!counts||!Array.isArray(b.customers))return
  const mode=linked?'linked':op==='storePay'?'store':op==='motor'?'driver':op==='purchase'?'purchase':['save','delete'].includes(op)&&a.k==='expenses'?'expenses':'orders'
  const review=op==='partner'&&a.action==='review',manual=op==='funds'
  const mapped=new Map()
  delete b.__xlRows
  const big=Object.values(counts).some(n=>n>4096)
  if(big&&storePortal&&op==='earnings'){
    if(a.feeRev!=null&&a.feeRev!==rev)throw Object.assign(Error('账本已更新，请重新查询对账单'),{status:409})
    return {id,rev,db:b,statement:()=>{
      const params={store:a.store,status:a.feeMode==='bills'?'bills':'all',offset:a.feeOffset}
      return {...feePage(sql,id,b,k=>params[k],40,true),rev}
    }}
  }
  if(review||op==='requestUpdate'){
    const base=b.funds?.base
    if(b.funds)b.funds={...b.funds,base:[],events:[]}
    if(review&&counts.campaigns)b.campaigns=selectReviewCampaigns()
    function selectReviewCampaigns(){
      return sql.prepare("SELECT entity,payload FROM xl_records WHERE book=? AND kind='campaigns' AND ended IS NULL").all(id).map(row)
    }
    if(op==='requestUpdate'){
      const r=sql.prepare("SELECT o.entity,o.payload FROM xl_requests r JOIN xl_records o ON o.book=r.book AND o.kind='orders' AND o.entity=CAST(r.order_id AS TEXT) AND o.ended IS NULL WHERE r.book=? AND r.id=?").get(id,a.requestId)
      if(r)b.orders=[row(r)]
    }
    return {id,db:tradeProjection(b,{review:(_,from,to)=>reviewFor(sql,id,b,from,to)}),rev,counts,base,mapped,used:()=>false}
  }
  if(manual&&b.funds&&counts['funds.events']!=null){
    const base=b.funds.base
    b.funds={version:1,base:[],events:[]}
    const scope={journal:action=>manualPosting(sql,id,action,counts['funds.events'])}
    return {id,db:tradeProjection(b,scope),rev,counts,base,mapped,used:()=>false,manual}
  }
  const select=(kind,where='1',...p)=>{
    check(names.includes(kind))
    const first=where.endsWith(' LIMIT 1')
    if(first)where=where.slice(0,-8)
    return sql.prepare(`SELECT rowid,entity,pos,payload FROM xl_records WHERE book=? AND kind='${kind}' AND ended IS NULL AND (${where})${first?' LIMIT 1':''}`).all(id,...p)
  }
  function track(k,rows){
    if(!Object.hasOwn(counts,k))return
    const list=unique(rows)
    mapped.set(k,list)
    set(b,k,list.map(row))
  }
  function load(k){
    if(counts[k]!=null)track(k,counts[k]?select(k):[])
  }
  if(big&&mode==='store'){
    const settle=payScope(sql,id,a)
    track('orders',select('orders',byKey,keys(settle.rows.map(x=>x.id))))
    track('storeBills',[])
    const base=b.funds?.base
    if(b.funds){
      const config=sql.prepare("SELECT payload FROM xl_records INDEXED BY xl_routes WHERE book=? AND kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.kind') IN ('account','routes') ORDER BY pos").all(id)
      b.funds={...b.funds,base:[],events:config.map((x,i)=>({...JSON.parse(x.payload),id:i+1}))}
    }
    return {id,db:tradeProjection(b,{settle}),rev,counts,base,mapped,used:()=>false}
  }
  const transport=big&&linked&&op!=='motor'&&a.mode!=='offset'
  const restricted=big&&(mode==='purchase'||transport)
  const assigning=mode==='purchase'&&['allocate','receive'].includes(a.action)&&a.allocate!==false
  let dispatch,stockFold
  if(restricted){
    stockFold=b.network?warehouseBalances(sql,id,b):null
    if(!stockFold)for(const k of moves)b[k]=balances(sql,id,k,rev)
    const stock=b.movements.filter(x=>x.qty>0).map(x=>x.lot)
    const targets=[]
    if(mode==='purchase'){
      checkVouchers(sql,id,a)
      const vendors=Array.isArray(a.funding)?a.funding.map(x=>x.supplier):[]
      if(a.supplier)vendors.push(a.supplier)
      if(Number.isSafeInteger(a.id)){
        targets.push(a.id)
        const vendor=sql.prepare('SELECT supplier FROM xl_po WHERE book=? AND oid=?').get(id,a.id)
        if(vendor)vendors.push(vendor.supplier)
      }
      if(Array.isArray(a.items))for(const x of a.items)targets.push(x.id)
      if(vendors.length)for(const oid of purchaseIDs(sql,id,vendors,false))targets.push(oid)
      if(assigning)for(const r of sql.prepare('SELECT DISTINCT oid FROM xl_receipt WHERE book=? AND lot IN (SELECT value FROM json_each(?))').iterate(id,JSON.stringify(stock)))targets.push(r.oid)
    }
    dispatch=dispatchRows(sql,id,b,{a,po:targets,allPaid:assigning,today:dateStr()})
    for(const k of ['trips','losses','campaigns','expenses'])track(k,dispatch[k])
    if(transport){
      b.dispatchWindow=true
      if(op==='campaign'&&a.action==='buy')for(const g of b.campaigns)if(g.id===a.id)for(const oid of g.purchases)targets.push(oid)
      if(a.mode==='supplierOffset')for(const oid of purchaseIDs(sql,id))targets.push(oid)
    }
    track('purchases',take(sql,id,'purchases',targets))
    if(counts.purchases!=null)attachCredits(sql,id,b)
    if(mode==='purchase')track('settlements',[])
    const orderIDs=dispatch.orders.map(x=>Number(x.entity))
    const links=b.deals?select('deals.links',"kind IN ('deals.links','deals.tickets') AND json_extract(payload,'$.order') IN (SELECT value FROM json_each(?))",JSON.stringify(orderIDs)):[]
    track('deals.links',links)
    track('storeBills',[])
    load('family.plans')
  }
  const focus=role==='admin'&&!linked&&['service','refund','returnItems','weigh','unweigh','settleWeight','paymentRead'].includes(op)&&
    !b.motor?.runs?.some(r=>!r.done)&&Number.isSafeInteger(a.id)
  if(focus){
    load('lots')
    const source=select('orders','entity=?',String(a.id)).map(row)[0]
    const target=source?.campaign||0
    track('trips',select('trips',"entity IN (SELECT entity FROM xl_refs WHERE book=? AND tag='leg' AND ref=?)",id,a.id))
    track('losses',select('losses',"json_extract(payload,'$.order')=?",a.id))
    track('campaigns',select('campaigns',"entity=? OR json_extract(payload,'$.result') IS NULL OR json_extract(payload,'$.result')=''",String(target)))
    if(b.deals){
      const links=select('deals.links',"(entity=? OR json_extract(payload,'$.order')=?) AND kind IN ('deals.links','deals.tickets')",String(source?.deal?.link||0),a.id)
      track('deals.links',links)
    }
  }else if(!restricted)for(const k of ['lots','trips','campaigns','losses','family.plans',...promoTables])load(k)
  if(linked&&!restricted){load('expenses');load('storeBills')}
  if(catalog||linked&&!restricted)load('purchases')
  if(mode==='expenses')track('expenses',a.id?select('expenses','entity=?',String(a.id)):[])
  if(!restricted&&mode==='purchase'){
    const supplier=a.action==='batch'?a.supplier:a.id?JSON.parse(select('purchases','entity=?',String(a.id))[0]?.payload||'{}').supplier:null
    const settling=supplier&& !['receive','allocate','create'].includes(a.action)
    if(settling){
      // Detect duplicate payment vouchers across suppliers before narrowing.
      if(a.ref&&typeof a.ref==='string'){
        const clash=sql.prepare(`SELECT 1 FROM xl_records r,json_each(r.payload,'$.payments') p WHERE r.book=? AND r.kind='purchases'
          AND r.ended IS NULL AND json_extract(p.value,'$.ref')=? AND json_extract(p.value,'$.method')=? LIMIT 1`).get(id,a.ref.trim(),a.method||'')
        if(clash)throw Error('相同方式的结算凭证号已登记')
      }
      track('purchases',select('purchases',"json_extract(payload,'$.supplier')=?",supplier))
    }else load('purchases')
    // A new batch has a fresh identifier. Existing payments reference their
    // original batches but never mutate the corresponding settlement rows.
    track('settlements',[])
  }else if(!catalog&&!linked&&(['move','issuePeriods','paymentRead','adjust'].includes(op)||op==='save'&&a.k==='orders'))load('purchases')
  if(mode==='store'){
    if(!Number.isSafeInteger(a.store))throw Error('请选择门店')
    const rows=select('storeBills',"json_extract(payload,'$.store')=?",a.store)
    if(typeof a.ref==='string'&&a.ref.trim())rows.push(...select('storeBills',"json_extract(payload,'$.ref')=? AND json_extract(payload,'$.method')=?",a.ref.trim(),a.method||''))
    track('storeBills',rows)
  }else if(op==='move'&&a.to==='packed'){
    if(big)track('storeBills',select('storeBills',"entity IN (SELECT entity FROM xl_refs INDEXED BY xl_ref_target WHERE book=? AND tag='bill' AND ref IN (SELECT value FROM json_each(?)))",id,JSON.stringify(a.ids||[])))
    else load('storeBills')
  }
  const subset=new Map(),include=list=>{for(const r of list)subset.set(r.entity,r)}
  const owner=customer?ownerFor(a.token):null
  const ordersById=values=>{if(values.length)include(select('orders',byKey,keys(values)))}
  if(storePortal){
    if(big)ordersById([...counterIDs(sql,id,b,a)])
    else include(select('orders',"json_extract(payload,'$.store')=?",a.store))
    ordersById((b.pickup?.runs||[]).map(x=>x.order))
    if(op==='earnings')track('storeBills',select('storeBills',"json_extract(payload,'$.store')=?",a.store))
  }
  if(owner)include(select('orders',"json_extract(payload,'$.web.owner')=?",owner))
  else if(!['store','driver','purchase'].includes(mode))ordersById(op==='move'&&Array.isArray(a.ids)?a.ids:[a.id])
  if(mode==='store'){
    // Only the selected invoices and previous recipients of payments can
    // contribute cash or credit to this settlement.
    ordersById([...(Array.isArray(a.items)?a.items:[]).map(x=>x.id),...(b.storeBills||[]).filter(x=>x.store===a.store).flatMap(x=>x.lines.map(l=>l.id))])
  }
  if(dispatch)include(dispatch.orders)
  if(linked&&!restricted){
    if(op==='campaign'&&a.id)include(select('orders',"json_extract(payload,'$.campaign')=?",a.id))
    if(['lossBatch','loss','lossResolve'].includes(op)||a.lossId)
      ordersById((b.losses||[]).filter(x=>x.id===a.id||x.id===a.lossId||x.batchId===a.batchId&&a.batchId).map(x=>x.order))
    if(op==='pickupManage'||op==='trip'||op==='relay'||op==='schedule'||op==='campaign'&&a.action==='delivery')
      ordersById((b.pickup?.runs||[]).map(x=>x.order))
    if(['trip','relay','schedule'].includes(op)||op==='campaign'&&a.action==='delivery'||op==='pickupManage'&&a.action==='rules'){
      include(select('orders',"json_extract(payload,'$.status') IN ('paid','packed')"))
      ordersById((b.trips||[]).flatMap(t=>(t.load||[]).map(x=>x.id)))
    }
    if(op==='quality'&&a.p?.state==='recall'&&Number.isSafeInteger(a.p.lot))
      include(select('orders',"entity IN (SELECT entity FROM xl_refs WHERE book=? AND kind='orders' AND lot IS NOT NULL AND lot=?)",id,a.p.lot))
    if(op==='campaign'&&a.action==='buy')include(select('orders',"json_extract(payload,'$.status')='paid'"))
  }
  if((op==='product'||a.k==='stores')&&a.id)include(select('orders',"json_extract(payload,'$.status') IN ('paid','packed') AND json_extract(payload,'$.campaign') IS NOT NULL"))
  if(catalog&&a.id){
    // Existence guards need at most one witness per rule, including old
    // substitutions. Reservations and the target document are added below.
    if(op==='delete'&&a.k==='stores')include(select('orders',"json_extract(payload,'$.store')=? LIMIT 1",a.id))
    if(op==='delete'&&a.k==='suppliers')include(select('orders',"entity IN (SELECT entity FROM xl_refs WHERE book=? AND party IS NOT NULL AND party=? AND tag IN ('line','ships') LIMIT 1)",id,a.id))
    if(op==='product'){
      include(select('orders',"entity IN (SELECT entity FROM xl_refs WHERE book=? AND tag IN ('line','target') AND ref=? LIMIT 1)",id,a.id))
      include(select('orders',"json_extract(payload,'$.status')='unpaid' AND EXISTS (SELECT 1 FROM json_each(payload,'$.lines') WHERE json_extract(value,'$.kind')=?) LIMIT 1",a.id))
    }
    if(op==='material')include(select('orders',"entity IN (SELECT CAST(oid AS TEXT) FROM xl_mat WHERE book=? AND material=? LIMIT 1)",id,a.id))
  }
  if(op==='merge'||op==='delete'&&a.k==='customers')include(select('orders',"json_extract(payload,'$.customerId')=?"+(op==='delete'?' LIMIT 1':''),a.id))

  if(!restricted&&mode==='purchase'&&['allocate','receive'].includes(a.action))
    include(select('orders',"json_extract(payload,'$.status')='paid'"))
  if(b.motor?.runs?.some(r=>!r.done))ordersById((b.trips||[]).flatMap(t=>(t.load||[]).map(l=>l.id)))
  include(sql.prepare(`SELECT rowid,entity,pos,payload FROM xl_records INDEXED BY xl_hold WHERE book=? AND ${active} AND ${held}`).all(id))
  for(const g of b.campaigns||[])if(!g.result)include(select('orders',"json_extract(payload,'$.campaign')=?",g.id))
  const phones=new Set([mobileKey(customer?a.phone||a.p?.phone:a.p?.phone)].filter(Boolean))
  if(b.deals){
    // A sponsor's refunded order may revoke both parties' rewards. Read the
    // invitation graph, including orders paid by a different device.
    ordersById(b.deals.links.map(l=>l.order))
    if(focus||restricted){
      if(b.deals.links.length)include(select('orders',"json_extract(payload,'$.deal.link')>0 AND json_extract(payload,'$.deal.link') IN (SELECT value FROM json_each(?))",JSON.stringify(b.deals.links.map(x=>x.id))))
      // A reward may already be reserved on a different unpaid order.
      // Fetch both the issued rewards and the exact vouchers used by the
      // selected orders, even if the consumer has no invitation link.
      const chosen=[...subset.values()].map(row)
      const tickets=unique([
        ...select('deals.tickets',byKey,keys(chosen.map(o=>o.deal?.ticket))),
        ...select('deals.tickets',"kind IN ('deals.links','deals.tickets') AND json_extract(payload,'$.order') IN (SELECT value FROM json_each(?))",JSON.stringify(chosen.map(o=>o.id)))
      ])
      track('deals.tickets',tickets)
      const plans=[...b.deals.links.map(x=>x.plan),...b.deals.tickets.map(t=>t.plan),...chosen.map(o=>o.deal?.bundle)]
      track('deals.plans',select('deals.plans',byKey,keys(plans)))
    }else if(b.deals.links.length)include(select('orders',"json_extract(payload,'$.deal.link')>0"))
    if(customer){
      const hashes=new Set(b.deals.tickets.filter(t=>t.owner===owner).map(t=>t.phone))
      for(const phone of phones)hashes.add(digest(phone))
      if(hashes.size)include(select('orders',"json_extract(payload,'$.web.phone') IS NOT NULL AND json_extract(payload,'$.web.phone') IN (SELECT value FROM json_each(?))",JSON.stringify([...hashes])))
      if(phones.size){
        for(const phone of phones)include(select('orders',"json_extract(payload,'$.phone')=?",phone))
        const legacy=select('orders',oddPhone+" AND length(json_extract(payload,'$.phone'))>=11")
        include(legacy.filter(r=>phones.has(mobileKey(row(r).phone))))
      }
    }
  }
  const allSubs=catalog&&b.family
  if(allSubs)load('family.subs')
  if(op==='issuePeriods'&&b.family){
    track('family.subs',select('family.subs',dueClause,dateStr(),dateStr()))
    for(const s of b.family.subs)phones.add(s.phone)
  }
  const ids=[...subset.values()].map(r=>row(r).customerId)
  if(!customer)ids.push(a.p?.customerId,a.customerId,a.target,op==='merge'||op==='visit'||a.k==='customers'?a.id:null)
  const people=select('customers',byKey,keys(ids))
  if(phones.size){
    const matches=select('customers',"json_extract(payload,'$.phone') IN (SELECT value FROM json_each(?))",JSON.stringify([...phones]))
    for(const r of sql.prepare(`SELECT rowid,entity,pos,payload FROM xl_records INDEXED BY xl_nonstandard WHERE book=? AND kind='customers' AND ended IS NULL AND ${oddPhone}`).all(id))
      if(phones.has(mobileKey(row(r).phone)))matches.push(r)
    people.push(...matches)
    if(customer&&b.deals&&matches.length)include(select('orders',"json_extract(payload,'$.customerId') IN (SELECT value FROM json_each(?))",JSON.stringify(matches.map(r=>row(r).id))))
  }
  track('customers',people)
  if(b.family){
    const subs=new Set([...subset.values()].map(x=>row(x).family?.sub).filter(Boolean))
    if(op==='family'||op==='paymentRead'){
      subs.add(a.id)
      const bill=counts['family.bills']!=null?select('family.bills','entity=?',String(a.id)).map(row)[0]:b.family.bills.find(x=>x.id===a.id)
      if(bill)subs.add(bill.sub)
    }
    if(op!=='issuePeriods'&&!allSubs){
      const selected=select('family.subs',byKey,keys([...subs]))
      if(customer)selected.push(...select('family.subs',"json_extract(payload,'$.owner')=?",owner))
      track('family.subs',selected)
    }
    for(const s of b.family.subs){
      subs.add(s.id)
      if(op==='issuePeriods')phones.add(s.phone)
    }
    const related=JSON.stringify([...subs].filter(Number.isSafeInteger))
    track('family.bills',select('family.bills',"json_extract(payload,'$.sub') IN (SELECT value FROM json_each(?))",related))
    if(subs.size)include(select('orders',"json_extract(payload,'$.family.sub') IS NOT NULL AND json_extract(payload,'$.family.sub') IN (SELECT value FROM json_each(?))",related))
  }

  track('orders',[...subset.values()])
  if(restricted){
    const ids=new Set(b.movements.filter(m=>m.qty>0).map(m=>m.lot))
    if(a.p?.lot)ids.add(a.p.lot)
    for(const o of b.orders)for(const line of o.lines)if(line.lot)ids.add(line.lot)
    for(const p of b.purchases||[])for(const r of p.receipts)for(const x of r.items)if(x.lot)ids.add(x.lot)
    if(mode==='purchase'&&a.action==='receive'&&Array.isArray(a.items)){
      const supplier=b.purchases.find(p=>p.id===a.id)?.supplier
      if(supplier){
        const duplicate=sql.prepare("SELECT entity FROM xl_records WHERE book=? AND kind='lots' AND ended IS NULL AND json_extract(payload,'$.supplier')=? AND json_extract(payload,'$.kind')=? AND json_extract(payload,'$.batch')=? LIMIT 1")
        let seq=b.seq+1
        for(const item of a.items)if(item?.qty>0){
          seq++
          const batch=String(item.batch||'').trim()||'RK'+String(a.date).replaceAll('-','')+'-'+seq
          const old=duplicate.get(id,supplier,item.kind,batch)
          if(old)ids.add(+old.entity)
        }
      }
    }
    track('lots',take(sql,id,'lots',ids))
    b.movements=b.movements.filter(m=>ids.has(m.lot))
  }
  const transfers=restricted?stockFold:focus&&b.network?warehouseBalances(sql,id,b):null
  if(!restricted&&!transfers)for(const k of moves){
    // Warehouse transfers must retain movement chronology. Resolve the
    // warehouse by the order index without materializing historical orders.
    if(!b.network&&(linked||catalog||k==='movements'&&(mode==='purchase'||op==='adjust'&&a.p?.type==='sendback'))){
      b[k]=ordered(select(k)).map(row)
      continue
    }
    b[k]=!b.network?balances(sql,id,k,rev):sql.prepare(`SELECT m.payload,json_extract(o.payload,'$.wh') wh
      FROM xl_records m LEFT JOIN xl_records o ON o.book=m.book AND o.kind='orders' AND o.ended IS NULL
      AND o.entity=CAST(json_extract(m.payload,'$.order') AS TEXT)
      WHERE m.book=? AND m.kind=? AND m.ended IS NULL ORDER BY m.pos`).all(id,k).map(r=>{
        const m=JSON.parse(r.payload)
        return m.order&&!subset.has(String(m.order))?{...m,wh:r.wh??1}:m
      })
  }
  const base=b.funds?.base
  if(b.funds&&manual){
    // A reconciliation or reassignment needs the chronological cash journal,
    // never the orders, delivery paperwork or purchasing history behind it.
    load('funds.events')
    if(counts['funds.base']!=null)b.funds.base=cashOpening(sql,id,b.funds.events)
  }else if(b.funds){
    const refs=new Set(projectedFacts(b,total,mode).keys())
    const list=sql.prepare(`SELECT pos,payload FROM xl_records INDEXED BY xl_routes WHERE book=? AND kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.kind') IN ('account','routes')`).all(id)
    if(refs.size)list.push(...sql.prepare(`SELECT pos,payload FROM xl_records INDEXED BY xl_cash WHERE book=? AND kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.key') IN (SELECT value FROM json_each(?))`).all(id,JSON.stringify([...refs])))
    // Reassigned expenses must be reversed on the new account. Remap
    // references to the compact in-memory sequence, never to persisted IDs.
    const ids=new Set(list.map(r=>JSON.parse(r.payload).id))
    if(ids.size)list.push(...select('funds.events',"json_extract(payload,'$.kind')='assign' AND json_extract(payload,'$.row') IN (SELECT value FROM json_each(?))",JSON.stringify([...ids])))
    const initial=counts['funds.base']===undefined?base.filter(x=>refs.has(x.key)):
      select('funds.base',byKey,JSON.stringify([...refs].map(x=>JSON.stringify(x)))).map(r=>JSON.parse(r.payload))
    const positions=new Map()
    const events=list.sort((x,y)=>x.pos-y.pos).map((r,i)=>{
      const v=JSON.parse(r.payload);positions.set(v.id,i+1)
      if(v.kind==='assign'){check(positions.has(v.row));v.row=positions.get(v.row)}
      return {...v,id:i+1}
    })
    b.funds={...b.funds,base:initial,events}
  }
  const used=code=>!!sql.prepare(`SELECT 1 FROM xl_records INDEXED BY xl_pin WHERE book=? AND ${active} AND ${openPin} AND json_extract(payload,'$.web.code')=? LIMIT 1`).get(id,code)
  const scope={id,db:tradeProjection(b,manual?'journal':mode),rev,counts,base,mapped,used,manual,transfers}
  return scope
}

// Seed the first funds journal from the previous revision. Never build a
// second copy of the order list or of the unbounded opening-balance map.
function opening(sql,id,rev,insert){
  const doc=sql.prepare('SELECT body FROM books WHERE id=?').get(id)
  const b=lazyBook(sql,id,rev,doc.body)
  const counts=JSON.parse(doc.body).__xlRows
  for(const k of ['orders','expenses','storeBills','purchases','settlements']){
    if(Object.hasOwn(counts,k))b[k]={*[Symbol.iterator](){
      for(const r of sql.prepare('SELECT entity,payload FROM xl_records WHERE book=? AND kind=? AND ended IS NULL ORDER BY pos').iterate(id,k))yield row(r)
    }}
  }
  let n=0
  streamOpening(b,total,entry=>insert.run(id,'funds.base',JSON.stringify(entry.key),n++,rev+1,JSON.stringify(entry)))
  return n
}
export function commitWindow(sql,scope,book){
  const {id,rev,counts,db:prior,base,mapped}=scope,next=rev+1
  check(sql.isTransaction&&sql.prepare('SELECT rev FROM books WHERE id=?').get(id).rev===rev)
  const put=sql.prepare('INSERT INTO xl_records(book,kind,entity,pos,born,payload) VALUES(?,?,?,?,?,?)')
  const end=sql.prepare('UPDATE xl_records SET ended=? WHERE rowid=? AND book=? AND kind=? AND entity=? AND ended IS NULL')
  const first=sql.prepare('SELECT pos FROM xl_records WHERE book=? AND kind=? AND ended IS NULL ORDER BY pos LIMIT 1')
  const last=sql.prepare('SELECT pos,entity FROM xl_records WHERE book=? AND kind=? AND ended IS NULL ORDER BY pos DESC LIMIT 1')
  const body=copyHeader(book),manifest={...counts}
  delete body.poWindow
  delete body.counterPage
  delete body.dispatchWindow
  if(scope.transfers){
    check(body.network.moves.length===0)
    body.network={...body.network,moves:scope.transfers}
  }
  if(book.funds){
    const k='funds.events',old=prior.funds?.events.length||0,total=counts[k]||0
    const list=book.funds.events
    check(Number.isSafeInteger(total)&&JSON.stringify(list.slice(0,old))===JSON.stringify(prior.funds?.events||[]))
    if(!prior.funds)manifest['funds.base']=opening(sql,id,rev,put)
    else check(JSON.stringify(book.funds.base)===JSON.stringify(prior.funds.base))
    if(list.length>old){
      const tail=last.get(id,k)
      check(total?tail?.entity===String(total):!tail)
      for(const [i,v] of list.slice(old).entries()){
        check(scope.manual?['account','routes','transfer','capital','check','assign'].includes(v.kind):v.kind==='transit'||v.kind==='auto'&&/^(sale|refund|store|purchase|batch|wage|vehicle|expense|trip|claim):/.test(v.key))
        v.id=total+i+1
        put.run(id,k,String(v.id),(tail?.pos??-1)+i+1,next,JSON.stringify(v))
      }
    }
    manifest[k]=total+list.length-old
    body.funds={...book.funds,base:base||[],events:[]}
  }
  for(const kind of names){
    if(kind.startsWith('funds.'))continue
    const list=part(book,kind),before=part(prior,kind)||[]
    if(!Array.isArray(list)){
      check(!Object.hasOwn(counts,kind))
      continue
    }
    set(body,kind,[])
    if(!Object.hasOwn(counts,kind)){
      // First use of a module or promotion of a 7.0 inline collection.
      manifest[kind]=list.length
      for(const [i,v] of list.entries())put.run(id,kind,key(v,i),i,next,JSON.stringify(v))
      continue
    }
    const n=list.length-before.length
    const rows=mapped.get(kind),append=kind==='deals.links'
    if(rows&&(n<0||['expenses','losses','trips'].includes(kind)&&rows.length)){
      // Resolution may insert a split loss in the middle, or remove an
      // expense that is now covered by a trip. Keep every unaffected key.
      const current=new Map(list.map(v=>[JSON.stringify(v.id),v]))
      check(current.size===list.length)
      const gone=rows.filter(r=>!current.has(r.entity))
      const existing=new Map(rows.map(r=>[r.entity,r]))
      const reshape=['expenses','losses','trips'].includes(kind)&&rows.length===counts[kind]
      const added=n+gone.length
      if(!reshape&&added)check(added>0&&['expenses','losses','trips'].includes(kind))
      let insert=(first.get(id,kind)?.pos??added)-added
      for(const r of gone)check(end.run(next,r.rowid,id,kind,r.entity).changes===1)
      const start=rows[0]?.pos||0
      for(const [i,v] of list.entries()){
        const entity=JSON.stringify(v.id),r=existing.get(entity),payload=JSON.stringify(v)
        const pos=reshape?start+i:(r?.pos??insert++)
        if(r&&r.payload===payload&&pos===r.pos)continue
        if(r)check(end.run(next,r.rowid,id,kind,entity).changes===1)
        else check(Number.isSafeInteger(v.id)&&v.id>prior.seq&&v.id<=book.seq)
        put.run(id,kind,entity,pos,next,payload)
      }
      manifest[kind]+=n
      continue
    }
    check(n>=0)
    const offset=append?0:n
    if(!rows)check(JSON.stringify(list.slice(offset,offset+before.length))===JSON.stringify(before))
    else for(const [i,r] of rows.entries()){
      const value=list[i+offset],payload=JSON.stringify(value)
      check(JSON.stringify(value.id)===r.entity)
      if(payload===r.payload)continue
      check(end.run(next,r.rowid,id,kind,r.entity).changes===1)
      put.run(id,kind,r.entity,r.pos,next,payload)
    }
    if(!n)continue
    check(rows||moves.includes(kind)||['lots','expenses','campaigns'].includes(kind)||nested.includes(kind))
    const start=append?(last.get(id,kind)?.pos??-1)+1:(first.get(id,kind)?.pos??n)-n
    for(const [i,v] of (append?list.slice(before.length):list.slice(0,n)).entries()){
      check(Number.isSafeInteger(v.id)&&v.id>prior.seq&&v.id<=book.seq)
      put.run(id,kind,String(v.id),start+i,next,JSON.stringify(v))
    }
    manifest[kind]+=n
  }
  sql.prepare('DELETE FROM xl_records WHERE book=? AND ended IS NOT NULL AND ended<=?').run(id,next-10)
  refreshFacts(sql)
  body.__xlRows=manifest
  return JSON.stringify(body)
}
