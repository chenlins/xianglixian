import {charges} from '../src/public/motor.js'
import {openItems} from '../src/public/funds.js'
import {total} from '../src/public/domain.js'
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
const folder=mkdtempSync(join(tmpdir(),'xlx-motor-'))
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
 const options={start:day+'T08:00',stops:[1,2],origin:-2,back:true}
 const j=planRoute(paid.db,docs,options,true)
 assert.equal(j.meters,6300)
 assert.equal(j.toll,750)
 const p={...options,end:j.end,smart:true,forecast:j.amount,meters:j.meters,stops:j.stops,costs:j.costs,method:'orders',vehicle:'测试车',driver:'甲',docs:docs.map(d=>d.key)}
 await admin({op:'motor',action:'vehicle',p:{name:'测试车',kind:'hire',provider:'黄舣运输',model:'厢式货车',active:true}})
 await admin({op:'motor',action:'driver',p:{name:'甲',mode:'order',rate:2100,active:true}})
 const plan=await admin({op:'trip',action:'plan',p})
 const t=plan.db.trips[0]
 const info=await customer('browse'),order=info.orders.find(o=>o.id===ids[0])
 assert.match(order.eta,/预计到店/)
 assert.equal(order.location.lng,105.45)
 assert.ok(!JSON.stringify(info).includes('toll')&&!JSON.stringify(info).includes(key))
 const store=async(op,a={})=>post(2,{op,store:1,rev:(await read()).rev,...a})
 const s=await store('list')
 assert.equal(s.deliveries[0].eta,order.eta)
 assert.equal(s.store.location.lng,105.45)
 assert.ok(!s.orders.some(o=>o.id===ids[1]))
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
 const one=await desk('issue')
 assert.equal((await desk('list',{},200,'live')).tasks.length,0)
 await wx('','list',{},401)
 await wx(a.session,'claim',{code:one.code})
 await wx(other.session,'claim',{code:one.code},403)
 assert.equal((await wx(other.session,'list')).tasks.length,0)
 const me=await wx(a.session,'list'),task=me.tasks[0]
 const driver=(op,x={},status)=>wx(a.session,op,{generation:task.generation,...x},status)
 assert.equal(task.stops.length,2)
 assert.ok(task.stops[0].goods.length)
 for(const v of ['sales','costs','18000001111','ticket','phone','access','profit'])assert.ok(!JSON.stringify(me).includes(v))
 await wx(other.session,'gps',{generation:task.generation},403)
 await driver('gps',{},409)
 await driver('depart',{rev:0},409)
 await driver('depart',{rev:me.rev})
 await driver('depart',{rev:me.rev})
 const sent=await read()
 assert.equal(sent.rev,me.rev+1)
 assert.deepEqual(localStock(sent.db),localStock(paid.db))
 const stamp=Date.now(),point=(lng,at)=>({lng,lat:28.8844,accuracy:12,at:stamp+at})
 const batch={points:[point(105.449,0),point(105.45,5200),point(105.9,9300)]}
 assert.equal((await driver('gps',batch)).accepted,2)
 assert.equal((await driver('gps',batch)).accepted,0)
 assert.equal((await read()).rev,sent.rev)
 const tracking=(await desk('list')).tasks[0]
 assert.equal(tracking.path.length,2)
 assert.ok(tracking.distance>90&&tracking.distance<105)
 const feed=await customer('browse'),match=feed.orders.find(o=>o.id===ids[0])
 assert.match(match.eta,/动态预计/)
 assert.equal((await store('list')).deliveries[0].eta,match.eta)
 assert.ok(!JSON.stringify(feed).includes('105.449'))
 await driver('finish',{},400)
 await driver('check',{store:3,point:point(105.9,0)},400)
 await driver('check',{store:1,point:point(105.9,0)},400)
 await driver('proof',{store:1,image:'abc'},400)
 await driver('check',{store:1,point:point(105.45,0)})
 await driver('check',{store:1,point:point(105.45,0)})
 await driver('proof',{store:1,image:'abc'},400)
 const image='/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpAB//Z'
 await driver('proof',{store:1,image})
 await driver('proof',{store:1,image})
 const issue={store:2,note:'临时交通管制',nonce:randomUUID()}
 await driver('issue',issue);await driver('issue',issue)
 const detail=(await desk('list')).tasks[0]
 assert.equal(detail.events.length,3)
 assert.equal(detail.open,1)
 const proof=detail.events.find(x=>x.kind==='proof')
 assert.match((await desk('photo',{event:proof.id})).image,/^data:image\/jpeg;base64,/)
 await desk('resolve',{event:detail.events.find(x=>x.kind==='issue').id,note:'已联系门店'})
 assert.equal((await desk('list')).tasks[0].open,0)
 const waiting=await customer('browse')
 assert.match(waiting.orders.find(o=>o.id===ids[0]).eta,/待门店签收/)
 assert.ok(!JSON.stringify(waiting).includes(issue.note))
 assert.equal((await read()).db.orders.find(o=>o.id===ids[0]).arrived,undefined)
 await store('arrive',{ids:[ids[0]]})
 await post(2,{op:'arrive',store:2,rev:(await read()).rev,ids:[ids[1]]})
 const beforePay=await read(),m=beforePay.db.motor
 const wage=charges(beforePay.db)[0]
 assert.ok(wage.ready&&wage.amount===4200&&wage.due===4200)
 const vehicle=m.vehicles[0].id,driverId=m.drivers[0].id
 const motor=(action,p,id)=>admin({op:'motor',action,id,p})
 const out=await motor('outlay',{vehicle,kind:'加油',date:day,amount:8300,ref:'加油凭证01',trips:[t.id],odometer:9800000,ml:10600,split:'equal'})
 const trip=out.db.trips.find(x=>x.id===t.id)
 assert.equal(trip.costs.labor,4200)
 assert.equal(trip.costs.fuel,8300)
 const due=openItems(out.db,total).payable.find(x=>x.page==='motor')
 assert.equal(due.amount,4200)
 await wx(a.session,'payList').then(x=>assert.equal(x.linked,false))
 const codePay=(await desk('payInvite',{id:driverId})).code
 await wx(a.session,'payClaim',{code:codePay})
 await wx(other.session,'payClaim',{code:codePay},403)
 const pay={keys:[wage.key],driver:driverId,amount:1800,date:day,ref:'付款流水01'}
 const partial=await admin({op:'motor',action:'pay',fundAccount:4,p:pay})
 assert.equal(partial.db.funds.events.at(-1).account,4)
 assert.equal(partial.db.funds.events.at(-1).amount,-1800)
 assert.equal(charges(partial.db)[0].due,2400)
 await post(0,{op:'motor',action:'pay',rev:partial.rev,p:pay},400)
 const paid2=await motor('pay',{...pay,amount:2400,ref:'微信流水02'})
 assert.equal(charges(paid2.db)[0].due,0)
 assert.equal(openItems(paid2.db,total).payable.some(x=>x.page==='motor'),false)
 const bills=await wx(a.session,'payList')
 assert.equal(bills.lines[0].paid,4200)
 assert.equal(bills.bills.length,2)
 assert.ok(!JSON.stringify(bills).includes('付款流水01')&&!JSON.stringify(bills).includes('18000001111'))
 const bill=bills.bills[0].id
 await wx(other.session,'payReply',{bill,status:'ok'},403)
 await wx(a.session,'payReply',{bill,status:'issue',note:'请帮我查一下到账时间'})
 await wx(a.session,'payReply',{bill,status:'ok'},400)
 await motor('resolve',{note:'已经核实到账'},bill)
 await wx(a.session,'payReply',{bill:bills.bills[1].id,status:'ok'})
 const end=(await read()).db
 assert.equal(end.motor.bills[0].resolution,'已经核实到账')
 assert.equal(end.motor.bills[1].receipt.status,'ok')
 assert.equal(summarize(buildLedger(end,true).filter(x=>x.trip===t.id)).tripDelivery,tripTotal(trip))
 assert.deepEqual(localStock(end),localStock(paid.db))
 assert.equal(end.funds.events.filter(e=>/^(trip|vehicle|wage):/.test(e.key||'')).reduce((v,e)=>v+e.amount,0),-tripTotal(trip))
 restoreBook(end)
 await stop();await boot()
 assert.deepEqual((await read()).db.motor,end.motor)
 const again=await wx('','login',{device:a.device})
 assert.equal((await wx(again.session,'payList')).bills[0].resolution,'已经核实到账')
 await desk('payRevoke',{id:driverId})
 assert.deepEqual(await wx(again.session,'payList'),{linked:false})
 console.log('通过 · 车辆建档、外包车、司机核单发车、任务自动计件、加油分摊、应付与实付分离、分次结清、微信独立对账与异议、撤权、利润与重启恢复')

}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-motor-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}



