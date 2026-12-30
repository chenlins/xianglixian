import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {fresh,demo,total,dateStr,shift,change,cloneTrade} from '../src/public/domain.js'
import {rowDDL,storeRows,hydrate} from '../src/book-rows.mjs'
import {tradeWindow,commitWindow} from '../src/trade-window.mjs'
import {journalSummary,manualPosting,journalPage} from '../src/journal.mjs'
import {fundState,exportFunds,reconcileDay,cashSummary,fundAlerts,balanceAt} from '../src/public/funds.js'
import {support} from '../src/support.mjs'
import {periodWindow} from '../src/period-window.mjs'
import {periodProfit} from '../src/period-profit.mjs'
import {storeReport} from '../src/public/storestats.js'
import {storeLedger,planStore} from '../src/public/storefees.js'
import {accounts,partnerFacts,channelPeriod} from '../src/account-summary.mjs'
import {channelFacts} from '../src/public/channelstats.js'
import {casesPage} from '../src/case-window.mjs'
import {panel} from '../src/panel.mjs'
import {serviceRows} from '../src/public/after.js'

const id='demo',day=dateStr(),yesterday=shift(day,-1),earlier=shift(day,-75)
function fixture(b){
  const sql=new DatabaseSync(':memory:')
  sql.exec('CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER,body TEXT);'+rowDDL)
  sql.exec('BEGIN')
  sql.prepare("INSERT INTO books VALUES(?,1,?)").run(id,storeRows(sql,id,1,b))
  sql.exec('COMMIT')
  return sql
}

