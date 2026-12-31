import test from 'node:test'
import assert from 'node:assert/strict'
import {Feed,orderTurn} from '../src/mesh-feed.mjs'

import {hasQueueSpace} from '../src/region-guard.mjs'
test('转发前与实际入队共用同一个容量上限，保留内部核对空间',()=>{
  for(const n of [0,1,71])assert.equal(hasQueueSpace(n),true)
  for(const n of [72,73,79,80])assert.equal(hasQueueSpace(n),false)
})

function queue(t,{prior=false,uncertain=false}={}){
  const calls=[],entries=new Map()
  let seq=0
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    const cmd=JSON.parse(body),op=url.split('/').at(-1)
    calls.push(op)
    switch(op){
      case 'grant':return Response.json({ID:String(++seq)})
      case 'put':entries.set(cmd.lease,cmd.key);return Response.json({})
      case 'range':{
        const keys=[...entries.values()]
        if(prior&&seq===1)keys.unshift('another')
        return Response.json({kvs:keys.map(key=>({key}))})
      }
      case 'revoke':
        assert.ok(entries.delete(cmd.ID),'凭据只释放一次')
        return uncertain?new Response(null,{status:503}):Response.json({})
      default:throw Error(op)
    }
  })
  return {calls,entries}
}
const ready=()=>true
for(const prior of [false,true])test((prior?'等待别站时':'已到队首时')+'开始复制，先放行其他站点，再重新取最新版本',async t=>{
  const {calls,entries}=queue(t,{prior}),cold={}
  const started=Promise.withResolvers(),done=Promise.withResolvers()
  let reads=0
  const pending=orderTurn(cold,async()=>{
    if(++reads===1){
      cold.copying=done.promise.then(()=>{cold.copying=null})
      started.resolve()
    }
    return {seq:reads}
  },ready)
  await started.promise
  await new Promise(next=>setImmediate(next))
  assert.equal(entries.size,0)
  assert.equal(calls.filter(x=>x==='grant').length,1)
  const peer=await orderTurn({},async()=>({seq:1}),ready)
  assert.equal(entries.size,1)
  await peer.release()
  done.resolve()
  const local=await pending
  assert.equal(local.base.seq,2)
  assert.equal(entries.size,1)
  await local.release()
  assert.equal(entries.size,0)
  assert.equal(calls.filter(x=>x==='revoke').length,3)
})
test('跨版本追平先释放凭据再等待复制，校验异常不重试',async t=>{
  const {calls,entries}=queue(t)
  const feed=new Feed('unused','unused','a')
  feed.seq=1;feed.replica={digest:'d1'};feed.cold={}
  await assert.rejects(orderTurn(feed.cold,async yieldTurn=>{
    feed.cold.copying={then(resolve,reject){
      assert.equal(entries.size,0)
      reject(Error('复制失败'))
    }}
    await feed.pull({seq:2,hash:'d2',feed:{digest:'d2'}},undefined,yieldTurn)
  },ready),/复制失败/)
  assert.deepEqual(calls,['grant','put','range','revoke'])
})
test('释放凭据失败不再次排队，节点摘流时不申请第一张票',async t=>{
  const {calls}=queue(t,{uncertain:true})
  await assert.rejects(orderTurn({},async()=>{},()=>false),/本机正在追平/)
  assert.deepEqual(calls,[])
  await assert.rejects(orderTurn({},async yieldTurn=>{await yieldTurn()},ready),/释放未确认/)
  assert.deepEqual(calls,['grant','put','range','revoke'])
})
test('连续复制最多重新排队一次，无限让位不能触发业务执行',async t=>{
  const {calls,entries}=queue(t)
  await assert.rejects(orderTurn({},async yieldTurn=>{await yieldTurn()},ready),/未执行下单/)
  assert.equal(calls.filter(x=>x==='grant').length,2)
  assert.equal(entries.size,0)
})
test('正常首发只读取一次队首，重复清理不重复撤销',async t=>{
  const {calls}=queue(t)
  let snapshots=0
  const result=await orderTurn({},async()=>++snapshots,ready)
  assert.equal(result.base,1)
  assert.equal(snapshots,1)
  await Promise.all([result.release(),result.release()])
  assert.deepEqual(calls,['grant','put','range','revoke'])
})
