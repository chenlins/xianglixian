import test from 'node:test'
import assert from 'node:assert/strict'
import {fresh,change,restoreBook,total,dateStr,stats} from '../src/public/domain.js'
import {supplyValues,manualUses,usageRows,linePackagingCosts,planSupplies} from '../src/public/materials.js'
import {stockValues,productSales} from '../src/public/stock.js'
const date=dateStr()
function setup(bags=10){
  const b=fresh()
  change(b,{op:'save',k:'suppliers',p:{name:'农场'}})
  change(b,{op:'save',k:'stores',p:{name:'门店',rate:0,piece:0}})
  change(b,{op:'receive',p:{kind:'egg',supplier:1,batch:'JD',qty:180,cost:115,date}})
  for(const [name,cost,opening] of [['盒',80,20],['托',50,10],['袋',20,bags],['贴',5,12]]){
    change(b,{op:'material',p:{name,cost,opening,unit:'个'}})
  }
  const [box,tray,bag,tag]=b.materials.map(m=>m.id)
  const r=material=>({material,per:1})
  const shared={material:bag,per:1,mode:'order'}
  const packs=[{label:'盒',size:10,price:1680,recipe:[r(box),shared]},{label:'盘',size:30,price:4500,recipe:[r(tray),shared]}]
  const config=(specs=packs)=>change(b,{op:'product',id:'egg',p:{...b.products[2],packs:specs}})
  config()
  const line=(i,n)=>({kind:'egg',supplier:1,lot:3,batch:'JD',price:packs[i].price,cost:115,qty:n*packs[i].size,pack:{label:packs[i].label,size:packs[i].size,count:n}})
  const order=(overrides,status='paid',lines=[line(0,2),line(1,1)])=>{
    change(b,{op:'save',k:'orders',p:{customer:'何姐',store:2,status,date,lines,overrides}})
    return b.orders[0]
  }
  return {b,box,tray,tag,bag,config,packs,line,order}
}
const left=b=>[stockValues(b)[2].qty,...supplyValues(b).map(m=>m.qty)]
const edit=(b,o,overrides)=>change(b,{op:'save',k:'orders',id:o.id,p:{...o,overrides}})
const refund=(b,o,materialsLost=false)=>change(b,{op:'refund',id:o.id,amount:total(o).net,materialsLost})
const roundtrip=b=>assert.deepEqual(restoreBook(JSON.parse(JSON.stringify(b))),b)
function reconcile(b){
  for(const packed of [true,false]){
    const r=productSales(b.orders,packed)
    assert.equal(r.reduce((n,x)=>n+x.packaging,0),stats(b.orders).packaging)
    assert.equal(r.reduce((n,x)=>n+x.cost,0),stats(b.orders).cost)
  }
  roundtrip(b)
}
test('2 盒鸡蛋和 1 盘只领 1 个袋；成本按关联行金额分到分，不重复',()=>{
  const {b,order}=setup(1),o=order(),t=total(o)
  assert.deepEqual(left(b),[130,18,9,0,12])
  assert.deepEqual([t.net,t.purchase,t.packaging,t.cost,t.profit],[7860,5750,230,5980,1880])
  assert.deepEqual(linePackagingCosts(o),[169,61])
  assert.deepEqual(usageRows(o).map(r=>r.qty),[2,1,1])
  reconcile(b)
})
test('同耗材按单取最大值；混合按包装的数量另加；多单独立',()=>{
  const {b,line,order,packs,config}=setup()
  packs[1].recipe[1]={...packs[1].recipe[1],per:2}
  config()
  order([], 'paid',[line(0,1),line(0,1),line(1,1)])
  assert.equal(left(b)[3],8)
  packs[0].recipe[1]={...packs[0].recipe[1],mode:'pack'}
  config()
  order()
  assert.equal(left(b)[3],4)
  reconcile(b)
})
test('改量、停用某耗材、临时添加，重开及改备注保留，恢复自动按差量调库',()=>{
  const {b,box,bag,tag,order}=setup()
  const custom=[{material:box,qty:0},{material:bag,qty:2},{material:tag,qty:3}]
  const o=order(custom)
  assert.deepEqual(left(b),[130,20,9,8,9])
  assert.equal(total(o).packaging,105)
  const log=structuredClone(b.supplyMoves)
  edit(b,o)
  assert.deepEqual(b.supplyMoves,log)
  assert.equal(manualUses(o).length,3)
  reconcile(b)
  edit(b,o,[])
  assert.deepEqual(left(b),[130,18,9,9,12])
  assert.equal(total(o).packaging,230)
  assert.equal(manualUses(o).length,0)
  reconcile(b)
})
test('改单跨手动和按件模式保留原批次；后续采购价不追溯，回库到各原批次',()=>{
  const {b,order,bag}=setup(1)
  const o=order()
  change(b,{op:'supply',p:{type:'in',material:bag,qty:5,cost:35,date}})
  edit(b,o,[{material:bag,qty:3}])
  assert.equal(total(o).packaging,300)
  edit(b,o,[{material:bag,qty:1}])
  assert.equal(total(o).packaging,230)
  refund(b,o)
  assert.deepEqual(left(b),[180,20,10,6,12])
  assert.equal(supplyValues(b)[2].value,195)
  reconcile(b)
})
test('待收款不预扣，改单后用量固定，改配方不影响原单，缺货收款整体回滚',()=>{
  const {b,order,config,bag,tag}=setup(1)
  const o=order([{material:bag,qty:2},{material:tag,qty:2}],'unpaid')
  config([])
  const pay=()=>change(b,{op:'move',ids:[o.id],to:'paid'})
  const old=structuredClone(b)
  assert.throws(pay,/库存不足/)
  assert.deepEqual(b,old)
  roundtrip(b)
  change(b,{op:'supply',p:{type:'in',material:bag,qty:1,cost:25,date}})
  pay()
  assert.deepEqual(left(b),[130,18,9,0,10])
  assert.equal(total(o).packaging,265)
  change(b,{op:'refund',id:o.id,amount:10})
  refund(b,o,true)
  assert.equal(total(o).profit,-265)
  reconcile(b)
})
test('未配置规则的商品可单独加耗材，退款或清除手动量不会留下旧扣库',()=>{
  const {b,order,tag}=setup()
  const chicken={kind:'chicken',price:13500,cost:9500,qty:1,supplier:1}
  const o=order([{material:tag,qty:2}],'paid',[chicken])
  assert.equal(total(o).packaging,10)
  edit(b,o,[])
  assert.equal(total(o).packaging,0)
  assert.equal(o.sharedUses,undefined)
  assert.equal(left(b)[4],12)
  edit(b,o,[{material:tag,qty:2}])
  refund(b,o,true)
  assert.equal(total(o).profit,-10)
  reconcile(b)
})
test('用量不足、重复、未知耗材、缺货、负数、小数均拒绝，零用量可明确免用',()=>{
  const {b,order,bag,packs,config}=setup(1)
  const snapshot=structuredClone(b)
  for(const overrides of [[{material:bag,qty:2}],...[null,-1,1.5,'1',1e8].map(qty=>[{material:bag,qty}]),[{material:777,qty:1}],[{material:bag,qty:1},{material:bag,qty:2}]]){
    assert.throws(()=>order(overrides),/耗材|库存/)
    assert.deepEqual(b,snapshot)
  }
  packs[1].recipe[1]={...packs[1].recipe[1],mode:'bad'}
  assert.throws(()=>config(),/扣减方式/)
  const o=order([{material:bag,qty:0}])
  assert.equal(total(o).packaging,210)
  assert.equal(left(b)[3],1)
  reconcile(b)
})
test('仅改数量时其他耗材自动更新，清除手改恢复建议数量，预览不写库',()=>{
  const {b,bag,line}=setup()
  const snapshot=structuredClone(b)
  const lines=[line(0,4),line(1,2)]
  const plan=planSupplies(b,lines,{},[{material:bag,qty:3}])
  assert.deepEqual(plan.usage.map(x=>x.qty),[4,3,2])
  assert.deepEqual(planSupplies(b,lines,{},[]).usage.map(x=>x.qty),[4,1,2])
  assert.deepEqual(b,snapshot)
})
test('还原备份核对原始规则、整单用量、批次和库存流水',()=>{
  const {b,order}=setup();order()
  for(const corrupt of [o=>delete o.sharedUses,o=>o.sharedUses[0].qty++,o=>o.sharedUses[0].picks[0].qty++,o=>o.sharedUses[0].picks[0].cost++,o=>o.sharedUses.push(o.sharedUses[0]),o=>o.lines[0].uses[1].mode='bad']){
    const broken=structuredClone(b)
    corrupt(broken.orders[0])
    assert.throws(()=>restoreBook(broken),/耗材/)
  }
})