import {purchaseStats,supplierTotals} from '../src/public/purchases.js'
import {exportPurchases} from '../src/purchase-window.mjs'
import {counterRead} from '../src/dispatch-window.mjs'
import {feePage} from '../src/fee-page.mjs'
const read=(sql,opts)=>panel(sql,id,new URLSearchParams(opts),{rows:()=>[]})
function apply(sql,a,inspect=()=>{},rollback=false){
 sql.exec('BEGIN')
 try{
  const scope=tradeWindow(sql,id,a,'admin')
  inspect(scope.db)
  const work=cloneTrade(scope.db)
  change(work,a,true)
  const body=commitWindow(sql,scope,work)
  assert.equal(Object.hasOwn(JSON.parse(body),'poWindow'),false)
  sql.prepare('UPDATE books SET rev=rev+1,body=? WHERE id=?').run(body,id)
  sql.exec(rollback?'ROLLBACK':'COMMIT')
 }catch(e){sql.exec('ROLLBACK');throw e}
}
function entire(sql){
 const {rev,body}=sql.prepare('SELECT rev,body FROM books WHERE id=?').get(id)
 return hydrate(sql,id,rev,body)
}
function base(){
 const db=fresh()
 for(const [k,p] of [['suppliers',{name:'农场甲'}],['stores',{name:'甲店',rate:500,piece:100}]])change(db,{op:'save',k,p})
 return db
}
test('大账门店跨页无重叠，付款只取指定订单，回滚及售后扣回相符',()=>{
 const b=base()
 change(b,{op:'save',k:'orders',p:{date:day,store:2,status:'paid',customer:'顾客',lines:[{kind:'chicken',qty:1,supplier:1,cost:5000,price:10000}]}})
 const o=b.orders[0]
 for(const to of ['packed','done'])change(b,{op:'move',ids:[o.id],to})
 for(let i=0;i<4102;i++)b.orders.push({...b.orders[0],id:++b.seq})
 b.storeBills=[]
 b.funds=exportFunds(b,total)
 const sql=fixture(b)
 try{
  const statement=offset=>feePage(sql,id,b,k=>({store:2,status:'all',offset})[k]||'',40,true)
  const first=statement(0),last=statement(4080)
  assert.equal(first.page.count,4103)
  assert.equal(last.rows.length,23)
  assert.equal(new Set([...first.rows,...statement(40).rows].map(x=>x.no)).size,80)
  const counter=counterRead(sql,id,sql.prepare('SELECT * FROM books').get(),{store:2,historyPage:2})
  assert.equal(counter.db.orders.length,40)
  assert.equal(counter.db.counterPage.number,2)
  const data=portal(counter.db,'store',id,{op:'list',store:2},null,1).data
  assert.equal(data.orders.length,40)
  assert.equal(data.historyPage.count,4103)
  const account=storeLedger(b,total,2)[0]
  const items=[{id:o.id,limit:600}],amount=600,{credit,cash}=planStore(account,items,amount)
  const a={op:'storePay',store:2,items,amount,cash,credit,date:day,method:'微信',ref:'流水1'}
  apply(sql,a,x=>assert.equal(x.orders.length,1),true)
  assert.equal(sql.prepare('SELECT count(*) n FROM xl_cleared').get().n,0)
  apply(sql,a)
  assert.throws(()=>apply(sql,a),/凭证/)
  assert.equal(accounts(sql,id,b,2)[0].paid,600)
  apply(sql,{op:'refund',id:o.id,amount:10000,lost:false})
  const next=entire(sql),actual=storeLedger(next,total,2)[0]
  assert.equal(accounts(sql,id,next,2)[0].credit,actual.credit)
  assert.equal(actual.credit,600)
  assert.equal(next.storeBills.length,1)
 }finally{sql.close()}
})
const line={supplier:1,kind:'chicken',qty:2,cost:1500}
const buy=(action,params={})=>({op:'purchase',action,...params})
test('四千笔已结采购分页查询，留款跨页抵扣、退供和凭证拦重，流式导出',()=>{
 const b=base()
 change(b,buy('create',{eta:day,lines:[line]}))
 const origin=b.purchases[0].id
 change(b,buy('advance',{id:origin,amount:1500,method:'现金',ref:'最早凭证'}))
 change(b,buy('close',{id:origin,note:'变更',keep:true}))
 for(let n=0;n<4100;n++)b.purchases.unshift({...b.purchases[0],id:++b.seq,closed:{id:++b.seq,date:day,note:'取消'},payments:[],note:'旧记录'+n})
 b.funds=exportFunds(b,total)
 const sql=fixture(b)
 try{
  const initial=read(sql,{page:'purchase',poPage:2}).db
  assert.ok(initial.purchases.length<=51)
  assert.equal(initial.purchasePage.totals[0].count,4101)
  assert.equal(read(sql,{page:'purchase',poQ:'旧记录4021'}).db.purchasePage.list.count,1)
  const act=(a,p)=>apply(sql,buy(a,p),x=>assert.ok(x.purchases.length<5))
  act('create',{eta:day,lines:[line],funding:[{supplier:1,credit:1000}]})
  const oid=read(sql,{page:'purchase'}).db.purchases[0].id
  act('receive',{id:oid,items:[{...line,batch:'入库001'}],date:day})
  assert.throws(()=>act('pay',{id:oid,date:day,amount:2000,method:'现金',ref:'最早凭证'}),/凭证/)
  act('pay',{id:oid,date:day,amount:2000,method:'现金',ref:'结清'})
  const before=entire(sql)
  assert.equal(purchaseStats(before).at(-1).balance,500)
  act('create',{eta:day,lines:[line],funding:[{supplier:1,credit:500}]})
  const page=read(sql,{page:'purchase',poQ:'入库001'}).db
  assert.deepEqual(page.purchasePage.list.ids,[oid])
  assert.equal(purchaseStats(page).find(p=>p.id===oid).due,0)
  assert.deepEqual({...page.purchasePage.totals[0]},supplierTotals(purchaseStats(entire(sql)))[0])
  apply(sql,{op:'adjust',p:{type:'sendback',lot:before.lots[0].id,qty:1,note:'退供'}})
  assert.equal(read(sql,{page:'purchase'}).db.purchasePage.totals[0].refund,1500)
  const out=[...exportPurchases(sql,id,b,k=>k==='vendor'?1:'',true)].filter(Boolean)
  assert.ok(out.some(r=>r.includes('最早凭证')))
  assert.equal(out.find(r=>r[0]==='农场甲'&&r.length===7)[4],0)
 }finally{sql.close()}
})
const costs={fuel:4000,toll:1200,labor:7500,other:1}
const now=n=>minute(Date.now()+n*60000)
function sample(){
  const db=demo(),day=now(180).slice(0,10)
  let i=1
  function publish(title,stores,price){
    const item={kind:'egg',label:'盒',size:10,price,cap:20}
    change(db,{op:'campaign',action:'create',p:{title,start:now(-20),end:now(120),pickup:now(180),min:1,limit:6,hold:30,stores:[1,2,3],items:[item]}})
    const id=db.campaigns[0].id
    const ids=stores.map(store=>{
      const count=i%2+1
      const input={op:'submit',token:randomUUID(),nonce:randomUUID(),campaign:id,phone:'1810000123'+i++,name:'演练',date:day,store,items:[{...item,count}],sum:price*count}
      return portal(db,'customer','demo',input,null,1).data.submitted
    })
    change(db,{op:'move',to:'paid',ids})
    change(db,{op:'campaign',action:'close',id})
  }
  publish('首团',[1,1,2],2000)
  publish('次团',[1,3],1550)
  const rows=()=>docsFor(db)
  const plan={vehicle:'川E-X1',driver:'李师傅',crew:'王师傅、蒋师傅',start:day+'T09:00',end:day+'T11:00',back:true,docs:rows().map(x=>x.key),stops:[1,2,3],method:'orders',costs}
  const act=(action,args={})=>change(db,{op:'trip',action,...args})
  const shop=(store,a={})=>portal(db,'store','demo',{op:'list',store,rev:1,...a},null,1).data
  const t=()=>db.trips[0]
  const book=()=>act('plan',{p:plan})
  const depart=()=>act('depart',{id:t().id})
  return {db,rows,plan,act,shop,t,book,depart}
}

