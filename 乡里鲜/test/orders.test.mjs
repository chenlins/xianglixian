import test from 'node:test'
import assert from 'node:assert/strict'
import {fresh,demo,change,total,stats,restoreBook,valid} from '../src/public/domain.js'
function enter(status='unpaid'){
  const db=fresh()
  change(db,{op:'save',k:'suppliers',p:{name:'A',chicken:9600,duck:7600}})
  change(db,{op:'save',k:'stores',p:{name:'B',rate:500,piece:0}})
  change(db,{op:'save',k:'orders',p:{date:'2027-01-02',customer:'客户甲',store:2,status,lines:[
    {kind:'chicken',supplier:1,cost:9600,price:13800,qty:2},{kind:'duck',supplier:1,cost:7600,price:10800,qty:1}]}})
  return db
}
const move=(db,to,ids=[3])=>change(db,{op:'move',ids,to})
const bill=db=>stats(db.orders,db.expenses)
test('未付款和取消不记销售、备货或成本',()=>{
  const db=enter()
  assert.equal(bill(db).pending,0)
  assert.equal(bill(db).purchase,0)
  move(db,'cancel')
  assert.equal(bill(db).profit,0)
  assert.throws(()=>move(db,'paid'))
})
test('混合商品及佣金的逐项核算',()=>{
  const db=enter('paid'),s=bill(db)
  assert.deepEqual([s.gross,s.purchase,s.fee,s.pending,s.chicken,s.duck],[38400,26800,1920,3,2,1])
  change(db,{op:'save',k:'expenses',p:{date:'2027-01-02',category:'运输冷藏',amount:3000}})
  assert.equal(bill(db).profit,6680)
})
test('收款、分货、提货及撤销不会重复算收入',()=>{
  const db=enter()
  move(db,'paid');assert.throws(()=>move(db,'paid'))
  move(db,'packed')
  assert.equal(bill(db).waiting,3)
  move(db,'done');assert.equal(bill(db).waiting,0)
  move(db,'packed');move(db,'paid');assert.equal(bill(db).gross,38400)
})
test('错误批量操作不部分分货',()=>{
  let db=enter('paid')
  assert.throws(()=>move(db,'packed',[3,4]))
  assert.throws(()=>move(db,'packed',[3,3]))
  assert.equal(bill(db).pending,3)
})
test('退差价不减只数，退款不超实收，全退追回采购款',()=>{
  let db=enter('paid')
  change(db,{op:'refund',id:3,amount:1000})
  assert.equal(bill(db).profit,8730)
  assert.equal(bill(db).pending,3)
  assert.throws(()=>change(db,{op:'refund',id:3,amount:37401}))
  change(db,{op:'refund',id:3,amount:37400})
  assert.equal(bill(db).net,0)
  assert.equal(bill(db).purchase,0)
  assert.equal(bill(db).quantity,0)
})
test('全退未追回进货款的真实损失',()=>{
  let db=enter('paid')
  change(db,{op:'refund',id:3,amount:38400,lost:true})
  assert.equal(bill(db).profit,-26800)
  assert.equal(bill(db).count,0)
  assert.throws(()=>change(db,{op:'refund',id:3,amount:1}))
})
test('供应商和门店更新不重算历史订单',()=>{
  let db=enter('paid')
  change(db,{op:'save',id:1,k:'suppliers',p:{...db.suppliers[0],chicken:500}})
  change(db,{op:'save',id:2,k:'stores',p:{...db.stores[0],rate:900}})
  assert.equal(bill(db).profit,9680)
  assert.throws(()=>change(db,{op:'delete',id:2,k:'stores'}))
  assert.throws(()=>change(db,{op:'delete',id:1,k:'suppliers'}))
})
test('收款后的订单不能修改成交总额',()=>{
  let db=enter('paid'),p=structuredClone(db.orders[0])
  p.lines[0].qty=3
  assert.throws(()=>change(db,{op:'save',k:'orders',id:3,p}))
  assert.equal(total(db.orders[0]).sum,38400)
})
test('备份还原、关联关系和金额校验',()=>{
  let db=demo('2027-01-02')
  assert.deepEqual(restoreBook(db),db)
  db.orders[0].store=999
  assert.throws(()=>restoreBook(db))
  assert.throws(()=>change(db,{op:'save',k:'expenses',p:{date:'2027-01-02',category:'运输冷藏',amount:-1}}))
})
test('每只提货费与门店佣金叠加，金额到分',()=>{
  let db=enter('paid')
  db.orders[0].piece=300
  db.orders[0].rate=333
  assert.equal(bill(db).fee,2179)
  assert.equal(valid('2027-02-29'),false)
  assert.equal(valid('2028-02-29'),true)
})
