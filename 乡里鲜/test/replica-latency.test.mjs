import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {Feed} from '../src/mesh-feed.mjs'
import {rpc,observeHead} from '../src/mesh-consensus.mjs'
import {Replica,verifyDisk} from '../src/mesh-delta.mjs'

test('只读查询覆盖首包及正文超时，事务和授权无自动重发',async t=>{
  let calls=0
  const fail=()=>{throw Object.assign(new Error('network'),{cause:{code:'ECONNRESET'}})}
  const mock=t.mock.method(globalThis,'fetch',async()=>{
    if(++calls===1)return {ok:true,json:async()=>{throw new DOMException('timeout','TimeoutError')}}
    return {ok:true,json:async()=>({done:true})}
  })
  assert.ok((await rpc('kv/range')).done)
  assert.equal(calls,2)
  mock.mock.mockImplementation(async()=>{calls++;fail()})
  await assert.rejects(observeHead(),e=>e.observeOnly&&/ECONNRESET/.test(e.message))
  assert.equal(calls,4)
  for(const path of ['kv/txn','kv/put','lease/grant','lease/revoke']){
    const old=calls
    await assert.rejects(rpc(path),e=>!e.observeOnly&&/ECONNRESET/.test(e.message))
    assert.equal(calls,old+1)
  }
  const old=calls
  await assert.rejects(rpc('kv/range',{},700))
  assert.equal(calls,old+1)
})

test('同一已确认版本不等待正在复制的快照，跨版本必须等复制完成',async()=>{
  const feed=new Feed('unused','unused','b')
  let waits=0
  feed.replica={digest:'ok'}
  feed.seq=11
  const fence=Error('copying')
  feed.cold={copying:{then(resolve,reject){waits++;reject(fence)}}}
  await feed.pull({seq:11,hash:'ok',feed:{digest:'ok'}})
  await assert.rejects(feed.pull({seq:11,hash:'bad',feed:{digest:'ok'}}),/同步结果与多数派不符/)
  await assert.rejects(feed.pull({seq:11,hash:'bad',feed:{digest:'bad'}}),/同步结果与多数派不符/)
  assert.equal(waits,0)
  await assert.rejects(feed.pull({seq:12,hash:'new',feed:{digest:'new'}}),e=>e===fence)
  assert.equal(waits,1)
})

test('单遍计算快照摘要保持原有十进制键排序、整数、字节列和大文本语义',()=>{
  const dir=mkdtempSync(join(tmpdir(),'xlx-ordered-')),path=join(dir,'check.db')
  try{
    const db=new DatabaseSync(path)
    db.exec('CREATE TABLE books(id INTEGER,body TEXT);CREATE TABLE xl_records(k INTEGER PRIMARY KEY,v TEXT,b BLOB,n REAL)')
    const write=db.prepare('INSERT INTO xl_records VALUES (?,?,?,?)')
    for(const id of [1,2,10,11,100,-1,-22,-2,0,9223372036854775807n])write.run(id,id===0?null:'测'.repeat(id===10?20000:15),Buffer.from([0,1,2]),0.625)
    db.close()
    const replica=new Replica(path)
    const before=replica.digest
    replica.close()
    verifyDisk(path,before)
    const other=new DatabaseSync(path)
    other.exec("UPDATE xl_records SET v='changed' WHERE k=1")
    other.close()
    assert.throws(()=>verifyDisk(path,before),/校验失败/)
  }finally{rmSync(dir,{force:true,recursive:true})}
})

import {careInbox} from '../src/history.mjs'
test('异步客户分析只在受控时钟内落账，过期、缺失及重复的结果不写库',()=>{
  const db=new DatabaseSync(':memory:')
  try{
    db.exec("CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER);INSERT INTO books VALUES('a',1),('b',2);CREATE TABLE care(book TEXT PRIMARY KEY,day TEXT,rev INTEGER,at TEXT,body TEXT)")
    const care={save:db.prepare('INSERT INTO care VALUES(?,?,?,?,?)'),state:db.prepare('SELECT rev,day FROM care WHERE book=?')}
    const inbox=careInbox(db,care,()=> '2026-12-30')
    const result={rev:1,body:'new'}
    inbox.stage('a','2026-12-30',result)
    inbox.stage('b','2026-12-30',result)
    inbox.stage('c','2026-12-30',result)
    assert.equal(care.state.get('a'),undefined)
    inbox.flush()
    assert.equal(care.state.get('a').rev,1)
    assert.equal(care.state.get('b'),undefined)
    inbox.stage('a','2026-12-30',result)
    inbox.stage('b','2026-12-29',{...result,rev:2})
    inbox.flush()
    assert.equal(care.state.get('b'),undefined)
    assert.throws(()=>inbox.save('b','2026-12-30',result,true),e=>e.status===409)
    inbox.stage('b','2026-12-30',{...result,rev:2})
    db.exec("UPDATE books SET rev=3 WHERE id='b'")
    inbox.flush()
    assert.equal(care.state.get('b'),undefined)
  }finally{db.close()}
})
