import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demo,change,restoreBook,total,stats,dateStr} from '../src/public/domain.js'
import {minute,groupStatus,pendingRefund} from '../src/public/campaigns.js'
import {docsFor,tripState,tripNo,tripTotal,shares,methods,measure,optimize,roadBook,expenseShares} from '../src/public/delivery.js'
import {storeStatement} from '../src/public/storefees.js'
import {portal,previous,reconcile} from '../src/portal.mjs'

const costs={fuel:4000,toll:1200,labor:7500,other:1}
const now=n=>minute(Date.now()+n*60000)
import {storeReport} from '../src/public/storestats.js'
import {buildLedger,summarize,groupRows} from '../src/public/profit.js'
function sample(){
  const db=demo(),day=now(180).slice(0,10)
  let i=1
  function publish(title,stores,price){
    const item={kind:'egg',label:'盒',size:10,price,cap:20}
    change(db,{op:'campaign',action:'create',p:{title,start:now(-20),end:now(120),pickup:now(180),min:1,limit:6,hold:30,stores:[1,2,3],items:[item]}})
    const id=db.campaigns[0].id
    const ids=stores.map(store=>{
      const count=i%2+1
      const input={op:'submit',token:randomUUID(),nonce:randomUUID(),campaign:id,phone:'1810000123'+i++,name:'演练',date:day,store,items:[{...item,count}],sum:price*count}
      return portal(db,'customer','demo',input,null,1).data.submitted
    })
    change(db,{op:'move',to:'paid',ids})
    change(db,{op:'campaign',action:'close',id})
  }
  publish('首团',[1,1,2],2000)
  publish('次团',[1,3],1550)
  const rows=()=>docsFor(db)
  const plan={vehicle:'川E-X1',driver:'李师傅',crew:'王师傅、蒋师傅',start:day+'T09:00',end:day+'T11:00',back:true,docs:rows().map(x=>x.key),stops:[1,2,3],method:'orders',costs}
  const act=(action,args={})=>change(db,{op:'trip',action,...args})
  const shop=(store,a={})=>portal(db,'store','demo',{op:'list',store,rev:1,...a},null,1).data
  const t=()=>db.trips[0]
  const book=()=>act('plan',{p:plan})
  const depart=()=>act('depart',{id:t().id})
  return {db,rows,plan,act,shop,t,book,depart}
}
const sum=a=>a.reduce((n,x)=>n+x,0)
test('跨团同店自动合站，发车和多店签收不重复扣货，费用逐分对齐总账和每一团',()=>{
  const {db,rows,shop,t,book,depart}=sample()
  const before=stats(db.orders,db.expenses).profit
  const stock=JSON.stringify([db.movements,db.supplyMoves])
  assert.equal(rows().length,4)
  book()
  assert.equal(t().stops.length,3)
  assert.equal(stats(db.orders,db.expenses).profit,before)
  assert.ok(rows().every(x=>!x.available))
  assert.throws(book,/已排车/)
  const first=rows()[0].live[0]
  assert.throws(()=>change(db,{op:'move',ids:[first.id],to:'packed'}),/配送管理/)
  depart()
  assert.throws(depart,/已发车/)
  assert.throws(()=>change(db,{op:'move',ids:[first.id],to:'paid'}),/已发车/)
  assert.equal(t().load.length,5)
  assert.equal(tripState(db,t()),'配送中')
  const byId=expenseShares(db)
  assert.equal(byId.size,4)
  const fees=db.expenses.filter(e=>byId.has(e.id))
  assert.equal(sum(fees.map(e=>e.amount)),12701)
  assert.equal(stats(db.orders,db.expenses).profit,before-12701)
  for(const g of db.campaigns){
    const linked=fees.filter(e=>g.expenses.includes(e.id))
    assert.equal(sum(linked.map(e=>e.amount)),sum(shares(t()).filter(l=>l.group===g.id).map(l=>l.cost)))
  }
  assert.equal(shop(1).deliveries.length,2)
  assert.doesNotMatch(JSON.stringify(shop(1).deliveries),/李师傅|川E|fuel|toll|12701|sales|costs|driver/)
  assert.throws(()=>shop(2,{op:'arrive',ids:[first.id]}),/本门店/)
  for(const store of [1,2,3]){
    const ids=shop(store).deliveries.flatMap(d=>d.pending)
    shop(store,{op:'arrive',ids})
    assert.throws(()=>shop(store,{op:'arrive',ids}),/尚未到店/)
    assert.equal(tripState(db,t()),store===3?'已签收':'部分签收')
  }
  assert.equal(JSON.stringify([db.movements,db.supplyMoves]),stock)
  assert.deepEqual(restoreBook(db).trips,db.trips)
})
test('不同分摊方式、尾差、退货后更正和冲销配送成本',()=>{
  const {db,book,depart,act,t}=sample()
  book();depart()
  for(const method of Object.keys(methods)){
    const items=shares({...t(),method})
    assert.equal(sum(items.map(l=>l.cost)),tripTotal(t()))
    if(method==='stores')assert.deepEqual([1,2,3].map(id=>sum(items.filter(l=>l.store===id).map(l=>l.cost))),[4234,4234,4233])
    if(method==='orders')assert.equal(Math.max(...items.map(x=>x.cost))-Math.min(...items.map(x=>x.cost)),1)
  }
  const snapshot=structuredClone(t().load)
  const id=t().id
  const o=db.orders.find(x=>x.id===snapshot[0].id)
  const old=previous(db)
  change(db,{op:'refund',id:o.id,amount:total(o).sum,lost:false})
  reconcile(db,old)
  const report=()=>storeReport(db,o.date,o.date).rows
  const prior=report()
  const before=stats(db.orders,db.expenses).profit
  const adjust=costs=>act('cost',{id,costs,reason:'凭证核对'})
  adjust({...costs,toll:1500})
  assert.deepEqual(t().load,snapshot)
  assert.equal(t().changes.length,1)
  assert.equal(stats(db.orders,db.expenses).profit,before-300)
  const next=report()
  assert.equal(sum(next.map((r,i)=>r.now.delivery-prior[i].now.delivery)),300)
  assert.equal(sum(next.map((r,i)=>r.now.profit-prior[i].now.profit)),-300)
  for(const r of next)assert.equal(r.now.tripDelivery,sum(shares(t()).filter(l=>l.store===r.id).map(l=>l.cost)))
  const fee=t().expenses[0].id
  assert.throws(()=>change(db,{op:'delete',k:'expenses',id:fee}),/分摊/)
  assert.throws(()=>adjust({...costs,toll:-1}),/费用/)
  assert.throws(()=>adjust({...costs,toll:1500}),/没有变化/)
  assert.deepEqual(restoreBook(db).trips,db.trips)
  adjust({fuel:0,toll:0,labor:0,other:0})
  assert.equal(expenseShares(db).size,0)
  assert.equal(stats(db.orders,db.expenses).profit,before+12701)
  assert.equal(sum(report().map(r=>r.now.tripDelivery)),0)
  assert.deepEqual(restoreBook(db).trips,db.trips)
})
test('排车冲突、路线漏站、跨日、取消重排与重叠发车保护',()=>{
  const {db,plan,rows,act,t}=sample()
  const a=rows().filter(x=>x.store===1).map(x=>x.key)
  const b=rows().filter(x=>x.store!==1).map(x=>x.key)
  const add=p=>act('plan',{p:{...plan,...p}})
  assert.throws(()=>add({stops:[1,3]}),/完整路线/)
  assert.throws(()=>add({start:'2020-01-01T08:00'}),/同一提货日/)
  add({docs:a,stops:[1]})
  const id=t().id
  assert.throws(()=>add({docs:b,stops:[2,3]}),/车辆/)
  assert.throws(()=>add({docs:b,stops:[2,3],vehicle:'B',driver:'蒋师傅'}),/人员/)
  act('cancel',{id})
  assert.ok(rows().every(r=>r.available))
  add({docs:a,stops:[1]})
  act('depart',{id:t().id})
  add({docs:b,stops:[2,3],start:plan.start.slice(0,10)+'T12:00',end:plan.start.slice(0,10)+'T13:00'})
  assert.throws(()=>act('depart',{id:t().id}),/车辆/)
  assert.deepEqual(restoreBook(db).trips,db.trips)
})
test('坐标与道路里程、单程及返程最短路线、资料缺失和大路线不变差',()=>{
  const {db}=sample()
  const roads=[[0,1,9],[0,2,2],[0,3,6],[1,2,3],[1,3,2],[2,3,9]].map(([a,b,km])=>({a,b,km}))
  const b=roadBook(db,{depot:'黄舣仓',points:[],roads})
  assert.deepEqual(optimize(b,[1,2,3]),[2,1,3])
  assert.equal(measure(b,[2,1,3]).km,7)
  assert.equal(measure(b,optimize(b,[3,2,1],true),true).km,13)
  assert.throws(()=>roadBook(db,{...b,roads:[...roads,{a:1,b:0,km:9}]}),/重复/)
  assert.throws(()=>optimize(undefined,[1,2]),/缺少/)
  const points=Array.from({length:18},(_,id)=>({id,lat:28.7,lng:105+id*.01}))
  const choices=points.slice(1).map(x=>x.id).reverse()
  const model={points,roads:[]}
  assert.ok(measure(model,optimize(model,choices)).km<measure(model,choices).km)
  assert.equal(measure(model,[1,2]).road,false)
})

