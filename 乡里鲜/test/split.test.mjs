import test from 'node:test'
import assert from 'node:assert/strict'
import {apportion,owedBy} from '../src/public/liability.js'
const rows=[{party:'driver',rate:3333},{party:'supplier',rate:3334},{party:'warehouse',rate:3333}]
test('赔偿按分分配，顺序不影响相同比例的尾差分配',()=>{
  for(let due=3;due<=1010;due++){
    const shares=apportion(due,'percent',rows)
    assert.deepEqual(apportion(due,'percent',[...rows].reverse()),shares)
    assert.equal(shares.reduce((s,r)=>s+r.amount,0),due)
  }
})
test('拒绝非法分摊和不足一分的份额，逐方校验余额',()=>{
  for(const args of [[1,'percent',rows],[450,'percent',rows.slice(0,2)],[300,'amount',[{party:'driver',amount:200},{party:'supplier',amount:90}]],[10,'amount',[{party:'driver',amount:5},{party:'driver',amount:5}]],[10,'amount',[{party:'company',amount:5},{party:'driver',amount:5}]]])assert.throws(()=>apportion(...args))
  const x={shares:apportion(301,'percent',rows),payments:[{party:'driver',amount:80},{party:'supplier',amount:25}]}
  assert.equal(owedBy(x,'driver'),20)
  assert.equal(owedBy(x,'supplier'),76)
  assert.equal(owedBy({party:'driver',due:40,payments:[{amount:10}]},'driver'),30)
})
import {fresh,change,dateStr,restoreBook} from '../src/public/domain.js'
test('计重商品先按同一批次分开上报，再拆分处理，成本按分守恒且支持核减至单方',()=>{
  const b=fresh(),run=a=>change(b,a),date=dateStr()
  run({op:'save',k:'suppliers',p:{name:'农场'}})
  run({op:'save',k:'stores',p:{name:'示例店',rate:0,piece:0}})
  run({op:'product',p:{name:'苹果',category:'水果',unit:'斤',tracked:true,service:false,enabled:true,price:300,cost:115}})
  const kind=b.products.at(-1).id,supplier=1
  run({op:'receive',p:{kind,supplier,cost:115,qty:10,batch:'PG01',date}})
  const line={kind,qty:2,batch:'PG01',supplier,lot:b.lots[0].id,price:300,cost:115}
  run({op:'save',k:'orders',p:{customer:'顾客',store:2,status:'paid',date,lines:[line]}})
  const id=b.orders[0].id,note='同批次核实'
  run({op:'move',ids:[id],to:'packed'})
  const item={line:0,qty:0.5,key:'',trip:0,note,reason:'damage'}
  run({op:'loss',action:'report',id,items:[{...item,wish:'refund'},{...item,wish:'scrap'}]})
  assert.deepEqual(b.losses.map(x=>x.amount),[58,57])
  restoreBook(b)
  const [x,y]=b.losses
  const p={lossId:y.id,qty:0.25,method:'refund',party:'company',due:0,note}
  const shares=[{party:'supplier',amount:20},{party:'warehouse',amount:20}]
  run({op:'lossBatch',batchId:x.id,id,lines:[{...p,lossId:x.id,qty:0.5,party:'shared',due:40,splitMode:'amount',shares},p,p],amount:300,fundAccount:1})
  assert.deepEqual(b.losses.map(x=>x.amount),[58,28,29])
  assert.equal(b.orders[0].returned,300)
  restoreBook(b)
  run({op:'loss',action:'amend',id:x.id,note,due:20,shares:shares.slice(0,1)})
  assert.equal(b.losses[0].party,'supplier')
  restoreBook(b)
})
