import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {demo,total,dateStr,shift,change,cloneTrade} from '../src/public/domain.js'
import {rowDDL,storeRows,hydrate} from '../src/book-rows.mjs'
import {tradeWindow,commitWindow} from '../src/trade-window.mjs'
import {journalSummary,manualPosting,journalPage} from '../src/journal.mjs'
import {fundState,exportFunds,reconcileDay,cashSummary,fundAlerts,balanceAt} from '../src/public/funds.js'
import {support} from '../src/support.mjs'
import {periodWindow} from '../src/period-window.mjs'
import {periodProfit} from '../src/period-profit.mjs'
import {storeReport} from '../src/public/storestats.js'
import {storeLedger} from '../src/public/storefees.js'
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
test('跨日装车全车权重、异日团费、同日费用的分摊和原账一致',()=>{
  const b=demo(),[a,c]=b.orders.filter(o=>o.status==='done'&&!o.returned)
  a.date=day;c.date=earlier
  b.trips=[{id:6130,start:day,method:'sales',sent:day,stops:[a.store,c.store],costs:{fuel:999,toll:0,labor:0,other:0},
    load:[a,c].map((o,i)=>({id:o.id,store:o.store,group:-o.id,sales:i+1})),
    expenses:[a,c].map((o,i)=>({id:6131+i,store:o.store,group:-o.id}))}]
  b.expenses.push({id:6131,date:day,amount:333,category:'运输冷藏'},{id:6132,date:earlier,amount:666,category:'运输冷藏'})
  const outside=b.orders.find(o=>o!==a&&o!==c&&o.status==='done')
  outside.date=shift(earlier,-2);outside.campaign=3000
  b.campaigns=[{id:3000,result:'won',expenses:[6140]}]
  b.expenses.push({id:6140,date:day,amount:529,category:'其他'})
  const sql=fixture(b)
  try{
    for(const d of [day,earlier]){
      const win=periodWindow(sql,id,b,d,d)
      assert.ok([...win.orders].length<b.orders.length)
      for(const dim of ['trip','route','channel','store','product','campaign']){
        const result=x=>{const r=periodProfit(sql,x,d,d,dim);r.rows.sort((a,b)=>String(a.key).localeCompare(String(b.key)));return r}
        assert.deepEqual(result(win),result(b))
      }
    }
    assert.equal(sql.prepare("SELECT count(*) n FROM xl_refs WHERE tag='leg'").get().n,2)
    sql.exec('BEGIN')
    sql.prepare("UPDATE xl_records SET ended=2 WHERE kind='trips'").run()
    assert.equal(sql.prepare("SELECT count(*) n FROM xl_refs WHERE tag='leg'").get().n,0)
    sql.exec('ROLLBACK')
    assert.equal(sql.prepare("SELECT count(*) n FROM xl_refs WHERE tag='leg'").get().n,2)
  }finally{sql.close()}
})
test('手工资金只查目标账户，保留原始流水号、调账印记、重复凭证与余额校验',()=>{
  const b=demo()
  b.funds=exportFunds(b,total)
  const add=e=>b.funds.events.push({id:b.funds.events.length+1,at:day,...(e.kind==='auto'?{ref:'',method:''}:{}),note:'',...e})
  add({kind:'capital',account:1,amount:6000,date:earlier,nonce:'init',note:'开业'})
  add({kind:'auto',account:1,amount:-600,prior:0,key:'expense:98765',title:'加油',date:yesterday})
  add({kind:'transfer',account:1,other:2,amount:-750,date:yesterday,nonce:'transfer'})
  add({kind:'check',account:1,date:day,stamp:3,actual:4650,expected:4650})
  add({kind:'auto',account:1,amount:50,prior:-600,key:'expense:98765',title:'冲回',date:day})
  add({kind:'assign',account:3,row:2,note:'变更账户'})
  add({kind:'account',account:2,type:'微信',opening:5300,name:'微信支付'})
  const sql=fixture(b)
  try{
    const full=fundState(b.funds),view=journalSummary(sql,id)
    for(const d of [earlier,yesterday,day])for(const i of [1,2,3,4,5]){
      assert.deepEqual(reconcileDay(view,i,d),reconcileDay(full,i,d))
      const {balance,stamp}=balanceAt(full,i,d)
      if(balance>=0)manualPosting(sql,id,{action:'check',note:'',account:i,date:d,expected:balance,actual:balance,stamp},7)
      const summary=s=>{const {rows,...amounts}=cashSummary(s,d,day,i);return amounts}
      assert.deepEqual(summary(view),summary(full))
    }
    assert.deepEqual(fundAlerts(view),fundAlerts(full))
    assert.throws(()=>manualPosting(sql,id,{action:'capital',nonce:'init',amount:1,account:1,date:day,note:'重复'},7))
    assert.throws(()=>manualPosting(sql,id,{action:'check',account:1,date:day,actual:4650,expected:4650,stamp:3},7))
    assert.throws(()=>manualPosting(sql,id,{action:'transfer',account:1,other:3,date:day,amount:-6000,nonce:'overspend'},7))
    const page=journalPage(sql,id,k=>({from:earlier,to:day,account:3})[k]||'')
    assert.deepEqual(page.rows.map(r=>r.id),[5,2])
    const a={op:'funds',action:'assign',row:5,account:2,note:'再调整'}
    sql.exec('BEGIN')
    const scope=tradeWindow(sql,id,a,'admin'),book=cloneTrade(scope.db)
    assert.equal(book.funds.events.length,0);assert.equal(book.orders.length,0)
    change(book,a,true)
    const body=commitWindow(sql,scope,book)
    sql.exec('COMMIT')
    const result=hydrate(sql,id,2,body)
    assert.equal(result.funds.events.at(-1).row,5)
    assert.deepEqual(result.orders,b.orders)
    assert.deepEqual(fundAlerts(journalSummary(sql,id)),fundAlerts(fundState(result.funds)))
  }finally{sql.close()}
})
test('售后以处理事项分页，同一订单多个事项，申请按主键加载，营收和复购一致',()=>{
  const b=demo(),rows=b.orders.filter(o=>o.status==='done').slice(0,30)
  for(const o of rows){o.returned=1;o.services=[{state:'pending',date:day,due:day,kind:'resend',id:++b.seq}]}
  const sql=fixture(b)
  try{
    support(sql)
    const full=serviceRows(b.orders),got=[]
    for(let pn=1;pn<=Math.ceil(full.length/12);pn++){
      const db={}
      const sel=casesPage(sql,id,db,k=>k==='pn'?pn:'',false)
      assert.ok(db.orders.length<=12);assert.equal(sel.count,full.length)
      got.push(...db.queue.cases.map(([i,j])=>serviceRows([db.orders.find(o=>o.id===i)])[j]))
    }
    assert.deepEqual(got,full)
    assert.deepEqual(accounts(sql,id,b),storeLedger(b,total,0,day,true))
    const period=periodProfit(sql,b,yesterday,day)
    assert.deepEqual(partnerFacts(sql,id,b,yesterday,day,period),storeReport(b,yesterday,day,0,new Date(),period))
    const facts=channelPeriod(sql,id,b,yesterday,day),ref=channelFacts(b,yesterday,day)
    assert.deepEqual(new Map(facts.created),new Map(ref.created))
    assert.deepEqual(new Map(facts.paidByClient.map(([x,d])=>[x,d.sort()])),new Map(ref.paidByClient.map(([x,d])=>[x,d.sort()])))
    assert.deepEqual(facts.details,ref.details)
  }finally{sql.close()}
})
import {Replica,verifyDisk} from '../src/mesh-delta.mjs'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('归档流式核验和副本内容摘要一致，业务行变化会被识别',()=>{
  const dir=mkdtempSync(join(tmpdir(),'check-')),file=join(dir,'unit.sqlite')
  try{
    const sql=new DatabaseSync(file)
    try{
      sql.exec('CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER,body TEXT);'+rowDDL+' BEGIN')
      sql.prepare("INSERT INTO books VALUES(?,1,?)").run(id,storeRows(sql,id,1,demo()))
      sql.exec('COMMIT')
    }finally{sql.close()}
    const rep=new Replica(file),expected=rep.digest
    rep.close()
    verifyDisk(file,expected)
    const write=new DatabaseSync(file)
    write.exec('UPDATE books SET rev=2');write.close()
    assert.throws(()=>verifyDisk(file,expected),/校验/)
  }finally{rmSync(dir,{recursive:true,force:true})}
})
test('超过 4096 笔资金流水仍按账户和日期对账、取页和查重',()=>{
  const b=demo()
  b.funds=exportFunds(b,total)
  for(let id=1;id<=4800;id++)b.funds.events.push({id,at:day,kind:'capital',account:1+id%2,amount:100,date:id<=2000?earlier:day,nonce:'flow'+id,note:'批量'})
  const sql=fixture(b)
  try{
    const p=journalPage(sql,id,k=>({from:day,to:day,part:7,account:1,journal:'events',batch:'1'})[k]||'')
    assert.equal(p.count,1400);assert.equal(p.rows.length,200)
    assert.equal(p.rows[0].id,2400);assert.equal(p.rows.at(-1).id,2002)
    const {balance,stamp}=balanceAt(fundState(b.funds),1,earlier)
    manualPosting(sql,id,{action:'check',date:earlier,account:1,expected:balance,actual:balance,stamp,note:''},4800)
    assert.throws(()=>manualPosting(sql,id,{action:'capital',date:day,nonce:'flow2672',amount:500,account:1,note:'同号'},4800))
  }finally{sql.close()}
})
import {ColdStore} from '../src/mesh-archive.mjs'
import {statSync} from 'node:fs'
test('大文件复制保护期间保留同一版，复制完成后写新版本不影响旧快照',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'archive-')),file=join(dir,'unit.sqlite')
  const cold=new ColdStore(dir,'a','test')
  try{
    const sql=new DatabaseSync(file)
    sql.exec("CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER,body TEXT);INSERT INTO books VALUES('demo',1,'{}');CREATE TABLE tmp(p BLOB);INSERT INTO tmp VALUES(zeroblob(18000000));DROP TABLE tmp;")
    sql.close()
    assert.ok(statSync(file).size>16777216)
    const current=new Replica(file),digest=current.digest
    current.close()
    const saved=cold.snapshot(file,1,digest)
    assert.ok(cold.copying);assert.equal(cold.sizes().latest,0)
    await cold.copying
    assert.equal(cold.copying,null)
    const next=new DatabaseSync(file)
    next.exec('UPDATE books SET rev=2');next.close()
    await saved
    assert.equal(cold.sizes().latest,1)
    verifyDisk(cold.file(1),digest)
    assert.throws(()=>verifyDisk(file,digest))
  }finally{await cold.saving?.catch(()=>{});cold.db.close();rmSync(dir,{recursive:true,force:true})}
})
test('同一门店分日汇总仍保留已付后冲退和分次勾销',()=>{
  const b=demo(),a=storeLedger(b,total).find(s=>s.rows.filter(x=>x.fee>100).length>=2)
  const [p,q]=a.rows.filter(x=>x.fee>100)
  b.storeBills=[{id:8999,store:a.id,date:day,cash:p.fee+199,credit:0,lines:[{id:p.id,amount:p.fee+100},{id:q.id,amount:99}]}]
  const sql=fixture(b)
  try{
    for(const store of [0,a.id])assert.deepEqual(accounts(sql,id,b,store),storeLedger(b,total,store,day,true))
    const prev=accounts(sql,id,b)
    sql.exec('BEGIN')
    sql.prepare("UPDATE xl_records SET ended=3 WHERE book='demo' AND kind='orders' AND entity=?").run(String(p.id))
    sql.exec('ROLLBACK')
    assert.deepEqual(accounts(sql,id,b),prev)
  }finally{sql.close()}
})
import {warehouseBalances} from '../src/trade-window.mjs'
import {balances as binStock} from '../src/public/bins.js'
test('商品和耗材按仓归并，调拨保留、原始流水不变',()=>{
  const b=demo()
  b.network={warehouses:[{id:1},{id:2}],areas:[],moves:[
    {id:9,material:false,lot:2,qty:2,from:1,to:2},{id:10,material:true,lot:3,qty:1,from:1,to:2}]}
  b.movements=[{id:11,lot:2,qty:-1,wh:2},{id:2,lot:2,qty:3,wh:1}]
  b.supplyMoves=[{id:12,lot:3,qty:-1,wh:2,material:10,cost:20,type:'out'},{id:3,lot:3,qty:4,wh:1,type:'in',cost:20,material:10}]
  const sql=fixture(b)
  try{
    const view=structuredClone(b),moves=warehouseBalances(sql,id,view)
    assert.deepEqual(b.network.moves,moves)
    for(const material of [false,true])for(const wh of [1,2]){
      const lot=material?3:2
      assert.equal(binStock(view,material)(wh,lot),binStock(b,material)(wh,lot))
    }
    sql.exec('BEGIN')
    const scope=tradeWindow(sql,id,{op:'paymentRead',id:b.orders[0].id},'admin')
    const next=commitWindow(sql,scope,cloneTrade(scope.db))
    sql.exec('COMMIT')
    const saved=hydrate(sql,id,2,next)
    for(const key of ['network','movements','supplyMoves'])assert.deepEqual(saved[key],b[key])
  }finally{sql.close()}
})
