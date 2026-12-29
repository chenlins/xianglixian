import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demo,dateStr,change,total,stats,restoreBook} from '../src/public/domain.js'
import {minute,progress,reservations,buyList,manifests,due} from '../src/public/campaigns.js'
import {balanceRows} from '../src/public/stock.js'
import {supplyValues} from '../src/public/materials.js'
import {portal,previous,reconcile} from '../src/portal.mjs'
import {storeStatement} from '../src/public/storefees.js'
const egg={kind:'egg',price:1450,cap:12,label:'盒',size:10}
const bird={kind:'chicken',price:12000,cap:10,label:'只',size:0}
const token=randomUUID()
const t=n=>minute(Date.now()+60000*n)
const setup=(params={})=>{
  const db=demo()
  const p={title:'周六团',start:t(-10),end:t(40),pickup:t(90),hold:20,limit:5,min:2,stores:[1,2],items:[egg,bird],...params}
  change(db,{op:'campaign',action:'create',p})
  const id=db.campaigns[0].id
  const act=(action,args={})=>change(db,{op:'campaign',action,id,...args})
  const person=(a={})=>portal(db,'customer','demo',{op:'browse',token,...a},null,1,true).data
  const shop=(a={})=>portal(db,'store','demo',{op:'list',store:1,rev:1,...a},null,1).data
  const join=(items=[{...egg,count:2}],args={})=>person({op:'submit',items,sum:items.reduce((n,x)=>n+x.count*x.price,0),store:1,campaign:id,nonce:randomUUID(),date:p.pickup.slice(0,10),name:'测试用户',phone:'18100002222',...args}).submitted
  const pay=(...ids)=>change(db,{op:'move',ids,to:'paid'})
  return {db,id,act,person,shop,join,pay,g:()=>db.campaigns[0],o:id=>db.orders.find(o=>o.id===id)}
}
test('活动范围、开团时间、价格、限购、跨门店与跨账号、重复提交',()=>{
  assert.throws(()=>setup({min:23}),/成团/)
  assert.throws(()=>setup({start:t(42)}),/时间/)
  assert.throws(()=>setup({start:t(10)}).join(),/开团/)
  const {db,id,join,act}=setup({limit:2})
  assert.throws(()=>join(undefined,{store:3}),/门店/)
  assert.throws(()=>join([{...egg,count:1,price:1}]),/价格/)
  assert.throws(()=>join([{...egg,count:1.5}]),/整份/)
  const nonce=randomUUID()
  const n=join(undefined,{nonce})
  assert.equal(join(undefined,{nonce}),n)
  assert.throws(()=>join(undefined,{store:2,token:randomUUID()}),/限购/)
  assert.throws(()=>join(undefined,{phone:'18100002223'}),/限购/)
  assert.throws(()=>act('edit'),/订单/)
  assert.throws(()=>change(db,{op:'delete',k:'orders',id:n}),/锁定/)
  assert.equal(db.orders[0].campaign,id)
  assert.equal(restoreBook(db).orders[0].campaign,id)
})
test('预占减少零售可售，保护批次报损及耗材；取消和超时释放，付款不重复扣',()=>{
  const {db,join,person,pay,act,o}=setup()
  const avail=()=>person().products.find(x=>x.id==='egg').available
  const n=avail(),a=join()
  assert.equal(avail(),n-20)
  const lot=balanceRows(db).find(x=>x.id===o(a).lines[0].lot)
  assert.equal(reservations(db).lots.get(lot.id),20)
  assert.throws(()=>change(db,{op:'adjust',p:{type:'loss',lot:lot.id,qty:lot.qty,note:'冲突'}}),/预占/)
  assert.throws(()=>change(db,{op:'supply',p:{type:'loss',material:283,qty:100,date:dateStr(),note:'冲突'}}),/预占/)
  assert.equal(reservations(db).supplies.get(287),1)
  person({op:'cancel',id:a})
  assert.equal(avail(),n)
  const b=join()
  const now=Date.now
  try{
    Date.now=()=>now()+21*60000
    assert.ok(due(db))
    assert.throws(()=>pay(b),/到期/)
    act('tick')
    assert.equal(o(b).status,'cancel')
    assert.equal(avail(),n)
  }finally{Date.now=now}
  const c=join()
  pay(c)
  assert.equal(reservations(db).lots.size,0)
  assert.equal(avail(),n-20)
})
test('未成团按已收款份数判断，撤销待收款、自动回库、单独确认退款及恢复',()=>{
  const {db,join,person,act,pay,g,o,shop}=setup({min:3})
  const a=join(),b=join()
  pay(a)
  assert.equal(progress(db,g()).paid,2)
  assert.equal(shop().orders.some(o=>o.id===a),false)
  assert.throws(()=>change(db,{op:'move',ids:[a],to:'packed'}),/成团/)
  const now=Date.now
  try{Date.now=()=>now()+41*60000;act('tick');act('tick')}finally{Date.now=now}
  assert.equal(g().result,'failed')
  assert.equal(o(b).status,'cancel')
  assert.equal(o(a).status,'refund')
  assert.equal(total(o(a)).profit,0)
  assert.equal(supplyValues(db).find(x=>x.id===283).qty,100)
  assert.equal(person().orders.find(x=>x.id===a).pending,2900)
  assert.equal(g().refunds.length,1)
  const args={order:a,amount:2900,note:'凭证 001'}
  act('confirm',args)
  assert.throws(()=>act('confirm',args),/重复/)
  assert.equal(person().orders.find(x=>x.id===a).pending,0)
  assert.deepEqual(restoreBook(db).campaigns,db.campaigns)
  const bad=structuredClone(db);bad.campaigns[0].refunds[0].amount--
  assert.throws(()=>restoreBook(bad),/退款/)
})
test('多店截单、预售缺口、改供货商、分批到货、配送、到店、核销、佣金结算与退货',()=>{
  const {db,join,person,act,pay,g,o,shop}=setup({pickup:t(120)})
  const a=join([{...egg,count:1},{...bird,count:2}]),b=join([{...egg,count:1}],{store:2})
  pay(a,b);act('close')
  assert.equal(g().result,'won')
  assert.throws(()=>act('close'),/结束/)
  assert.equal(shop().orders.some(x=>x.id===b),false)
  assert.equal(manifests(db,g())[0].lines.length,2)
  const need=()=>buyList(db,g()).find(x=>x.id==='chicken')
  assert.equal(need().need,2)
  const ship=store=>act('delivery',{store,amount:800,note:'川E · 测试配送'})
  assert.throws(()=>ship(1),/采购/)
  const buy=()=>act('buy',{eta:dateStr(),lines:[{supplier:6,kind:'chicken',cost:8800,qty:2}]})
  buy();assert.throws(buy,/缺口/)
  assert.equal(need().open,2)
  const receive=(batch,cost)=>change(db,{op:'purchase',action:'receive',id:g().purchases[0],date:dateStr(),items:[{kind:'chicken',qty:1,cost,batch}]})
  receive('A',8800)
  assert.equal(need().need,0)
  receive('B',8900)
  assert.equal(need().filled,2)
  assert.equal(total(o(a)).purchase,18850)
  ship(1);ship(2)
  assert.equal(db.expenses.filter(x=>g().expenses.includes(x.id)).length,2)
  assert.throws(()=>ship(1),/待配送/)
  const report=()=>stats([o(a),o(b)],db.expenses.filter(e=>g().expenses.includes(e.id)))
  const profit=report().profit
  shop({op:'arrive',ids:[a]})
  const ticket=person().orders.find(x=>x.id===a).ticket
  const pickup=()=>shop({op:'pickup',ticket,id:a})
  assert.throws(pickup,/提货时间/)
  const now=Date.now
  try{Date.now=()=>now()+121*60000;pickup()}finally{Date.now=now}
  assert.equal(o(a).status,'done')
  const fee=total(o(a)).fee
  change(db,{op:'storePay',store:1,items:[{id:a,limit:fee}],amount:fee,credit:0,cash:fee,date:dateStr(),method:'微信',ref:'本团佣金'})
  assert.equal(report().profit,profit)
  const before=previous(db)
  change(db,{op:'refund',id:a,amount:25450,lost:false})
  reconcile(db,before)
  assert.equal(storeStatement(db,total,1).credit,fee)
  assert.equal(manifests(db,g())[0].orders.length,0)
  assert.equal(progress(db,g()).paid,4)
  assert.deepEqual(restoreBook(db).campaigns,db.campaigns)
})
test('库存商品可选缺口预售，两批各到一盒，配货后按批次分摊包装且不重复领袋',()=>{
  const {db,act,pay,g,join,o}=setup({items:[{...egg,preorder:true}]})
  for(const l of balanceRows(db).filter(l=>l.kind==='egg'))change(db,{op:'adjust',p:{type:'loss',lot:l.id,qty:l.qty,note:'演练无货'}})
  const a=join()
  pay(a);act('close')
  const used=()=>supplyValues(db).map(m=>m.qty)
  const before=used()
  assert.equal(buyList(db,g())[0].need,20)
  act('buy',{eta:dateStr(),lines:[{kind:'egg',supplier:6,cost:100,qty:20}]})
  for(const batch of ['01','02'])change(db,{op:'purchase',action:'receive',id:g().purchases[0],date:dateStr(),items:[{kind:'egg',qty:10,cost:100,batch}]})
  assert.deepEqual(used(),before)
  assert.equal(buyList(db,g())[0].filled,20)
  assert.equal(total(o(a)).purchase,2000)
  assert.equal(total(o(a)).sum,2900)
  assert.deepEqual(o(a).lines.map(l=>l.pack.count),[1,1])
  assert.deepEqual(restoreBook(db).campaigns,db.campaigns)
})
test('现货不足且未开放缺口预售时拒绝接单，多个团共享库存，取消后回补',()=>{
  const {db,join,act,pay,o}=setup({min:1})
  const lot=balanceRows(db).find(x=>x.kind==='egg')
  for(const l of balanceRows(db).filter(l=>l.kind==='egg'))change(db,{op:'adjust',p:{type:'loss',lot:l.id,qty:l.id===lot.id?l.qty-20:l.qty,note:'仅余两盒'}})
  const a=join()
  assert.throws(()=>join([{...egg,count:1}],{token:randomUUID(),phone:'18100003333'}),/库存/)
  pay(a);act('void')
  assert.equal(o(a).status,'refund')
  assert.equal(balanceRows(db).find(l=>l.id===lot.id).qty,20)
})
test('微信页面逻辑从打开团购到提交、查看待成团、门店查看本店分货',async()=>{
  const {createRequire}=await import('node:module')
  const require=createRequire(import.meta.url)
  const {db,act,pay,person,shop}=setup()
  const storage=new Map()
  const mock={cfg:{mode:'mock',book:'demo'},local:k=>storage.get(k),save:(k,v)=>storage.set(k,v),clear:k=>storage.delete(k),
    customer:async(op,a)=>({...person({op,...a}),nextNonce:randomUUID()})}
  let page,url,error
  globalThis.Page=p=>{page={...p,setData(data){Object.assign(this.data,data)}}}
  globalThis.getApp=()=>mock
  globalThis.wx={navigateTo:r=>{url=r.url},showToast:r=>{error=r.title},showModal:r=>{error=r.content}}
  try{
    require('../wechat/miniprogram/pages/shop/index.js')
    page.onLoad();await page.refresh()
    assert.equal(page.data.deals[0].open,true)
    page.join({currentTarget:{dataset:{index:0}}})
    page.dealQty({currentTarget:{dataset:{index:0}},detail:{value:'2'}})
    assert.equal(page.data.dealTotal,'¥29.00')
    page.setData({name:'页面回归',phone:'18100009999'})
    await page.submitDeal()
    assert.equal(error,undefined)
    const {id,store}=db.orders[0]
    assert.equal(url,'/pages/detail/index?id='+id)
    pay(id)
    require('../wechat/miniprogram/pages/detail/index.js')
    page.onLoad({id});await page.refresh()
    assert.equal(page.data.o.label,'待成团')
    assert.equal(page.data.o.ticket,undefined)
    act('close');await page.refresh()
    assert.ok(page.data.o.ticket)
    require('../wechat/miniprogram/pages/store/index.js')
    page.accept(shop({store}))
    assert.match(page.data.campaigns[0].lines,/鸡蛋/)
    assert.equal(page.data.campaigns[0].status,'已成团')
  }finally{
    delete globalThis.getApp;delete globalThis.Page;delete globalThis.wx
  }
})
