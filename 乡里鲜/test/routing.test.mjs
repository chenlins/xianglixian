import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {amap} from '../src/amap.mjs'
import {demo,change,restoreBook,dateStr,shift,total} from '../src/public/domain.js'
import {baseRules,candidates,planRoute,graph,ranked,etaFor,roadSync} from '../src/public/routing.js'
import {portal} from '../src/portal.mjs'
import {docsFor,tripTotal,shares} from '../src/public/delivery.js'
import {buildLedger,summarize} from '../src/public/profit.js'
import {localStock} from '../src/public/network.js'
const day=dateStr(),start=day+'T08:00'
const point=(id,i)=>({id,lng:105.38+i*.01,lat:28.8+i*.02})
const points=[-1,-2,1,2,3,4].map(point)
const edge=(a,b,meters,seconds=600,toll=0)=>({a,b,meters,seconds,toll,source:'manual'})
const settings=(db,r={},ps=points)=>change(db,{op:'routing',action:'settings',p:{points:ps,rules:{...baseRules,...r}}})
function setup(){
  const db=demo()
  change(db,{op:'network',action:'warehouses',p:{name:'分仓'}})
  settings(db)
  const act=a=>change(db,a,true)
  const add=(...args)=>act({op:'routing',action:'road',p:edge(...args)})
  const submit=(store=1,egg=false)=>portal(db,'customer','demo',{op:'submit',token:randomUUID(),nonce:randomUUID(),store,date:day,
    name:'联调',phone:'18100001111',sum:egg?1680:13800,items:[egg?{kind:'egg',size:10,label:'盒',price:1680,count:1}:{kind:'chicken',size:0,label:'只',price:13800,count:1}]},null,1,true).data.submitted
  return {db,act,add,submit}
}
test('高德解析经度在前，距离按米，耗时按秒，路费按分，故障不返回密钥或原始响应',async()=>{
  const key='a'.repeat(32),old=process.env.XLX_AMAP_KEY
  process.env.XLX_AMAP_KEY=key
  try{
    const calls=[]
    const api=amap('',async url=>{
      calls.push(url)
      assert.equal(url.hostname,'restapi.amap.com')
      assert.equal(url.searchParams.get('key'),key)
      return Response.json(url.pathname.endsWith('/geo')?{status:'1',geocodes:[{location:'105.44,28.86'}]}:
        {status:'1',route:{paths:[{distance:'13250',cost:{duration:'854',tolls:'1.25'}}]}})
    },0)
    const x=await api.geocode('测试地址')
    assert.equal(x.lng,105.44)
    const edges=await api.sync('demo',{routing:{points}},[-1,1,2])
    assert.equal(edges.length,6)
    assert.equal(edges[0].toll,125)
    assert.equal(edges[0].seconds,854)
    assert.equal(edges[0].meters,13250)
    assert.equal(calls[1].searchParams.get('show_fields'),'cost')
    assert.equal(calls[1].searchParams.get('origin'),'105.38,28.8')
    const bad=amap('',async()=>{throw Error(key)})
    await assert.rejects(bad.geocode('测试'),e=>!e.message.includes(key))
    await assert.rejects(amap('',async()=>Response.json({status:'1',route:{paths:[{distance:'200'}]}})).driving(points[0],points[1]),/缺失/)
    await assert.rejects(api.sync('demo',{routing:{points}},[-1,99]),/不完整/)
  }finally{if(old===undefined)delete process.env.XLX_AMAP_KEY;else process.env.XLX_AMAP_KEY=old}
})
test('选仓对比道路时间、收费和油耗，区域、库存、耗材作为硬约束',()=>{
  const {db,add,submit,act}=setup()
  add(-1,1,20000,900,0);add(-2,1,3000,300,6000)
  assert.equal(candidates(db,1,[1,2])[0].id,1)
  settings(db,{goal:'fast'})
  submit()
  assert.equal(db.orders[0].wh,2)
  assert.equal(db.orders[0].routeQuote.seconds,300)
  submit(1,true)
  assert.equal(db.orders[0].wh,1)
  act({op:'network',action:'areas',p:{name:'单仓',stores:[1],priority:[1],keywords:''}})
  submit()
  assert.equal(db.orders[0].wh,1)
  assert.equal(restoreBook(db).orders[0].routeQuote.meters,20000)
})
test('路网按方向取值、手工覆盖、修改位置使原路段失效，过期严格模式禁止误发',()=>{
  const {db,add,act,submit}=setup()
  const road={...edge(-1,1,2200),at:Date.now(),source:'amap'}
  assert.throws(()=>act({op:'routing',action:'sync',edges:[road]}),/服务端/)
  act({op:'routing',action:'sync',edges:[road],[roadSync]:true})
  settings(db,{mode:'strict'})
  assert.equal(graph(db)(1,-1),null)
  assert.equal(graph(db)(-1,1).meters,2200)
  assert.equal(graph(db,Date.now()+25*36e5)(-1,1),null)
  assert.throws(()=>submit(2),/有效道路/)
  add(-1,1,3700);assert.equal(graph(db)(-1,1).meters,3700)
  settings(db,{mode:'strict'},points.map(p=>p.id===1?{...p,lat:29}:p))
  assert.equal(db.routing.roads.length,0)
  assert.throws(()=>ranked(db,1,[1]),/道路/)
  assert.throws(()=>settings(db,{},[...points,points[0]]),/重复/)
  assert.throws(()=>settings(db,{speed:0}),/速度/)
})
test('定向多站优化服从最早送达目标，逐段油费、停留、过路费和返程可复核',()=>{
  const {db,add}=setup()
  settings(db,{wait:5,fuel100:8,price:8,mode:'strict',wear:0,hourly:30})
  for(const [a,b,m,s] of [[-1,1,1000,60],[1,2,2000,120],[2,-1,3000,180],[-1,2,4000,60],[2,1,3000,180],[1,-1,3000,180]])add(a,b,m,s,100)
  const docs=[1,2].map(store=>({store,g:{pickup:day+'T10:00'},live:[{wh:1}]}))
  const p={stops:[2,1],start,origin:-1,back:true}
  const j=planRoute(db,docs,p,true)
  assert.deepEqual(j.stops,[1,2])
  assert.deepEqual(j.costs,{fuel:384,toll:300,labor:800,other:0})
  assert.equal(j.end,day+'T08:16')
  assert.equal(j.arrivals[1].at,day+'T08:08')
  docs[1].g.pickup=day+'T08:03'
  assert.deepEqual(planRoute(db,docs,p,true).stops,[2,1])
  assert.equal(planRoute(db,docs,{...p,stops:[1,2]},false).late,1)
  assert.match(etaFor({journey:j,start,sent:day+'T08:05'},2),/08:13/)
})
test('普通订单多仓集货与返程，先预估，发车只入账一次，更正成本与备份校验',()=>{
  const {db,add,submit,act}=setup()
  add(-1,1,200,30);add(-2,2,200,30)
  const ids=[submit(),submit(2)]
  act({op:'move',ids,to:'paid'})
  const before=localStock(db),expense=db.expenses.length
  const docs=docsFor(db).filter(d=>ids.includes(d.live[0]?.id))
  const j=planRoute(db,docs,{start,origin:-1,stops:[2,1],back:true},true)
  assert.deepEqual(j.warehouses,[-1,-2])
  const p={start,end:j.end,origin:-1,stops:j.stops,smart:true,meters:j.meters,forecast:j.amount,costs:{...j.costs,fuel:4400},back:true,vehicle:'演示车',driver:'甲',method:'sales',docs:docs.map(x=>x.key)}
  assert.throws(()=>act({op:'trip',action:'plan',p:{...p,meters:1}}),/重新规划/)
  act({op:'trip',action:'plan',p})
  const id=db.trips[0].id
  assert.equal(db.expenses.length,expense)
  assert.throws(()=>act({op:'move',ids,to:'packed'}),/排车/)
  assert.equal(restoreBook(db).trips[0].journey.amount,j.amount)
  act({op:'trip',action:'depart',id})
  assert.throws(()=>act({op:'trip',action:'depart',id}))
  assert.equal(db.expenses.length,expense+2)
  assert.deepEqual(localStock(db),before)
  act({op:'trip',action:'cost',id,costs:{...p.costs,other:17},reason:'核实费用'})
  const t=db.trips[0]
  assert.equal(shares(t).reduce((s,l)=>s+l.cost,0),tripTotal(t))
  const amounts=summarize(buildLedger(db,true).filter(x=>x.trip===id))
  assert.equal(amounts.tripDelivery,tripTotal(t))
  assert.equal(amounts.delivery,tripTotal(t)+amounts.sharedDelivery)
  assert.equal(db.expenses.length,expense+2)
  assert.equal(restoreBook(db).trips[0].journey.amount,j.amount)
  const copy=structuredClone(db)
  copy.trips[0].journey.legs[0].meters++
  assert.throws(()=>restoreBook(copy),/不一致/)
})
test('离线八站路线包含所有门店，缺少定位时不虚构道路公里数',()=>{
  const {db}=setup()
  const ids=[1,2,3,4,5,6,7,8]
  const docs=ids.map(store=>({store,g:{pickup:day+'T20:00'},live:[{wh:1}]}))
  const p={start,stops:ids,back:false,origin:-1}
  assert.throws(()=>planRoute(db,docs,p,true))
  for(const id of ids.slice(4))db.stores.push({id,name:'点'+id})
  settings(db,{},[-1,...ids].map(point))
  const j=planRoute(db,docs,p,true)
  assert.deepEqual(new Set(j.stops),new Set(ids))
  assert.equal(j.estimated,true)
  assert.equal(j.legs.length,8)
})
