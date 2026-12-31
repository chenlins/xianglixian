import test from 'node:test'
import assert from 'node:assert/strict'
import {createRegionPicker} from '../src/region-gateway.mjs'
import {queueRoom} from '../src/region-guard.mjs'
const peers=['a','c']
const route=(pick,n)=>Promise.all(Array.from({length:n},()=>pick('b',peers).catch(()=>null)))
const counts=a=>a.reduce((m,k)=>{m[k]=(m[k]||0)+1;return m},{})
test('24 个并发预检只消费本批实际余量，各站各检查一次',async()=>{
 const room={a:12,b:queueRoom(71),c:16},calls=[]
 const pick=createRegionPicker(async id=>{
   calls.push(id)
   await new Promise(next=>setImmediate(next))
   return {id,ready:true,room:room[id]}
 })
 assert.deepEqual(counts(await route(pick,24)),{a:12,b:1,c:11})
 assert.deepEqual(calls.sort(),['a','b','c'])
 room.b=queueRoom(0)
 assert.deepEqual(counts(await route(pick,24)),{b:24})
 assert.equal(calls.length,4)
})
test('并发大于可用余量时等待下次探测，不重复指定已满站点',async()=>{
 const room={a:1,b:0,c:2}
 const pick=createRegionPicker(async id=>({id,room:room[id],ready:true}))
 const result=await route(pick,12)
 assert.deepEqual(counts(result.filter(Boolean)),{a:1,c:2})
 assert.equal(result.filter(x=>!x).length,9)
 assert.equal(queueRoom(72),0)
 assert.equal(queueRoom(78),0)
})
test('任一站断开，拒绝过期和错误探测，不缓存上一次成功',async()=>{
 let mode=0
 const pick=createRegionPicker(async id=>{
   if(id==='a')throw Error('网络断开')
   if(id==='b')return mode?{id,ready:false,room:7}:{id,ready:true,room:7}
   return {id:mode===2?'a':id,ready:true,room:1}
 })
 assert.equal(await pick('b',peers),'b')
 mode=1
 assert.equal(await pick('b',peers),'c')
 mode=2
 await assert.rejects(pick('b',peers))
})
test('兼容未提供余量的旧版节点，异常余量不会放行',async()=>{
 const pick=createRegionPicker(async id=>id==='a'?{id,ready:true}:{id,ready:true,room:id==='b'?NaN:-1})
 assert.deepEqual(counts(await route(pick,5)),{a:5})
})
