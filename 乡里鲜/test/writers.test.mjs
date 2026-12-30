import test from 'node:test'
import {strict as assert} from 'node:assert'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {demo,dateStr,change,restoreBook} from '../src/public/domain.js'
import {reservations,due} from '../src/public/campaigns.js'
import {balanceRows} from '../src/public/stock.js'
import {goodsFree} from '../src/public/bins.js'
import {portal} from '../src/portal.mjs'
import {recordRace,report} from '../src/mesh-consensus.mjs'
import {committed,describe,localTransaction,refreshWorker,VersionConflict} from '../src/mesh-write.mjs'

function booking(t){
  const db=demo()
  for(const k of ['XLX_REGION','XLX_MESH_NODE']){
    const old=process.env[k]
    process.env[k]='1'
    t.after(()=>{if(old===undefined)delete process.env[k];else process.env[k]=old})
  }
  function submit(count,boxed=false){
    const price=boxed?1680:180
    const data={op:'submit',date:dateStr(),token:randomUUID(),nonce:randomUUID(),store:1,phone:'18000001111',
      name:'预占测试',community:'同一小区',sum:price*count,items:[{kind:'egg',count,label:boxed?'盒':'枚',size:boxed?10:0,price}]}
    const call=()=>portal(db,'customer','demo',data,x=>x,1).data
    const result=call()
    assert.equal(call().submitted,result.submitted)
    return db.orders.find(x=>x.id===result.submitted)
  }
  const qty=()=>balanceRows(db).filter(l=>l.kind==='egg').reduce((n,x)=>n+x.qty,0)
  return {db,submit,qty}
}
test('普通线上订单抢占所有鸡蛋，收款一次性转实扣且能恢复备份',t=>{
  const {db,submit,qty}=booking(t)
  const initial=qty(),a=submit(1),b=submit(initial-1)
  assert.equal(qty(),initial)
  assert.throws(()=>submit(1),/库存/)
  const copy=restoreBook(structuredClone(db))
  assert.deepEqual(reservations(copy),reservations(db))
  for(const l of a.lines.concat(b.lines))assert.equal(goodsFree(copy)(1,l.lot),0)
  change(db,{op:'move',ids:[a.id,b.id],to:'paid'})
  assert.equal(qty(),0)
  assert.equal(reservations(db).lots.size,0)
  assert.throws(()=>change(db,{op:'move',ids:[b.id],to:'paid'}))
  assert.equal(qty(),0)
})
test('未付整盒预占包装，取消后原批次和耗材全部释放',t=>{
  const {db,submit,qty}=booking(t)
  const initial=qty(),o=submit(2,true)
  assert.ok(o.holdUntil&&reservations(db).supplies.size)
  assert.equal([...reservations(db).lots.values()].reduce((x,y)=>x+y,0),20)
  assert.throws(()=>change(db,{op:'delete',k:'orders',id:o.id}),/保留原单/)
  change(db,{op:'move',ids:[o.id],to:'cancel'})
  assert.equal(reservations(db).supplies.size,0)
  assert.equal(reservations(db).lots.size,0)
  assert.equal(qty(),initial)
})
test('普通预占到期不可再支付，定时任务幂等释放且禁止篡改截止时间',t=>{
  const {db,submit,qty}=booking(t)
  const initial=qty(),o=submit(initial)
  o.holdUntil='2020-01-01T00:00'
  assert.throws(()=>restoreBook(structuredClone(db)),/预占/)
  assert.equal(due(db),true)
  assert.throws(()=>change(db,{op:'move',ids:[o.id],to:'paid'}),/预占/)
  for(let i=0;i<2;i++)change(db,{op:'campaign',action:'tick'})
  assert.equal(db.orders.find(x=>x.id===o.id).status,'cancel')
  assert.equal(qty(),initial)
  assert.equal(reservations(db).lots.size,0)
  assert.ok(submit(initial).id)
})
function scenario(opts={}){
  const log=[],events=[]
  let seq=4
  const run=()=>localTransaction({
    load:()=>({seq:seq++}),execute:b=>({status:200,body:b.seq}),
    discard:()=>log.push('discard'),wait:()=>log.push('wait'),
    record:r=>events.push(r),
    commit:b=>{if(b.seq===4)throw new VersionConflict();return {seq:b.seq+1}},
    ...opts
  })
  return {log,events,run}
}
test('跨机房 CAS 冲突丢弃旧响应，用最新账本重算后只确认一次',async()=>{
  const {log,events,run}=scenario()
  const r=await run()
  assert.equal(r.response.body,5)
  assert.equal(r.next.seq,6)
  assert.equal(r.retries,1)
  assert.deepEqual(log,['discard','wait'])
  assert.deepEqual(events,[{base:4,latest:6,attempts:1,outcome:'重算后提交',status:200}])
})
test('另一机房抢到最后库存，重算应返回拒绝',async()=>{
  const {run,events}=scenario({
    execute:b=>({status:b.seq===4?200:400}),
    commit:b=>{if(b.seq===4)throw new VersionConflict();return b}
  })
  const r=await run()
  assert.equal(r.response.status,400)
  assert.equal(r.written,false)
  assert.equal(events[0].outcome,'重新校验未通过')
})
test('提交回复丢失不能自动重放收款或退款',async()=>{
  let count=0
  const {run,log}=scenario({commit(){count++;throw Error('无法确认')}})
  await assert.rejects(run(),/无法确认/)
  assert.equal(count,1)
  assert.deepEqual(log,[])
})
test('冲突重试有界，未启用模拟重放时立即退出',async()=>{
  for(const retry of [true,false]){
    const {run,events}=scenario({retry,commit(){throw new VersionConflict()}})
    assert.ok((await run()).rejected)
    assert.equal(events.length,1)
    assert.equal(events[0].attempts,retry?6:1)
  }
})
test('业务拒绝与未修改账本的响应分开记账',async()=>{
  const {run,events}=scenario({commit:b=>b,execute:()=>({status:409})})
  assert.equal((await run()).written,false)
  assert.equal(events[0].attempts,0)
  assert.equal(events[0].status,409)
})
test('写入计数随同提交、日志只带动作分类',()=>{
  const source={writes:{a:{total:4},b:{total:3}}}
  const writes=committed(source,'a','创建订单',50,42)
  assert.equal(source.writes.a.total,4)
  assert.deepEqual(writes.a,{total:5,action:'创建订单',seq:50,at:42})
  assert.equal(writes.b.total,3)
  assert.equal(describe('/api/demo',Buffer.from('{"op":"submit","phone":"hidden"}')),'创建订单')
  assert.equal(describe('/login',Buffer.from('{"action":"__proto__"}')),'业务请求')
})
test('冲突日志独立比较版本，遇到竞争保留他人记录和本地最近 40 条',async t=>{
  const encode=v=>Buffer.from(v).toString('base64')
  const key=encode('shop/races/c')
  const saved={count:100,rows:Array.from({length:40},(_,i)=>({base:100-i,id:'c'}))}
  let attempts=0
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    const body=JSON.parse(options.body)
    if(url.endsWith('/range')){
      assert.equal(body.key,key)
      return Response.json(attempts?{kvs:[{value:encode(JSON.stringify(saved)),mod_revision:'50'}]}:{})
    }
    assert.equal(body.compare[0].key,key)
    assert.equal(body.success.length,1)
    assert.equal(body.success[0].request_put.key,key)
    if(attempts++===0)return Response.json({succeeded:false})
    assert.equal(body.compare[0].mod_revision,'50')
    const value=JSON.parse(Buffer.from(body.success[0].request_put.value,'base64').toString())
    assert.equal(value.count,101)
    assert.equal(value.rows.length,40)
    assert.deepEqual(value.rows[0],{base:101,id:'c'})
    assert.deepEqual(value.rows[1],saved.rows[0])
    return Response.json({succeeded:true})
  })
  await recordRace('c',{base:101})
  assert.equal(attempts,2)
})
test('协调节点离线时，监控按可写双机判断可用性并保留离线机房历史',async t=>{
  const previous=process.env.XLX_REGION
  process.env.XLX_REGION='1'
  t.after(()=>{if(previous===undefined)delete process.env.XLX_REGION;else process.env.XLX_REGION=previous})
  const encode=v=>Buffer.from(v).toString('base64')
  const kv=(key,obj)=>({key:encode('shop/'+key),value:encode(JSON.stringify(obj))})
  const head={id:'a',epoch:1,seq:7,hash:'a'.repeat(64),writes:{a:{total:3},b:{total:2}}}
  const good={at:Date.now(),serving:true,seq:7,hash:head.hash.slice(0,12)}
  let third=true
  t.mock.method(globalThis,'fetch',async()=>Response.json({kvs:[
    kv('head',head),kv('node/a',{...good,at:1}),kv('node/b',good),kv('node/c',{...good,serving:third}),
    kv('races/a',{count:15,rows:[{at:10}]}),kv('races/c',{count:1,rows:[{at:15}]})
  ]}))
  const view=await report()
  assert.ok(view.active)
  assert.equal(view.nodes[0].up,false)
  assert.equal(view.nodes[0].writes.total,3)
  assert.equal(view.nodes[0].conflicts,15)
  assert.deepEqual(view.races,[{at:15},{at:10}])
  third=false
  assert.equal((await report()).active,false)
})
test('在线替换 SQLite WAL 工作副本，原连接能读到同版本不同内容且缓存版本已变',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'xlx-restore-'))
  const work=join(dir,'work.db'),replica=join(dir,'replica.db')
  const db=new DatabaseSync(work),winner=new DatabaseSync(replica)
  try{
    for(const d of [db,winner])d.exec('PRAGMA journal_mode=WAL;CREATE TABLE books(rev INTEGER,stock INTEGER)')
    db.exec('INSERT INTO books VALUES(1,66)')
    winner.exec('INSERT INTO books VALUES(1,0)')
    const read=db.prepare('SELECT stock FROM books WHERE rev=1'),version=db.prepare('PRAGMA data_version')
    const first=version.get().data_version
    assert.equal(read.get().stock,66)
    await refreshWorker(replica,work)
    assert.notEqual(version.get().data_version,first)
    assert.equal(read.get().stock,0)
    db.exec('UPDATE books SET stock=5')
    await refreshWorker(replica,work)
    assert.equal(read.get().stock,0)
  }finally{db.close();winner.close();rmSync(dir,{recursive:true,force:true})}
})
