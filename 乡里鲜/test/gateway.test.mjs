import assert from 'node:assert/strict'
import {test} from 'node:test'
import {gatewayClaim,gatewaySummary,snapshot} from '../src/mesh-consensus.mjs'
import {lab} from '../tools/mesh.mjs'

const g1={id:'g1',boot:'a'.repeat(36),ready:true,bound:true}
const g2={...g1,id:'g2',boot:'b'.repeat(36)}
const pack=o=>Buffer.from(JSON.stringify(o)).toString('base64')
const parse=o=>JSON.parse(Buffer.from(o,'base64').toString())
const item=(o,rev)=>({response_range:o?{kvs:[{mod_revision:rev,value:pack(o)}]}:{}})
const revision='9007199254740993'
const lease='9007199254740997'
function fake(t,{live,events,win=true}={}){
  let transaction,grants=0
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const req=JSON.parse(options.body)
    if(url.endsWith('/lease/grant')){
      grants++
      assert.equal(req.TTL,'5')
      return Response.json({TTL:'5',ID:lease})
    }
    assert.ok(url.endsWith('/kv/txn'))
    if(req.success[0].request_range)return Response.json({responses:[item(live,revision),item(events&&{events},'12')]})
    transaction=req
    return Response.json({succeeded:win})
  })
  return ()=>({transaction,grants})
}
test('首次接管同时比较租约与切换日志，失败者不能绑定地址',async t=>{
  const inspect=fake(t,{win:false})
  assert.equal((await gatewayClaim(g1)).own,false)
  const {transaction:r}=inspect()
  assert.deepEqual(r.compare.map(x=>x.version),['0','0'])
  assert.equal(r.success[0].request_put.lease,lease)
  assert.equal(r.success[2].request_put.lease,undefined)
  assert.equal(parse(r.success[2].request_put.value).events[0].epoch,1)
})
test('同名网关重启后的新进程不能沿用旧租约',async t=>{
  const inspect=fake(t,{live:{...g1,epoch:1}})
  for(const g of [g2,{...g1,boot:g2.boot},{...g1,ready:false}]){
    assert.equal((await gatewayClaim(g)).own,false)
    assert.equal(inspect().grants,0)
    assert.equal(inspect().transaction.success.length,1)
  }
})
test('当前持有者续期比较完整版本并保留入口任期，无重复记录',async t=>{
  const inspect=fake(t,{live:{...g1,epoch:9}})
  assert.deepEqual(await gatewayClaim(g1),{own:true,epoch:9})
  const {transaction:r}=inspect()
  assert.equal(r.compare[0].mod_revision,revision)
  assert.equal(r.success.length,2)
})
test('过期接管保留上一网关与最近一百次切换，租约不绑定历史',async t=>{
  const events=Array.from({length:100},(_,i)=>({epoch:100-i,to:'g1'}))
  const inspect=fake(t,{events})
  assert.deepEqual(await gatewayClaim(g2),{own:true,epoch:101})
  const {transaction:r}=inspect()
  assert.equal(r.compare[1].mod_revision,'12')
  const list=parse(r.success[2].request_put.value).events
  assert.equal(list.length,100)
  assert.equal(list[0].from,'g1')
  assert.equal(list[0].to,'g2')
})
test('有租约但尚未绑定、心跳过期或新进程均不能显示已接管',()=>{
  const data={'shop/gate/live':{...g1,epoch:2},'shop/gate/g1':{...g1,at:11000},'shop/gate/g2':{...g2,at:11000}}
  assert.equal(gatewaySummary(data,11500,'vip').active,'g1')
  assert.equal(gatewaySummary(data,18000,'vip').active,'')
  for(const patch of [{bound:false},{ready:false},{boot:g2.boot}]){
    const r=gatewaySummary({...data,'shop/gate/g1':{...data['shop/gate/g1'],...patch}},11500,'vip')
    assert.equal(r.active,'')
    assert.ok(!JSON.stringify(r).includes(g1.boot))
  }
})
test('同步读到并发新版本时按同一事务的数据恢复，不能回退到过期快照',async t=>{
  const now={seq:10,epoch:2}
  const response={succeeded:true,responses:[item(now,'72'),item('current-data','72')]}
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const req=JSON.parse(options.body)
    assert.deepEqual(req.success.map(v=>Buffer.from(v.request_range.key,'base64').toString()),['shop/head','snapshot/current'])
    return Response.json(response)
  })
  const r=await snapshot({seq:9,epoch:2,rev:'70'})
  assert.equal(r.latest.rev,'72')
  assert.equal(r.latest.seq,10)
  assert.equal(JSON.parse(r.bytes.toString()),'current-data')
  await assert.rejects(snapshot({seq:11,epoch:2,rev:'76'}),/快照/)
})
test('无效网关标识与端口范围会在请求前被拒绝',async()=>{
  await assert.rejects(gatewayClaim({...g1,id:'edge'}),/网关标识/)
  await assert.rejects(gatewayClaim({...g1,boot:'a'}),/网关标识/)
  assert.throws(()=>lab('xlx-mesh',65529,'a'.repeat(64)))
})
