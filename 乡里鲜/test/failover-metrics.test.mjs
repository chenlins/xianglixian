import {test} from 'node:test'
import assert from 'node:assert/strict'
import {failoverMetrics} from '../tools/failover-metrics.mjs'

test('诊断区分失联、旧版缺列、服务摘流和观测中断',()=>{
  const m=failoverMetrics()
  const row=(s,n)=>m.sample({at:new Date(1700000000000+s*1000).toISOString(),n:n&&[n]})
  row(0,['a',true,0,1])
  row(5,['a',true,0,2,0,'',true,0,null,false])
  row(10,['a',false,5,1])
  row(15,null)
  row(21,['a',true,0,0])
  row(26,['a',true,1,1])
  row(31,['a',true,0,0])
  row(36,['c',false,0,0])
  row(41,['c',true,0,0])
  const r=m.finish()
  assert.equal(r.gaps,1)
  assert.equal(r.windows.length,2)
  assert.equal(r.windows[0].observed,'采样中断')
  assert.equal(r.windows[0].withdrawnSamples,1)
  assert.equal(r.windows[0].offlineSamples,1)
  assert.equal(r.windows[0].seconds,5)
  assert.equal(r.windows[1].observed,'观测恢复')
})
test('接口失败按站点与状态分组，延迟和空响应单列，不输出原始请求',()=>{
  const m=failoverMetrics()
  const e={zone:'a',op:'submit',bytes:0,nonce:'secret_order'}
  for(const status of ['502',503,504,409])m.error({...e,ms:30042},status)
  m.error({...e,bytes:35,ms:13000},503)
  const {http}=m.finish()
  assert.equal(http.length,3)
  assert.equal(http[1].count,2)
  assert.equal(http[1].empty,1)
  assert.equal(http[1].over12s,2)
  assert.equal(http[1].over29s,1)
  assert.ok(!JSON.stringify(http).includes('secret_order'))
})
