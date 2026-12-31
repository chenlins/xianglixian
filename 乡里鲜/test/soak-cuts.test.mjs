import test from 'node:test'
import assert from 'node:assert/strict'
import {overlap} from '../tools/soak-cuts.mjs'
test('请求需与快照切换时间相交，慢请求可覆盖整个窗口',()=>{
  const t=Date.now(),hit=(end,ms)=>overlap([{start:t+100,end:t+200,cut:24},{start:t+500,end:t+600,cut:48}],{at:new Date(t+end).toISOString(),ms})?.cut
  assert.equal(hit(90,10),undefined)
  assert.equal(hit(400,100),undefined)
  assert.equal(hit(250,200),24)
  assert.equal(hit(601,5),48)
  assert.equal(hit(601,0),undefined)
  assert.equal(overlap([],{at:new Date().toISOString(),ms:123}),null)
})
