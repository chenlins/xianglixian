import test from 'node:test'
import assert from 'node:assert/strict'
import {fresh,dateStr,change,restoreBook,total,stats} from '../src/public/domain.js'
import {stockValues,productSales} from '../src/public/stock.js'
import {supplyValues} from '../src/public/materials.js'
import {returnState,remainingLines,multiOptions,returnOptions} from '../src/public/returns.js'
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
  config('egg',{packs:[{label:'盒',size:10,price:1680,recipe:recipe(box)},{label:'盘',size:30,price:4500,recipe:recipe(plate)}]})
  config('duckegg',{packs:[{label:'盒',size:10,price:2180,recipe:recipe(box)}]})
  config('chicken',{recipe:recipe(tag)})
  save('orders',{customer:'李姐',store:2,status:'paid',date,lines:[
    {...pack('egg','盒',10,2),supplier:1,lot:eggLot,batch:'egg',price:1680,cost:115},
    {...ducks,supplier:1,lot:duckLot,batch:'duckegg',price:2180,cost:150}
  ]})
  const o=b.orders[0]
  const sources=[{index:0,qty:10},{index:1,qty:10}]
  const ship={restock:[true,true],lines:[{lot:eggLot},farm],back:[{key:'L0-'+box,qty:1},{key:'L1-'+box,qty:1}]}
  const a={op:'service',action:'send',kind:'exchange',id:o.id,sources,targets:[tray,chicken],ship}
  function post(action=a){
    const {record}=servicePlan(b,o,action)
    change(b,{...action,credit:record.credit,delta:record.delta})
    return record
  }
  return {b,o,post,a,ship,box,bag,eggLot,duckLot,config}
}
function audit(b){
  assert.deepEqual(restoreBook(JSON.parse(JSON.stringify(b))),b)
  const s=stats(b.orders)
  for(const packed of [true,false]){
    const rows=productSales(b.orders,packed)
    for(const k of ['net','cost','packaging'])assert.equal(rows.reduce((n,r)=>n+r[k],0),s[k],k)
  }
}
test('两盒鸡蛋、一盒鸭蛋，换出各一盒换入一盘和一只鸡，只补收一次且保留一盒',()=>{
  const {b,o,post,bag}=sample()
  assert.deepEqual(inv(b),[160,30,17,20,19,20])
  const c=post()
  assert.deepEqual([c.credit,c.delta,total(o).net,total(o).purchase,total(o).packaging,total(o).profit],[3860,14440,19980,14200,175,5605])
  assert.deepEqual(caseCosts(o,c),{goods:13050,packing:75,recovered:2810,net:10315})
  assert.deepEqual(inv(b),[140,40,19,19,18,19])
  assert.equal(c.ship.sharedUses.find(u=>u.material===bag).qty,1)
  assert.deepEqual(remainingLines(o).map(l=>[l.kind,l.qty]),[['egg',10],['egg',30],['chicken',1]])
  const p=profiles(b)[0]
  assert.deepEqual([p.count,p.net,p.items.egg.qty,p.items.egg.times,p.items.chicken.qty,p.items.duckegg],[1,19980,40,1,1,undefined])
  assert.equal(serviceRows(p.orders).length,1)
  audit(b)
})
test('独立回库、按单手调耗材，换入后再退其中一行，剩余共用包装继续使用',()=>{
  const {b,o,post,ship,bag}=sample()
  ship.restock=[true,false];ship.back=[]
  ship.overrides=[{material:bag,qty:2}]
  post()
  assert.deepEqual(inv(b),[140,30,17,19,17,19])
  assert.equal(total(o).packaging,355)
  const items=[{index:2,qty:1,restock:true}]
  const {options,amount}=returnOptions(o,items)
  assert.equal(amount,4500)
  const materials=options.filter(x=>x.released).map(x=>({key:x.m.key,qty:x.released}))
  change(b,{op:'returnItems',id:o.id,items,materials,amount})
  assert.deepEqual(inv(b),[170,30,17,20,17,19])
  assert.equal(total(o).net,15480)
  audit(b)
  change(b,{op:'refund',id:o.id,amount:15480,lost:false,materialsLost:false})
  assert.deepEqual(inv(b),[180,30,18,20,20,20])
  assert.equal(total(o).profit,-1660)
  audit(b)
})
test('多换一退差、一换多、同批不同规格、已换入商品继续换货和全退',()=>{
  const {b,o,a,post,eggLot,duckLot}=sample()
  const r=post({...a,targets:[eggs],ship:{restock:[true,true],lines:[{lot:eggLot}]}})
  assert.equal(r.delta,-2180)
  assert.equal(total(o).net,3360)
  const n=post({...a,sources:[{index:2,qty:10}],targets:[eggs,tray,ducks],ship:{restock:[true],lines:[{lot:eggLot},{lot:eggLot},{lot:duckLot}]}})
  assert.equal(n.delta,6680)
  assert.deepEqual([o.returned,total(o).gross,total(o).net],[2180,12220,10040])
  audit(b)
  change(b,{op:'refund',id:o.id,amount:10040,lost:false,materialsLost:false})
  assert.equal(total(o).net,0)
  assert.deepEqual(inv(b).slice(0,2),[180,40])
  audit(b)
})
test('登记锁定多行，取消可释放，发出沿用新货报价、重新核对旧货余额且不能重复',()=>{
  const {b,o,a,ship,post}=sample()
  const prev=inv(b),book={...a,action:'register'}
  post(book)
  assert.deepEqual(inv(b),prev)
  assert.deepEqual(returnState(o).rows.map(r=>r.eligible),[10,0])
  assert.throws(()=>post(book))
  const req={op:'service',caseId:1,id:o.id}
  change(b,{...req,action:'cancel'})
  assert.deepEqual(returnState(o).rows.map(r=>r.eligible),[20,10])
  post(book)
  b.products[2].packs[1].price=5000
  change(b,{op:'refund',id:o.id,amount:554})
  audit(b)
  const send={...req,caseId:2,action:'send',ship}
  assert.throws(()=>change(b,{...send,credit:3860,delta:14440}))
  assert.equal(post(send).delta,14826)
  assert.throws(()=>post(send))
  assert.equal(total(o).net,19812)
  audit(b)
})
test('最后一件才释放旧单共用袋，按单袋子和新增耗材不重复扣',()=>{
  const {b,o,a,post,bag}=sample()
  assert.equal(multiOptions(o,a.sources).options.some(x=>x.m.material===bag),false)
  a.sources[0].qty=20
  assert.equal(multiOptions(o,a.sources).options.find(x=>x.m.material===bag).max,1)
  a.ship.back.push({key:'S'+bag,qty:1})
  a.ship.overrides=[{material:bag,qty:0}]
  post()
  assert.equal(inv(b)[4],20)
  audit(b)
})
test('重复旧行、批次合计超库、耗材不足、伪造差价均不留半单，恢复校验每行和金额',()=>{
  const {b,o,a,post,ship,eggLot,bag}=sample(),prev=structuredClone(b)
  const huge=pack('egg','盘',30,3)
  assert.throws(()=>post({...a,targets:[huge,huge],ship:{...ship,lines:[{lot:eggLot},{lot:eggLot}]}}),/合计需要/)
  assert.throws(()=>post({...a,sources:[a.sources[0],a.sources[0]]}),/重复/)
  assert.throws(()=>post({...a,ship:{...ship,overrides:[{material:bag,qty:100}]}}),/库存不足/)
  assert.throws(()=>change(b,{...a,delta:1,credit:3860}),/差价/)
  assert.throws(()=>post({...a,targets:[]}))
  assert.deepEqual(b,prev)
  post()
  for(const edit of [c=>c.credit++,c=>c.targets[0].price++,c=>c.ship.lines[0].cost++,c=>c.ship.sharedUses[0].qty++,c=>c.ship.restock[1]=false,c=>c.ship.to--]){
    const copy=structuredClone(b);edit(copy.orders[0].services[0])
    assert.throws(()=>restoreBook(copy))
  }
  audit(b)
})
