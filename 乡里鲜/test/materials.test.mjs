import test from 'node:test'
import assert from 'node:assert/strict'
import {change,restoreBook,total,stats,fresh,dateStr,shift} from '../src/public/domain.js'
import {supplyValues,planSupplies} from '../src/public/materials.js'
import {stockValues,productSales,lossExpenses} from '../src/public/stock.js'

const day=dateStr()
const save=(b,k,p,id)=>change(b,{op:'save',k,id,p})
function setup(bags=3){
  const b=fresh()
  save(b,'suppliers',{name:'农场'})
  save(b,'stores',{name:'门店',piece:0,rate:0})
  change(b,{op:'receive',p:{date:day,kind:'egg',cost:115,supplier:1,batch:'JD',qty:120}})
  for(const [name,cost,qty] of [['鸡蛋盒',80,10],['蛋托',50,6],['手提袋',20,bags]]){
    change(b,{op:'material',p:{name,unit:'个',cost}})
    change(b,{op:'supply',p:{type:'in',material:b.seq,date:day,cost,qty}})
  }
  const [box,tray,bag]=b.materials.map(m=>({material:m.id,per:1}))
  configure(b,[{label:'盒',size:10,price:1680,recipe:[box,bag]},{label:'盘',size:30,price:4500,recipe:[tray,bag]}])
  return b
}
function configure(b,packs){change(b,{op:'product',id:'egg',p:{...b.products[2],packs}})}
const line=(b,i,n=1)=>{
  const p=b.products[2].packs[i]
  return {supplier:1,kind:'egg',cost:115,price:p?.price??180,lot:3,batch:'JD',qty:(p?.size??1)*n,...(p?{pack:{label:p.label,size:p.size,count:n}}:{})}
}
const mixed=b=>[line(b,0,2),line(b,1),line(b,-1,3)]
function sale(b,lines=mixed(b),status='paid'){
  save(b,'orders',{lines,date:day,status,store:2,customer:'宋女士'})
  return b.orders[0]
}
const balance=b=>[stockValues(b)[2].qty,...supplyValues(b).map(m=>m.qty)]
const refund=(b,o,opts={})=>change(b,{op:'refund',id:o.id,amount:total(o).net,...opts})
const move=(b,o,to)=>change(b,{op:'move',ids:[o.id],to})
const roundtrip=b=>assert.deepEqual(restoreBook(JSON.parse(JSON.stringify(b))),b)
test('同单 2 盒 1 盘 3 枚，耗材按销售件数领用，订单与两种毛利表勾稽',()=>{
  const b=setup(),o=sale(b)
  assert.deepEqual(balance(b),[67,8,5,0])
  const t=total(o)
  assert.deepEqual([t.purchase,t.packaging,t.cost,t.profit],[6095,270,6365,2035])
  for(const byPack of [true,false]){
    const rows=productSales(b.orders,byPack)
    assert.equal(rows.reduce((s,x)=>s+x.packaging,0),270)
    assert.equal(rows.reduce((s,x)=>s+x.net-x.cost,0),2035)
  }
  assert.equal(stats(b.orders,lossExpenses(b)).profit,2035)
  assert.equal(b.supplyMoves.filter(x=>x.order).length,3)
  roundtrip(b)
})
test('耗材不足先提示，整单拒绝收款，待收款可补货后再扣，取消无影响',()=>{
  const b=setup(2),snap=structuredClone(b)
  assert.throws(()=>sale(b),/手提袋 库存不足.*1/)
  assert.deepEqual(b,snap)
  const o=sale(b,mixed(b),'unpaid')
  assert.equal(total(o).packaging,0)
  assert.deepEqual(balance(b),[120,10,6,2])
  assert.throws(()=>move(b,o,'paid'),/库存不足/)
  assert.equal(o.status,'unpaid')
  roundtrip(b)
  change(b,{op:'supply',p:{type:'in',material:b.materials[2].id,date:day,cost:40,qty:10}})
  move(b,o,'paid')
  assert.equal(total(o).packaging,290)
  const second=sale(b,[line(b,1)],'unpaid')
  move(b,second,'cancel')
  assert.deepEqual(balance(b),[67,8,5,9])
  roundtrip(b)
})
test('跨批次先进先出，改配方、改进价、改备注、撤销分货均不重新扣料',()=>{
  const b=setup(1),m=b.materials[2]
  change(b,{op:'supply',p:{type:'in',material:m.id,date:day,cost:35,qty:4}})
  const o=sale(b),log=structuredClone(b.supplyMoves)
  assert.equal(total(o).packaging,300)
  configure(b,[])
  change(b,{op:'material',id:m.id,p:{...m,cost:50,name:'袋'}})
  save(b,'orders',{...o,note:'修改'},o.id)
  move(b,o,'packed');move(b,o,'paid')
  assert.deepEqual(b.supplyMoves,log)
  assert.equal(total(o).packaging,300)
  roundtrip(b)
  refund(b,o)
  assert.deepEqual(balance(b),[120,10,6,5])
  assert.equal(supplyValues(b)[2].value,160)
  assert.equal(total(o).profit,0)
  roundtrip(b)
})
test('已收款改单按差量退料，不能伪造耗材成本，改后缺料原单不变',()=>{
  const b=setup(1)
  const o=sale(b,[{...line(b,0),uses:[]}])
  assert.equal(total(o).packaging,100)
  const before=structuredClone(b)
  assert.throws(()=>save(b,'orders',{...o,lines:[{...line(b,0,2),price:840}]},o.id),/库存不足/)
  assert.deepEqual(b,before)
  save(b,'orders',{...o,lines:[{...line(b,1),price:1680}]},o.id)
  assert.deepEqual(balance(b),[90,10,5,0])
  assert.equal(total(o).packaging,70)
  roundtrip(b)
})
test('退差价不回库，全退商品和耗材分开处理，包装损失进入毛利',()=>{
  for(const lost of [true,false])for(const materialsLost of [true,false]){
    const b=setup(),o=sale(b)
    change(b,{op:'refund',id:o.id,amount:100,materialsLost:false})
    assert.equal(total(o).profit,1935)
    assert.deepEqual(balance(b),[67,8,5,0])
    refund(b,o,{lost,materialsLost})
    const cost=(lost?6095:0)+(materialsLost?270:0)
    assert.deepEqual(balance(b),[lost?67:120,...materialsLost?[8,5,0]:[10,6,3]])
    assert.equal(stats(b.orders).profit,0-cost)
    assert.equal(productSales(b.orders,true).reduce((n,p)=>n+p.cost,0),cost)
    roundtrip(b)
  }
})
test('分货后全退默认耗材已用，原材料独立回库',()=>{
  const b=setup(),o=sale(b)
  move(b,o,'packed');refund(b,o)
  assert.equal(total(o).profit,-270)
  roundtrip(b)
})
test('按单采购商品散卖用袋，重复耗材、单位、用量及非法引用均拦截',()=>{
  const b=setup(),bag=b.materials[2],rule={material:bag.id,per:2}
  const config=recipe=>change(b,{op:'product',id:'chicken',p:{...b.products[0],recipe}})
  for(const recipe of [[rule,rule],[{...rule,per:0}],[{...rule,per:.1}],[{material:999,per:1}]])assert.throws(()=>config(recipe))
  assert.throws(()=>change(b,{op:'material',id:bag.id,p:{...bag,unit:'卷'}}))
  config([rule])
  const l={kind:'chicken',supplier:1,cost:9000,price:12000,qty:1}
  assert.ok(planSupplies(b,[l]).usage[0].qty===2)
  const o=sale(b,[l])
  assert.equal(total(o).profit,2960)
  config([])
  assert.equal(planSupplies(b,[l]).usage.length,0)
  roundtrip(b)
})
test('入库和盘盈不产生支出，耗材报损按批次成本记一次支出',()=>{
  const b=setup(3),material=b.materials[2].id
  const adjust=(type,qty,cost)=>change(b,{op:'supply',p:{type,material,date:day,qty,cost,note:'盘点'}})
  adjust('gain',2,30)
  assert.deepEqual(lossExpenses(b),[])
  assert.throws(()=>adjust('loss',6),/不足/)
  adjust('loss',4)
  assert.equal(stats([],lossExpenses(b)).profit,-90)
  assert.equal(supplyValues(b)[2].value,30)
  roundtrip(b)
})
test('同日后入库先消耗较早入库日的耗材，批量收款缺货整批回滚',()=>{
  const b=setup(1),material=b.materials[2].id
  change(b,{op:'supply',p:{type:'in',material,qty:1,cost:5,date:shift(day,-1)}})
  const o=sale(b,[line(b,0)])
  assert.equal(total(o).packaging,85)
  const ids=[1,2].map(()=>sale(b,[line(b,0)],'unpaid').id)
  const before=structuredClone(b)
  assert.throws(()=>change(b,{op:'move',to:'paid',ids}),/库存不足/)
  assert.deepEqual(b,before)
  roundtrip(b)
})
test('拒绝缺流水、错批价、负数、错误用量及缺失档案的备份',()=>{
  const b=setup();sale(b)
  for(const fn of [
    x=>x.supplyMoves.shift(),x=>x.orders[0].lines[0].uses[0].picks[0].cost++,
    x=>x.orders[0].lines[0].uses[0].per++,x=>x.supplyMoves[0].qty=-100,
    x=>x.materials.pop(),x=>delete x.supplyMoves]){
    const broken=structuredClone(b);fn(broken)
    assert.throws(()=>restoreBook(broken),/耗材|批次|库存/)
  }
})
test('1.3 账本不追扣历史耗材，原有订单和金额保持不变',()=>{
  const b=setup()
  configure(b,b.products[2].packs.map(({recipe,...p})=>p))
  const o=sale(b)
  delete b.materials;delete b.supplyMoves
  const r=restoreBook(b)
  assert.deepEqual(total(r.orders[0]),total(o))
  assert.equal(total(o).profit,2305)
  assert.deepEqual(r.materials,[])
})

