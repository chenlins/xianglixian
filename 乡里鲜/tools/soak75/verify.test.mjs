import test from 'node:test'
import assert from 'node:assert/strict'
import {compare,lanes,schedule,stats} from './campaign.mjs'
import {definition,lab,production,read,home} from './lab.mjs'
import {join} from 'node:path'
const row={total:1000001,orders:[['ref',1,'same']]}
const known=new Map([['ref',1]])
test('三地核账拒绝缺单、重复标识、错误总量和同编号异内容',()=>{
  assert.equal(compare([row,row,row],known,1000000).size,1)
  for(const bad of [{total:1000002,orders:row.orders},{total:1000001,orders:[['ref',1,'changed']]},{total:1000000,orders:[]}]){
    assert.throws(()=>compare([row,bad,row],known,1000000))
  }
  for(const orders of [[['ref',1],['ref',2]],[['ref',1],['two',1]]]){
    const r={orders,total:1000002}
    assert.throws(()=>compare([r,r,r],known,1000000))
  }
  assert.throws(()=>compare([row,row,row],new Map([['ref',2]]),1000000))
})
test('冻结版三站使用独立卷和相同只读基线，未开启短时限或挂载源码补丁',()=>{
  const config=definition(false,false)
  assert.deepEqual(config,read(join(home,'compose-million.json')))
  for(const z of 'abc'){
    const n=config.services['xlx'+z]
    assert.ok(n.volumes.includes(z+'_data:/state'))
    assert.equal(n.environment.XLX_GUARD_DRILL,'0')
    assert.ok(n.volumes.some(v=>v.read_only&&v.source.endsWith('fee74.sqlite')))
    assert.equal(n.image,'xlx-region-node:7.5')
    assert.ok(n.ports.every(p=>p.startsWith('127.0.0.1:')))
    assert.ok(!JSON.stringify(n.volumes).includes('patch/'))
  }
  assert.throws(()=>definition(false,true))
  assert.throws(()=>definition(false,false,true))
  assert.throws(()=>lab('xlx-million73-final-a930dc16',false,false))
  assert.throws(()=>lab(production[1],true,true))
  assert.deepEqual(schedule.map(s=>s[0]),['freeze','lag','network'])
  assert.ok(schedule.every(([,s])=>s>0&&s<86400))
})
test('并发分档统计保留首次失败，不重复分配任务',async()=>{
  let n=0,peak=0
  const items=await lanes(240,24,async i=>{
    peak=Math.max(peak,++n)
    await new Promise(r=>setImmediate(r))
    n--;return {ms:i+1,ok:i>=4}
  })
  assert.equal(peak,24)
  assert.deepEqual(stats(items),{sent:240,ok:236,p50:120,p95:228,p99:238,max:240})
})
