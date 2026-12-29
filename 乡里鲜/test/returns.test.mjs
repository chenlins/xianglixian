import test from 'node:test'
import assert from 'node:assert/strict'
import {fresh,change,restoreBook,total,dateStr,stats} from '../src/public/domain.js'
import {supplyValues} from '../src/public/materials.js'
import {stockValues,productSales} from '../src/public/stock.js'
import {remainingLines,returnOptions,planReturn} from '../src/public/returns.js'
import {profiles} from '../src/public/customers.js'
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
const item=(index,qty=1,restock=true)=>({index,qty,restock})
const ret=(b,o,items,choose=({released})=>released)=>{
  const {options,amount}=returnOptions(o,items)
  const materials=options.map(x=>({key:x.m.key,qty:choose(x)})).filter(x=>x.qty)
  change(b,{op:'returnItems',id:o.id,items,materials,amount,note:'检查退货'})
  return amount
}
function check(b){
  const restored=restoreBook(JSON.parse(JSON.stringify(b)))
  assert.deepEqual(restored,b)
  const s=stats(b.orders)
  for(const packed of [true,false]){
    const r=productSales(b.orders,packed)
    for(const key of ['packaging','net','cost'])assert.equal(r.reduce((n,x)=>n+x[key],0),s[key])
  }
}
test('2盒和1盘退1盒，退10枚、1个盒，订单共用袋仍留在原单，按行统计',()=>{
  const {b,order}=setup(),o=order()
  const raw=structuredClone(o.lines)
  assert.equal(ret(b,o,[item(0)]),1680)
  assert.deepEqual(o.lines,raw)
  assert.deepEqual(left(b),[140,19,9,9,12])
  assert.equal(b.movements[0].type,'refund')
  assert.equal(b.supplyMoves[0].type,'refund')
  const t=total(o)
  assert.deepEqual([t.sum,t.net,t.purchase,t.packaging,t.cost,t.profit],[7860,6180,4600,150,4750,1430])
  assert.deepEqual(remainingLines(o).map(x=>[x.qty,x.pack.count]),[[10,1],[30,1]])
  assert.deepEqual(productSales(b.orders,true).map(x=>[x.label,x.salesQty,x.net]),[['盘',1,4500],['盒',1,1680]])
  const c=profiles(b)[0]
  assert.deepEqual([c.items.egg.qty,c.count,c.net],[40,1,6180])
  assert.equal(stats(b.orders).pending,40)
  check(b)
})
test('退1盒的商品和耗材独立回库，销售数量与可用库存分开，未回库保留成本',()=>{
  for(const goods of [true,false])for(const pack of [true,false]){
    const {b,order}=setup(),o=order()
    ret(b,o,[item(0,1,goods)],x=>pack?x.released:0)
    assert.deepEqual(left(b),[goods?140:130,pack?19:18,9,9,12])
    assert.equal(total(o).profit,6180-(goods?4600:5750)-(pack?150:230))
    assert.equal(stats(b.orders).sold.egg,40)
    check(b)
  }
})
test('连续部分退货，再整单退款，不重复回库或冲销之前的损耗',()=>{
  const {b,order,config}=setup(),o=order()
  config([])
  ret(b,o,[item(0,1,false)],()=>0)
  change(b,{op:'move',ids:[o.id],to:'packed'})
  change(b,{op:'move',ids:[o.id],to:'done'})
  ret(b,o,[item(1)])
  assert.equal(o.status,'done')
  assert.deepEqual(left(b),[160,18,10,9,12])
  assert.equal(total(o).net,1680)
  assert.deepEqual(remainingLines(o).map(l=>l.qty),[10])
  check(b)
  change(b,{op:'refund',id:o.id,amount:1680,materialsLost:false})
  assert.equal(o.status,'refund')
  assert.deepEqual(left(b),[170,19,10,10,12])
  assert.equal(total(o).profit,-1230)
  assert.equal(profiles(b)[0].count,0)
  assert.equal(stats(b.orders).quantity,0)
  check(b)
})
test('多行选退后全退，手工调过的耗材与临时项可提前按实际数量退回',()=>{
  const {b,bag,order,tag}=setup(),o=order([{material:bag,qty:2},{material:tag,qty:3}])
  assert.equal(ret(b,o,[item(0),item(1)],x=>x.m.shared?1:x.released),6180)
  assert.deepEqual(left(b),[170,19,10,9,10])
  assert.equal(total(o).packaging,110)
  check(b)
  ret(b,o,[item(0)])
  assert.deepEqual(left(b),[180,20,10,10,12])
  assert.equal(total(o).cost,0)
  check(b)
})
test('两次退差价穿插逐行退货，累计退到分且不超实收',()=>{
  const {b,order}=setup(),o=order()
  change(b,{op:'refund',id:o.id,amount:101})
  const first=ret(b,o,[item(0)])
  assert.ok(first>0&&first<1680)
  change(b,{op:'refund',id:o.id,amount:99})
  const second=ret(b,o,[item(1)])
  check(b)
  const final=ret(b,o,[item(0)])
  assert.equal(first+second+final+200,7860)
  assert.equal(total(o).net,0)
  check(b)
})
test('退货不得超量、重复、拆半盒、伪造金额、重复回收袋或退其他行耗材',()=>{
  const {b,order,tray,bag}=setup(),o=order()
  const action={op:'returnItems',id:o.id,amount:1680,items:[item(0)],materials:[]}
  for(const changeSet of [{items:[]},{items:[item(0,0)]},{items:[item(0,-1)]},{items:[item(0,0.5)]},{items:[item(0,3)]},{items:[item(0),item(0)]},{items:[item(3)]},{amount:300},{materials:[{key:'L1-'+tray,qty:1}]},{materials:[{key:'S'+bag,qty:2}]}]){
    const before=structuredClone(b)
    assert.throws(()=>change(b,{...action,...changeSet}))
    assert.deepEqual(b,before)
  }
  ret(b,o,[item(0)],x=>x.max)
  assert.throws(()=>change(b,{...action,materials:[{key:'S'+bag,qty:1}]}))
  assert.throws(()=>change(b,{...action,items:[item(0,2)]}))
  assert.throws(()=>change(b,{op:'save',k:'orders',id:o.id,p:o}))
  ret(b,o,[item(0)])
  assert.throws(()=>change(b,action))
  check(b)
})
test('按单采购商品的退回可冲回供应商货款，计件提货费、佣金及客户购买次数同步变化',()=>{
  const {b,order,line}=setup()
  b.stores[0].rate=500;b.stores[0].piece=100
  const o=order([],'paid',[{kind:'chicken',supplier:1,cost:8000,price:12000,qty:1},line(0,1)])
  assert.equal(total(o).fee,784)
  ret(b,o,[item(0)])
  assert.equal(total(o).fee,84)
  assert.equal(total(o).purchase,1150)
  assert.equal(profiles(b)[0].chickenTimes,0)
  assert.equal(profiles(b)[0].count,1)
  check(b)
})
test('称重销售可分次退至千分位，按剩余数量计价和核算实际成本',()=>{
  const {b,order}=setup()
  change(b,{op:'product',p:{name:'大米',unit:'斤',category:'粮食',price:695,cost:315,tracked:false,service:false}})
  const o=order([],'paid',[{kind:b.products.at(-1).id,price:695,cost:315,supplier:1,qty:2.135}])
  ret(b,o,[item(0,1.105)])
  assert.equal(total(o).purchase,324)
  assert.equal(remainingLines(o)[0].qty,1.03)
  check(b)
  ret(b,o,[item(0,1.03)])
  assert.equal(total(o).profit,0)
  check(b)
})
test('多个商品批次同规格、多个耗材批次，退货只影响选中行及原领用批次',()=>{
  const {b,order,line,box}=setup()
  change(b,{op:'supply',p:{type:'loss',material:box,qty:19,date,note:'测试'}})
  change(b,{op:'supply',p:{type:'in',material:box,qty:20,cost:100,date}})
  change(b,{op:'receive',p:{kind:'egg',supplier:1,batch:'JD2',qty:50,cost:120,date}})
  const two={...line(0,1),batch:'JD2',lot:b.lots[0].id,cost:120}
  const o=order([],'paid',[line(0,2),two])
  const snap=structuredClone(b)
  const plan=planReturn(o,{items:[item(0)],materials:[]})
  assert.deepEqual(b,snap)
  assert.equal(total(plan.updated).packaging,300)
  ret(b,o,[item(0)])
  assert.equal(b.supplyMoves[0].cost,100)
  assert.equal(b.movements[0].lot,3)
  assert.equal(total(o).packaging,200)
  assert.equal(total(o).purchase,2350)
  check(b)
})
test('多规格按单耗材取最大值，手调包装按比例退，拒绝取回剩余商品所需的专用盒',()=>{
  const {b,box,order,config,packs}=setup()
  packs[1].recipe[1]={...packs[1].recipe[1],per:3}
  config()
  const o=order([{material:box,qty:4}])
  assert.equal(left(b)[3],7)
  ret(b,o,[item(1)])
  assert.equal(left(b)[3],9)
  assert.throws(()=>ret(b,o,[item(0)],x=>x.m.material===box?3:0),/超过/)
  ret(b,o,[item(0)])
  assert.equal(left(b)[1],18)
  ret(b,o,[item(0)])
  assert.deepEqual(left(b),[180,20,10,10,12])
  check(b)
})
test('按旧版方式直接全退时不重算已退商品，未收款和整单全退均不可再退',()=>{
  const {b,order}=setup(),o=order([],'unpaid')
  assert.throws(()=>returnOptions(o,[item(0)]),/不可退货/)
  change(b,{op:'move',ids:[o.id],to:'paid'})
  change(b,{op:'refund',id:o.id,amount:7860})
  assert.throws(()=>returnOptions(o,[item(0)]),/不可退货/)
  assert.deepEqual(left(b),[180,20,10,10,12])
  check(b)
})
test('备份逐笔复核退货数量、金额、可退余量及两类库存流水',()=>{
  const {b,order}=setup(),o=order()
  ret(b,o,[item(0)])
  for(const corrupt of [x=>x.orders[0].returns[0].items[0].qty++,x=>x.orders[0].returns[0].amount++,x=>x.orders[0].returned++,x=>x.movements.shift(),x=>x.supplyMoves.shift(),x=>x.orders[0].returns[0].materials[0].qty++,x=>delete x.orders[0].returns]){
    const backup=structuredClone(b)
    corrupt(backup)
    assert.throws(()=>restoreBook(backup))
  }
})

