import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {sharedSessions,expire} from '../src/mesh-session.mjs'
import {compareHead,publish,snapshot,report} from '../src/mesh-consensus.mjs'
import {lab} from '../tools/mesh.mjs'

test('同一登录凭据摘要可随数据库恢复，顾客与员工分区，撤销和过期跨实例生效',()=>{
  const db=new DatabaseSync(':memory:')
  try{
    const staff=sharedSessions(db,'staff'),wx=sharedSessions(db,'wx')
    staff.set('sample-ticket',{uid:1,until:500})
    wx.set('sample-ticket',{uid:2,until:300})
    const row=db.prepare('SELECT * FROM mesh_sessions WHERE scope=?').get('staff')
    assert.ok(!JSON.stringify(row).includes('sample-ticket'))
    assert.equal(staff.get(row.digest),undefined)
    const reopened=sharedSessions(db,'staff')
    assert.equal(reopened.get('sample-ticket').uid,1)
    reopened.set('second',{uid:3,until:200})
    expire(staff,s=>s.until<=300)
    assert.equal(reopened.size,1)
    reopened.delete('sample-ticket')
    assert.equal(staff.size,0)
    assert.equal(wx.get('sample-ticket').uid,2)
    expire(wx,v=>v.uid===2)
    assert.equal(wx.size,0)
    const local=sharedSessions(null,'staff')
    local.set(1,1)
    expire(local,()=>true)
    assert.equal(local.size,0)
  }finally{db.close()}
})
test('首次选主要求空记录，提交数据与版本必须处于一个事务，保留完整 64 位版本',async t=>{
  const rev='9007199254740993',next='9007199254740994'
  const base={rev,seq:8,epoch:2}
  assert.equal(compareHead(null).version,'0')
  assert.equal(compareHead(base).mod_revision,rev)
  const value=Buffer.from('sqlite snapshot')
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.ok(url.endsWith('/kv/txn'))
    const {compare,success}=JSON.parse(init.body)
    assert.deepEqual(compare,[compareHead(base)])
    assert.equal(success.length,2)
    assert.deepEqual(Buffer.from(success[1].request_put.value,'base64'),value)
    const data=JSON.parse(Buffer.from(success[0].request_put.value,'base64').toString())
    assert.deepEqual(data,{seq:9,epoch:2})
    return Response.json({succeeded:true,header:{revision:next}})
  })
  assert.equal((await publish(base,{...base,seq:9},value)).rev,next)
})
test('拒绝旧主机写入、跨版本读快照和超大数据',async t=>{
  const stub=t.mock.method(globalThis,'fetch',async()=>Response.json({succeeded:false}))
  const old={rev:'7',epoch:2,seq:6}
  await assert.rejects(publish(old,old,Buffer.alloc(6*1024*1024+1)),/6 MiB/)
  assert.equal(stub.mock.callCount(),0)
  // An incomplete reply is never safe to replay. A confirmed CAS rejection
  // carries an etcd response header, even when protobuf omits false.
  await assert.rejects(publish(old,old,Buffer.from('x')),/提交结果未知/)
  stub.mock.mockImplementationOnce(async()=>Response.json({header:{revision:'8'}}))
  await assert.rejects(publish(old,old,Buffer.from('x')),e=>e.constructor.name==='VersionConflict')
  await assert.rejects(snapshot(old),/快照/)
})
test('心跳超时不算在线，旧主机任期与新一轮不符时不可显示就绪',async t=>{
  const encode=s=>Buffer.from(s).toString('base64')
  const kv=(key,value)=>({key:encode('shop/'+key),value:encode(JSON.stringify(value))})
  const h={id:'b',epoch:3,seq:11,hash:'b'.repeat(64)}
  const a={seq:10,at:Date.now()-7000},b={epoch:2,seq:11,serving:true,at:Date.now(),hash:'b'.repeat(12)}
  t.mock.method(globalThis,'fetch',async()=>Response.json({kvs:[kv('head',h),kv('node/a',a),kv('node/b',b)]}))
  const r=await report()
  assert.equal(r.nodes[0].up,false)
  assert.equal(r.nodes[0].lag,1)
  assert.ok(r.nodes[1].matched)
  assert.equal(r.nodes[2].up,false)
  assert.equal(r.active,false)
})
test('试验工具限制项目名、控制参数和本机目标',()=>{
  assert.throws(()=>lab('other',27186,'a'.repeat(64)))
  assert.throws(()=>lab('xlx-mesh',27186,''))
  const item=lab('xlx-mesh-qa123',28186,'b'.repeat(64))
  assert.throws(()=>item.ops('kill','edge'))
})
