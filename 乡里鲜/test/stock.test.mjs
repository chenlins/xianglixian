import test from 'node:test'
import assert from 'node:assert/strict'
import {fresh,change,dateStr,shift,total,stats,restoreBook,demo} from '../src/public/domain.js'
import {quote,product,stockValues,balanceRows,lossExpenses,productSales} from '../src/public/stock.js'
import {profiles} from '../src/public/customers.js'
const today=dateStr()
function setup(){
  const b=fresh()
  change(b,{op:'save',k:'suppliers',p:{name:'甲',quotes:{egg:110}}})
  change(b,{op:'save',k:'suppliers',p:{name:'乙',quotes:{egg:125}}})
  change(b,{op:'save',k:'stores',p:{name:'一店',rate:500,piece:300}})
  return b
}
function intake(db,p={}){
  change(db,{op:'receive',p:{kind:'egg',supplier:1,cost:110,qty:30,date:today,...p}})
  return db.lots[0]
}
const line=(l,qty=1,price=180)=>({lot:l.id,kind:l.kind,batch:l.batch,supplier:l.supplier,cost:l.cost,qty,price})
function sale(db,lines,status='paid',date=today){
  change(db,{op:'save',k:'orders',p:{store:3,date,customer:'客户',status,lines}})
  return db.orders[0]
}
const balance=(db,l)=>balanceRows(db).find(r=>r.id===l.id).qty
const move=(db,o,to)=>change(db,{op:'move',ids:[o.id],to})
test('供应商专属报价和默认价，入库可同步报价',()=>{
  const b=setup(),egg=product(b,'egg')
  assert.deepEqual([quote(egg,b.suppliers[0]),quote(egg,b.suppliers[1]),quote(egg)],[125,110,120])
  intake(b,{cost:105,updateQuote:true})
  assert.equal(quote(egg,b.suppliers[1]),105)
  assert.equal(lossExpenses(b).length,0)
  assert.equal(stockValues(b).find(p=>p.id==='egg').value,3150)
})
test('未收款不扣库，收款扣一次，分货提货不重复扣',()=>{
  const b=setup(),l=intake(b)
  const o=sale(b,[line(l,10)],'unpaid')
  assert.equal(balance(b,l),30)
  for(const s of ['paid','packed','done','packed','paid']){
    move(b,o,s)
    assert.equal(balance(b,l),20)
  }
  assert.equal(total(o).fee,90)
  assert.equal(stockValues(b).find(p=>p.id==='egg').low,true)
})
test('两笔待收款竞争同一批次，只能在库存足够时收款',()=>{
  const b=setup(),l=intake(b),a=sale(b,[line(l,21)],'unpaid'),c=sale(b,[line(l,15)],'unpaid')
  move(b,a,'paid')
  const saved=structuredClone(b)
  assert.throws(()=>move(b,c,'paid'),/库存不足/)
  assert.deepEqual(b,saved)
})
test('整单跨批次或重复行超卖时不留订单、客户或流水',()=>{
  const b=setup(),l=intake(b),r=intake(b,{supplier:2,qty:10,cost:130})
  const before=structuredClone(b)
  assert.throws(()=>sale(b,[line(l,18),line(l,13)]),/库存不足/)
  assert.throws(()=>sale(b,[line(l,5),line(r,11)]),/库存不足/)
  assert.throws(()=>sale(b,[{...line(r),cost:0}]),/批次/)
  assert.deepEqual(b,before)
})
test('已收款改批次只记差额，退款原批次回库',()=>{
  const b=setup(),l=intake(b),r=intake(b,{supplier:2,qty:10,cost:130})
  const o=sale(b,[line(l,5)])
  change(b,{op:'save',k:'orders',id:o.id,p:{...o,lines:[line(r,5)]}})
  assert.deepEqual([balance(b,l),balance(b,r),total(o).purchase],[30,5,650])
  change(b,{op:'refund',id:o.id,amount:100})
  assert.equal(balance(b,r),5)
  change(b,{op:'refund',id:o.id,amount:800})
  assert.equal(balance(b,r),10)
  assert.deepEqual(restoreBook(b),b)
})
test('全退但有损耗保留进货成本，不回库',()=>{
  const b=setup(),l=intake(b),o=sale(b,[line(l,5)])
  change(b,{op:'refund',id:o.id,amount:900,lost:true})
  assert.equal(balance(b,l),25)
  assert.deepEqual([stats(b.orders).profit,productSales(b.orders)[0].cost],[-550,550])
})
test('报损仅影响一次其他支出，盘盈与退供不重复计费',()=>{
  const b=setup(),l=intake(b)
  for(const [type,qty] of [['loss',3],['gain',4],['sendback',10]])change(b,{op:'adjust',p:{type,lot:l.id,qty,note:'调整'}})
  assert.equal(balance(b,l),21)
  assert.equal(stats(b.orders,lossExpenses(b)).profit,-330)
  assert.throws(()=>change(b,{op:'adjust',p:{type:'loss',lot:l.id,qty:22,note:'损耗'}}))
})
test('自定义商品按斤计价，数量三位小数，改售价和供应商报价不改历史',()=>{
  const b=setup()
  change(b,{op:'product',p:{name:'大米',unit:'斤',category:'粮食',cost:360,price:680,service:false,tracked:true,quotes:{1:320}}})
  const item=b.products.at(-1),l=intake(b,{kind:item.id,qty:12.5,cost:320})
  const o=sale(b,[line(l,3.25,680)])
  assert.deepEqual([total(o).sum,total(o).purchase,balance(b,l)],[2210,1040,9.25])
  change(b,{op:'product',id:item.id,p:{...item,price:700,cost:400,quotes:{1:380}}})
  assert.equal(total(o).purchase,1040)
  assert.equal(total(o).sum,2210)
  assert.equal(profiles(b)[0].items[item.id].qty,3.25)
  assert.throws(()=>change(b,{op:'product',id:item.id,p:{...item,unit:'公斤'}}),/不能换单位/)
  assert.throws(()=>sale(b,[line(l,1.0025,680)]))
  assert.deepEqual(restoreBook(b),b)
})
test('混合按单采购和库存，商品净销售额与退款分摊对齐',()=>{
  const b=setup(),l=intake(b)
  const o=sale(b,[line(l,5),{kind:'chicken',supplier:1,qty:2,price:13800,cost:9600}])
  assert.equal(total(o).fee,2025)
  change(b,{op:'refund',id:o.id,amount:413})
  const rows=productSales(b.orders)
  assert.equal(rows.reduce((a,x)=>a+x.net,0),total(o).net)
  assert.equal(rows.reduce((a,x)=>a+x.cost,0),total(o).purchase)
  assert.equal(profiles(b)[0].count,1)
  assert.equal(profiles(b)[0].items.egg.qty,5)
})
test('过期与交付时已到期的批次不能销售',()=>{
  const b=setup(),l=intake(b,{date:shift(today,-2),expiry:shift(today,-1)})
  assert.throws(()=>sale(b,[line(l)]),/过期/)
  const a=intake(b,{expiry:today})
  assert.throws(()=>sale(b,[line(a)],'paid',shift(today,1)),/过期/)
  assert.equal(stockValues(b).find(p=>p.id==='egg').available,30)
})
test('拒绝缺流水、负库存、无效引用的备份',()=>{
  const b=setup(),l=intake(b);sale(b,[line(l,12)])
  assert.deepEqual(restoreBook(b),b)
  for(const mutate of [x=>x.movements.shift(),x=>x.movements[0].qty=-40,x=>x.lots[0].supplier=143,x=>x.movements[0].lot=999]){
    const corrupted=structuredClone(b)
    mutate(corrupted)
    assert.throws(()=>restoreBook(corrupted))
  }
})
test('旧版数据迁移保留原报价，历史订单不倒扣库存',()=>{
  const b=demo()
  for(const k of ['products','lots','movements'])delete b[k]
  for(const s of b.suppliers){s.chicken=s.quotes.chicken;s.duck=s.quotes.duck;delete s.quotes}
  for(const o of b.orders)for(const l of o.lines)for(const k of ['name','unit','lot','service'])delete l[k]
  const old=stats(b.orders,b.expenses)
  const r=restoreBook(b)
  assert.equal(r.suppliers[0].quotes.duck,b.suppliers[0].duck)
  assert.equal(r.movements.length,0)
  assert.deepEqual(stats(r.orders,r.expenses),old)
})
