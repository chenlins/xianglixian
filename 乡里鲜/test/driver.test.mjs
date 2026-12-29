import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createRequire} from 'node:module'
import {advance,sample,estimates,hour,meters} from '../src/telemetry.mjs'
import {drivers,photo} from '../src/driver.mjs'
const now=Date.parse('2026-12-29T08:00:00+08:00')
const p=(s,lng=105.45)=>({lat:28.88,lng,accuracy:8,at:now+s*1000})
test('定位拒绝跨任务、超时、精度不够或非法坐标',()=>{
  for(const item of [p(-7201),p(12),p(0,200),p(0,NaN),{...p(0),accuracy:102},{...p(0),lat:-94}]){
    assert.equal(sample(item,now-3*hour,now),null)
  }
  assert.equal(sample(p(-1),now,now),null)
  assert.deepEqual(sample(p(0),now,now),p(0))
})
test('去掉重复、漂移、乱序和跳点，长空档不虚增路程',()=>{
  let first=advance(null,p(0))
  assert.equal(advance(first,p(0)),null)
  assert.equal(advance(first,p(-10)),null)
  assert.equal(advance(first,p(8,106)),null)
  first=advance(first,p(9,105.45001))
  assert.equal(first.distance,0)
  const next=advance(first,p(18,105.451))
  assert.equal(next.distance,Math.round(meters(first,p(18,105.451)))+1)
  const end=advance(next,p(240,105.47))
  assert.equal(end.distance,next.distance)
  assert.equal(end.breaks,1)
  assert.equal(end.cut,1)
})
test('定位过期回到计划，打卡、交货和签收按站独立',()=>{
  const b={orders:[{id:1},{id:2}],routeBook:{points:[{id:1,...p(0,105.456)},{id:2,...p(0,105.459)}]}}
  const t={sent:'2026-12-29T08:00',end:'2026-12-29T11:00',stops:[1,2],load:[{store:1,id:1},{store:2,id:2}]}
  const eta=estimates(b,t,p(0),[],now,false)
  assert.match(eta[1],/动态预计/)
  assert.ok(eta[2]>eta[1])
  assert.match(estimates(b,t,p(-121),[],now,false)[1],/按计划/)
  const events=[{kind:'check',store:1,at:now}]
  assert.match(estimates(b,t,p(0),events,now,false)[1],/打卡|已到店/)
  events.push({kind:'proof',store:1,at:now})
  assert.match(estimates(b,t,p(0),events,now,false)[1],/待门店签收/)
  b.orders[0].arrived=true
  assert.equal(estimates(b,t,p(0),events,now,false)[1],'')
})
test('轨迹按 30 天清理，凭证按 90 天清理，恢复仅影响当前公司',()=>{
  const sql=new DatabaseSync(':memory:')
  const service=drivers(sql,()=>{},()=>{},()=>{},()=>now)
  for(const [book,age] of [['demo',31],['demo2',91],['demo3',10]]){
    sql.prepare('INSERT INTO driver_events(book,at) VALUES(?,?)').run(book,now-age*24*hour)
    sql.prepare('INSERT INTO driver_gps(book,at) VALUES(?,?)').run(book,now-age*24*hour)
  }
  service.purge()
  const list=t=>sql.prepare('SELECT book FROM driver_'+t+' ORDER BY book').all().map(r=>r.book)
  assert.deepEqual(list('gps'),['demo3'])
  assert.deepEqual(list('events'),['demo','demo3'])
  service.guard('demo',{op:'restore'})
  assert.deepEqual(list('events'),['demo3'])
  sql.close()
})
test('拒绝伪装图片和超大凭证',()=>{
  for(const file of [null,'data:text/html,test',Buffer.from('<svg></svg>').toString('base64'),'a'.repeat(720001)])assert.throws(()=>photo(file))
})
test('小程序仅在授权后采集，离线暂存、补传、暂停和卸载',async()=>{
  const req=createRequire(new URL('../wechat/miniprogram/app.js',import.meta.url))
  let pg,listen,consent=false,stops=0,online=false,received=[]
  const task={id:3,generation:'k',canTrack:true,until:Date.now()+hour,depots:[],stops:[],events:[],distance:0}
  const app={cfg:{book:'demo',mode:'mock'},call:async(_,op,v)=>{
    if(op==='list')return {tasks:[task],rev:2}
    assert.equal(op,'gps');assert.equal(v.generation,'k')
    if(!online)throw Error('offline')
    received.push(...v.points)
    return {distance:0,at:received[0].at}
  }}
  globalThis.getApp=()=>app
  globalThis.Page=p=>{pg=p}
  globalThis.wx={
    showModal:x=>x.success({confirm:consent}),startLocationUpdate:x=>x.success(),
    startLocationUpdateBackground:x=>x.success(),onLocationChange:f=>{listen=f},
    offLocationChange:f=>{assert.equal(f,listen);listen=null},stopLocationUpdate:()=>stops++,
    getLocation:x=>x.success({latitude:28.88,longitude:105.41,accuracy:15})
  }
  req('./pages/driver/index.js')
  pg.setData=d=>Object.assign(pg.data,d)
  pg.onLoad();pg.visible=true;await pg.refresh()
  const event={currentTarget:{dataset:{mode:'fg'}}}
  await pg.start(event);assert.ok(!listen)
  consent=true
  await pg.start(event);await new Promise(r=>setImmediate(r))
  assert.equal(pg.queue.length,1)
  pg.onHide();pg.last=0;listen({latitude:29,longitude:105,accuracy:25})
  assert.equal(pg.queue.length,1)
  online=true;await pg.flush()
  assert.equal(received.length,1)
  pg.pause();assert.equal(stops,1);assert.ok(!listen)
  await pg.start({currentTarget:{dataset:{mode:'bg'}}})
  pg.onUnload();assert.equal(stops,2);assert.ok(!listen)
})
