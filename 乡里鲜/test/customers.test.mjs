import test from 'node:test'
import assert from 'node:assert/strict'
import {fresh,change,demo,restoreBook,stats,upgradeCustomers,shift,dateStr} from '../src/public/domain.js'
import {profiles,summary,findCustomers,byCommunity} from '../src/public/customers.js'

const save=(db,k,p,id)=>change(db,{op:'save',k,p,id})
const day='2026-10-31'
function ledger(){
  const b=fresh()
  save(b,'stores',{name:'甲店',rate:500,piece:0})
  save(b,'stores',{name:'乙店',rate:0,piece:200})
  save(b,'suppliers',{name:'供应商',chicken:9600,duck:7600})
  return b
}
const item=(kind='chicken',qty=1)=>({kind,qty,supplier:3,price:kind==='chicken'?13800:10800,cost:7000})
function buy(db,p={}){
  save(db,'orders',{date:day,store:1,customer:'陈姨',community:'茜草花园',status:'paid',lines:[item()],...p})
  return db.orders[0]
}
test('空手机号同名客户分开，跨门店使用同一个档案',()=>{
  const db=ledger(),one=buy(db),two=buy(db)
  assert.notEqual(one.customerId,two.customerId)
  const three=buy(db,{store:2,customerId:one.customerId,date:shift(day,-9)})
  assert.equal(three.customerId,one.customerId)
  assert.deepEqual(profiles(db,day).map(c=>c.count),[1,2])
})
test('手机号格式规范化，称呼或小区冲突时要求核对',()=>{
  const db=ledger()
  const a=buy(db,{phone:'+86 136-0000-0000'}),b=buy(db,{phone:'13600000000'})
  assert.equal(a.customerId,b.customerId)
  assert.throws(()=>buy(db,{phone:'13600000000',customer:'不同客户'}))
  assert.throws(()=>buy(db,{phone:'13600000000',community:'别的小区'}))
  assert.equal(db.orders.length,2)
})
test('同笔混合商品多行只算一单，同日补单不抬高复购率',()=>{
  const db=ledger()
  const {customerId}=buy(db,{lines:[item(),item('chicken',2),item('duck',2)]})
  buy(db,{customerId,lines:[item('duck')]})
  let [c]=profiles(db,day)
  assert.deepEqual([c.count,c.days,c.net,c.chicken,c.chickenTimes,c.duck,c.duckTimes,c.repeat],[2,1,73800,3,1,3,2,false])
  buy(db,{customerId,date:shift(day,-20)})
  ;[c]=profiles(db,day)
  assert.deepEqual([c.days,c.last,c.gap,c.interval,c.average,c.repeat],[2,day,0,20,29200,true])
})
test('不算未付、取消、全退及未来交付，部分退款只扣差价',()=>{
  const db=ledger()
  const {customerId,id}=buy(db,{date:shift(day,-33)})
  buy(db,{customerId,status:'unpaid'})
  const cancel=buy(db,{customerId,status:'unpaid'})
  change(db,{op:'move',ids:[cancel.id],to:'cancel'})
  change(db,{op:'refund',id:buy(db,{customerId}).id,amount:13800,lost:true})
  change(db,{op:'refund',id,amount:1200})
  const [c]=profiles(db,day)
  assert.deepEqual([c.count,c.net,c.gap,c.last,c.chicken],[1,12600,33,shift(day,-33),1])
  assert.equal(findCustomers([c],{group:'inactive30'}).length,1)
  buy(db,{customerId,date:shift(day,1)})
  const [future]=profiles(db,day)
  assert.deepEqual([future.count,future.net,future.booked],[1,12600,1])
  assert.equal(findCustomers([future],{group:'inactive30'}).length,0)
})
test('按小区汇总复购分母只计购买客户，空小区可单独筛选',()=>{
  const db=ledger()
  const {customerId}=buy(db)
  buy(db,{customerId,date:shift(day,-2)})
  buy(db,{community:''})
  save(db,'customers',{name:'潜在客户',community:'茜草花园'})
  const rows=profiles(db,day),s=summary(rows)
  assert.deepEqual([s.people,s.buyers,s.rate,s.net],[3,2,'50.0%',41400])
  assert.equal(byCommunity(rows)[0].rate,'100.0%')
  assert.equal(findCustomers(rows,{community:''}).length,1)
})
test('回访到期、不打扰及备份恢复',()=>{
  const db=ledger(),id=buy(db).customerId,today=dateStr()
  change(db,{op:'visit',id,p:{text:'希望下周买鸭',date:today,next:today}})
  assert.equal(profiles(db)[0].due,true)
  assert.deepEqual(restoreBook(db),db)
  save(db,'customers',{...db.customers[0],quiet:true,name:'陈姐'},id)
  assert.equal(db.orders[0].customer,'陈姨')
  assert.equal(profiles(db)[0].due,false)
  assert.throws(()=>change(db,{op:'visit',id,p:{text:'回访',date:today}}))
  assert.throws(()=>change(db,{op:'delete',k:'customers',id}))
})
test('旧账本迁移幂等，无完整手机不推断身份，订单金额不变',()=>{
  const db=ledger();buy(db);buy(db)
  delete db.customers
  for(const o of db.orders)delete o.customerId
  const old=stats(db.orders),restored=restoreBook(db)
  upgradeCustomers(restored)
  assert.equal(restored.customers.length,2)
  assert.deepEqual(stats(restored.orders),old)
  const bad=structuredClone(restored);bad.orders[0].customerId=9999
  assert.throws(()=>restoreBook(bad))
})
test('合并、纠正归属不改订单快照和全店营业额',()=>{
  const db=ledger(),a=buy(db),b=buy(db,{customer:'陈姐'}),c=buy(db,{customer:'王姐'})
  const before=stats(db.orders)
  change(db,{op:'merge',id:a.customerId,target:b.customerId})
  assert.equal(db.customers.length,2)
  assert.equal(a.customer,'陈姨')
  change(db,{op:'relink',id:a.id,customerId:c.customerId})
  assert.equal(a.customerId,c.customerId)
  assert.deepEqual(stats(db.orders),before)
})
test('示例账本总额可对账，完整导出及恢复',()=>{
  const db=demo(day),rows=profiles(db,day)
  assert.deepEqual(restoreBook(db),db)
  assert.equal(summary(rows).net,stats(db.orders).net)
  assert.equal(summary(rows).count,stats(db.orders).count)
  assert.ok(rows.some(x=>x.repeat)&&rows.some(x=>!x.repeat))
})