test('签收不计佣金，核销后按车次对账，结算后退款追回佣金并保留出车成本',()=>{
  const {db,book,depart,shop,t}=sample()
  book();depart()
  const id=t().load.find(x=>x.store===1).id
  const order=()=>db.orders.find(x=>x.id===id)
  const ledger=()=>storeStatement(db,total,1)
  const profit=()=>stats(db.orders,db.expenses).profit
  const due=ledger().due
  const costs=shares(t())
  shop(1,{op:'arrive',ids:[id]})
  assert.equal(ledger().due,due)
  const clock=Date.now
  try{
    Date.now=()=>clock()+181*60000
    shop(1,{op:'pickup',id,code:order().web.code})
  }finally{Date.now=clock}
  const fee=total(order()).fee
  assert.ok(fee>0)
  assert.equal(ledger().due,due+fee)
  assert.equal(ledger().rows.find(x=>x.tripNo===tripNo(t())).remaining,fee)
  const value=profit(),realized=summarize(buildLedger(db))
  change(db,{op:'storePay',store:1,items:[{id,limit:fee}],amount:fee,credit:0,cash:fee,date:dateStr(),method:'微信',ref:'车次测试'})
  assert.equal(profit(),value)
  assert.deepEqual(summarize(buildLedger(db)),realized)
  assert.equal(ledger().due,due)
  const old=previous(db)
  change(db,{op:'refund',id,amount:total(order()).sum,lost:false})
  reconcile(db,old)
  assert.equal(ledger().credit,fee)
  assert.deepEqual(shares(t()),costs)
  assert.deepEqual(restoreBook(db).trips,db.trips)
})
test('微信门店按配送单查单、签收与上报异常入口不会串团',async()=>{
  const {createRequire}=await import('node:module')
  const require=createRequire(import.meta.url)
  const {book,depart,shop}=sample()
  book();depart()
  const mock={cfg:{mode:'mock',book:'demo'},staff:{store:1},call:async(role,op,a)=>shop(a.store,{...a,op})}
  let page,url,notice
  globalThis.Page=p=>{page={...p,setData(data){Object.assign(this.data,data)}}}
  globalThis.getApp=()=>mock
  globalThis.wx={navigateTo:r=>{url=r.url},showToast:r=>{notice=r.title},showModal:r=>{notice=r.content}}
  try{
    require('../wechat/miniprogram/pages/store/index.js')
    page.accept(shop(1))
    const doc=page.data.deliveries.find(d=>d.ids.length===2)
    const e={currentTarget:{dataset:{index:page.data.deliveries.indexOf(doc)}}}
    page.findDelivery(e)
    assert.deepEqual(new Set(page.data.rows.map(x=>x.id)),new Set(doc.ids))
    page.issue({currentTarget:{dataset:{id:doc.ids[0]}}})
    assert.equal(url,'/pages/request/index?role=store&id='+doc.ids[0])
    page.signDelivery(e)
    assert.equal(page.data.incoming.length,2)
    await page.receive()
    assert.equal(notice,'已确认到货')
    assert.equal(page.data.deliveries.find(d=>d.key===doc.key).state,'已签收')
    assert.equal(page.data.deliveries.find(d=>d.key!==doc.key).state,'配送中')
  }finally{
    delete globalThis.getApp;delete globalThis.Page;delete globalThis.wx
  }
})

