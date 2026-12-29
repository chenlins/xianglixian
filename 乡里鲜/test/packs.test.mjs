import test from 'node:test'
import assert from 'node:assert/strict'
import {fresh,change,dateStr,total,stats,restoreBook} from '../src/public/domain.js'
import {stockValues,productSales} from '../src/public/stock.js'
import {profiles} from '../src/public/customers.js'
import {capacity,stockQty,validatePacks} from '../src/public/packs.js'

const box={label:'盒',size:10,price:1680}
const tray={label:'盘',size:30,price:4500}
const today=dateStr()
function data(service=false){
  const b=fresh()
  change(b,{op:'save',k:'suppliers',p:{name:'测试供货人'}})
  change(b,{op:'save',k:'stores',p:{name:'测试自提点',rate:0,piece:100}})
  change(b,{op:'product',id:'egg',p:{...b.products[2],service,packs:[box,tray]}})
  change(b,{op:'receive',p:{kind:'egg',supplier:1,cost:115,qty:120,date:today,batch:'JD-01'}})
  return b
}
const row=(b,p,count)=>({kind:'egg',lot:b.lots[0].id,batch:'JD-01',supplier:1,
  cost:115,price:p?.price??180,qty:p?stockQty(p.size,count):count,
  pack:p?{label:p.label,size:p.size,count}:undefined})
function order(b,lines,status='paid'){
  change(b,{op:'save',k:'orders',p:{customer:'孙姐',date:today,store:2,status,lines}})
  return b.orders[0]
}
const left=b=>stockValues(b).find(p=>p.id==='egg').available
test('同单散卖、盒、盘共用一批库存，收款按包装计价，销售成本按枚结转',()=>{
  const b=data()
  const o=order(b,[row(b,box,2),row(b,tray,1),row(b,null,3)])
  assert.deepEqual([total(o).net,total(o).purchase,total(o).profit],[8400,6095,2305])
  assert.equal(left(b),67)
  assert.equal(b.movements[0].qty,-53)
  assert.equal(stats(b.orders).sold.egg,53)
  const customer=profiles(b)[0]
  assert.deepEqual([customer.count,customer.net,customer.items.egg.qty,customer.items.egg.times],[1,8400,53,1])
  assert.equal(capacity(left(b),box.size),6)
  assert.equal(capacity(left(b),tray.size),2)
  assert.deepEqual(restoreBook(b),b)
})
test('按销售包装计门店提货费，未收款不扣库存',()=>{
  const b=data(true),o=order(b,[row(b,box,2),row(b,tray,1),row(b,null,3)],'unpaid')
  assert.equal(left(b),120)
  change(b,{op:'move',ids:[o.id],to:'paid'})
  assert.equal(total(o).fee,600)
  assert.equal(left(b),67)
})
test('库存不足整单回滚，同一商品的多行合计校验',()=>{
  const b=data(),before=structuredClone(b)
  assert.throws(()=>order(b,[row(b,tray,4),row(b,null,1)]),/库存不足/)
  assert.deepEqual(b,before)
  order(b,[row(b,box,12)])
  assert.equal(left(b),0)
  assert.throws(()=>order(b,[row(b,null,1)]),/库存不足/)
})
test('改包装、改价和移除旧规格后，历史订单及退款仍按原始换算',()=>{
  const b=data(),o=order(b,[row(b,box,2)])
  const newBox={...box,size:12,price:2080}
  change(b,{op:'product',id:'egg',p:{...b.products[2],packs:[newBox]}})
  change(b,{op:'save',id:o.id,k:'orders',p:{...o,note:'仅改备注'}})
  assert.equal(total(o).net,3360)
  assert.equal(left(b),100)
  assert.throws(()=>order(b,[row(b,box,2)]),/包装规格/)
  order(b,[row(b,newBox,1)])
  assert.equal(left(b),88)
  const copy=restoreBook(b)
  change(copy,{op:'refund',id:o.id,amount:3360,lost:false})
  assert.equal(left(copy),108)
  assert.equal(productSales(copy.orders)[0].net,2080)
})
test('部分退款不回库，包装报表按比例分摊并与利润表一致',()=>{
  const b=data(),o=order(b,[row(b,box,2),row(b,tray,1),row(b,null,3)])
  change(b,{op:'refund',id:o.id,amount:301})
  assert.equal(left(b),67)
  const report=productSales(b.orders,true)
  assert.equal(report.length,3)
  assert.equal(report.reduce((n,x)=>n+x.net,0),8099)
  assert.equal(report.reduce((n,x)=>n+x.cost,0),6095)
  assert.deepEqual(report.find(x=>x.label==='盒').salesQty,2)
  change(b,{op:'refund',id:o.id,amount:8099,lost:true})
  assert.equal(left(b),67)
  assert.equal(total(o).profit,-6095)
  assert.equal(productSales(b.orders,true).reduce((s,x)=>s+x.salesQty,0),0)
})
test('独立售价可覆盖，整包不能有半盒，拒绝错误含量与错误基础数量',()=>{
  const b=data()
  assert.throws(()=>order(b,[row(b,box,1.5)]),/正整数/)
  assert.throws(()=>order(b,[{...row(b,box,2),qty:1}]),/不一致/)
  assert.throws(()=>order(b,[row(b,{...box,size:7},1)]),/包装规格/)
  assert.throws(()=>validatePacks([box,box],'枚'),/重复/)
  assert.throws(()=>validatePacks([{...box,label:'枚'}],'枚'))
  assert.throws(()=>validatePacks([{...box,size:1.5}],'枚'))
  assert.throws(()=>validatePacks([{...box,price:0}],'枚'))
  const o=order(b,[{...row(b,box,2),price:1600}])
  assert.equal(total(o).net,3200)
  const broken=structuredClone(b)
  broken.orders[0].lines[0].pack.size=12
  assert.throws(()=>restoreBook(broken),/不一致/)
})
test('称重商品支持一袋 2.5 斤，按单采购与库存方式共用包装算法',()=>{
  const b=data()
  change(b,{op:'product',p:{name:'大米',category:'粮食',unit:'斤',price:500,cost:320,tracked:false,service:false,
    packs:[{label:'袋',size:2.5,price:1180},{label:'袋',size:5,price:2050}]}})
  const o=order(b,[{kind:b.products.at(-1).id,qty:7.5,pack:{label:'袋',size:2.5,count:3},price:1180,supplier:1,cost:320}])
  assert.deepEqual([total(o).net,total(o).purchase,total(o).profit],[3540,2400,1140])
  assert.equal(left(b),120)
  assert.deepEqual(restoreBook(b),b)
})
test('旧版商品没有包装配置也能恢复并保持金额',()=>{
  const b=data(),o=order(b,[row(b,null,5)])
  for(const p of b.products)delete p.packs
  const restored=restoreBook(JSON.parse(JSON.stringify(b)))
  assert.deepEqual(total(restored.orders[0]),total(o))
  assert.equal(left(restored),115)
  assert.ok(restored.products.every(p=>p.packs.length===0))
})
