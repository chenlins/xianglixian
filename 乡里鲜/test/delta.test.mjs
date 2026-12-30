import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {randomBytes} from 'node:crypto'
import {captureChanges,empty,Replica,schema,bucket,hash} from '../src/mesh-delta.mjs'
import {admission,Feed,segment,unpack,publishSegment,Meter} from '../src/mesh-feed.mjs'
import {VersionConflict} from '../src/mesh-write.mjs'

test('繁忙时普通订单按票据顺序获准，释放后不再挡住后续机房',async t=>{
  let mine,queries=0,released=0
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    const cmd=JSON.parse(body)
    if(url.endsWith('/grant'))return Response.json({ID:'21',TTL:7})
    if(url.endsWith('/put')){mine=cmd.key;assert.equal(cmd.lease,'21');return Response.json({})}
    if(url.endsWith('/range')){
      assert.equal(cmd.sort_target,'MOD')
      assert.equal(cmd.sort_order,'ASCEND')
      return Response.json({kvs:queries++?[{key:mine}]:[{key:'other'},{key:mine}]})
    }
    assert.ok(url.endsWith('/revoke'));released++
    return Response.json({})
  })
  const release=await admission()
  assert.equal(queries,2);assert.equal(released,0)
  await release()
  assert.equal(released,1)
})
test('队列票据过期时拒绝放行，仍尝试清理凭据',async t=>{
  let released=false
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('/grant'))return Response.json({ID:'22',TTL:7})
    if(url.endsWith('/revoke'))released=true
    return Response.json({})
  })
  await assert.rejects(admission(),/过期/)
  assert.ok(released)
})
test('冲突回滚不修改只读审计日志且不重发业务',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'xlx-audit-')),src=join(dir,'work'),local=join(dir,'replica')
  const ddl=["CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER,body TEXT)",
    "CREATE TABLE staff_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,who TEXT)",
    "CREATE TRIGGER immutable BEFORE DELETE ON staff_audit BEGIN SELECT RAISE(ABORT,'只读日志'); END"]
  for(const path of [src,local]){
    empty(path,ddl)
    const db=new DatabaseSync(path)
    db.exec("INSERT INTO books VALUES('demo',1,'{}');INSERT INTO staff_audit(who) VALUES('已确认')")
    db.close()
  }
  const worker=new DatabaseSync(src)
  worker.exec('PRAGMA journal_mode=WAL')
  const keys=captureChanges(worker)
  const feed=new Feed(local,src,'a')
  t.after(()=>{feed.reset();worker.close();rmSync(dir,{recursive:true,force:true})})
  feed.adopt(1);feed.connect()
  const initial=feed.replica.digest
  worker.exec("UPDATE books SET rev=2;INSERT INTO staff_audit(who) VALUES('候选')")
  const calls=t.mock.method(globalThis,'fetch',async()=>Response.json({header:{revision:'9'}}))
  await assert.rejects(feed.commit({seq:1,rev:'3'},'测试','测试',keys),VersionConflict)
  assert.equal(calls.mock.callCount(),1)
  assert.equal(feed.replica.digest,initial)
  assert.equal(worker.prepare('SELECT rev FROM books').get().rev,1)
  assert.equal(worker.prepare('SELECT count(*) AS n FROM staff_audit').get().n,1)
  assert.throws(()=>worker.exec('DELETE FROM staff_audit'),/只读日志/)
})
function pair(t){
  const dir=mkdtempSync(join(tmpdir(),'xlx-shard-'))
  const path=join(dir,'worker')
  const db=new DatabaseSync(path)
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER NOT NULL,body TEXT NOT NULL);
    CREATE TABLE history(id TEXT,rev INTEGER,body TEXT,savedAt TEXT,PRIMARY KEY(id,rev));
    CREATE TABLE wx_jobs(number TEXT PRIMARY KEY,amount INTEGER,kind TEXT);
    CREATE TABLE events(id INTEGER PRIMARY KEY AUTOINCREMENT,photo BLOB);
    CREATE TABLE hits(book TEXT,who TEXT,n INTEGER,PRIMARY KEY(book,who)) WITHOUT ROWID;`)
  const keys=captureChanges(db)
  const [a,b]=['one','two'].map(k=>{const f=join(dir,k);empty(f,schema(db));return new Replica(f)})
  a.connect(path)
  t.after(()=>{a.close();b.close();db.close();rmSync(dir,{recursive:true,force:true})})
  let seq=0
  const commit=()=>{
    const edits=a.capture(keys())
    const staged=a.stage(edits)
    const {entry,blocks}=segment(a.encode(edits),++seq,a.digest,staged.digest)
    const packet=unpack(entry,new Map(blocks))
    const remote=b.decode(packet.rows,packet.parts)
    const check=b.stage(remote)
    assert.equal(check.digest,staged.digest)
    b.apply(remote,check,true)
    a.apply(edits,staged,false)
    assert.equal(a.digest,b.digest)
    return {entry,blocks,packet}
  }
  return {db,a,b,keys,commit}
}
test('新增订单、旧单修改、历史保留、金额和库存多分片提交，读取不产生增量',t=>{
  const {db,a,b,commit}=pair(t)
  const orders=Array.from({length:2000},(_,id)=>({id,note:'旧资料不可发送'+id,amount:1800}))
  const old=JSON.stringify({orders,movements:[],funds:{events:[]}})
  db.prepare('INSERT INTO books VALUES(?,?,?)').run('demo',1,old)
  const initial=commit()
  assert.equal(initial.entry.parts.length,17)
  assert.equal(a.dirty(),false)
  db.exec("INSERT INTO history SELECT *,CURRENT_TIMESTAMP FROM books;INSERT INTO wx_jobs VALUES('p1',1800,'pay')")
  orders[8]={...orders[8],amount:3500}
  orders.unshift({id:2003,amount:3600})
  const body=JSON.stringify({orders,movements:[{id:4,qty:-20}],funds:{events:[{id:2,amount:1800}]}})
  db.prepare('UPDATE books SET body=?,rev=2').run(body)
  const {entry,packet}=commit()
  assert.ok(entry.bytes<2048)
  assert.equal(b.book.get('demo').body,body)
  assert.equal(b.db.prepare('SELECT body FROM history').get().body,old)
  assert.equal(b.db.prepare('SELECT amount FROM wx_jobs').get().amount,1800)
  assert.throws(()=>b.decode(packet.rows,packet.parts),/前置/)
})
test('合并下单只发一次相同订单，历史中间版本与之后金额修改完整保留',t=>{
  const {db,a,b,commit}=pair(t)
  const book={orders:[],info:'初始信息'.repeat(5000)}
  db.prepare('INSERT INTO books VALUES(?,?,?)').run('demo',1,JSON.stringify(book))
  commit()
  const saved=[]
  for(let rev=2;rev<=6;rev++){
    saved.push(JSON.stringify(book))
    db.exec('INSERT INTO history SELECT *,CURRENT_TIMESTAMP FROM books')
    if(rev===5)book.orders.at(-1).amount=1
    else book.orders.unshift({id:rev,note:'本次新增'+rev,amount:2})
    db.prepare('UPDATE books SET rev=?,body=?').run(rev,JSON.stringify(book))
  }
  const {packet}=commit()
  const text=packet.parts.map(part=>gunzipSync(part.bytes).toString()).join('')
  assert.ok(!text.includes('初始信息'))
  assert.equal(text.split('本次新增3').length-1,1)
  assert.equal(text.split('本次新增2').length-1,2)
  assert.deepEqual(b.db.prepare('SELECT body FROM history ORDER BY rev').all().map(x=>x.body),saved)
  assert.equal(b.book.get('demo').body,JSON.stringify(book))
  assert.equal(a.digest,b.digest)
})

test('撤销失败的候选版本不改确认库，远端增量刷新工作库',t=>{
  const {a,b,db,commit,keys}=pair(t)
  db.exec("INSERT INTO books VALUES('demo',1,'{}')")
  commit()
  db.exec("UPDATE books SET rev=2,body='{\"qty\":1}';INSERT INTO events(photo) VALUES(x'AB')")
  const pending=a.capture(keys())
  a.rollback(pending)
  assert.equal(db.prepare('SELECT rev FROM books').get().rev,1)
  assert.equal(db.prepare('SELECT count(*) AS n FROM events').get().n,0)
  assert.equal(a.digest,b.digest)
  assert.equal(a.dirty(),false)
})
test('删除、复合主键、整数、空值和二进制保真，回滚行不进入增量',t=>{
  const {db,b,commit,keys,a}=pair(t)
  db.exec("INSERT INTO hits VALUES('a','c',1);INSERT INTO wx_jobs VALUES('t',9223372036854775806,'pay');INSERT INTO events(photo) VALUES(x'ABCDEF')")
  commit()
  db.exec('BEGIN;DELETE FROM hits;DELETE FROM events;ROLLBACK')
  assert.equal(a.capture(keys()).length,0)
  db.exec("UPDATE hits SET n=3;UPDATE events SET photo=NULL;INSERT INTO wx_jobs VALUES('r',200,'refund')")
  commit()
  assert.equal(b.db.prepare('SELECT n FROM hits').get().n,3)
  assert.equal(b.db.prepare('SELECT photo FROM events').get().photo,null)
  assert.equal(b.db.prepare("SELECT cast(amount as text) n FROM wx_jobs WHERE number='t'").get().n,'9223372036854775806')
  db.exec("DELETE FROM hits;DELETE FROM wx_jobs WHERE number='r'")
  commit()
  assert.equal(b.db.prepare('SELECT count(*) n FROM hits').get().n,0)
})
test('分片按业务键稳定分布，删单、重排、部分退款只传变化的内容',t=>{
  const {db,b,commit}=pair(t)
  assert.equal(bucket('demo/orders/id:6'),bucket('demo/orders/id:6'))
  const old={orders:[{id:1},{id:2},{id:3}],money:[1,1,4],notes:'备注'}
  db.prepare('INSERT INTO books VALUES(?,?,?)').run('demo',1,JSON.stringify(old))
  commit()
  const text=JSON.stringify({money:[4,1],orders:[{id:3},{id:1,refund:360}],extra:null})
  db.prepare('UPDATE books SET body=?').run(text)
  commit()
  assert.equal(b.book.get('demo').body,text)
})
test('分片缺失和篡改都不能应用，校验不依赖下载顺序',t=>{
  const {db,commit}=pair(t)
  db.prepare('INSERT INTO events(photo) VALUES(?)').run(randomBytes(450000))
  const {entry,blocks}=commit()
  assert.ok(entry.parts.some(x=>x.n>1))
  assert.throws(()=>unpack(entry,new Map(blocks.slice(1))),/缺少/)
  assert.ok(unpack(entry,new Map(blocks.reverse())))
  blocks[0][1][0]^=1
  assert.throws(()=>unpack(entry,new Map(blocks)),/校验/)
})
test('超大提交先分块再确认，版本冲突不会公布部分结果',async t=>{
  const bytes=randomBytes(7*1024*1024)
  const packet=segment({parts:[{shard:4,items:3,bytes}],rows:[]},2,'prev',hash(bytes))
  const calls=[]
  t.mock.method(globalThis,'fetch',async (url,{body})=>{
    const cmd=JSON.parse(body)
    calls.push(cmd)
    return Response.json({header:{revision:'89'},succeeded:calls.length!==2})
  })
  await assert.rejects(publishSegment({rev:'80'},{seq:2},packet),VersionConflict)
    assert.ok(calls.every(c=>!c.success||c.success.every(x=>!x.request_put||/^delta\/(v1\/shard|pending)\//.test(Buffer.from(x.request_put.key,'base64').toString()))))
  assert.ok(calls[0].success.some(x=>Buffer.from(x.request_put.key,'base64').toString()==='delta/pending/'+packet.entry.id))
  assert.ok(calls.some(c=>c.success?.[0].request_delete_range))
  assert.ok(Math.max(...packet.blocks.map(x=>x[1].length))<=384*1024)
})
test('读写指标分开计算，超时和业务拒绝不记为成功吞吐量',()=>{
  const meter=new Meter()
  for(const [write,failed] of [[true,false],[true,true],[false,false]])meter.request(performance.now()-15,write,failed)
  const s=meter.summary(1)
  assert.equal(s.failures,1)
  assert.equal(s.write.n,1)
  assert.equal(s.read.n,1)
  assert.ok(s.read.p95>=15)
})
