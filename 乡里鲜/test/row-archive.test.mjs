import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,rmSync,copyFileSync,writeFileSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {rowDDL,storeRows,hydrate,migrateRows,bookStats} from '../src/book-rows.mjs'
import {Replica,empty,captureChanges,schema} from '../src/mesh-delta.mjs'
import {segment,unpack} from '../src/mesh-feed.mjs'
import {pickProof,ColdStore,purgeOps,sweepStaged} from '../src/mesh-archive.mjs'
const setup=t=>{
  const dir=mkdtempSync(join(tmpdir(),'xlx-rows-')),file=join(dir,'work')
  const db=new DatabaseSync(file)
  db.exec('CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER,body TEXT);CREATE TABLE history(id TEXT,rev INTEGER,body TEXT)')
  const init=(b,id='demo')=>db.prepare('INSERT INTO books VALUES(?,0,?)').run(id,JSON.stringify(b))
  const get=(id='demo')=>db.prepare('SELECT * FROM books WHERE id=?').get(id)
  const set=(b,id='demo')=>{
    db.exec('BEGIN IMMEDIATE')
    try{
      const old=get(id),rev=old.rev+1
      const body=storeRows(db,id,rev,b)
      db.prepare('UPDATE books SET body=?,rev=? WHERE id=?').run(body,rev,id)
      db.exec('COMMIT')
      return body
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  const close=[]
  t.after(()=>{for(const f of close)f();db.close();rmSync(dir,{recursive:true,force:true})})
  return {dir,file,db,init,get,set,close}
}
test('旧账本迁移无损并可重复执行，覆盖多公司、顺序、删除、历史、资金和库存',t=>{
  const {db,init,get,set}=setup(t)
  const b={orders:[{id:2,amount:9},{id:1}],movements:[{id:1,qty:2}],funds:{events:[{ref:1}]}}
  init(b);init(b,'live')
  const original=structuredClone(b)
  assert.equal(migrateRows(db),2)
  assert.equal(migrateRows(db),0)
  const old=get().body
  assert.equal(JSON.parse(old).orders.length,0)
  b.orders.unshift({id:3})
  b.orders[1].amount=7
  b.movements=[]
  b.funds.events.push({ref:2})
  set(b)
  assert.deepEqual(hydrate(db,'demo',1,get().body),b)
  assert.deepEqual(hydrate(db,'demo',0,old,true),original)
  assert.deepEqual(hydrate(db,'live',0,get('live').body),original)
  assert.equal(bookStats(db).orders,5)
  assert.equal(db.prepare("SELECT count(*) n FROM xl_records WHERE kind='orders' AND entity='1'").get().n,2)
  assert.throws(()=>set({...b,orders:[{id:1},{id:1}]}))
  assert.deepEqual(hydrate(db,'demo',1,get().body),b)
  for(let i=0;i<12;i++){b.orders.reverse();set(b)}
  assert.equal(db.prepare('SELECT count(*) n FROM xl_records WHERE ended<=3').get().n,0)
  db.exec("DELETE FROM xl_records WHERE book='demo' AND kind='orders'")
  assert.throws(()=>hydrate(db,'demo',13,get().body),/账本行/)
})
test('数据超过 12 MiB，修改一笔订单保留历史只修改两条业务行和清单',t=>{
  const {db,init,get,set}=setup(t)
  const b={orders:Array.from({length:16000},(_,id)=>({id,detail:'ab'.repeat(418)}))}
  init(b)
  assert.ok(Buffer.byteLength(get().body)>12*1024*1024)
  migrateRows(db)
  const keys=captureChanges(db)
  b.orders[4500].paid=true
  set(b)
  assert.equal(keys().filter(x=>x.t==='xl_records').length,2)
  assert.equal(hydrate(db,'demo',1,get().body).orders[4500].paid,true)
  assert.ok(Buffer.byteLength(get().body)<160)
})
test('归档必须有两个不同的在线机房核验同一段内容，游标落后或摘要不符时禁止清理',()=>{
  const n=id=>({id,up:true,serving:true,seq:34,cold:{proof:{floor:0,seq:24,digest:'d',chain:'a',bytes:8}}})
  const a=n('a'),b=n('b')
  assert.deepEqual(pickProof([a,b],0,34).sites,['a','b'])
  assert.equal(pickProof([a,a],0,34),undefined)
  assert.equal(pickProof([a,b],12,34),undefined)
  assert.equal(pickProof([a,{...b,up:false}],0,34),undefined)
  b.cold.proof.chain='z'
  assert.equal(pickProof([a,b],0,34),undefined)
  assert.throws(()=>purgeOps({id:'../x',seq:3}))
})
test('从旧库首次复制到行存，冷日志校验与过期清理保护最新两代',async t=>{
  const {db,dir,file,init,close}=setup(t)
  const book={orders:[{id:7},{id:4}],stores:[]}
  init(book)
  const copy=join(dir,'copy'),other=join(dir,'peer')
  copyFileSync(file,copy);copyFileSync(file,other)
  const r=new Replica(copy),b=new Replica(other)
  const cold=new ColdStore(dir,'a','private',()=>{throw Error('不应回源')},unpack)
  close.push(()=>{r.close();b.close();cold.db.close()})
  const before=r.digest
  db.exec(rowDDL)
  const keys=captureChanges(db)
  r.connect(file)
  migrateRows(db)
  const edits=r.capture(keys()),stage=r.stage(edits)
  const packet=segment(r.encode(edits),4,r.digest,stage.digest)
  packet.entry.cut=true
  const {rows,parts}=unpack(packet.entry,new Map(packet.blocks))
  const changes=b.decode(rows,parts)
  b.apply(changes,b.stage(changes),false)
  r.apply(edits,stage,false)
  assert.equal(r.digest,b.digest)
  assert.deepEqual(hydrate(b.db,'demo',0,b.book.get('demo').body),book)
  cold.record(copy,packet)
  assert.equal(cold.error,'')
  const cp={seq:4,digest:r.digest}
  await cold.prove({feed:{base:before,start:4}},{floor:0,history:[]},cp)
  assert.equal(cold.proof.digest,stage.digest)
  cold.snapshot(copy,8,r.digest)
  cold.expire({history:[{seq:8},cp]})
  assert.ok(cold.entry(4))
  cold.snapshot(copy,12,r.digest)
  cold.expire({history:[{seq:12},{seq:8},cp]})
  assert.throws(()=>cold.entry(4))
  assert.equal(cold.sizes().latest,12)
  assert.equal(cold.db.prepare('select count(*) n from copies').get().n,2)
  cold.store(packet)
  cold.db.exec("UPDATE logs SET packed=x'0101'")
  assert.throws(()=>cold.entry(4),/损坏/)
})
test('超时暂存块只在旧写入已失去提交资格时清理，提交清单和当前批次不受影响',async t=>{
  const enc=x=>Buffer.from(x).toString('base64')
  const rows=['8','9','10'].map((rev,i)=>{
    const entry={id:'aaaa0000-1111-2222-3333-00000000000'+i,seq:6,parts:[{shard:i}]}
    const data={at:i===0?450000:2,rev,entry}
    return {mod_revision:rev,key:enc('delta/pending/'+entry.id),value:enc(JSON.stringify(data))}
  })
  const tx=[]
  t.mock.method(globalThis,'fetch',async (url,{body})=>{
    const p=JSON.parse(body)
    if(url.endsWith('/range'))return Response.json({kvs:rows})
    tx.push(p)
    return Response.json({succeeded:true})
  })
  await sweepStaged({rev:'10'},500000)
  assert.equal(tx.length,1)
  assert.equal(tx[0].compare[0].key,rows[1].key)
  assert.ok(tx[0].success.every(x=>!Buffer.from(x.request_delete_range.key,'base64').toString().includes('commit')))
})
test('后台快照从不可变基线逐条重放，不挡复制队列，损坏冷日志禁止发布',async t=>{
  const {db,dir,file,init,set,close}=setup(t)
  const book={orders:[{id:7},{id:4}],stores:[]}
  init(book);migrateRows(db)
  db.exec('CREATE TABLE padding(v BLOB);INSERT INTO padding VALUES(zeroblob(17000000));DELETE FROM padding')
  const copy=join(dir,'confirmed'),seed=join(dir,'initial')
  copyFileSync(file,copy)
  const r=new Replica(copy),cold=new ColdStore(dir,'a','private',()=>{throw Error('无需回源')},unpack)
  close.push(()=>{r.close();cold.db.close()})
  r.connect(file)
  copyFileSync(copy,seed)
  const before=r.digest
  cold.seed={seq:1,path:seed,digest:before}
  for(const n of [2,3,4]){
    book.orders.push({id:10+n})
    set(book)
    const edits=await r.captureAsync(),stage=r.stage(edits)
    const packet=segment(r.encode(edits),n,r.digest,stage.digest)
    r.apply(edits,stage,false)
    cold.store(packet)
    if(n===3){
      const job=cold.snapshot(copy,n,stage.digest)
      assert.ok(!cold.copying)
      await job
      await cold.prove({feed:{start:2,base:before}},{floor:0,history:[]},{seq:n,digest:stage.digest})
      assert.equal(cold.proof.digest,stage.digest)
      const check=new Replica(cold.file(n))
      try{assert.equal(check.digest,r.digest)}finally{check.close()}
    }
  }
  cold.db.exec("UPDATE logs SET packed=x'00' WHERE seq=4")
  await assert.rejects(cold.snapshot(copy,4,r.digest),/缺失或损坏/)
  assert.equal(cold.proof,null)
  assert.ok(!cold.db.prepare('SELECT 1 FROM copies WHERE seq=4').get())
})
