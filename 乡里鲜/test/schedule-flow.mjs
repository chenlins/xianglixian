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
const folder=mkdtempSync(join(tmpdir(),'xlx-schedule-'))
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
   await set('vehicles',{id:v,capacity:n==='03'?10000:3200,volume:24000,base:n==='03'?3000:0,perKm:n==='03'?120:60})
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
 const invite=(id)=>desk('rosterCode',{id})
 const c=await invite(drivers[0])
 assert.equal((await desk('roster',{},200,'live')).bindings.length,0)
 await wx(a.session,'claim',{code:c.code})
 await wx(other.session,'claim',{code:c.code},403)
 const initial=await preview(request)
 assert.equal(initial.plans.length,2)
 const fake=structuredClone(initial)
 fake.plans[0].load.grams=1
 await post(0,{op:'schedule',action:'publish',p:request,rev:(await read()).rev,expected:fake},400)
 const late={...request,start:'08:00'}
 await post(0,{op:'schedule',action:'publish',p:late,rev:(await read()).rev,expected:await preview(late)},400)
 const scheduled=await publish(request)
 assert.deepEqual(localStock(scheduled.db),localStock(paid.db))
 assert.deepEqual(scheduled.db.funds,paid.db.funds)
 const alice=await wx(a.session,'list')
 assert.equal(alice.tasks.length,1)
 const first=alice.tasks[0]
 assert.ok(!JSON.stringify(alice).includes('labor'))
 assert.equal(first.dispatch.grams,2500)
 await wx(a.session,'accept',{id:first.id,generation:first.generation})
 assert.ok((await desk('roster')).tasks.find(x=>x.id===first.id).at)
 const third=await customer('submit',{store:2,date:day,nonce:randomUUID(),sum:13800,name:'加单客户',phone:'18000003333',items:[{kind:'chicken',size:0,label:'只',price:13800,count:1}]})
 await admin({op:'move',ids:[third.submitted],to:'paid'})
 const newKey='PS-'+third.submitted+'-2'
 const update={...request,id:first.id,keys:[newKey],driver:drivers[2],vehicle:vehicles[2]}
 const priorAdd=await read()
 await wx(other.session,'claim',{code:(await invite(drivers[2])).code})
 await publish(update)
 assert.equal((await wx(a.session,'list')).tasks.length,0)
 await wx(a.session,'depart',{id:first.id,generation:first.generation,rev:(await read()).rev},403)
 const changed=await wx(other.session,'list'),target=changed.tasks[0]
 assert.equal(target.id,first.id)
 assert.equal(target.dispatch.grams,5000)
 assert.equal(target.dispatch.accepted,0)
 assert.match(target.dispatch.label,/临时加单/)
 const op=(cmd,v={},s=200)=>wx(other.session,cmd,{id:target.id,generation:target.generation,...v},s)
 await op('accept')
 await op('depart',{rev:changed.rev})
 await op('depart',{rev:changed.rev})
 const sent=await read()
 const current=sent.db.trips.find(x=>x.id===first.id)
 assert.equal(current.driver,'周师傅')
 assert.equal(current.load.length,2)
 assert.equal(current.costs.labor,1100)
 assert.deepEqual(localStock(sent.db),localStock(priorAdd.db))
 const feed=await customer('browse')
 assert.equal(feed.orders.find(o=>o.id===third.submitted).status,'packed')
 for(const id of current.stops){
   const list=await post(2,{op:'list',store:id})
   assert.ok(list.deliveries.some(d=>d.no===first.no&&d.eta))
   await post(2,{op:'arrive',store:id,rev:(await read()).rev,ids:current.load.filter(l=>l.store===id).map(l=>l.id)})
 }
 const end=(await read()).db
 assert.equal(charges(end)[0].amount,1100)
 assert.equal(charges(end)[0].driver,drivers[2])
 assert.ok(charges(end)[0].ready)
 assert.equal(summarize(buildLedger(end,true).filter(x=>x.trip===first.id)).tripDelivery,1100)
 const payment=await admin({op:'motor',action:'pay',p:{date:day,driver:drivers[2],keys:['r'+first.id],amount:1100,ref:'调度测试付款'}})
 assert.equal(payment.db.funds.events.at(-1).amount,-1100)
 assert.equal(summarize(buildLedger(payment.db,true).filter(x=>x.trip===first.id)).tripDelivery,1100)
 restoreBook(payment.db)
 await stop();await boot()
 assert.deepEqual((await read()).db.schedule,payment.db.schedule)
 await admin({op:'reset'})
 assert.equal((await desk('roster')).bindings.length,0)
 console.log('通过 · 多车同发、改派加单、司机绑定与撤权、确认、装车核验、客户预计到店、门店签收、库存和利润、收付与重启')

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



