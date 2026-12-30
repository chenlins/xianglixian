import {purchasePage,attachCredits} from './purchase-window.mjs'
import {dispatchRows,take,values} from './dispatch-window.mjs'
import {feePage} from './fee-page.mjs'
import {journalSummary,journalPage,pendingTransit} from './journal.mjs'
import {casesPage} from './case-window.mjs'
import {partnerFacts,channelPeriod,accounts,openOrders} from './account-summary.mjs'
import {periodWindow} from './period-window.mjs'
import {largeBook,serviceTest,records} from './history.mjs'
import {aggregate,customerSummary,selectionPage,paySummary} from './aggregate.mjs'
import {periodProfit} from './period-profit.mjs'
import {balances,warehouseBalances} from './trade-window.mjs'
import {lazyBook,part,set} from './book-rows.mjs'
import {storeLedger} from './public/storefees.js'
import {exportFunds,openItems} from './public/funds.js'
import {dateStr,total,stats} from './public/domain.js'
import {pendingFor} from './public/after.js'
import {plus,productSales,lossExpenses} from './public/stock.js'

const sections={
  books:'',team:'',notices:'',wxpay:'',regions:'',vm:'',mesh:'',cluster:'',failover:'',monitor:'',recovery:'',daily:'',forecast:'',
  stores:'',suppliers:'lots movements purchases settlements',care:'customers',desk:'orders',
  deals:'deals.*',family:'family.*',payout:'storeBills',motor:'trips losses',
  home:'expenses',orders:'',dispatch:'',after:'orders',requests:'',late:'orders',weigh:'orders',
  partners:'orders customers trips campaigns losses expenses storeBills movements lots supplyMoves',channels:'orders customers expenses trips campaigns losses storeBills deals.* movements lots supplyMoves',
  profit:'orders customers expenses trips losses campaigns storeBills lots movements supplyMoves',finance:'expenses purchases settlements storeBills trips',
  cash:'lots movements supplyMoves campaigns purchases settlements storeBills funds.* family.* trips expenses losses',
  customers:'orders customers deals.* family.*',purchase:'purchases settlements campaigns',
  groups:'orders campaigns purchases family.* trips',fleet:'orders trips campaigns expenses losses',
  schedule:'orders trips campaigns losses',drivers:'orders trips campaigns losses',losses:'orders trips losses purchases storeBills',
  maps:'orders trips campaigns',network:'orders purchases trips campaigns',advisor:'orders purchases customers trips campaigns',
  products:'orders',inventory:'orders purchases',materials:'orders',trace:'orders purchases campaigns'
}
const stock='home orders dispatch after requests late weigh customers purchase groups fleet schedule losses network advisor products inventory materials trace finance family deals'.split(' ')
const context='home orders dispatch after requests late weigh customers purchase groups losses inventory materials trace finance'.split(' ')
const pred="book=? AND kind='orders' AND ended IS NULL"
const range="json_extract(payload,'$.date') BETWEEN ? AND ?"
const no=o=>'XL'+o.date.replaceAll('-','').slice(2)+String(o.id).padStart(4,'0')
export function matches(o,f,q){
  if(f&&o.status!==f&&!(f==='partial'&&o.status!=='refund'&&(o.returns?.some(x=>x.kind==='return')||
    o.services?.some(c=>c.ship&&(c.kind==='return'||c.kind==='mixed'&&c.sources.some(x=>x.method==='return')))))&&
    !(f==='damage'&&o.returns?.some(x=>x.kind==='damage'))&&!(f==='waiting'&&pendingFor(o).length))return false
  return !q||[no(o),o.customer,o.phone,o.note,...o.lines.map(l=>l.batch+' '+l.name)].join(' ').toLowerCase().includes(q)
}
export function panel(sql,id,params,requests,summary){
  const get=k=>params.get(k)||'',page=get('page')
  if(!Object.hasOwn(sections,page))throw Error('未知的管理页面')
  const {rev,body}=sql.prepare('SELECT body,rev FROM books WHERE id=?').get(id)
  const db=JSON.parse(body),counts=db.__xlRows
  const from=get('from')||'2000-01-01',to=get('to')||'2099-12-31'
  const result={rev,db,orderCount:counts?.orders??db.orders.length}
  if(!counts){db.requests=requests.rows(id);return result}
  delete db.__xlRows
  const src=lazyBook(sql,id,rev,body)
  const need=new Set(sections[page].split(' '))
  if(stock.includes(page))for(const k of ['lots','movements','supplyMoves'])need.add(k)
  if(context.includes(page))for(const k of ['customers','campaigns','trips','losses','deals.plans','deals.links','family.plans'])need.add(k)
  const paged=page==='home'||page==='orders'
  if(paged){
    if(get('edit')!=='1')need.delete('customers')
    if(!db.network){
      need.delete('movements');need.delete('supplyMoves')
      db.movements=balances(sql,id,'movements',rev)
      db.supplyMoves=balances(sql,id,'supplyMoves',rev)
    }
    if(page==='home')need.delete('expenses')
  }
  const big=largeBook({body}),baseOnly=need.has('funds.*')
  if(big&&page==='cash'&&get('journal'))return {rev,journal:journalPage(sql,id,get)}
  const workPage=big&&['purchase','groups','fleet','schedule','maps','drivers'].includes(page)
  if(workPage){
    need.clear()
    if(page==='purchase')purchasePage(sql,id,db,get)
    if(page==='schedule'||page==='purchase'||page==='groups'){
      if(db.network)warehouseBalances(sql,id,db)
      else for(const k of ['movements','supplyMoves'])db[k]=balances(sql,id,k,rev)
      const lots=new Set(db.movements.filter(x=>x.qty>0).map(x=>x.lot))
      for(const p of db.purchases||[])for(const r of p.receipts)for(const x of r.items)if(x.lot)lots.add(x.lot)
      db.lots=values(take(sql,id,'lots',lots))
      db.movements=db.movements.filter(x=>lots.has(x.lot))
    }
    const rows=dispatchRows(sql,id,db,{page,get,po:db.purchases?.map(x=>x.id),allPaid:page==='purchase',today:dateStr()})
    for(const [k,list] of Object.entries(rows))db[k]=values(list)
    if(page==='groups'){
      db.purchases=values(take(sql,id,'purchases',db.campaigns.flatMap(g=>g.purchases)))
      attachCredits(sql,id,db)
    }
    if(page==='purchase'){
      const links=sql.prepare("SELECT DISTINCT json_extract(payload,'$.order') oid FROM xl_records INDEXED BY xl_goods_order WHERE book=? AND kind='movements' AND ended IS NULL AND json_extract(payload,'$.order')>0 AND json_extract(payload,'$.lot') IN (SELECT value FROM json_each(?)) ORDER BY oid DESC LIMIT 51 OFFSET ?")
      const q=+get('poDetail'),start=q?Math.max(0,Math.floor(+get('poSales'))||0):0
      const picked=db.purchases.find(x=>x.id===q)
      if(picked){
        const lots=picked.receipts.flatMap(r=>r.items.map(l=>l.lot))
        const ids=links.all(id,JSON.stringify(lots),start).map(x=>x.oid)
        db.purchasePage.sales={id:q,start,next:ids.length>50,ids:ids.slice(0,50)}
        const exists=new Set(db.orders.map(o=>o.id))
        db.orders.push(...values(take(sql,id,'orders',ids.slice(0,50).filter(x=>!exists.has(x)))))
      }
    }
  }
  const servicePage=big&&['after','requests'].includes(page)
  if(big&&(paged||servicePage)&&db.network){
    for(const k of ['movements','supplyMoves'])need.delete(k)
    warehouseBalances(sql,id,db)
  }
  if(big&&(paged||servicePage))for(const k of ['trips','losses','deals.links'])need.delete(k)
  if(servicePage){
    need.delete('customers')
    need.delete('campaigns')
    if(!db.network)for(const k of ['movements','supplyMoves']){need.delete(k);db[k]=balances(sql,id,k,rev)}
  }
  if(big){
    need.delete('orders')
    if(baseOnly){need.delete('funds.*');need.delete('storeBills');need.delete('expenses')}
    if(['cash','finance','suppliers'].includes(page)){
      need.delete('purchases');need.delete('settlements')
      purchasePage(sql,id,db,get,false)
      if(page==='finance')db.procurement=sql.prepare('SELECT coalesce(sum(cost),0) cost,coalesce(sum(cash),0) cash,count(*) n FROM xl_po_flow WHERE book=? AND day BETWEEN ? AND ?').get(id,from,to)
      if(page==='suppliers'){
        db.supplierSummary=sql.prepare('SELECT supplier id,count(*) count,sum(actual) actual,sum(cash) cash,sum(max(0,due)) due,sum(max(0,-due)) refund,sum(reserved) reserved,sum(held) balance FROM xl_po WHERE book=? GROUP BY supplier').all(id)
        for(const t of db.supplierSummary)t.balance-=sql.prepare('SELECT coalesce(sum(s.amount),0) n FROM xl_spent s JOIN xl_po p ON p.book=s.book AND p.oid=s.source WHERE p.book=? AND p.supplier=?').get(id,t.id).n
        need.delete('movements');need.delete('lots')
        db.movements=balances(sql,id,'movements',rev).filter(x=>x.qty>0)
        db.lots=values(take(sql,id,'lots',db.movements.map(x=>x.lot)))
      }
    }
    if(page==='profit')need.clear()
    if(page==='partners'){need.delete('customers');need.delete('storeBills');need.delete('expenses')}
    if(page==='channels')need.delete('storeBills')
    if(page==='payout')need.delete('storeBills')
    if(['channels','partners'].includes(page))for(const k of ['trips','losses','movements','supplyMoves','lots'])need.delete(k)
    if(['finance','cash'].includes(page)){
      for(const k of ['movements','supplyMoves','expenses',...(page==='finance'?['storeBills']:[])]){
        need.delete(k)
        const loss=k==='movements'||k==='supplyMoves'?" AND json_extract(payload,'$.type')='loss'":""
        db[k]=sql.prepare("SELECT payload FROM xl_records INDEXED BY xl_biz_day WHERE book=? AND kind=? AND kind IN ('expenses','movements','supplyMoves','storeBills') AND ended IS NULL AND "+range+loss+" ORDER BY pos").all(id,k,from,to).map(x=>JSON.parse(x.payload))
      }
    }
  }
  for(const k of Object.keys(counts))
    if(need.has(k)||k.includes('.')&&need.has(k.split('.')[0]+'.*'))set(db,k,part(src,k))
  if(big&&baseOnly){
    db.cashState=journalSummary(sql,id)
    db.cashState.baseCount=counts['funds.base']||0
    db.funds={version:1,base:[],events:pendingTransit(sql,id)}
  }
  const orders=(where,...p)=>sql.prepare(`SELECT payload FROM xl_records WHERE ${pred} AND (${where}) ORDER BY pos`).all(id,...p).map(r=>JSON.parse(r.payload))
  if(db.funds&&!baseOnly){
    db.funds.base=[]
    db.funds.events=sql.prepare(`SELECT payload FROM xl_records INDEXED BY xl_routes WHERE book=? AND kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.kind') IN ('account','routes') ORDER BY pos`).all(id).map((r,i)=>({...JSON.parse(r.payload),id:i+1}))
  }
  const streamOrders={
    *[Symbol.iterator](){
      for(const r of sql.prepare("SELECT payload FROM xl_records WHERE "+pred+" ORDER BY pos").iterate(id))yield JSON.parse(r.payload)
    },
    find(test){for(const o of this)if(test(o))return o},
    reduce(fn,value){for(const o of this)value=fn(value,o);return value}
  }
  if(page==='cash'){
    const source={...db,orders:streamOrders}
    if(big){
      source.orders=openOrders(sql,id,db)
      source.feeAccounts=accounts(sql,id,db)
    }else db.funds=exportFunds(source,total)
    db.cashDue=openItems(source,total)
    const inRange=x=>x.date>=from&&x.date<=to
    db.cashProfit=stats([],db.expenses.concat(lossExpenses(db)).filter(inRange)).profit
    for(const r of sql.prepare("SELECT payload FROM xl_records WHERE "+pred+" AND "+range).iterate(id,from,to))
      db.cashProfit+=stats([JSON.parse(r.payload)]).profit
    if(big)db.funds.events=[]
    for(const k of ['purchases','expenses','lots','supplyMoves','movements','storeBills','losses','trips','campaigns'])db[k]=[]
  }
  if(page==='home'){
    const dates=k=>sql.prepare("SELECT payload FROM xl_records WHERE book=? AND kind=? AND ended IS NULL AND json_extract(payload,'$.date') BETWEEN ? AND ? AND (kind='expenses' OR json_extract(payload,'$.type')='loss') ORDER BY pos").all(id,k,from,to).map(r=>JSON.parse(r.payload))
    db.expenses=dates('expenses')
    if(big||!db.network)db.expenses.push(...lossExpenses({...db,movements:dates('movements'),supplyMoves:dates('supplyMoves')}))
  }
  if(paged){
    if(big){
      const data=selectionPage(sql,id,params,summary||aggregate(sql,id,new URLSearchParams(params)))
      db.orders=data.orders;result.selection=data.selection
    }else{
    const home=page==='home',size=home?6:12,number=home?1:Math.min(1e8,Math.max(1,Math.floor(+get('pn')||1)))
    const q=home?'':get('keyword').trim().toLowerCase(),f=home?'':get('filter'),point=home?'':get('point')
    const sort="json_extract(payload,'$.date') DESC,json_extract(payload,'$.id') DESC"
    const one=Number(get('one'))
    const list=sql.prepare(`SELECT payload FROM xl_records WHERE ${pred} AND ${range} ${one?'AND entity=?':''} ${point?"AND json_extract(payload,'$.store')=?":''} ORDER BY ${sort}`)
    const sum=stats([]),daily=new Map(),sales=new Map(),tail=[]
    let count=0
    for(const r of list.iterate(id,from,to,...(one?[String(one)]:[]),...(point?[Number(point)]:[]))){
      const o=JSON.parse(r.payload)
      if(!matches(o,f,q))continue
      if(count>=size*(number-1)&&count<size*number)db.orders.push(o)
      tail[count++%size]=o
      const x=stats([o])
      if(home&&!daily.has(o.date))daily.set(o.date,{date:o.date,...stats([])})
      for(const k in x)if(typeof x[k]==='number'){
        sum[k]+=x[k]
        if(home)daily.get(o.date)[k]+=x[k]
      }
      for(const v of productSales([o])){
        const old=sales.get(v.kind)
        if(old){old.qty=plus(old.qty,v.qty);old.net+=v.net}
        else sales.set(v.kind,v)
      }
    }
    const last=Math.max(1,Math.ceil(count/size))
    if(number>last)db.orders=tail.slice(0,(count-1)%size+1)
    result.selection={number:Math.min(last,number),size,count,sum,daily:[...daily.values()],sales:[...sales.values()]}
    }
  }else if(servicePage){
    result.selection=casesPage(sql,id,db,get,page==='requests')
  }else if(big&&page==='finance'){
    db.analysis=summary||aggregate(sql,id,params)
    db.financePayout=paySummary(sql,id,db)
  }else if(big&&page==='customers'){
    db.profileRows=customerSummary(sql,id,db)
  }else if(big&&['profit','partners','channels'].includes(page)){
    const dim=page==='partners'?'store':page==='channels'?'channel':get('dim')||'store'
    const ledger=periodWindow(sql,id,db,from,to)
    if(page==='profit')db.campaigns=ledger.campaigns.map(({id,title})=>({id,title}))
    db.period=periodProfit(sql,ledger,from,to,dim,get('basis')==='all')
    if(page==='partners')db.storeReport=partnerFacts(sql,id,db,from,to,db.period)
    if(page==='channels')db.channelFacts=channelPeriod(sql,id,db,from,to)
  }else if(workPage){
    // All required detail rows were loaded by the indexed work page.
  }else if(big&&['products','materials','inventory','network','maps','groups','fleet','schedule','drivers','losses','advisor','trace','desk','late','weigh'].includes(page)){
    const open="json_extract(payload,'$.status') IN ('unpaid','packed','paid')"
    const ref="entity IN (SELECT value FROM json_each(?))"
    const linked=JSON.stringify([...new Set([...(db.losses||[]).map(c=>String(c.order)),...(db.trips||[]).flatMap(t=>t.load?.map(x=>String(x.id))||[])])])
    if(page==='weigh')db.orders=orders(open+" OR json_extract(payload,'$.weigh') IS NOT NULL")
    else if(page==='groups')db.orders=orders(open+" OR json_extract(payload,'$.campaign') IS NOT NULL OR json_extract(payload,'$.family.sub') IS NOT NULL")
    else if(page==='trace')db.orders=orders(open+" OR EXISTS(SELECT 1 FROM json_each(payload,'$.lines') WHERE json_extract(value,'$.lot')>0) OR "+serviceTest)
    else if(page==='desk')db.orders=orders(open)
    else db.orders=[...orders(open),...orders(ref+' AND NOT ('+open+')',linked)]
  }else if(page==='deals'){
    const d=db.deals
    db.orders=orders(`json_extract(payload,'$.deal') IS NOT NULL OR entity IN (SELECT value FROM json_each(?)) OR
      (json_extract(payload,'$.web.owner') IS NOT NULL AND json_extract(payload,'$.web.owner') IN (SELECT value FROM json_each(?)))`,
      JSON.stringify(d?.links.map(l=>String(l.order))||[]),JSON.stringify(d?.tickets.map(t=>t.owner)||[]))
    db.customers=sql.prepare("SELECT payload FROM xl_records WHERE book=? AND kind='customers' AND ended IS NULL AND entity IN (SELECT value FROM json_each(?))").all(id,JSON.stringify(db.orders.map(o=>String(o.customerId)))).map(r=>JSON.parse(r.payload))
  }else if(page==='family')db.orders=orders("json_extract(payload,'$.family.sub') IS NOT NULL")
  else if(page==='payout'){
    const detail=get('detail')==='1',store=detail?Number(get('store'))||0:0
    if(big){
      const p=detail?feePage(sql,id,db,get):{payout:accounts(sql,id,db),bills:[],feeWindow:{start:0,count:0}}
      db.storeBills=p.bills;result.payout=p.payout;result.feeWindow=p.feeWindow
    }else{
      result.payout=storeLedger({...db,orders:streamOrders},total,store,undefined,!detail)
      db.storeBills=detail?(db.storeBills||[]).filter(x=>!store||x.store===store):[]
    }
    result.overview=!detail
  }
  else if(page==='purchase')db.orders=orders("json_extract(payload,'$.status')='paid' OR json_extract(payload,'$.campaign') IS NOT NULL OR entity IN (SELECT value FROM json_each(?))",JSON.stringify(db.movements.filter(m=>m.order).map(m=>String(m.order))))
  else if(page==='requests')db.orders=orders("entity IN (SELECT CAST(order_id AS TEXT) FROM xl_requests WHERE book=?)",id)
  else if(page==='dispatch')db.orders=orders(range+(big?" AND json_extract(payload,'$.status') IN ('paid','packed')":''),from,to)
  else if(page==='finance')db.orders=orders(range+" OR json_extract(payload,'$.status')='done' OR json_extract(payload,'$.status')='refund'",from,to)
  if(paged&&!need.has('customers')){
    db.customers=sql.prepare("SELECT payload FROM xl_records WHERE book=? AND kind='customers' AND ended IS NULL AND entity IN (SELECT value FROM json_each(?))").all(id,JSON.stringify(db.orders.map(o=>String(o.customerId)))).map(r=>JSON.parse(r.payload))
  }
  if(big&&(paged||servicePage)){
    const refs=JSON.stringify(db.orders.map(o=>o.id))
    const related=(kind,predicate,key=refs)=>sql.prepare("SELECT payload FROM xl_records WHERE book=? AND kind='"+kind+"' AND ended IS NULL AND "+predicate+" ORDER BY pos").all(id,key).map(r=>JSON.parse(r.payload))
    db.trips=sql.prepare("SELECT payload FROM xl_records INDEXED BY xl_current WHERE book=? AND kind='trips' AND ended IS NULL AND entity IN (SELECT entity FROM xl_refs INDEXED BY xl_ref_target WHERE book=? AND tag='leg' AND ref IN (SELECT value FROM json_each(?))) ORDER BY pos").all(id,id,refs).map(r=>JSON.parse(r.payload))
    db.losses=related('losses',"json_extract(payload,'$.order') IN (SELECT value FROM json_each(?))")
    if(db.deals)db.deals.links=related('deals.links',"kind IN ('deals.links','deals.tickets') AND json_extract(payload,'$.order') IN (SELECT value FROM json_each(?))")
    if(servicePage)db.campaigns=related('campaigns',"entity IN (SELECT value FROM json_each(?))",JSON.stringify(db.orders.map(o=>String(o.campaign))))
  }
  if((paged||big&&page==='groups')&&counts.storeBills&&db.orders.length){
    const visible=new Set(db.orders.map(o=>o.id))
    db.storeBills=sql.prepare("SELECT payload FROM xl_records INDEXED BY xl_current WHERE book=? AND kind='storeBills' AND ended IS NULL AND entity IN (SELECT entity FROM xl_refs WHERE book=? AND tag='bill' AND ref IN (SELECT value FROM json_each(?))) ORDER BY pos").all(id,id,JSON.stringify([...visible])).flatMap(r=>{
      const b=JSON.parse(r.payload),lines=b.lines.filter(l=>visible.has(l.id))
      return lines.length?[{...b,lines,cash:lines.reduce((n,l)=>n+l.amount,0),credit:lines.reduce((n,l)=>n+Math.max(-l.amount,0),0)}]:[]
    })
  }
  if(db.funds&&!baseOnly&&db.orders.length){
    const refs=JSON.stringify(db.orders.map(o=>'sale:'+(o.family?.bill||o.id)))
    result.paidOnline=sql.prepare("SELECT DISTINCT json_extract(payload,'$.key') k FROM xl_records INDEXED BY xl_cash WHERE book=? AND kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.key') IN (SELECT value FROM json_each(?)) AND json_extract(payload,'$.method')='微信' AND length(json_extract(payload,'$.ref'))=29 AND json_extract(payload,'$.ref') GLOB 'P*'").all(id,refs).map(r=>r.k)
  }
  if(!(servicePage&&page==='requests')&&(context.includes(page)||['desk','partners','cash'].includes(page)))db.requests=requests.rows(id,paged||big&&page!=='requests'?db.orders.map(o=>o.id):undefined)
  return result
}