test('超时退仓不冲销已发车的线路成本，团购单的待退款状态和账本重启后一致',()=>{
  const real=Date.now
  try{
    const {db,shop,book,depart,t}=sample()
    const day=now(180).slice(0,10)
    change(db,{op:'pickupManage',action:'rules',rules:[{kind:'egg',days:0,time:'23:50'}]})
    book();depart()
    const ids=shop(1).deliveries.flatMap(d=>d.pending)
    shop(1,{op:'arrive',ids})
    const id=ids[0],order=()=>db.orders.find(o=>o.id===id)
    const amount=total(order()).net,expenses=JSON.stringify(db.expenses),loads=JSON.stringify(t().load)
    Date.now=()=>Date.parse(day+'T23:55+08:00')
    const update=(action,args={})=>change(db,{op:'pickupManage',action,id,amount,note:'核对凭证',...args})
    update('tick')
    shop(1,{op:'lateWork',action:'returning',id,note:'已交接'})
    update('resolve',{mode:'stock',materials:true})
    assert.equal(total(order()).net,0)
    assert.equal(groupStatus(db,order()),'待退款')
    assert.deepEqual(pendingRefund(db,order()),{id,amount})
    assert.equal(JSON.stringify(db.expenses),expenses)
    assert.equal(JSON.stringify(t().load),loads)
    const copy=restoreBook(structuredClone(db))
    assert.equal(groupStatus(copy,copy.orders.find(o=>o.id===id)),'待退款')
    update('paid')
    assert.equal(groupStatus(db,order()),'已退款')
    assert.equal(db.campaigns.flatMap(g=>g.refunds).length,0)
  }finally{Date.now=real}
})

