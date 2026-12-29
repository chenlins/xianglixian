import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {change,restoreBook,demo,total,dateStr} from '../src/public/domain.js'
import {balanceRows,productSales} from '../src/public/stock.js'
import {openItems} from '../src/public/funds.js'
import {buildLedger} from '../src/public/profit.js'
import {portal} from '../src/portal.mjs'
import {weighPreview} from '../src/public/weight.js'
import {returnState} from '../src/public/returns.js'
import {minute,progress} from '../src/public/campaigns.js'
import {docsFor} from '../src/public/delivery.js'

function setup(){
  const b=demo(),supplier=b.suppliers[0].id
  const run=a=>change(b,a,true)
  const p={name:'称重鲜肉',category:'禽类',unit:'斤',tracked:true,service:false,enabled:true,price:3000,cost:1800,scale:{unit:'斤',each:1}}
  run({op:'product',p})
  const kind=b.products.at(-1).id
  run({op:'receive',p:{kind,supplier,cost:1800,qty:10,batch:'CX01',date:dateStr()}})
  const lot=b.lots[0].id
  const line={kind,qty:5,batch:'CX01',supplier,lot,price:3000,cost:1800}
  const create=(lines=[line])=>run({op:'save',k:'orders',p:{customer:'称重验收',store:1,date:dateStr(),lines,status:'paid'}})
  const left=()=>balanceRows(b).find(r=>r.id===lot).qty
  const order=()=>b.orders[0]
  const submit=(...values)=>{
    const items=values.map((actual,index)=>({index,actual})),{delta}=weighPreview(order(),items)
    run({op:'weigh',items,id:order().id,delta})
  }
  const settle=(op='settleWeight')=>{
    const {id,weigh:{at,delta}}=order()
    run({op,id,at,delta})
  }
  return {b,run,create,left,line,supplier,lot,kind,order,submit,settle}
}

test('按斤出库和实际成本、撤销称重、线下补款和可用库存不足回滚',()=>{
 const {b,create,left,order,submit,settle,run}=setup()
 create()
 const id=order().id
 assert.equal(left(),5)
 const before=JSON.stringify(b)
 assert.throws(()=>submit(10.001),/库存不足/)
 assert.equal(JSON.stringify(b),before)
 submit(5.3)
 assert.deepEqual([left(),total(order()).purchase,total(order()).net],[4.7,9540,15000])
 assert.equal(openItems(b,total).receivable.find(x=>x.id===id).amount,900)
 assert.throws(()=>run({op:'move',ids:[id],to:'packed'}),/称重/)
 assert.throws(()=>submit(4.7),/称重/)
 assert.throws(()=>run({op:'refund',id,amount:100}),/称重/)
 settle('unweigh')
 assert.equal(left(),5)
 assert.equal(order().weigh,undefined)
 submit(5.3)
 settle()
 assert.throws(()=>settle(),/已处理/)
 assert.equal(total(order()).net,15900)
 assert.equal(openItems(b,total).receivable.some(x=>x.id===id),false)
 assert.deepEqual(b.funds.events.map(e=>e.amount),[15000,900])
 assert.equal(productSales([order()])[0].qty,5.3)
 restoreBook(b)
 run({op:'refund',id,amount:15900})
 assert.equal(left(),10)
 restoreBook(b)
})

test('轻货退款按实重计成本，后续退货按实收余额及实称数量回库',()=>{
 const {b,create,left,order,run,submit,settle}=setup()
 create();submit(4.8)
 const id=order().id
 assert.equal(left(),5.2)
 assert.equal(total(order()).purchase,8640)
 assert.equal(openItems(b,total).payable.find(x=>x.id===id).amount,600)
 restoreBook(b)
 settle()
 const p=buildLedger(b,true).find(x=>x.order?.id===id)
 assert.deepEqual([p.gross,p.net,p.refund,p.purchase],[15000,14400,600,8640])
 assert.equal(returnState(order()).rows[0].net,14400)
 run({op:'returnItems',id,items:[{index:0,qty:1,restock:true}],amount:3000,materials:[]})
 assert.deepEqual([left(),total(order()).net,total(order()).purchase],[6.2,11400,6840])
 restoreBook(b)
 run({op:'refund',id,amount:11400})
 assert.equal(left(),10)
 restoreBook(b)
})

