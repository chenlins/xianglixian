import {previewSchedule} from '../src/public/scheduler.js'
import {charges} from '../src/public/motor.js'
// 使用本次生成的临时数据库和随机端口，只有测试进程的四个服务都已启动才会提交订单。
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {dirname,basename,resolve,join} from 'node:path'
import {mkdtempSync,readFileSync,existsSync,unlinkSync,rmdirSync} from 'node:fs'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {dateStr} from '../src/public/domain.js'
const folder=mkdtempSync(join(tmpdir(),'xlx-relay-'))
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
const secret=randomUUID()
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,['--import',code,'src/server.mjs'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,
    env:{...process.env,XLX_AMAP_KEY:key,XLX_PORT:String(port),XLX_DATA:folder,XLX_PAY_LIVE:'',XLX_PAY_DEMO:'on',XLX_WX_APPID:'',XLX_WX_SECRET:''}
  })
  await new Promise((yes,no)=>{
    const watchdog=setTimeout(()=>no(Error('测试服务启动超时')),8000)
    service.on('error',no)
    service.on('exit',()=>{clearTimeout(watchdog);no(Error('测试端口被占用或服务启动失败'))})
    let response=''
    service.stdout.setEncoding('utf8')
    service.stdout.on('data',s=>{
      response+=s
      if([0,1,2,3].every(i=>response.includes(base(i)))){clearTimeout(watchdog);yes()}
    })
  })
  const action=session?'login':'setup'
  const res=await globalThis.fetch(base(0)+'/session',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify({action,name:'测试店主',login:'owner',password:secret})})
  assert.equal(res.status,200)
  session=(await res.json()).token
}
async function stop(){
  const proc=service
  if(!proc||proc.exitCode!==null||proc.signalCode)return
  const exit=once(proc,'exit')
  const watchdog=setTimeout(()=>proc.kill(),6000)
  try{await fetch(base(0)+'/quit',{method:'POST',headers:{'x-local-key':readFileSync(join(folder,'local.key'),'utf8')}})}
  catch{proc.kill()}
  await exit
  clearTimeout(watchdog)
}
const read=async()=>await (await fetch(base(0)+'/api/demo')).json()
const send=(n,body)=>fetch(base(n)+'/api/demo',{method:'POST',headers:{'content-type':'application/json',origin:base(n)},body:JSON.stringify(body)})
async function post(n,body,status=200){
  const res=await send(n,body)
  const data=await res.json()
  assert.equal(res.status,status,data.error)
  return data
}
const admin=async a=>post(0,{...a,rev:(await read()).rev})
import {planRoute,baseRules} from '../src/public/routing.js'
import {docsFor,tripTotal} from '../src/public/delivery.js'
import {restoreBook} from '../src/public/domain.js'
import {summarize,buildLedger} from '../src/public/profit.js'
import {localStock} from '../src/public/network.js'
const fixture=()=>{
  const Original=Date,day=new Original(Original.now()+28800000).toISOString().slice(0,10)
  const offset=Original.parse(day+'T08:30:00+08:00')-Original.now()
  globalThis.Date=class extends Original{constructor(...a){super(...(a.length?a:[Original.now()+offset]))}static now(){return Original.now()+offset}}
  globalThis.fetch=async url=>{
    if(url.hostname!=='restapi.amap.com'||!url.searchParams.get('key'))throw Error('测试仅接受高德请求')
    if(url.pathname==='/v3/geocode/geo')return Response.json({status:'1',geocodes:[{location:'105.4261,28.8844',level:'门牌号',formatted_address:'演示测试点'}]})
    if(url.pathname!=='/v5/direction/driving'||url.searchParams.get('show_fields')!=='cost')throw Error('路径错误')
    const from=url.searchParams.get('origin')
    if(from.startsWith('105.9,'))return Response.json({status:'0',infocode:'10003'})
    return Response.json({status:'1',route:{paths:[{distance:from.startsWith('105.41,')?'18000':'2100',cost:{duration:'400',tolls:'2.5'}}]}})
  }
}
const code='data:text/javascript,'+encodeURIComponent('('+fixture.toString()+')()')
const key=randomUUID().replaceAll('-','')
const geo=async (body,status=200,book='demo')=>{
 const r=await fetch(base(0)+'/amap/'+book,body?{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify(body)}:{})
 const d=await r.json()
 assert.equal(r.status,status,d.error)
 assert.ok(!JSON.stringify(d).includes(key))
 return d
}
try{
 await boot()
 assert.equal((await globalThis.fetch(base(0)+'/amap/demo')).status,401)
 assert.ok((await geo()).configured)
 const address=await geo({action:'geocode',address:'演示测试点'})
 assert.equal(address.lat,28.8844)
 await admin({op:'network',action:'warehouses',p:{name:'分仓'}})
 const points=[-1,-2,1,2,3].map((id,i)=>({id,lng:[105.41,105.4261,105.45,105.47,105.9][i],lat:28.8844}))
 await admin({op:'routing',action:'settings',p:{points,rules:{...baseRules,mode:'strict'}}})
 const before=await read()
 const sync={action:'sync',ids:[-1,-2,1,2],rev:before.rev}
 assert.equal((await geo(sync)).count,12)
 await geo(sync,409)
 const next=await read()
 await geo({...sync,rev:next.rev,ids:[1,3]},400)
 assert.deepEqual((await read()).db.routing,next.db.routing)
 assert.equal((await (await fetch(base(0)+'/api/live')).json()).db.routing,undefined)
 const token=randomUUID(),day=dateStr(),customer=(op,params={})=>post(1,{op,token,...params})
 const ids=[]
 for(const store of [1,2]){
   const d=await customer('submit',{store,date:day,nonce:randomUUID(),sum:13800,name:'联调',phone:'18000001111',items:[{kind:'chicken',size:0,label:'只',price:13800,count:1}]})
   ids.push(d.submitted)
   assert.match(d.orders.find(o=>o.id===d.submitted).dispatch,/分仓/)
 }
 const paid=await admin({op:'move',ids,to:'paid'})
 const docs=docsFor(paid.db).filter(d=>ids.includes(d.live[0]?.id))
 const set=(action,p)=>admin({op:'schedule',action,p})
 const register=async(key,name)=>{
   const b=await admin({op:'motor',action:key,p:{name,active:true,kind:'own',mode:'order',rate:550}})
   return b.db.motor[key+'s'].at(-1).id
 }
 const vehicles=[],drivers=[]
 for(const n of ['01','02','03']){
   const v=await register('vehicle','川E·LX5'+n)
   await set('vehicles',{id:v,capacity:3200,volume:24000,base:n==='03'?3000:0,perKm:n==='03'?120:60})
   const d=await register('driver',({ '01':'李师傅','02':'王师傅','03':'周师傅'})[n])
   await set('drivers',{id:d,from:'07:30',to:'21:00',days:[1,2,3,4,5,6,7],areas:[]})
   vehicles.push(v);drivers.push(d)
 }
 await set('products',{id:'chicken',unit:'只',grams:2500,ml:5600})
 const request={day,start:'08:30',vehicle:0,driver:0,id:0,priority:'balance',buffer:15,back:false,keys:docs.map(d=>d.key)}
 const preview=async p=>previewSchedule((await read()).db,p)
 const publish=async p=>admin({op:'schedule',action:'publish',p,expected:await preview(p)})
 const t={id:0}

 const desk=async (op,params={},status=200,book='demo')=>{
   const res=await fetch(base(0)+'/driver/'+book,{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify({op,id:t.id,rev:(await read()).rev,...params})})
   const data=await res.json()
   assert.equal(res.status,status,data.error||op)
   return data
 }
 const wx=async (session,op,params={},status=200)=>{
   const res=await fetch(base(3)+'/wx/'+(op==='login'?'login':'driver'),{method:'POST',headers:{'x-xlx-client':'miniprogram','content-type':'application/json',authorization:'Bearer '+session},body:JSON.stringify({op,mode:'mock',book:'demo',id:t.id,...params})})
   const data=await res.json()
   assert.equal(res.status,status,data.error||op)
   return data
 }
 const a=await wx('','login'),other=await wx('','login')
 const solo=await wx('','login')
 const sessions=[a.session,other.session,solo.session]
 for(const [i,driver] of drivers.entries())await wx(sessions[i],'claim',{code:(await desk('rosterCode',{id:driver})).code})
 const extra=await customer('submit',{store:1,date:day,nonce:randomUUID(),sum:27600,name:'分批测试',phone:'18000002222',items:[{kind:'chicken',size:0,label:'只',price:13800,count:2}]})
 const big=extra.submitted
 await admin({op:'move',ids:[big],to:'paid'})
 const beforeSplit=(await read()).db
 const start={...request,keys:['PS-'+big+'-1']}
 const estimate=await preview(start)
 assert.equal(estimate.plans.length,2)
 assert.equal(estimate.splits[0].parts.length,2)
 const first=await publish(start)
 assert.equal(first.db.trips.length,2)
 const list=i=>wx(sessions[i],'list')
 const task=async i=>(await list(i)).tasks.find(t=>!t.finished)
 const fire=async i=>{
   const job=await task(i)
   await wx(sessions[i],'depart',{id:job.id,generation:job.generation,rev:(await read()).rev})
   return job.id
 }
 const stamp=()=>Date.parse(day+'T08:30:04+08:00')
 const point=(at=stamp())=>({lng:105.4261,lat:28.8844,accuracy:10,at})
 const gps=async i=>{
   const job=await task(i)
   const result=await wx(sessions[i],'gps',{id:job.id,generation:job.generation,points:[point((await desk('list')).at)]})
   assert.equal(result.accepted,1)
 }
 const store=()=>post(2,{op:'list',store:1})
 const sign=async(batch,status=200)=>post(2,{op:'arrive',ids:[big],batch,store:1,rev:(await read()).rev},status)
 const firstId=await fire(0)
 const partial=(await store()).deliveries.find(d=>d.batch&&d.pending.includes(big))
 assert.ok(partial)
 await sign(undefined,400)
 await sign(partial.key)
 await sign(partial.key,400)
 const interim=(await read()).db
 assert.ok(!interim.orders.find(o=>o.id===big).arrived)
 assert.match((await store()).orders.find(o=>o.id===big).batchText,/1 \/ 2/)
 restoreBook(interim)
 const secondId=await fire(1)
 const second=(await store()).deliveries.find(d=>d.batch&&d.pending.includes(big))
 await sign(second.key)
 const after=(await read()).db
 assert.ok(after.orders.find(o=>o.id===big).arrived)
 assert.deepEqual(localStock(beforeSplit),localStock(after))
 assert.equal(summarize(buildLedger(after,true).filter(x=>x.order?.id===big)).net,27600)
 assert.equal(summarize(buildLedger(after,true).filter(x=>x.order?.id===big)).tripDelivery,1100)
 restoreBook(after)
 console.log('通过 · 超载自动拆件、两车同店分批签收、不可提前核销、重复签收拦截、成本与库存核对')
 await set('vehicles',{id:vehicles[0],capacity:10000,volume:24000,base:0,perKm:60})
 const run=await publish({...request,driver:drivers[0],vehicle:vehicles[0],keys:[docs[0].key]})
 const from=await fire(0)
 const recommend=(from,keys)=>desk('alternatives',{p:{from,keys}})
 const options=async (id,d)=> (await recommend(id,[d.key])).options
 const offer=async x=>{
   const r=await admin({op:'relay',action:'offer',p:{...x,amount:x.quote.amount},note:'途中任务测试'})
   return r.db.transit.moves[0].id
 }
 const respond=async (i,id,action,status=200,position=point())=>wx(sessions[i],'relayAck',{id,action,position,rev:(await read()).rev},status)
 assert.equal((await options(0,docs[1])).length,0)
 await gps(0)
 const add=(await options(0,docs[1]))[0]
 assert.equal(add.to,from)
 const cancelled=await offer(add)
 assert.equal((await list(0)).inbox.length,1)
 await admin({op:'relay',action:'cancel',id:cancelled})
 assert.equal((await list(0)).inbox.length,0)
 const move=await offer(add)
 await respond(1,move,'receive',403)
 await respond(0,move,'receive',400,{...point(),lng:106})
 await respond(0,move,'receive')
 await respond(0,move,'receive',403)
 const loaded=(await read()).db,changed=loaded.trips.find(t=>t.id===from)
 assert.equal(changed.load.length,2)
 assert.equal(changed.costs.labor,1100)
 assert.deepEqual(localStock(after),localStock(loaded))
 assert.equal((await task(0)).dispatch.grams,5000)
 restoreBook(loaded)
 console.log('通过 · 定位不足不推荐、途中回仓加单、禁止越权及异地确认、按单费用刷新')
 const faultTask=await task(0)
 await wx(sessions[0],'issue',{id:faultTask.id,generation:faultTask.generation,store:faultTask.stops[0].id,nonce:'test-fault',fault:true,point:point(),note:'故障测试'})
 assert.match((await desk('roster')).tasks.find(x=>x.id===from).fault,/车辆故障/)
 const pick=async()=> (await options(from,docs[0])).find(x=>x.driver===drivers[1])
 const offerId=await offer(await pick())
 await respond(1,offerId,'receive',400)
 await respond(0,offerId,'release')
 await post(0,{op:'relay',id:offerId,action:'cancel',rev:(await read()).rev},400)
 await respond(0,offerId,'retract')
 assert.equal((await list(1)).inbox[0].ready,false)
 await respond(0,offerId,'release')
 const frozen=(await read()).db
 restoreBook(frozen)
 await post(2,{op:'arrive',ids:[docs[0].live[0].id],store:docs[0].store,rev:(await read()).rev},400)
 assert.ok((await list(1)).inbox[0].ready)
 await respond(1,offerId,'receive')
 const transferred=(await read()).db
 const relief=await task(1)
 assert.equal(relief.dispatch.grams,2500)
 assert.equal((await task(0)).dispatch.grams,2500)
 restoreBook(transferred)
 await gps(1)
 await set('vehicles',{id:vehicles[1],capacity:10000,volume:24000,base:0,perKm:60})
 const d2=(await options(from,docs[1])).find(x=>x.to===relief.id)
 assert.ok(d2)
 const handover=await offer(d2)
 await respond(0,handover,'release')
 await respond(1,handover,'receive')
 const done=(await read()).db
 assert.equal(done.transit.moves.filter(m=>m.state==='done').length,3)
 assert.equal(done.trips.find(t=>t.id===relief.id).load.length,2)
 assert.deepEqual(localStock(after),localStock(done))
 const ledger=summarize(buildLedger(done,true).filter(x=>ids.includes(x.order?.id)))
 assert.equal(ledger.net,27600)
 assert.equal(ledger.tripDelivery,2200)
 for(const d of docs)await post(2,{op:'arrive',ids:[d.live[0].id],store:d.store,rev:(await read()).rev})
 const signed=(await read()).db
 assert.equal(charges(signed).filter(x=>x.ready).length,4)
 const bad=structuredClone(signed)
 bad.transit.moves[0].to=bad.transit.moves[0].from
 assert.throws(()=>restoreBook(bad))
 restoreBook(signed)
 await stop();await boot()
 assert.deepEqual((await read()).db.transit,signed.transit)
 console.log('通过 · 闲置车救援、在途车接力、双司机确认、两段费用、到店结算、重启')
}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-schedule-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}





