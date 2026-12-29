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
const folder=mkdtempSync(join(tmpdir(),'xlx-multiloss-'))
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
  const loopback=globalThis.fetch
  globalThis.fetch=async (url,options)=>{
    if(typeof url==='string'&&url.startsWith('http://127.0.0.1:')&&url.includes('/wxpay/notify/')){if(url.endsWith('/refund'))await new Promise(r=>setTimeout(r,1300));return loopback(url,options)}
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
 const wc=async(op,data={})=>{
   const r=await fetch(base(3)+'/wx/customer',{method:'POST',headers:{'X-XLX-Client':'miniprogram','content-type':'application/json',authorization:'Bearer '+other.session},body:JSON.stringify({op,book:'demo',mode:'mock',...data})})
   const v=await r.json()
   assert.equal(r.status,200,v.error);return v
 }

 const products=[{kind:'egg',size:10,label:'盒',price:1680,count:1},{kind:'duckegg',size:10,label:'盒',price:2180,count:1},{kind:'chicken',size:0,label:'只',price:13800,count:1}]
 const submit={store:1,date:day,nonce:(await wc('browse')).nextNonce,sum:17660,name:'多商品联调',phone:'18000001119',items:products}
 const d=await wc('submit',submit),egg=d.submitted
 const pre=await wc('payPrepare',{id:egg,amount:submit.sum})
 await wc('payMock',{id:egg,number:pre.number,amount:submit.sum})
 await set('products',{id:'duckegg',unit:'枚',grams:75,ml:90})
 await set('products',{id:'egg',unit:'枚',grams:60,ml:90})
 const fresh=await read()
 const keyEgg=docsFor(fresh.db).find(x=>x.live.some(o=>o.id===egg)).key
 await wx(a.session,'claim',{code:(await desk('rosterCode',{id:drivers[2]})).code})
 await publish({...request,keys:[keyEgg],driver:drivers[2],vehicle:vehicles[2]})
 const list=()=>wx(a.session,'list'),job=(await list()).tasks[0]
 const rev=async()=>(await read()).rev
 const run={id:job.id,generation:job.generation}
 await wx(a.session,'depart',{...run,rev:await rev()})
 const opt=(await list()).tasks[0].reportItems.find(x=>x.order===egg)
 assert.ok(opt)
 const image='/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpAB//Z'

 const note='门店开箱核实'
 const store=(op='list',p={},status=200)=>post(2,{store:1,op,...p},status)
 const opts=(await list()).tasks[0].reportItems.filter(p=>p.order===egg)
 const original=(await read()).db,order=b=>b.orders.find(o=>o.id===egg)
 const items=products.map(({kind},i)=>{
   const index=order(original).lines.findIndex(l=>l.kind===kind)
   const {trip,key,line}=opts.find(v=>v.line===index)
   return {trip,key,line,order:egg,qty:[2,10,1][i],reason:['damage','short','quality'][i],wish:['resend','refund','scrap'][i],note:['鸡蛋有两枚破损','鸭蛋少了一盒','土鸡品质异常'][i],image}
 })
 const incident={...run,order:egg,items,rev:await rev()}
 await wx(other.session,'lossReport',incident,403)
 for(const wrong of [[items[0],items[0]],[items[0],{...items[1],order:ids[0]}],[items[0],{...items[1],qty:11}],[items[0],{...items[1],image:'broken'}]]){
   await wx(a.session,'lossReport',{...incident,items:wrong},400)
   assert.equal(await rev(),incident.rev)
 }
 await wx(a.session,'lossReport',incident)
 const snapshot=(await read()).db,[e,u,c]=snapshot.losses,batchId=e.id
 assert.equal(snapshot.losses.length,3)
 assert.ok(snapshot.losses.every(x=>x.batchId===batchId&&x.photo&&x.order===egg))
 restoreBook(snapshot)
 for(const x of snapshot.losses){
   const res=await fetch(base(0)+'/lossPhoto/demo',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify({id:x.id})})
   assert.match((await res.json()).image,/^data:image\/jpeg;base64,/)
 }
 const info=await wc('browse'),mine=info.orders.find(x=>x.id===egg)
 assert.ok(mine.blocked&&!mine.png&&!mine.lossOptions.length)
 assert.equal(mine.lossGroups.length,1)
 assert.equal(mine.losses.length,3)
 assert.ok(!JSON.stringify(mine.losses).includes('"cost"'))
 await store('lossReport',{id:egg,items,rev:await rev()},400)
 await post(0,{op:'loss',action:'review',id:e.id,party:'driver',due:100,note,rev:await rev()},400)
 const lines=[
   {lossId:e.id,method:'resend',lot:e.lot,courier:drivers[2],fee:400,party:'driver',due:200,note},
   {lossId:u.id,method:'refund',party:'warehouse',due:800,note},
   {lossId:c.id,method:'scrap',checked:true,disposal:'已收回并隔离处理',party:'supplier',due:3500,note}
 ]
 const cmd={op:'lossBatch',id:egg,batchId,lines,amount:15980}
 const beforeRev=await rev()
 for(const bad of [{lines:lines.slice(1)},{lines:[lines[0],lines[0],lines[2]]},{amount:100},{id:ids[0]},{lines:[lines[0],lines[1],{...lines[2],checked:false}]},{lines:[lines[0],lines[1],{...lines[2],due:999999}]},{lines:[{...lines[0],lot:9999},lines[1],lines[2]]}]){
   await post(0,{...cmd,...bad,rev:beforeRev},400)
   assert.equal(await rev(),beforeRev)
 }
 const queued=await admin(cmd)
 assert.ok(queued.paymentPending)
 const reserved=localStock(original).find(l=>!l.material&&l.lot===e.lot)
 const denied=await post(0,{op:'adjust',p:{type:'loss',lot:e.lot,wh:reserved.wh,qty:reserved.qty,note:'冲突库存'},rev:await rev()},409)
 assert.match(denied.error,/预留/)
 await post(0,{...cmd,rev:await rev()},409)
 for(let i=0;i<80&&(await read()).db.losses[0].state==='open';i++)await new Promise(r=>setTimeout(r,100))
 const result=(await read()).db
 assert.deepEqual(result.losses.map(x=>x.state),['sent','closed','closed'])
 assert.equal(result.losses[1].refund,2180)
 assert.equal(result.losses[2].refund,13800)
 assert.ok(result.losses[2].scrap&&result.losses[2].written)
 assert.equal(result.funds.events.filter(x=>x.amount===-15980).length,1)
 const stock=(b,lot)=>localStock(b).filter(r=>!r.material&&r.lot===lot).reduce((n,r)=>n+r.qty,0)
 assert.equal(stock(original,e.lot)-stock(result,e.lot),2)
 assert.equal(stock(original,u.lot)-stock(result,u.lot),0)
 assert.equal(order(result).returned,15980)
 assert.equal(order(result).services.length,1)
 assert.equal(order(result).lossFee,400)
 restoreBook(result)
 await post(0,{...cmd,rev:await rev()},400)
 const driver=(await list()).losses
 assert.deepEqual(driver.filter(x=>x.canReply).map(x=>x.id),[e.id])
 await wx(a.session,'lossReply',{id:e.id,answer:'confirm',note,rev:await rev()})
 await wx(a.session,'lossDeliver',{id:e.id,note,rev:await rev()})
 const sign={id:egg,lossId:e.id}
 await post(2,{op:'lossSign',store:2,...sign,rev:await rev()},400)
 await store('lossSign',{...sign,rev:await rev()})
 await store('lossSign',{...sign,rev:await rev()},400)
 const collect={op:'loss',action:'collect',amount:200,ref:'P01',mode:'offset'}
 await post(0,{...collect,id:u.id,rev:await rev()},400)
 await admin({...collect,id:e.id})
 await admin({...collect,id:u.id,ref:'P02',mode:'cash',fundAccount:1,amount:800})
 await admin({...collect,id:c.id,ref:'P03',mode:'cash',fundAccount:1,amount:3500})
 await store('arrive',{ids:[egg],rev:await rev()})
 const picked=await admin({op:'move',ids:[egg],to:'done'})
 const b=picked.db,o=order(b)
 assert.equal(o.earning.at(-1).net,1680)
 assert.equal(o.lossCredit,4500)
 assert.equal(b.funds.events.filter(x=>x.key?.startsWith('claim:')).reduce((n,x)=>n+x.amount,0),4300)
 assert.equal(charges(b).find(l=>l.key==='h'+e.id).due,200)
 const metric=db=>summarize(buildLedger(db,true).filter(r=>r.order?.id===egg))
 const total=metric(b)
 assert.equal(total.damage,e.amount+u.amount+c.amount)
 assert.equal(total.recovery,4500)
 assert.equal(total.refund,15980)
 assert.equal(total.profit,metric(restoreBook(b)).profit)
 const broken=structuredClone(b);broken.losses[1].batchId++
 assert.throws(()=>restoreBook(broken),/联合单/)
 const customerRow=(await wc('browse')).orders.find(v=>v.id===egg)
 assert.match(customerRow.lossGroups[0].text,/3\/3.*159.80/)
 assert.equal(customerRow.blocked||false,false)
 const another=await customer('submit',{store:1,date:day,nonce:randomUUID(),name:'线下联合',phone:'18000001118',sum:15480,items:[products[0],products[2]]})
 const id=another.submitted
 await admin({op:'move',ids:[id],to:'paid'})
 await admin({op:'move',ids:[id],to:'packed'})
 await store('arrive',{ids:[id],rev:await rev()})
 await admin({op:'move',ids:[id],to:'done'})
 const docs2=(await customer('browse')).orders.find(o=>o.id===id).lossOptions
 const request2=docs2.map(x=>({...x,note,qty:x.max,reason:x.unit==='枚'?'wrong':'quality'}))
 const batch=await customer('lossReport',{id,items:request2,rev:await rev()})
 const reported=batch.orders.find(o=>o.id===id),group=reported.lossGroups[0]
 assert.equal(reported.losses.length,2)
 const records=(await read()).db.losses.filter(x=>x.batchId===group.id)
 const lines2=records.map(x=>({lossId:x.id,method:x.unit==='枚'?'back':'discard',note,disposal:'已收回并报损',checked:true,agreed:true,party:'company',due:0}))
 const mixed={op:'lossBatch',id,batchId:group.id,lines:lines2,amount:1680,fundAccount:1}
 await post(0,{...mixed,lines:lines2.map(v=>({...v,agreed:false})),rev:await rev()},400)
 const finished=(await admin(mixed)).db
 const updated=finished.orders.find(o=>o.id===id)
 assert.equal(updated.earning.at(-1).net,13800)
 assert.equal(updated.earning.at(-1).commission,Math.round(13800*updated.rate/10000))
 assert.equal(finished.funds.events.filter(x=>x.amount===-1680&&x.account===1).length,1)
 const off=finished.losses.filter(x=>x.batchId===group.id)
 assert.equal(off.filter(x=>x.written).length,1)
 assert.ok(off.find(x=>x.scrap).remedy==='accept')
 restoreBook(finished)
 const shop=await store()
 assert.ok(shop.lossHistory.find(x=>x.id===group.id).summary)
 assert.ok(!(await post(2,{store:2,op:'list'})).lossHistory.some(x=>x.batchId===group.id))
 console.log('顾客多商品上报、合格回库与协商报损、线下合并退款、已核销佣金调整通过')
 await stop();await boot()
 const persisted=(await read()).db
 assert.equal(metric(persisted).profit,metric(finished).profit)
 assert.equal(metric(persisted).direct,total.direct)
 assert.equal(metric(persisted).recovery,4500)
 console.log('多商品货损、逐项定责、库存、合并微信退款、补送签收、佣金、应收与跨角色权限、恢复校验通过')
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