import {randomUUID} from 'node:crypto'
import {minute} from '../src/public/campaigns.js'
import {docsFor} from '../src/public/delivery.js'
import {portal} from '../src/portal.mjs'
test('跨团配送发车与费用修正不加载全部历史车次，隐藏车次保留',()=>{
 const {db,plan}=sample()
 const closed=Array.from({length:4110},()=>({id:++db.seq,cancelled:day,start:earlier+'T08:00',docs:[]}))
 db.trips.push(...closed)
 db.funds=exportFunds(db,total)
 const sql=fixture(db)
 try{
  const slim=win=>{assert.ok(win.trips.length<5);assert.ok(win.expenses.length<=4)}
  const groups=read(sql,{page:'groups',groupID:db.campaigns[0].id}).db
  assert.equal(groups.campaigns.length,1)
  assert.equal(groups.orders.length,2)
  apply(sql,{op:'trip',action:'plan',p:plan},slim)
  const id=read(sql,{page:'fleet'}).db.trips[0].id
  apply(sql,{op:'trip',action:'depart',id},slim)
  apply(sql,{op:'trip',action:'cost',id,costs:{...costs,toll:1500},reason:'更正过路费'},slim)
  const prior=entire(sql)
  assert.equal(prior.trips[0].costs.toll,1500)
  assert.equal(prior.trips[0].load.length,5)
  assert.equal(prior.trips.length,4111)
  assert.deepEqual(prior.trips.at(-1),closed.at(-1))
  const last=read(sql,{page:'fleet',routeDay:earlier,routePage:103}).db
  assert.equal(last.routePage.ids.length,30)
  assert.ok(last.trips.length<=31)
  assert.equal(last.trips.at(-1).id,closed.at(-1).id)
 }finally{sql.close()}
})
