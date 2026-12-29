import test from 'node:test'
import assert from 'node:assert/strict'
import {fresh,dateStr,change,restoreBook,total,stats} from '../src/public/domain.js'
import {stockValues,productSales} from '../src/public/stock.js'
import {supplyValues} from '../src/public/materials.js'
import {mixAmounts,returnState,remainingLines,multiOptions,returnOptions} from '../src/public/returns.js'
import {servicePlan,serviceRows,caseCosts} from '../src/public/after.js'
import {profiles} from '../src/public/customers.js'
const date=dateStr(),pack=(kind,label,size,count=1)=>({kind,qty:count*size,pack:{label,size,count}})
const eggs=pack('egg','盒',10),ducks=pack('duckegg','盒',10),tray=pack('egg','盘',30),chicken={kind:'chicken',qty:1}
const farm={supplier:1,cost:9600,batch:'家禽'}
const inv=b=>[stockValues(b)[2].qty,stockValues(b)[3].qty,...supplyValues(b).map(x=>x.qty)]
function sample(){
  const b=fresh()
  const save=(k,p)=>change(b,{op:'save',k,p})
  save('suppliers',{name:'农场'})
  save('stores',{name:'门店',rate:0,piece:0})
  for(const [kind,qty,cost] of [['egg',180,115],['duckegg',40,150]])change(b,{op:'receive',p:{kind,supplier:1,batch:kind,qty,cost,date}})
  const lot=k=>b.lots.find(x=>x.kind===k).id
  const eggLot=lot('egg'),duckLot=lot('duckegg')
  for(const [name,cost] of [['盒',80],['托',50],['袋',20],['贴',5]])change(b,{op:'material',p:{name,cost,unit:'个',opening:20}})
  const [box,plate,bag,tag]=b.materials.map(x=>x.id)
  const recipe=material=>[{material,per:1},{material:bag,per:1,mode:'order'}]
  const config=(id,p)=>change(b,{op:'product',id,p:{...b.products.find(p=>p.id===id),...p}})
  config('egg',{recipe:recipe(tag),packs:[{label:'盒',size:10,price:1680,recipe:recipe(box)},{label:'盘',size:30,price:4500,recipe:recipe(plate)}]})
  config('duckegg',{packs:[{label:'盒',size:10,price:2180,recipe:recipe(box)}]})
  config('duck',{recipe:recipe(tag)})
  save('orders',{customer:'李姐',store:2,status:'paid',date,lines:[
    {...pack('egg','盒',10,2),supplier:1,lot:eggLot,batch:'egg',price:1680,cost:115},
    {...ducks,supplier:1,lot:duckLot,batch:'duckegg',price:2180,cost:150},
    {...chicken,...farm,price:13800}
  ]})
  const o=b.orders[0]
  const sources=[{method:'resend',index:0,qty:2},{method:'return',index:1,qty:10},{method:'exchange',index:2,qty:1}]
  const ship={restock:[false,true,true],lines:[{supplier:1,cost:7600},{lot:eggLot}],back:[{key:'L1-'+box,qty:1}]}
  const a={op:'service',action:'send',kind:'mixed',id:o.id,sources,targets:[{kind:'duck',qty:1}],ship}
  function post(action=a){
    const {record}=servicePlan(b,o,action)
    change(b,{...action,credit:record.credit,delta:record.delta})
    return record
  }
  return {b,o,post,a,ship,box,bag,eggLot,duckLot,config}
}
import {buildLedger,summarize,groupRows} from '../src/public/profit.js'
function audit(b){
  const result=summarize(buildLedger(b,true))
  assert.equal(result.profit,stats(b.orders).profit)
  assert.equal(result.refund,stats(b.orders).returned)
  assert.deepEqual(restoreBook(JSON.parse(JSON.stringify(b))),b)
  const s=stats(b.orders)
  for(const packed of [true,false]){
    const rows=productSales(b.orders,packed)
    for(const k of ['net','cost','packaging'])assert.equal(rows.reduce((n,r)=>n+r[k],0),s[k],k)
  }
}
test('破损补两枚、退一盒鸭蛋、土鸡换土鸭，只退款51.80元，成本和客户按原单更新',()=>{
  const {b,o,post,bag}=sample()
  assert.equal(total(o).net,19340)
  const c=post()
  assert.deepEqual(mixAmounts(c),{refund:2180,exchange:13800,newGoods:10800,exchangeDelta:-3000})
  assert.deepEqual([c.delta,c.credit,o.returned,total(o).net,total(o).purchase,total(o).packaging,total(o).profit],[-5180,15980,5180,14160,10130,215,3815])
  assert.deepEqual(caseCosts(o,c),{goods:7830,packing:35,recovered:11180,net:-3315})
  assert.deepEqual(inv(b),[158,40,18,20,18,17])
  assert.equal(c.ship.sharedUses.find(x=>x.material===bag).qty,1)
  assert.deepEqual(b.movements.slice(0,2).map(x=>x.type).sort(),['refund','resend'])
  assert.deepEqual(remainingLines(o).map(x=>[x.kind,x.qty]),[['egg',20],['duck',1]])
  const p=profiles(b)[0]
  assert.deepEqual([p.count,p.net,p.items.egg.qty,p.duck,p.chicken,p.items.duckegg],[1,14160,20,1,0,undefined])
  assert.equal(serviceRows(p.orders).length,1)
  assert.deepEqual(returnState(o).rows.map(r=>r.eligible),[18,0,0,1])
  audit(b)
  change(b,{op:'refund',id:o.id,amount:14160,lost:false,materialsLost:false})
  assert.deepEqual(inv(b),[178,40,20,20,19,18])
  assert.equal(total(o).purchase,230)
  audit(b)
})
test('换贵的商品，退货冲减补收，不回库的旧货保留成本，手调共用袋',()=>{
  const {b,o,a,ship,post,bag}=sample()
  a.targets=[{kind:'duck',qty:2}]
  ship.restock=[false,false,false];ship.back=[];ship.overrides=[{material:bag,qty:0}]
  const c=post()
  assert.equal(c.delta,5620)
  assert.deepEqual([total(o).gross,total(o).net,o.returned,total(o).purchase,total(o).packaging],[24960,24960,0,28830,280])
  assert.deepEqual(inv(b),[158,30,17,20,19,16])
  audit(b)
})
test('同一行拆开补发和退货，按实际拆零数量扣减，整盒补发按包装领用',()=>{
  const {b,o,a,post,eggLot}=sample()
  const group={...a,sources:[{method:'return',index:0,qty:2},{method:'resend',index:0,qty:10,packed:true}],targets:[],ship:{restock:[false,false],lines:[{lot:eggLot}]}}
  const c=post(group)
  assert.equal(c.delta,-336)
  assert.deepEqual(returnState(o).rows.map(r=>[r.base,r.eligible]),[[18,8],[10,10],[1,1]])
  assert.deepEqual(inv(b),[150,30,16,20,18,20])
  audit(b)
})
test('混合待办不扣库，取消释放全部行，重新核对旧货抵扣，禁止重复提交',()=>{
  const {b,o,a,ship,post}=sample()
  const original=inv(b)
  const book={...a,action:'register'}
  post(book)
  assert.deepEqual(returnState(o).rows.map(x=>x.eligible),[18,0,0])
  assert.deepEqual(inv(b),original)
  assert.equal(total(o).net,19340)
  assert.throws(()=>post(book))
  audit(b)
  const req={op:'service',id:o.id,caseId:1}
  change(b,{...req,action:'cancel'})
  post(book)
  const send={...req,action:'send',caseId:2,ship}
  change(b,{op:'refund',id:o.id,amount:1934})
  assert.throws(()=>change(b,{...send,credit:15980,delta:-5180}))
  const c=post(send)
  assert.equal(c.delta,-3582)
  assert.throws(()=>post(send))
  audit(b)
})
test('补发与换入共用批次按合计校验，虚报补发、错误补退及耗材不足均整单拒绝',()=>{
  const {b,o,a,post,ship,bag,eggLot}=sample(),before=structuredClone(b)
  assert.throws(()=>post({...a,targets:[{kind:'egg',qty:160}],ship:{...ship,lines:[{lot:eggLot},{lot:eggLot}]}}),/库存不足/)
  assert.throws(()=>post({...a,ship:{...ship,restock:[true,true,true]}}))
  assert.throws(()=>post({...a,ship:{...ship,overrides:[{material:bag,qty:100}]}}))
  assert.throws(()=>post({...a,sources:[{...a.sources[0],qty:15},{method:'return',index:0,qty:10}],targets:[],ship:{lines:[{lot:eggLot}],restock:[false,false]}}))
  assert.throws(()=>change(b,{...a,delta:-1,credit:15980}))
  assert.deepEqual(b,before)
  post()
  for(const tamper of [c=>c.ship.lines[1].lot=0,c=>c.ship.lines[1].cost++,c=>c.sources[0].credit++,c=>c.sources[2].method='resend',c=>c.delta++]){
    const copy=structuredClone(b);tamper(copy.orders[0].services[0]);assert.throws(()=>restoreBook(copy))
  }
})
test('只退清余量时不产生换入行和额外领料，原单正确全退',()=>{
  const {b,o,a,post}=sample()
  const sources=o.lines.map((l,index)=>({index,method:'return',qty:l.qty}))
  post({...a,sources,targets:[],ship:{restock:[true,true,true],lines:[]}})
  assert.equal(o.status,'refund')
  assert.equal(total(o).net,0)
  assert.deepEqual(inv(b),[180,40,17,20,19,20])
  audit(b)
})

test('利润按实物与实际补退差归属，换出抵扣不虚增销售，补发损耗仅算一次',()=>{
  const {b,post}=sample()
  post()
  const rows=buildLedger(b,true),p=groupRows(rows,'product')
  assert.equal(p.get('duckegg').refund,2180)
  assert.equal(p.get('chicken').refund,3000)
  assert.equal(p.get('duck').net,10800)
  assert.equal(p.get('egg').retained,230)
  assert.deepEqual([summarize(rows).gross,summarize(rows).profit],[19340,3815])
})

test('混合售后一次只登记净退款或净补收，商品成本变化不生成额外资金流水',()=>{
  for(const count of [1,2]){
    const {b,a,post}=sample()
    change(b,{op:'funds',action:'account',type:'微信',account:2,name:'收款微信',opening:30000})
    a.targets=[{kind:'duck',qty:count}]
    const c=post()
    const rows=b.funds.events.filter(x=>x.kind==='auto')
    assert.equal(rows.length,1)
    assert.equal(rows[0].amount,c.delta)
    assert.equal(rows[0].amount,count===1?-5180:5620)
    assert.equal(rows[0].account,2)
    assert.deepEqual(restoreBook(b),b)
  }
})
