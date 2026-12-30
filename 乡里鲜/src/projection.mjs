import {lazyBook} from './book-rows.mjs'
import {allOrders} from './aggregate.mjs'
import {periodWindow} from './period-window.mjs'
import {periodProfit} from './period-profit.mjs'
import {companies} from './companies.mjs'
import {staffView} from './work.mjs'
import {shift} from './public/domain.js'
import {requestStream} from './support.mjs'
import {balances} from './trade-window.mjs'
import {accounts,openOrders} from './account-summary.mjs'
import {journalPage,journalSummary,pendingTransit} from './journal.mjs'
import {records} from './history.mjs'
import {advise} from './advisor.mjs'

export function projectTask(sql,task){
  const {id,type,part,user,from,to,plan,depth,days}=task
  function read(book){
    const {body,rev}=sql.prepare('SELECT body,rev FROM books WHERE id=?').get(book)
    const db=lazyBook(sql,book,rev,body),counts=JSON.parse(body).__xlRows
    if(!counts)return {rev,db}
    db.orders=allOrders(sql,book)
    if(type==='companies'){
      db.cashState=journalSummary(sql,book)
      db.funds={version:1,base:[],events:pendingTransit(sql,book)}
      db.orders=openOrders(sql,book,db)
      db.feeAccounts=accounts(sql,book,db)
      db.peopleCount=counts.customers
      for(const k of ['movements','supplyMoves'])db[k]=balances(sql,book,k,rev)
    }
    return {rev,db}
  }
  if(type==='companies')return companies(sql,book=>{
    const data=read(book)
    data.period=periodProfit(sql,periodWindow(sql,book,data.db,from,to),from,to,'company')
    return data
  },true).report(id,from,to)
  const {rev,db}=read(id)
  if(rev!==task.rev)throw Object.assign(Error('账本已更新，请重新查询'),{status:409})
  if(type==='advisor'){
    if(![30,90].includes(days)||plan.rev!==rev)throw Error('请刷新预测')
    const start=shift(plan.day,1-days)
    db.orders=[...records(sql,"WHERE book=? AND kind='orders' AND ended IS NULL AND (json_extract(payload,'$.date') BETWEEN ? AND ? OR json_extract(payload,'$.status') IN ('paid','packed','unpaid')) ORDER BY pos",[id,start,plan.day])]
    return advise(db,plan,days,depth)
  }
  if(type!=='staff')throw Error('无效统计')
  const all=db.orders
  const period=user.rights.profit?.includes('r')?periodProfit(sql,db,'2000-01-01','2099-12-31','staff'):null
  const allowed=user.stores?" AND json_extract(payload,'$.store') IN (SELECT value FROM json_each(?))":""
  const args=[id,...(user.stores?[JSON.stringify(user.stores)]:[]),100*(part-1)]
  const some=[...records(sql,"INDEXED BY xl_admin_page WHERE book=? AND kind='orders' AND ended IS NULL"+allowed+" ORDER BY json_extract(payload,'$.date') DESC,json_extract(payload,'$.id') DESC LIMIT 101 OFFSET ?",args)]
  db.orders=some.slice(0,100)
  const refs=JSON.stringify(db.orders.map(o=>'sale:'+o.id))
  db.funds={version:1,base:[],events:sql.prepare("SELECT payload FROM xl_records INDEXED BY xl_cash WHERE book=? AND kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.key') IN (SELECT value FROM json_each(?))").all(id,refs).map(r=>JSON.parse(r.payload))}
  if(user.rights.cash?.includes('r')){
    db.cashState=journalSummary(sql,id)
    const p={part,from:'2000-01-01',to:'2099-12-31',batch:'1'}
    db.cashDetails=journalPage(sql,id,k=>p[k]||'')
  }
  if(user.rights.payout?.includes('r'))db.feeAccounts=accounts(sql,id,db)
  if(user.rights.customers?.includes('r')){
    const rows=sql.prepare("SELECT buyer,store,count(*) FILTER(WHERE active) n,coalesce(sum(net) FILTER(WHERE active),0) net,max(day) FILTER(WHERE active) day FROM xl_sales WHERE book=?"+(user.stores?' AND store IN (SELECT value FROM json_each(?))':'')+" GROUP BY buyer,store")
    db.buyers=new Map()
    for(const x of rows.iterate(...args.slice(0,-1))){
      const v=db.buyers.get(x.buyer)||{count:0,net:0,date:'',stores:[]}
      v.count+=x.n;v.net+=x.net;if(x.day>v.date)v.date=x.day
      v.stores.push(x.store);db.buyers.set(x.buyer,v)
    }
  }
  db.requests=[...requestStream(sql,id,db.orders.map(o=>o.id))]
  return staffView(user,{db,rev,all,period,window:{part,more:some.length>100||!!db.cashDetails&&db.cashDetails.count>part*200}})
}
