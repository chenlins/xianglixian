import test from 'node:test'
import assert from 'node:assert/strict'
import {createRegionPicker} from '../src/region-gateway.mjs'
import {createQueueClaims} from '../src/region-guard.mjs'
const sites=[...'abc']
test('三网关争抢最后两个空位，共享节点只签发两张不同凭据',async()=>{
  const q=createQueueClaims(()=>70)
  const observe=async id=>({id,ready:id==='b',reservations:true,room:2})
  const reserve=async id=>({id,ticket:q.reserve()})
  const picks=sites.map(()=>createRegionPicker(observe,reserve))
  const orders=await Promise.all(Array.from({length:24},(_,i)=>{
    const z=sites[i%3]
    return picks[i%3](z,sites.filter(k=>k!==z)).catch(()=>null)
  }))
  const tickets=orders.filter(Boolean)
  assert.equal(tickets.length,2)
  assert.equal(new Set(tickets.map(t=>t.ticket)).size,2)
  assert.equal(q.room(),0)
  for(const {ticket} of tickets)assert.equal(q.begin(ticket)(),true)
  assert.equal(q.room(),2)
})
test('到达、放弃、超期和重启仅释放自己的名额，凭据不可复用',()=>{
  let now=10,pending=71
  const q=createQueueClaims(()=>pending,()=>now)
  const lost=q.reserve()
  assert.ok(lost)
  assert.equal(q.reserve(),undefined)
  now+=3001
  assert.equal(q.begin(lost),undefined)
  const a=q.reserve(),release=q.begin(a)
  assert.equal(q.room(),0)
  assert.equal(q.begin(a),undefined)
  assert.equal(createQueueClaims(()=>pending).begin(a),undefined)
  assert.equal(release(),true)
  assert.equal(release(),false)
  assert.equal(q.begin(a),undefined)
  const late=q.begin(q.reserve())
  now+=30001
  assert.equal(q.room(),1)
  const current=q.reserve()
  assert.equal(late(),false)
  assert.equal(q.room(),0)
  assert.ok(q.begin(current)())
  pending++
  assert.equal(q.reserve(),undefined)
})
test('本地确认超时、第一候选名额被拿走，转向下一个站，只确认可用的站点',async()=>{
 const calls=[],queues=sites.map(()=>createQueueClaims(()=>71))
 const pick=createRegionPicker(async id=>({id,room:1,ready:true,reservations:true}),async id=>{
    calls.push(id)
    const ticket=queues[sites.indexOf(id)].reserve()
    if(id==='b')throw Error('确认响应丢失')
    if(id==='a')return
    return {id,ticket}
 })
 const r=await pick('b',['a','c'])
 assert.equal(r.z,'c')
 assert.deepEqual(calls,['b','a','c'])
 assert.ok(queues[2].begin(r.ticket)())
})
test('选中本地站时不占用其他站点，不接受错误节点凭据',async()=>{
 const calls=[],q=createQueueClaims(()=>70)
 const pick=createRegionPicker(async id=>({id,room:1,ready:true,reservations:true}),async id=>{
   calls.push(id)
   return {id:'b',ticket:q.reserve()}
 })
 const r=await pick('b',['a','c'])
 assert.deepEqual(calls,['b'])
 assert.equal(r.z,'b')
 assert.ok(q.begin(r.ticket)())
 const fail=createRegionPicker(async id=>({id,room:1,ready:true,reservations:true}),async id=>({id:'other',ticket:'malformed'}))
 assert.equal(await fail('b',['a','c']),undefined)
})
test('滚动更新期间保留旧服务的健康选择，不向旧站申请未支持的确认操作',async()=>{
 let calls=0
 const pick=createRegionPicker(async id=>({id,ready:true,room:3}),async()=>{calls++})
 assert.deepEqual(await pick('b',['a','c']),{z:'b'})
 assert.equal(calls,0)
})
