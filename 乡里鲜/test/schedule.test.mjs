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
import {cargoOf,previewSchedule,enforceSchedule,needs} from '../src/public/scheduler.js'
function sample(){
  const {db,act,submit}=setup()
  const motor=(action,p,id)=>act({op:'motor',action,p,id})
  const set=(action,p)=>act({op:'schedule',action,p})
  function car(name,capacity=3200,volume=9000,perKm=80){
    motor('vehicle',{name,kind:'own',active:true})
    const v={id:db.motor.vehicles.at(-1).id,capacity,volume,perKm,base:100}
    set('vehicles',v)
    return v
  }
  function driver(name,areas=[],from='07:00',to='20:00',rate=3000){
    motor('driver',{name,mode:'trip',rate,active:true})
    const d={id:db.motor.drivers.at(-1).id,areas,days:[1,2,3,4,5,6,7],from,to}
    set('drivers',d)
    return d
  }
  const chicken={id:'chicken',unit:'只',grams:2500,ml:4500}
  set('products',chicken)
  const add=(store,egg=false)=>{
    const id=submit(store,egg)
    act({op:'move',ids:[id],to:'paid'})
    return 'PS-'+id+'-'+store
  }
  const request=(keys,extra={})=>({day,keys,start:'08:00',buffer:15,id:0,back:false,driver:0,vehicle:0,priority:'balance',...extra})
  const plan=p=>previewSchedule(db,p)
  const publish=(p,expected=plan(p))=>act({op:'schedule',action:'publish',p,expected})
  return {car,driver,add,set,motor,request,db,act,plan,publish,chicken}
}
test('同时两车两司机，避免超重，发布不动库存现金，备份可恢复',()=>{
  const s=sample()
  s.car('甲车');s.car('乙车');s.driver('张');s.driver('王')
  const p=s.request([s.add(1),s.add(2)]),d=s.plan(p)
  assert.equal(d.plans.length,2)
  assert.equal(new Set(d.plans.map(x=>x.start)).size,1)
  assert.equal(new Set(d.plans.map(x=>x.driver)).size,2)
  assert.equal(new Set(d.plans.map(x=>x.vehicle)).size,2)
  const before=structuredClone(s.db)
  s.publish(p,d)
  assert.deepEqual(s.db.funds,before.funds)
  assert.deepEqual(localStock(s.db),localStock(before))
  assert.deepEqual(s.db.orders,before.orders)
  assert.deepEqual(restoreBook(s.db).schedule,s.db.schedule)
  assert.throws(()=>s.publish(p,d))
  const bad=structuredClone(s.db);bad.schedule.jobs[0].capacity=1
  assert.throws(()=>restoreBook(bad))
})
test('司机覆盖区域和班次为硬条件，优先使用区内更低费用车辆',()=>{
  const s=sample()
  s.act({op:'network',action:'areas',p:{name:'东区',stores:[1],keywords:'',priority:[1]}})
  s.car('贵',5000,9000,600);const c=s.car('省',5000,9000,50)
  const right=s.driver('东',[1],'08:40'),wrong=s.driver('西',[0])
  const key=s.add(1)
  const x=s.plan(s.request([key],{priority:'cost'}))
  assert.equal(x.plans[0].driver,right.id)
  assert.equal(x.plans[0].vehicle,c.id)
  assert.ok(x.plans[0].start.endsWith('08:40'))
  assert.match(s.plan(s.request([key],{driver:wrong.id})).skipped[0].reason,/区域/)
  assert.ok(s.plan(s.request([key],{start:'19:59'})).skipped.length)
  assert.throws(()=>s.set('drivers',{...right,from:'23:59'}))
})
test('同一车组返仓后可再出车，保留装车间隔，关闭返仓不重复派车',()=>{
  const s=sample();s.car('A');s.driver('李')
  const keys=[s.add(1),s.add(2)]
  assert.equal(s.plan(s.request(keys)).plans.length,1)
  const p=s.request(keys,{back:true}),d=s.plan(p)
  assert.equal(d.plans.length,2)
  assert.ok(Date.parse(d.plans[1].start+'Z')>=Date.parse(d.plans[0].end+'Z')+15*60000)
  s.publish(p,d)
  assert.equal(s.db.trips.length,2)
})
test('蛋盒基础量、实称斤、部分数量、无参数与容积不足',()=>{
  const s=sample();s.car('小',3000,500);s.driver('甲')
  const key=s.add(1,true)
  assert.match(s.plan(s.request([key])).skipped[0].reason,/参数/)
  s.set('products',{id:'egg',unit:'枚',grams:55,ml:70})
  const x=needs(s.db,day).find(x=>x.key===key)
  assert.equal(x.load.grams,550)
  assert.equal(x.load.ml,700)
  assert.match(s.plan(s.request([key])).skipped[0].reason,/容积/)
  const d=cargoOf(s.db,[{store:1,live:[{id:38,lines:[{kind:'chicken',unit:'只',qty:1,scale:{actual:5.6,unit:'斤',base:2}}]}]}])
  assert.equal(d.grams,1400)
  assert.equal(d.ml,4500)
})
test('临时加单与改派整趟原子更新，超载、报价篡改或容量下调均受拦截',()=>{
  const s=sample(),v=s.car('小'),v2=s.car('大',10000,18000)
  const d=s.driver('甲'),d2=s.driver('乙')
  const initial=s.request([s.add(1)],{vehicle:v.id,driver:d.id})
  s.publish(initial)
  const id=s.db.trips[0].id,key=s.add(2),before=structuredClone(s.db)
  const next=s.request([key],{id,vehicle:v.id,driver:d.id})
  assert.throws(()=>s.publish(next))
  assert.deepEqual(s.db,before)
  Object.assign(next,{vehicle:v2.id,driver:d2.id})
  const fake=s.plan(next)
  fake.plans[0].quote.amount=1
  assert.throws(()=>s.publish(next,fake))
  s.publish(next)
  assert.equal(s.db.trips.length,1)
  const t=s.db.trips[0],j=s.db.schedule.jobs[0]
  assert.equal(t.driver,'乙');assert.equal(j.ids.length,2)
  assert.equal(j.history.length,1)
  assert.equal(j.grams,5000)
  assert.throws(()=>enforceSchedule(s.db,t,true,day+'T22:00'),/工作时间/)
  s.set('vehicles',{...v2,capacity:3000})
  assert.throws(()=>s.act({op:'trip',action:'depart',id}),/载重/)
  assert.deepEqual(s.db.orders,before.orders)
})
test('已有车次和临时新增任务不重叠，缺坐标及过晚任务返回明确原因',()=>{
  const s=sample();s.car('一');s.driver('一')
  s.publish(s.request([s.add(1)]))
  const t=s.db.trips[0]
  const p=s.request([s.add(2)])
  const x=s.plan(p)
  assert.ok(x.plans[0].start>=t.end)
  const timed=s.plan({...p,start:'17:59'})
  assert.match(timed.skipped[0].reason,/准时|路段/)
  s.db.routing.points=s.db.routing.points.filter(x=>x.id!==2)
  assert.match(s.plan(p).skipped[0].reason,/路段/)
})
test('司机休息日、停用车辆、重复选单与不匹配规格不可发布',()=>{
  const s=sample(),v=s.car('A'),d=s.driver('张')
  const k=s.add(1)
  assert.throws(()=>s.plan(s.request([k,k])))
  assert.throws(()=>s.set('products',{...s.chicken,unit:'件'}))
  s.set('drivers',{...d,days:[(new Date(day+'T00:00Z').getUTCDay()||7)%7+1]})
  assert.throws(()=>s.plan(s.request([k])),/司机/)
  s.motor('vehicle',{name:'A',kind:'own',active:false},v.id)
  assert.throws(()=>s.plan(s.request([k])),/车辆/)
})

