import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {fresh,demo,change,dateStr,restoreBook,shift,total} from '../src/public/domain.js'
import {localStock,route,dispatchText} from '../src/public/network.js'
import {balanceRows} from '../src/public/stock.js'
import {purchaseStats} from '../src/public/purchases.js'
import {minute} from '../src/public/campaigns.js'
import {buildLedger,summarize} from '../src/public/profit.js'
import {portal} from '../src/portal.mjs'
const day=dateStr(),net=(b,action,p,id)=>change(b,{op:'network',action,p,id})
const wh=b=>net(b,'warehouses',{name:'备货仓'})
const area=(b,stores=[1],priority=[2,1])=>net(b,'areas',{name:'城东',priority,stores,keywords:'测试小区'})
const move=(b,x,qty,to=2,from=1)=>net(b,'transfer',{from,to,material:x.material,lot:x.lot,qty})
const qty=(b,x,id=2)=>localStock(b).find(y=>y.wh===id&&y.lot===x.lot)?.qty||0
const cash=b=>summarize(buildLedger(b))
const prepare=()=>{
  const b=demo()
  wh(b);area(b)
  const list=localStock(b)
  const egg=list.find(x=>x.name==='鸡蛋'),packs=list.filter(x=>x.material)
  const token=randomUUID()
  const order=(v={})=>portal(b,'customer','demo',{op:'submit',token,nonce:randomUUID(),date:day,phone:'18000001111',store:1,
    name:'王先生',sum:1680,items:[{kind:'egg',label:'盒',size:10,count:1,price:1680}],...v},null,1,true).data.submitted
  return {b,egg,packs,order}
}
test('调拨同批次守恒，不增加利润、采购、资金流水，拒绝跨仓透支和损坏的备份',()=>{
  const {b,egg}=prepare()
  const snapshot=cash(b),before=balanceRows(b),funds=structuredClone(b.funds)
  move(b,egg,20)
  move(b,egg,2,1,2)
  assert.equal(qty(b,egg),18)
  assert.equal(qty(b,egg,1),egg.qty-18)
  assert.deepEqual(balanceRows(b),before)
  assert.deepEqual(cash(b),snapshot)
  assert.deepEqual(b.funds,funds)
  assert.deepEqual(localStock(restoreBook(b)),localStock(b))
  const backup=structuredClone(b)
  for(const args of [[egg,19,1,2],[egg,2,1,1],[egg,1.2],[egg,1,99]])assert.throws(()=>move(b,...args))
  assert.throws(()=>change(b,{op:'adjust',p:{type:'loss',lot:egg.lot,wh:2,qty:19,note:'不够'}}))
  assert.deepEqual(b,backup)
  backup.network.moves[1].qty=999
  assert.throws(()=>restoreBook(backup))
})
test('指定门店优先于地址和小区，区域可以限制单仓及跨仓备选顺序',()=>{
  const {b}=prepare()
  net(b,'areas',{name:'其他',priority:[1],stores:[2],keywords:'阳光'})
  assert.equal(route(b,2,'测试小区').area,2)
  assert.equal(route(b,3,'测试小区').area,1)
  assert.deepEqual(route(b,999).priority,[1,2])
  assert.throws(()=>area(b))
  assert.throws(()=>net(b,'areas',{name:'区域三',priority:[2,2],stores:[]}))
  assert.throws(()=>net(b,'areas',{name:'区域三',priority:[3],stores:[]}))
  assert.throws(()=>net(b,'areas',{name:'区域三',priority:[2],stores:[1]}))
})
test('包装不足回退整单，付款扣减指定仓原批次、原包装，退款原仓回库',()=>{
  const {b,egg,packs,order}=prepare()
  move(b,egg,20)
  const first=order()
  assert.equal(b.orders.find(x=>x.id===first).wh,1)
  for(const x of packs)move(b,x,2)
  const id=order(),find=()=>b.orders.find(x=>x.id===id)
  assert.equal(dispatchText(b,find()),'城东 · 备货仓')
  change(b,{op:'move',ids:[id],to:'paid'},true)
  assert.equal(qty(b,egg),10)
  assert.ok(packs.some(x=>qty(b,x)===1))
  assert.equal(total(find()).net,1680)
  net(b,'areas',{name:'城东',priority:[1],stores:[1],keywords:''},1)
  change(b,{op:'refund',id,amount:1680,materialsLost:false},true)
  assert.equal(qty(b,egg),20)
  assert.ok(packs.every(x=>qty(b,x)===2))
  assert.equal(find().wh,2)
  assert.deepEqual(localStock(restoreBook(b)),localStock(b))
})
test('普通订单不跨仓拼盒，区域无库存时不使用区外仓',()=>{
  const {b,egg,packs,order}=prepare()
  move(b,egg,9)
  for(const x of packs)move(b,x,2)
  net(b,'areas',{name:'城东',priority:[2],stores:[1],keywords:''},1)
  assert.throws(()=>order(),/不足/)
  assert.throws(()=>move(b,egg,1,1,2+10))
})
test('团购未收款预占保护商品与耗材，取消后释放',()=>{
  const {b,egg,packs,order}=prepare()
  move(b,egg,10)
  for(const x of packs)move(b,x,1)
  const t=n=>minute(Date.now()+60000*n),pickup=t(90)
  change(b,{op:'campaign',action:'create',p:{title:'演示团',stores:[1],start:t(-5),end:t(45),pickup,hold:10,limit:2,min:1,
    items:[{kind:'egg',label:'盒',size:10,price:1680,cap:10}]}})
  const id=order({campaign:b.campaigns[0].id,date:pickup.slice(0,10)})
  const reserved=localStock(b).filter(x=>x.wh===2&&!x.free)
  assert.ok(reserved.length>=2)
  for(const x of reserved)assert.throws(()=>move(b,x,1,1,2),/预占/)
  change(b,{op:'move',ids:[id],to:'cancel'})
  for(const x of reserved)move(b,x,1,1,2)
  restoreBook(b)
})
test('分批验收、按单采购只配所属仓，质检与过期批次不能调出',()=>{
  const b=fresh(),act=a=>change(b,a)
  act({op:'save',k:'suppliers',p:{name:'农户'}})
  act({op:'save',k:'stores',p:{name:'自提点',piece:0,rate:0}})
  wh(b);area(b,[2],[2])
  act({op:'save',k:'orders',p:{status:'paid',store:2,customer:'李',date:day,lines:[{kind:'chicken',supplier:1,cost:9300,qty:1,price:12000}]}})
  const buy=(action,args)=>act({op:'purchase',action,...args})
  const items=[{kind:'chicken',qty:1,cost:9800}]
  buy('create',{lines:[{...items[0],qty:2,supplier:1}],wh:2,eta:day})
  const id=b.purchases[0].id
  buy('receive',{id,date:day,items,wh:1})
  assert.ok(!b.orders[0].lines[0].lot)
  buy('receive',{id,date:day,items})
  assert.equal(b.orders[0].lines[0].cost,9800)
  assert.equal(qty(b,{lot:b.orders[0].lines[0].lot}),0)
  assert.equal(purchaseStats(b)[0].actual,19600)
  assert.deepEqual(localStock(restoreBook(b)),localStock(b))
  const lot=b.lots.find(l=>l.id!==b.orders[0].lines[0].lot).id
  act({op:'quality',p:{type:'review',actor:'质检',origin:'农场',note:'暂停出库',proof:'Q01',state:'hold',lot}})
  assert.throws(()=>move(b,{lot,material:false},1),/暂停出库/)
  const prior=shift(day,-2)
  act({op:'receive',p:{kind:'egg',cost:100,qty:9,wh:2,supplier:1,date:prior,expiry:shift(day,-1)}})
  assert.throws(()=>move(b,{lot:b.lots[0].id,material:false},1,1,2),/过期/)
})
