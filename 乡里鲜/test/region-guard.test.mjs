import {test} from 'node:test'
import assert from 'node:assert/strict'
import {watch,witnesses,verified,limits} from '../src/region-guard.mjs'
import {addresses,sites} from '../src/region-dns.mjs'
import {Feed} from '../src/mesh-feed.mjs'
import {Replica} from '../src/mesh-delta.mjs'
import {DatabaseSync} from 'node:sqlite'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'

const version={hash:'v',seq:51,orders:1000040,epoch:3,ready:true}
const b={...version,id:'b'},c={...version,id:'c'}
const policy={drain:5,stuck:15,boot:100}

test('节点刚启动时留足时间核对大账本，首次接单后切换到运行阈值',()=>{
  const guard=watch(100,policy)
  assert.equal(guard.state(199).stalled,false)
  assert.equal(guard.state(200).stalled,true)
  guard.sample(201,b)
  assert.equal(guard.state(215).stalled,false)
  assert.equal(guard.state(216).stalled,true)
  assert.equal(guard.state(216).reason,'监督进程无响应')
  assert.ok(limits.boot>limits.stuck&&limits.stuck>limits.drain)
})
test('业务停滞期间 IPC 仍然活跃，更换工作进程或重复上报不能重置时限',()=>{
  const guard=watch(0,policy)
  guard.sample(1,b)
  for(let i=2;i<33;i++){
    guard.sample(i,{ready:false,reason:'追平中',worker:i,seq:51})
    assert.equal(guard.state(i).stalled,i>=16)
  }
  assert.equal(guard.state(32).reason,'追平中')
  guard.sample(33,c)
  assert.equal(guard.state(34).stalled,false)
})
test('短暂超时恢复后取消自动重启',()=>{
  const guard=watch(0,policy)
  guard.sample(2,b)
  guard.sample(14,{ready:false})
  guard.sample(15,c)
  assert.equal(guard.state(18).stalled,false)
})
test('两站证据必须独立、在线，版本、摘要、订单总量与任期一致',()=>{
  assert.ok(witnesses('a',[b,c]))
  assert.ok(witnesses('a',[c,b]))
  for(const pair of [[b],[b,null],[b,b],[{...b,id:'a'},c],[b,{...c,ready:false}],[b,c,c]])
    assert.equal(witnesses('a',pair),false)
  for(const k of ['hash','epoch','orders','seq'])assert.equal(witnesses('a',[b,{...c,[k]:'different'}]),false)
})
test('恢复时只比订单总数或短摘要不足以放行',()=>{
  const h={...version,feed:{digest:'v',rowStore:true}}
  assert.ok(verified(h,51,'v',1000040))
  assert.ok(!verified(h,51,'v',1000039))
  assert.ok(!verified(h,50,'v',1000040))
  assert.ok(!verified(h,51,'v2',1000040))
  assert.ok(!verified({...h,hash:'x'},51,'v',1000040))
  assert.ok(!verified({...h,feed:{...h.feed,digest:'y'}},51,'v',1000040))
})
test('监督进程可达但尚未放行的节点不进入 DNS',()=>{
  const s={active:true,nodes:sites.map(x=>({id:x.id,up:true,serving:x.id!=='a',machine:{ip:x.ip}})),
    gateway:{rows:sites.map(x=>({id:x.gateway,up:true}))}}
  assert.deepEqual(addresses(s),sites.slice(1).map(x=>x.ip))
  s.active=false
  assert.deepEqual(addresses(s),[])
})
test('游标和本地文件一致但与多数派同版本摘要冲突时不可继续使用缓存',t=>{
  const dir=mkdtempSync(join(tmpdir(),'guard-feed-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'replica.sqlite')
  const db=new DatabaseSync(file)
  db.exec('CREATE TABLE books(id TEXT PRIMARY KEY,body TEXT,rev INTEGER)')
  db.close()
  const r=new Replica(file)
  const saved=r.digest
  r.close()
  const feed=new Feed(file,join(dir,'work.sqlite'),'a')
  writeFileSync(feed.cursor,JSON.stringify({seq:51,digest:saved}))
  feed.load({seq:51,hash:'invalid',feed:{start:1}})
  assert.equal(feed.seq,0)
  assert.ok(!feed.replica)
  feed.load({seq:51,hash:saved,feed:{start:1}})
  assert.equal(feed.seq,51)
  feed.reset()
})
