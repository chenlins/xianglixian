import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer,get} from 'node:http'
import {setTimeout as wait} from 'node:timers/promises'
import {createRegionPicker,regionSelector} from '../src/region-gateway.mjs'
import {createQueueClaims} from '../src/region-guard.mjs'

test('目标站仅回收未使用的凭据，重复取消、迟到和上传中取消均无效',()=>{
  let now=0
  const q=createQueueClaims(()=>71,()=>now)
  const first=q.reserve()
  assert.equal(q.cancel(''),false)
  assert.equal(q.cancel(first),true)
  assert.equal(q.cancel(first),false)
  assert.equal(q.begin(first),undefined)
  const lost=q.reserve()
  now+=3000
  assert.equal(q.cancel(lost),false)
  const current=q.reserve()
  assert.equal(q.cancel(lost),false)
  const finish=q.begin(current)
  assert.equal(q.cancel(current),false)
  assert.equal(q.room(),0)
  assert.equal(finish(),true)
  assert.equal(q.cancel(current),false)
  assert.equal(q.room(),1)
})

test('同一次探活中断一个请求，不影响其他等待者，不额外确认或占位',async()=>{
  let active=true,reads=0,claims=0
  const q=createQueueClaims(()=>71)
  const pick=createRegionPicker(async id=>{
    reads++
    active=false
    return {id,ready:true,room:1,reservations:true}
  },async id=>{claims++;return {id,ticket:q.reserve()}})
  const results=await Promise.all([pick('b',['a','c'],()=>active),pick('b',['a','c'])])
  assert.equal(results[0],undefined)
  assert.equal(results[1].z,'b')
  assert.equal(reads,1)
  assert.equal(claims,1)
  assert.ok(q.begin(results[1].ticket)())
})

async function fixture(t,pick,release){
  const closed=Promise.withResolvers(),done=Promise.withResolvers(),routes=[]
  const select=regionSelector({self:'a',peers:['b','c'],pick,release,onRoute:z=>routes.push(z)})
  const server=createServer((req,res)=>{
    res.once('close',closed.resolve)
    select(req,res).then(done.resolve,done.reject)
  })
  server.listen(0,'127.0.0.1')
  t.after(()=>{server.close();server.closeAllConnections()})
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port+'/choose'
  const request=()=>get(url,{agent:false}).on('error',()=>{})
  return {closed:closed.promise,done:done.promise,request,routes}
}

for(const fail of [false,true])test(fail?'预检取消若回收请求丢失，仍靠到期释放':'预检中断后确认响应才到达，立即归还最后一个空位且不计转交',{timeout:5000},async t=>{
  let now=0,attempts=0,ticket
  const q=createQueueClaims(()=>71,()=>now),sent=Promise.withResolvers(),ack=Promise.withResolvers(),released=[]
  const pick=createRegionPicker(async id=>({id,ready:id==='b',room:1,reservations:true}),async id=>{
    attempts++;ticket=q.reserve();sent.resolve()
    await ack.promise
    return {id,ticket}
  })
  const f=await fixture(t,pick,async(z,key)=>{
    released.push([z,key])
    if(fail)throw Error('取消响应丢失')
    q.cancel(key)
  })
  const client=f.request()
  await sent.promise
  assert.equal(q.room(),0)
  client.destroy()
  await f.closed
  ack.resolve()
  await f.done
  assert.equal(attempts,1)
  assert.deepEqual(released,[['b',ticket]])
  assert.deepEqual(f.routes,[])
  assert.equal(q.room(),fail?0:1)
  now+=3000
  assert.equal(q.room(),1)
})

test('预检已交付后正常断开，不得撤回已经交给代理的凭据',{timeout:5000},async t=>{
  let cancellations=0
  const q=createQueueClaims(()=>71)
  const f=await fixture(t,async()=>({z:'b',ticket:q.reserve()}),()=>cancellations++)
  const [res]=await once(f.request(),'response')
  res.resume()
  await f.closed
  assert.equal(res.statusCode,200)
  assert.equal(res.headers['x-xlx-selected'],'b')
  assert.deepEqual(f.routes,['b'])
  assert.equal(cancellations,0)
  assert.equal(q.room(),0)
  assert.ok(q.begin(res.headers['x-xlx-admission'])())
})

test('预检等待重选时断开，不再访问目标站',{timeout:5000},async t=>{
  const started=Promise.withResolvers()
  let calls=0
  const f=await fixture(t,async()=>{calls++;started.resolve()},()=>{})
  const client=f.request()
  await started.promise
  await wait(5)
  client.destroy()
  await f.closed
  await f.done
  assert.equal(calls,1)
  assert.deepEqual(f.routes,[])
})
