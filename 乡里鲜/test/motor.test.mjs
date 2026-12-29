import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {amap} from '../src/amap.mjs'
import {demo,change,restoreBook,dateStr,shift,total} from '../src/public/domain.js'
import {baseRules,candidates,planRoute,graph,ranked,etaFor,roadSync} from '../src/public/routing.js'
import {portal} from '../src/portal.mjs'
import {docsFor,tripTotal,shares} from '../src/public/delivery.js'
import {buildLedger,summarize} from '../src/public/profit.js'
import {localStock} from '../src/public/network.js'
const day=dateStr(),start=day+'T08:00'
const point=(id,i)=>({id,lng:105.38+i*.01,lat:28.8+i*.02})
const points=[-1,-2,1,2,3,4].map(point)
const edge=(a,b,meters,seconds=600,toll=0)=>({a,b,meters,seconds,toll,source:'manual'})
const settings=(db,r={},ps=points)=>change(db,{op:'routing',action:'settings',p:{points:ps,rules:{...baseRules,...r}}})
function setup(){
  const db=demo()
  change(db,{op:'network',action:'warehouses',p:{name:'分仓'}})
  settings(db)
  const act=a=>change(db,a,true)
  const add=(...args)=>act({op:'routing',action:'road',p:edge(...args)})
  const submit=(store=1,egg=false)=>portal(db,'customer','demo',{op:'submit',token:randomUUID(),nonce:randomUUID(),store,date:day,
    name:'联调',phone:'18100001111',sum:egg?1680:13800,items:[egg?{kind:'egg',size:10,label:'盒',price:1680,count:1}:{kind:'chicken',size:0,label:'只',price:13800,count:1}]},null,1,true).data.submitted
  return {db,act,add,submit}
}
import {charges,motorInternal,spread,completion} from '../src/public/motor.js'
import {cashSummary,fundState,openItems} from '../src/public/funds.js'
function scenario(mode,rate=3600,kind='own'){
  const {db,act,submit}=setup()
  const op=(action,p,id)=>act({op:'motor',action,p,id})
  const v={name:'川E 88888',kind,active:true,provider:'承运公司'}
  const d={name:'李师傅',mode,rate,active:true}
  op('vehicle',v);op('driver',d)
  const driver=db.motor.drivers[0].id,vehicle=db.motor.vehicles[0].id
  const run=(count=2)=>{
    const ids=Array.from({length:count},()=>submit())
    act({op:'move',ids,to:'paid'})
    const docs=docsFor(db).filter(q=>ids.includes(q.live[0]?.id))
    act({op:'trip',action:'plan',p:{start,end:day+'T12:00',method:'orders',vehicle:v.name,driver:d.name,back:false,docs:docs.map(x=>x.key),stops:[1],costs:{fuel:9200,labor:4100,toll:210,other:180}}})
    const id=db.trips[0].id
    act({op:'trip',action:'depart',id})
    return id
  }
  function finish(id,meters=13756,review=false){
    act({op:'motor',action:'complete',[motorInternal]:[{id,meters,review}]})
    for(const x of db.trips.find(q=>q.id===id).load)db.orders.find(o=>o.id===x.id).arrived=day+'T11:15'
  }
  const cost=id=>db.trips.find(q=>q.id===id).costs
  const pay=(amount,ref,keys=charges(db).filter(x=>x.due).map(x=>x.key))=>op('pay',{driver,date:day,amount,ref,keys})
  const fee=(trips,amount,ref,kind='加油',split='equal')=>op('outlay',{date:day,vehicle,amount,ref,kind,ml:0,odometer:0,trips,split})
  const outgo=()=>cashSummary(fundState(db.funds),day,day).outgo
  return {db,op,act,d,driver,vehicle,run,finish,cost,pay,fee,outgo}
}
test('按趟与按单单价发车时冻结，临时改价只影响下一车，司机收款不重复入成本',()=>{
  const s=scenario('trip')
  const id=s.run()
  assert.deepEqual(s.cost(id),{fuel:0,labor:3600,toll:210,other:180})
  assert.equal(s.outgo(),390)
  assert.throws(()=>s.pay(100,'01'))
  s.finish(id)
  s.op('driver',{...s.d,mode:'order',rate:150},s.driver)
  const next=s.run(3);s.finish(next)
  assert.equal(s.cost(next).labor,450)
  assert.equal(s.cost(id).labor,3600)
  assert.equal(openItems(s.db,total).payable.filter(x=>x.page==='motor').reduce((a,b)=>a+b.amount,0),4050)
  const before=structuredClone(s.db.expenses)
  s.pay(3700,'01')
  assert.equal(s.db.motor.bills[0].lines.length,2)
  assert.equal(charges(s.db).reduce((a,x)=>a+x.due,0),350)
  assert.throws(()=>s.pay(350,'01'),/已登记/)
  assert.throws(()=>s.pay(351,'02'),/超过/)
  s.pay(350,'02')
  assert.deepEqual(before,s.db.expenses)
  assert.equal(s.outgo(),4830)
  assert.throws(()=>s.pay(1,'03'))
})
test('里程精确到米，GPS 中断不可付款，人工核定后同步到账本和费用分摊',()=>{
  const s=scenario('km',235),id=s.run()
  assert.equal(s.cost(id).labor,0)
  assert.throws(()=>s.act({op:'motor',action:'complete',meters:234}))
  assert.equal(completion(s.db,()=>({finished:true,distance:12340,gaps:1}))[0].review,true)
  s.finish(id,12340,true)
  assert.throws(()=>s.pay(5,'未核'))
  s.op('distance',{meters:13560,note:'里程表核对'},id)
  const amount=Math.round(13.56*235)
  assert.equal(s.cost(id).labor,amount)
  assert.equal(s.outgo(),390)
  s.pay(amount,'里程费用')
  assert.throws(()=>s.op('distance',{meters:12000,note:'重复'},id),/不可/)
  assert.equal(s.outgo(),390+amount)
})
test('固定月薪无任务也能计提，发车后在当月均摊，尾差按分处理',()=>{
  const s=scenario('salary',500001)
  s.op('salary',{month:day.slice(0,7)},s.driver)
  const x=s.db.motor.months[0]
  assert.ok(x.expense)
  assert.equal(s.outgo(),0)
  assert.throws(()=>s.act({op:'delete',k:'expenses',id:x.expense}))
  assert.throws(()=>s.op('salary',{month:day.slice(0,7)},s.driver))
  s.pay(500001,'月薪01')
  const a=s.run();s.finish(a)
  const b=s.run();s.finish(b)
  assert.ok(!s.db.expenses.some(e=>e.id===x.expense))
  assert.equal(s.cost(a).labor,250001)
  assert.equal(s.cost(b).labor,250000)
  assert.equal(charges(s.db).length,1)
  assert.equal(charges(s.db)[0].due,0)
  assert.equal(s.outgo(),500001+780)
})
test('车辆多趟凭证按里程或均摊，非关联保险单独计费，费用不可手工覆盖',()=>{
  const s=scenario('trip'),a=s.run()
  s.finish(a,10000)
  const b=s.run();s.finish(b,20000)
  s.fee([a,b],12000,'油票','加油','km')
  s.fee([a,b],1101,'保养单','保养')
  s.fee([],18000,'保险单','保险')
  assert.equal(s.cost(a).fuel,4000);assert.equal(s.cost(b).fuel,8000)
  assert.equal(s.cost(a).other,731);assert.equal(s.cost(b).other,730)
  assert.equal(s.outgo(),780+12000+1101+18000)
  assert.throws(()=>s.fee([a,b],12000,'油票'))
  assert.throws(()=>s.fee([a,a],1200,'重复车次'))
  assert.throws(()=>s.op('distance',{meters:15000,note:'修订'},a))
  for(const k of ['labor','fuel','other'])assert.throws(()=>s.act({op:'trip',action:'cost',id:a,reason:'手工更正',costs:{...s.cost(a),[k]:0}}))
  assert.throws(()=>s.act({op:'delete',k:'expenses',id:s.db.motor.outlays[2].expense}))
  assert.deepEqual(spread(2,[1,2,3]).map(x=>x.amount),[1,1,0])
})
test('月薪自动按月生成，空载、重复档案、停用司机和无凭证拒绝',()=>{
  const s=scenario('salary',480000)
  assert.throws(()=>s.op('driver',{...s.d,name:' 李 师 傅 '}))
  assert.throws(()=>s.op('vehicle',{name:'新车',active:true,kind:'hire'}))
  const id=s.run()
  assert.equal(s.db.motor.months.length,1)
  assert.equal(s.cost(id).labor,480000)
  assert.throws(()=>s.pay(4000,''))
  s.finish(id)
  s.op('driver',{...s.d,active:false},s.driver)
  assert.throws(()=>s.run(),/停用/)
})
test('车辆独立凭证备份、司机计提和资金核对可恢复，篡改金额拒绝',()=>{
  const s=scenario('salary',500000)
  s.fee([],42000,'维修01','维修')
  s.op('salary',{month:day.slice(0,7)},s.driver)
  s.pay(56000,'月薪预结')
  assert.deepEqual(restoreBook(s.db).motor,s.db.motor)
  for(const k of ['months','bills','outlays']){
    const bad=structuredClone(s.db)
    bad.motor[k][0].amount+=1
    assert.throws(()=>restoreBook(bad))
  }
})