test('两只按件预订，称总重、单价快照、门店按件计费，耗材不重复扣',()=>{
 const {b,create,order,run,supplier,submit,settle}=setup()
 const p=b.products.find(x=>x.id==='chicken')
 run({op:'product',id:p.id,p:{...p,scale:{unit:'斤',each:5},price:15000,recipe:[{material:b.materials[0].id,per:1}]}})
 create([{kind:p.id,qty:2,supplier,price:15000,cost:9600}])
 const before=b.supplyMoves.length,id=order().id,cost=total(order()).packaging
 assert.ok(cost)
 run({op:'product',id:p.id,p:{...p,scale:{unit:'斤',each:6},price:19800}})
 submit(10.6);settle()
 const t=total(order())
 assert.deepEqual([t.net,t.purchase,t.packaging,t.count,b.supplyMoves.length],[31800,19200,cost,2,before])
 assert.equal(t.fee,Math.round(31800*order().rate/10000)+2*order().piece)
 run({op:'returnItems',id,items:[{index:0,qty:1,restock:true}],amount:15900,materials:[]})
 assert.equal(total(order()).net,15900)
 restoreBook(b)
})
test('多行先合并补退，等重不生成差额流水，非称重行原价不受影响',()=>{
 const {b,create,order,run,supplier,line,submit,settle}=setup()
 const p=b.products.find(x=>x.id==='chicken')
 run({op:'product',id:p.id,p:{...p,scale:{unit:'斤',each:5},price:15000}})
 const bird={kind:p.id,qty:1,supplier,price:15000,cost:9600}
 const duck={kind:'duck',qty:1,supplier,price:10800,cost:7600}
 create([line,bird,duck])
 submit(4.8,5.1)
 assert.equal(order().weigh.delta,-300)
 settle()
 const info=productSales([order()])
 assert.deepEqual([line.kind,'chicken','duck'].map(k=>info.find(x=>x.kind===k).net),[14400,15300,10800])
 assert.equal(total(order()).net,40500)
 buildLedger(restoreBook(b),true)
 create([bird]);submit(5)
 assert.equal(order().weigh.state,'settled')
 assert.deepEqual(b.funds.events.map(x=>x.amount),[40800,-300,15000])
})
test('保护称重精度、金额、质检与恢复记录',()=>{
 const {b,create,order,run,lot,submit,settle}=setup()
 create()
 for(const x of [0,-5,.0001,NaN,'5.3',null])assert.throws(()=>submit(x))
 b.quality={events:[{type:'review',lot,state:'recall'}]}
 assert.throws(()=>submit(4.8),/暂停/)
 delete b.quality
 submit(4.8);settle()
 for(const mutate of [o=>o.weigh.delta++,o=>o.lines[0].scale.actual++,o=>delete o.weigh]){
   const copy=structuredClone(b);mutate(copy.orders[0]);assert.throws(()=>restoreBook(copy))
 }
 assert.throws(()=>run({op:'save',k:'orders',id:order().id,p:order()}))
})
test('团购按原份数成团，未结差不能发车，配送按实称装车和净销售额分摊',()=>{
 const {b,kind,order,run,submit,settle}=setup()
 const spec={kind,label:'斤',size:0,price:3000,cap:10}
 const start=minute(Date.now()-60000),end=minute(Date.now()+1800000),pickup=minute(Date.now()+3600000)
 const day=pickup.slice(0,10)
 run({op:'campaign',action:'create',p:{start,end,pickup,items:[spec],title:'预售称重',stores:[1],min:5,limit:5,hold:15}})
 const gid=b.campaigns[0].id
 portal(b,'customer','demo',{token:randomUUID(),op:'submit',campaign:gid,store:1,date:day,name:'称重顾客',phone:'18000009123',items:[{...spec,count:5}],nonce:randomUUID(),sum:15000})
 run({op:'move',ids:[order().id],to:'paid'})
 assert.throws(()=>submit(4.8),/成团/)
 run({op:'campaign',action:'close',id:gid})
 submit(4.8)
 assert.equal(progress(b,b.campaigns[0]).paid,5)
 assert.equal(docsFor(b)[0].ready,false)
 run({op:'trip',action:'plan',p:{start:day+'T08:00',end:day+'T12:00',driver:'司机',vehicle:'配送车',crew:'配送员',method:'sales',back:true,stops:[1],docs:['PS'+gid+'-1'],costs:{fuel:500,toll:0,labor:0,other:0}}})
 const depart=()=>run({op:'trip',action:'depart',id:b.trips[0].id})
 assert.throws(depart,/称重/)
 settle()
 assert.equal(docsFor(b)[0].ready,true)
 depart()
 assert.equal(b.trips[0].load[0].sales,14400)
 assert.match(b.trips[0].load[0].goods,/4\.8/)
 const row=buildLedger(restoreBook(b),true).find(x=>x.order?.id===order().id)
 assert.equal(row.tripDelivery,500)
})