test('多团合车利润按原分摊确认，发车、费用更正、退货和重启不重复计费',()=>{
  const {db,book,depart,act,t}=sample()
  book()
  assert.ok(!groupRows(buildLedger(db),'trip').has(t().id))
  depart()
  const check=()=>{
    const rows=buildLedger(db,true),trip=groupRows(rows,'trip').get(t().id)
    assert.equal(trip.trips,1)
    assert.equal(trip.orders,t().load.length)
    assert.equal(trip.direct,stats(t().load.map(l=>db.orders.find(o=>o.id===l.id))).profit-tripTotal(t()))
    assert.equal(summarize(rows).profit,stats(db.orders,db.expenses).profit)
    assert.equal(groupRows(rows,'route').get(trip.lines[0].route).profit,trip.profit)
    for(const l of shares(t())){
      const amounts=trip.lines.filter(v=>v.order.id===l.id).flatMap(v=>v.entries).filter(v=>!v.shared)
      assert.equal(sum(amounts.map(x=>x.amount)),l.cost)
    }
    const realized=groupRows(buildLedger(db),'trip').get(t().id)
    assert.equal(realized.direct,-tripTotal(t()))
    assert.equal(realized.net,0)
  }
  check()
  act('cost',{id:t().id,costs:{...costs,fuel:11},reason:'实际加油'})
  check()
  const id=t().load[0].id
  change(db,{op:'refund',id,amount:total(db.orders.find(o=>o.id===id)).net,lost:false,materialsLost:false})
  check()
  assert.deepEqual(summarize(buildLedger(restoreBook(db),true)),summarize(buildLedger(db,true)))
})

