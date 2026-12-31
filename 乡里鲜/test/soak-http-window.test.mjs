import test from 'node:test'
import assert from 'node:assert/strict'
import {correlate} from '../tools/soak-http-window.mjs'
const row=(time,up=true,lag=0,cut=1,serve)=>({time,n:[['b',up,lag,1,null,null,lag===0,null,null,serve],['a',false,5,72]],cut})
const request={zone:'b',at:new Date(14000).toISOString(),ms:5100}
test('只取请求来源站并保留相交窗口，兼容缺少摘流字段的旧批次',()=>{
  assert.deepEqual(correlate([row(5000,false),row(10000,true,2,2),row(15000,true,0,2),row(20000,true,10,3,false)],request),
    {offline:true,lagging:true,drained:false,cut:true,maxLag:2,peak:1})
})
test('区分完整采样、摘流、缺站、超长间隔和记录末尾',()=>{
  const rows=[row(5000),row(15000,true,0,1,false)]
  assert.equal(correlate(rows,request).drained,true)
  for(const r of [rows.slice(0,1),rows.slice(1),[row(1000),row(20000)]])assert.equal(correlate(r,request),null)
  assert.equal(correlate(rows,{...request,zone:'c'}),null)
})
test('精确落在边界的请求不算入前后无关的异常样本',()=>{
  const rows=[row(5000,false),row(10000),row(15000,false,8,3)]
  assert.deepEqual(correlate(rows,{zone:'b',at:new Date(10000).toISOString(),ms:0}),
    {offline:false,lagging:false,drained:false,cut:false,maxLag:0,peak:1})
})
