import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID,createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {unlinkSync} from 'node:fs'
import {change,cloneTrade,demo,total,dateStr,stats} from '../src/public/domain.js'
import {exportFunds,readFunds} from '../src/public/funds.js'
import {portal} from '../src/portal.mjs'
import {migrateRows,lazyBook,hydrate} from '../src/book-rows.mjs'
import {tradeWindow,commitWindow,expiredHold} from '../src/trade-window.mjs'
import {quickQueries,rollup} from '../src/quick-query.mjs'
import {Replica} from '../src/mesh-delta.mjs'

function example(t){
  const file=join(tmpdir(),'query-'+randomUUID()+'.sqlite'),sql=new DatabaseSync(file),b=demo()
  t.after(()=>{sql.close();unlinkSync(file)})
  b.funds=exportFunds(b,total)
  sql.exec('CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER,body TEXT)')
  sql.prepare("INSERT INTO books VALUES('demo',1,?)").run(JSON.stringify(b))
  migrateRows(sql)
  const meta=()=>sql.prepare('SELECT * FROM books').get()
  const full=()=>hydrate(sql,'demo',meta().rev,meta().body)
  const tx=(a,visitor=false)=>{
    sql.exec('BEGIN IMMEDIATE')
    try{
      const w=tradeWindow(sql,'demo',a,visitor?'customer':'admin')
      assert.ok(w)
      const x=cloneTrade(w.db)
      if(visitor){
        const result=portal(x,'customer','demo',a,null,w.rev,false,null,w.used)
        if(!result.changed){sql.exec('ROLLBACK');return result.data.submitted}
      }else change(x,a,true)
      const body=commitWindow(sql,w,x)
      sql.prepare('UPDATE books SET rev=rev+1,body=?').run(body)
      sql.exec('COMMIT')
      return x.orders[0]?.id
    }catch(e){sql.exec('ROLLBACK');throw e}
  }
  return {sql,b,meta,full,tx,file}
}
const submit=()=>({op:'submit',token:randomUUID(),nonce:randomUUID(),store:1,date:dateStr(),name:'行级测试',community:'测试',phone:'18012349876',
  sum:3360,items:[{kind:'egg',count:2,label:'盒',size:10,price:1680}]})
test('局部交易与全账结果逐项相等，资金基线、库存和耗材只写变更，重复下单不升版本',t=>{
  const {sql,tx,full,meta}=example(t),a=submit()
  assert.equal(JSON.parse(meta().body).funds.base.length,0)
  const id=tx(a,true),old=meta()
  assert.equal(tx(a,true),id)
  assert.deepEqual(meta(),old)
  const same=full(),before=lazyBook(sql,'demo',old.rev,old.body)
  const check=(a)=>{
    change(same,a,true)
    tx(a)
    const b=full()
    assert.deepEqual(b,same)
    readFunds(b.funds,b,total)
  }
  check({op:'move',ids:[id],to:'paid'})
  assert.equal(before.movements.length,3)
  check({op:'refund',id,amount:360})
  check({op:'refund',id,amount:3000})
  assert.throws(()=>tx({op:'refund',id,amount:1}))
  assert.deepEqual(full(),same)
  assert.equal(full().funds.events.length,3)
  assert.equal(hydrate(sql,'demo',old.rev,old.body,true).orders[0].status,'unpaid')
  assert.equal(expiredHold(sql,'demo','9999'),false)
})
test('多客户隔离和旧预占，资金事件切片恢复全局编号',t=>{
  const {sql,tx,full}=example(t)
  const first=submit(),id=tx(first,true)
  tx({op:'move',ids:[id],to:'paid'})
  const second=submit(),id2=tx(second,true)
  tx({op:'move',ids:[id2],to:'paid'})
  tx({op:'refund',id,amount:250})
  const b=full()
  assert.deepEqual(b.funds.events.map(e=>e.id),[1,2,3])
  assert.equal(b.orders[0].customerId,b.orders[1].customerId)
  readFunds(b.funds,b,total)
  const w=tradeWindow(sql,'demo',{op:'browse',token:second.token},'customer')
  assert.deepEqual(w.db.orders.map(o=>o.id),[id2])
  assert.ok(w.used(b.orders[1].web.code))
  assert.ok(!w.db.expenses.length)
})
test('查询按游标取数，汇总与完整账本一致，缓存、过期页和错误参数得到隔离',async t=>{
  const {sql,file,tx,b}=example(t),q=quickQueries(sql,file)
  const params=(p={})=>new URLSearchParams(p)
  let p={},ids=[]
  do{
    const r=await q.query('demo',params(p))
    assert.ok(r.rows.length<=20)
    assert.equal((await q.query('demo',params(p))).cached,true)
    ids.push(...r.rows.map(x=>x.id))
    if(r.next==null)break
    p={rev:r.rev,after:r.next}
  }while(true)
  assert.deepEqual(ids,b.orders.map(o=>o.id))
  const f=stats(b.orders),s=(await q.query('demo',params({kind:'summary',rev:1}))).summary
  for(const k of ['net','purchase','packaging','returned','profit','fee','gross'])assert.equal(s[k],f[k])
  const o=b.orders[1]
  assert.equal(rollup(sql,'demo',{state:o.status,store:o.store,id:String(o.id)}).orders,1)
  assert.equal((await q.query('demo',params({kind:'stock'}))).rows.length,b.lots.length)
  await assert.rejects(q.query('demo',params({limit:'2000'})))
  await assert.rejects(q.query('demo',params({id:'1 OR 1'})))
  tx(submit(),true)
  await assert.rejects(q.query('demo',params(p)),{status:409})
  assert.equal((await q.query('demo',params())).rev,2)
})
test('新索引保持原有逐行字典序校验值，副本候选不污染原值',t=>{
  const {sql,file}=example(t),r=new Replica(file)
  try{
    const sum=createHash('sha256')
    for(const [name,m] of [...r.index].sort(([a],[b])=>a<b?-1:1)){
      sum.update(name+'\n')
      for(const k of [...m.keys()].sort())sum.update(k+':'+m.get(k)+'\n')
    }
    const hash=sum.digest('hex')
    assert.equal(r.digest,hash)
    const k=r.index.get('xl_records').keys().next().value
    const before=r.sql.get('xl_records').get(k)
    assert.notEqual(r.stage([{t:'xl_records',k,before,after:null}]).digest,hash)
    assert.equal(r.stage([]).digest,hash)
    const plan=sql.prepare("EXPLAIN QUERY PLAN SELECT pos FROM xl_records WHERE book=? AND kind='orders' AND ended IS NULL AND json_extract(payload,'$.web.owner')=?").all('demo','x')
    assert.match(JSON.stringify(plan),/xl_owner/)
  }finally{r.close()}
})