test('不同车辆同线两趟合计，公摊运输费与车次专属支出按来源独立核对',()=>{
  const {db,plan,act,depart,rows}=sample()
  const docs=rows().filter(d=>d.store===1)
  assert.equal(docs.length,2)
  for(const [i,d] of docs.entries()){
    act('plan',{p:{...plan,docs:[d.key],stops:[1],driver:'司机'+i,vehicle:'车辆'+i,crew:'',costs:{...costs,toll:i}}})
    depart()
  }
  const linked=[...groupRows(buildLedger(db,true),'route').values()].filter(r=>r.id)
  assert.equal(linked.length,1)
  const r=linked[0]
  assert.equal(r.trips,2)
  assert.equal(r.tripDelivery,11501+11502)
  assert.equal(r.delivery,r.tripDelivery+r.sharedDelivery)
  assert.equal(r.perTrip,Math.round(r.profit/2))
  assert.equal(r.profit,sum([...groupRows(r.lines,'trip').values()].map(v=>v.profit)))
  assert.equal(r.profit,sum([...groupRows(r.lines,'campaign').values()].map(v=>v.profit)))
})

import {previewSchedule} from '../src/public/scheduler.js'
import {baseRules} from '../src/public/routing.js'
test('同团同店按订单拆分，整盒不拆，先到的完整订单独立签收',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-29T08:30:00+08:00')})
  const {db,rows,shop}=sample(),day=dateStr()
  const act=a=>change(db,a,true)
  act({op:'network',action:'warehouses',p:{name:'备用仓'}})
  act({op:'routing',action:'settings',p:{points:[{id:1,lng:105.48,lat:28.88},{id:-1,lng:105.41,lat:28.88}],rules:baseRules}})
  for(const tag of ['甲','乙']){
    act({op:'motor',action:'vehicle',p:{name:'自有车'+tag,kind:'own',active:true}})
    act({op:'schedule',action:'vehicles',p:{id:db.motor.vehicles.at(-1).id,capacity:1250,volume:2500,base:0,perKm:55}})
    act({op:'motor',action:'driver',p:{name:tag,mode:'order',rate:1200,active:true}})
    act({op:'schedule',action:'drivers',p:{id:db.motor.drivers.at(-1).id,from:'07:00',to:'19:00',days:[1,2,3,4,5,6,7],areas:[]}})
  }
  act({op:'schedule',action:'products',p:{id:'egg',unit:'枚',grams:60,ml:100}})
  const d=rows().find(d=>d.live.length===2)
  const p={day,start:'08:31',buffer:15,priority:'balance',id:0,driver:0,vehicle:0,keys:[d.key],back:false}
  const expected=previewSchedule(db,p)
  assert.deepEqual(expected.splits[0].parts.map(r=>r.cuts[0]).sort(),[10000,20000])
  assert.equal(expected.plans.length,2)
  act({op:'schedule',action:'publish',p,expected})
  const before=previous(db)
  for(const id of db.trips.map(t=>t.id))act({op:'trip',action:'depart',id})
  reconcile(db,before)
  const docs=rows().filter(r=>r.batch)
  assert.equal(docs.length,2)
  shop(1,{op:'arrive',batch:docs[1].key,ids:[docs[1].live[0].id]})
  assert.equal(tripState(db,docs[1].trip),'已签收')
  assert.equal(tripState(db,docs[0].trip),'配送中')
  assert.equal(shop(1).deliveries.filter(d=>d.batch&&d.pending.length).length,1)
  const bad=structuredClone(db)
  bad.transit.splits[0].parts[0].cuts[0]--
  assert.throws(()=>restoreBook(bad))
  assert.deepEqual(restoreBook(db).transit,db.transit)
})