test('多人批次生成独立回执，任一凭证冲突整批回滚，实付合计准确且工资成本不变',()=>{
  const s=scenario('salary',420000)
  s.op('salary',{month:day.slice(0,7)},s.driver)
  s.op('driver',{name:'张师傅',mode:'salary',rate:365000,active:true})
  const second=s.db.motor.drivers[1].id
  s.op('salary',{month:day.slice(0,7)},second)
  s.fee([],1200,'银行批次01-'+second,'保养')
  const keys=charges(s.db).map(x=>x.key)
  const p={date:day,keys,amount:785000,ref:'银行批次01'}
  const before=structuredClone(s.db)
  assert.throws(()=>s.op('batch',p),/已登记/)
  assert.deepEqual(s.db,before)
  assert.throws(()=>s.op('batch',{...p,amount:1}))
  s.op('batch',{...p,ref:'银行批次02'})
  assert.equal(s.db.motor.bills.length,2)
  assert.equal(s.outgo(),786200)
  assert.equal(charges(s.db).reduce((v,x)=>v+x.due,0),0)
  assert.deepEqual(s.db.expenses,before.expenses)
  assert.deepEqual(restoreBook(s.db).motor,s.db.motor)
  assert.throws(()=>s.op('batch',{...p,ref:'银行批次02'}))
})
