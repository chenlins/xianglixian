import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {demo,dateStr,shift,stats,total} from '../src/public/domain.js'
import {rowDDL,storeRows} from '../src/book-rows.mjs'
import {aggregate,selectionPage,allOrders,customerSummary} from '../src/aggregate.mjs'
import {periodProfit} from '../src/period-profit.mjs'
import {buildLedger,summarize,groupRows,previousRange} from '../src/public/profit.js'
import {requestStream,support} from '../src/support.mjs'
import {channelStats,channelFacts} from '../src/public/channelstats.js'
import {storeReport} from '../src/public/storestats.js'
import {profiles} from '../src/public/customers.js'
import {historyView} from '../src/history.mjs'
import {analyze} from '../src/daily.mjs'
import {analyzeCare} from '../src/care.mjs'
import {indexSales} from '../src/forecast.mjs'
import {cashOpening} from '../src/opening.mjs'
import {exportFunds} from '../src/public/funds.js'

function sample(){
  const sql=new DatabaseSync(':memory:'),b=demo()
  sql.exec('CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER,body TEXT);'+rowDDL)
  b.funds=exportFunds(b,total)
  sql.exec('BEGIN')
  const body=storeRows(sql,'demo',1,b)
  sql.prepare("INSERT INTO books VALUES('demo',1,?)").run(body)
  sql.exec('COMMIT')
  const requests=support(sql)
  return {sql,b,body,requests}
}
const to=dateStr(),from=shift(to,-6)
test('跨期分摊按分对齐原账本，含跨期团费、零销售和营销渠道',()=>{
 const {sql,b}=sample()
 try{
   b.orders[0].campaign=333
   b.orders.find(o=>o.date!==b.orders[0].date).campaign=333
   const extra=[{id:345666,date:shift(to,-1),category:'其他',amount:1299},{id:345667,date:to,category:'营销推广',amount:101},{id:345668,date:shift(from,-20),category:'其他',amount:88}]
   b.expenses.push(...extra);b.campaigns=[{id:333,expenses:[extra[0].id]}]
   for(const open of [false,true]){
     const full=buildLedger(b,open),prior=previousRange(from,to)
     const split=([a,z])=>full.filter(x=>x.date>=a&&x.date<=z)
     for(const dim of ['store','product','campaign','trip','route','channel']){
       const report=periodProfit(sql,b,from,to,dim,open)
       for(const [name,range] of [['now',[from,to]],['before',prior]]){
         const rows=split(range)
         assert.deepEqual(report[name],summarize(rows))
         const expected=groupRows(rows,dim)
         for(const {key,[name]:actual} of report.rows){
           const {id,lines,...amounts}=expected.get(key)||summarize([])
           assert.deepEqual(actual,amounts,dim+' '+name+' '+key)
         }
       }
     }
   }
 }finally{sql.close()}
})
test('跨页汇总、金额、规格和缓存命中页无重叠',()=>{
 const {sql,b}=sample()
 try{
   const p=new URLSearchParams({page:'orders'}),result=aggregate(sql,'demo',p)
   assert.deepEqual(result.sum,stats(b.orders))
   const first=selectionPage(sql,'demo',p,result)
   p.set('pn','2')
   const second=selectionPage(sql,'demo',p,result)
   assert.equal(new Set([...first.orders,...second.orders].map(o=>o.id)).size,24)
   p.set('point','1');p.set('filter','done')
   assert.deepEqual(aggregate(sql,'demo',p).sum,stats(b.orders.filter(o=>o.store===1&&o.status==='done')))
   p.set('keyword','__不存在__')
   assert.equal(aggregate(sql,'demo',p).count,0)
   assert.deepEqual(cashOpening(sql,'demo',[{key:b.funds.base[0].key}]),[b.funds.base[0]])
 }finally{sql.close()}
})
test('流式客户、门店和渠道统计与原口径核对',()=>{
 const {sql,b}=sample()
 try{
   const source={...b,orders:allOrders(sql,'demo')}
   const trim=({orders,orderCount,lastStore,...r})=>r
   assert.deepEqual(customerSummary(sql,'demo',b).map(trim),profiles(b).map(trim))
   const a=storeReport(b,from,to),z=storeReport(source,from,to,0,new Date(),periodProfit(sql,source,from,to))
   for(const row of a.rows){
     const actual=z.rows.find(r=>r.id===row.id)
     for(const k of ['now','before']){
       const {details,...x}=row[k],{details:list,...y}=actual[k];assert.deepEqual(y,x)
     }
   }
   const channels={...b,orders:[],channelFacts:channelFacts(source,from,to),period:periodProfit(sql,source,from,to,'channel')}
   const clean=({lines,orderRows,...x})=>x
   assert.deepEqual(channelStats(channels,[],from,to).map(clean),channelStats(b,[],from,to).map(clean))
 }finally{sql.close()}
})
test('日报复购、上次销售、维护与预测只读投影一致',()=>{
 const {sql,b,body,requests}=sample()
 try{
   const view=type=>historyView(sql,'demo',{body,rev:1},to,type).db
   assert.deepEqual([...requestStream(sql,'demo')],requests.rows('demo'))
   assert.deepEqual(analyze(view('daily'),to),analyze(b,to))
   assert.deepEqual(analyzeCare(view('care'),to),analyzeCare(b,to))
   const a=indexSales(view('forecast'),to),z=indexSales(b,to)
   for(const [k,v] of a)assert.deepEqual(v.byDay,z.get(k).byDay)
 }finally{sql.close()}
})
test('旧版确认库缺少售后索引时先补齐本地索引，再严格比较业务库结构',async()=>{
  const {Replica,schema}=await import('../src/mesh-delta.mjs')
  const {mkdtempSync,unlinkSync,rmdirSync}=await import('node:fs')
  const {tmpdir}=await import('node:os'),{join}=await import('node:path')
  const dir=mkdtempSync(join(tmpdir(),'xlx-replica-test-'))
  const paths=['copy.sqlite','work.sqlite'].map(k=>join(dir,k))
  let replica
  try{
    for(const path of paths){
      const db=new DatabaseSync(path)
      db.exec('CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER,body TEXT);'+rowDDL)
      support(db)
      if(path===paths[0])db.exec('DROP INDEX xl_recent_requests; DROP INDEX xl_services')
      db.close()
    }
    replica=new Replica(paths[0])
    const before=replica.digest
    replica.connect(paths[1])
    assert.deepEqual(schema(replica.db),schema(replica.work))
    assert.equal(replica.digest,before)
  }finally{
    replica?.close()
    for(const path of paths)unlinkSync(path)
    rmdirSync(dir)
  }
})
