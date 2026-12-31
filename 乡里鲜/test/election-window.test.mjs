import test from 'node:test'
import assert from 'node:assert/strict'
import {rpc,quorumAvailable} from '../src/mesh-consensus.mjs'
import {admission} from '../src/mesh-feed.mjs'

test('选举窗口的只读 503 重新观察一次，带显式期限的读取和写入均不重放',async t=>{
  let calls=0
  const mock=t.mock.method(globalThis,'fetch',async()=>{
    if(++calls===1)return new Response(null,{status:503})
    return Response.json({revision:'132'})
  })
  assert.equal((await rpc('kv/range')).revision,'132')
  assert.equal(calls,2)
  mock.mock.mockImplementation(async()=>{calls++;return new Response(null,{status:503})})
  for(const op of ['kv/txn','lease/grant','kv/put','lease/revoke']){
    const old=calls
    await assert.rejects(rpc(op),/503/)
    assert.equal(calls,old+1)
  }
  await assert.rejects(rpc('kv/range',{},420),/503/)
  assert.equal(calls,7)
  await assert.rejects(rpc('maintenance/status'),/503/)
  assert.equal(calls,9)
})
test('排队授权只等待一次原始请求，不在丢失回包后新建第二份租约',async t=>{
  let calls=0
  t.mock.method(globalThis,'fetch',async url=>{
    assert.ok(url.endsWith('/lease/grant'));calls++
    throw new DOMException('no reply','TimeoutError')
  })
  await assert.rejects(admission(),/5200ms/)
  assert.equal(calls,1)
})
test('并发探测只读一次，选主期间拒绝放行，不延用历史成功',async t=>{
  let calls=0
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    assert.ok(url.endsWith('/kv/range'))
    assert.equal(JSON.parse(body).count_only,true)
    calls++
    if(calls===2)return new Response(null,{status:503})
    return Response.json({count:calls===3?'0':'1'})
  })
  assert.ok((await Promise.all(Array.from({length:24},()=>quorumAvailable()))).every(Boolean))
  assert.equal(calls,1)
  assert.ok(!await quorumAvailable())
  assert.ok(!await quorumAvailable())
  assert.ok(await quorumAvailable())
  assert.equal(calls,4)
})
