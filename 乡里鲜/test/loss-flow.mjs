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
const folder=mkdtempSync(join(tmpdir(),'xlx-loss-'))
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
    if(typeof url==='string'&&url.startsWith('http://127.0.0.1:')&&url.includes('/wxpay/notify/'))return loopback(url,options)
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
 const d=await customer('submit',{store:1,date:day,nonce:randomUUID(),sum:1680,name:'联调',phone:'18000001111',items:[{kind:'egg',size:10,label:'盒',price:1680,count:1}]})
 const egg=d.submitted
 await set('products',{id:'egg',unit:'枚',grams:60,ml:90})
 const fresh=await admin({op:'move',ids:[egg],to:'paid'})
 const keyEgg=docsFor(fresh.db).find(x=>x.live.some(o=>o.id===egg)).key
 await wx(a.session,'claim',{code:(await desk('rosterCode',{id:drivers[2]})).code})
 await publish({...request,keys:[...request.keys,keyEgg],driver:drivers[2],vehicle:vehicles[2]})
 const list=()=>wx(a.session,'list'),job=(await list()).tasks[0]
 const rev=async()=>(await read()).rev
 const run={id:job.id,generation:job.generation}
 await wx(a.session,'depart',{...run,rev:await rev()})
 const opt=(await list()).tasks[0].reportItems.find(x=>x.order===egg)
 assert.equal(opt.max,10)
 const image='/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpAB//Z'
 const incident={...run,order:egg,line:0,key:opt.key,reason:'damage',qty:2,note:'蛋壳破损',image,rev:await rev()}
 await wx(other.session,'lossReport',incident,403)
 await wx(a.session,'lossReport',{...incident,qty:11},400)
 await wx(a.session,'lossReport',{...incident,image:'broken'},400)
 await wx(a.session,'lossReport',incident)
 const snap=await read(),x=snap.db.losses[0]
 assert.equal(x.amount,2*x.cost)
 assert.ok(x.photo)
 const proof=await fetch(base(0)+'/lossPhoto/demo',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify({id:x.id})})
 assert.match((await proof.json()).image,/^data:image\/jpeg;base64,/)
 await wx(a.session,'lossReport',{...incident,rev:await rev()},400)
 const loss=(action,p={})=>admin({op:'loss',id:x.id,action,...p})
 const note='核实破损'
 assert.ok(!(await wx(other.session,'list')).losses.length)
 const held=(await customer('browse')).orders.find(o=>o.id===egg)
 assert.ok(held.blocked&&!held.ticket&&!held.code&&!held.lossOptions.length)
 assert.ok(!JSON.stringify(held.losses).includes('cost'))
 await post(0,{op:'move',ids:[egg],to:'done',rev:await rev()},400)
 await loss('review',{party:'driver',due:x.amount,note})
 await loss('write',{note})
 await wx(other.session,'lossReply',{id:x.id,answer:'confirm',note,rev:await rev()},403)
 await wx(a.session,'lossReply',{id:x.id,answer:'dispute',note,rev:await rev()})
 await loss('amend',{due:x.amount-1,note})
 await wx(a.session,'lossReply',{id:x.id,answer:'confirm',note,rev:await rev()})
 const resolution={op:'lossResolve',lossId:x.id,method:'resend',courier:drivers[2],fee:400,lot:x.lot,packed:false}
 await admin(resolution)
 await post(0,{...resolution,rev:await rev()},400)
 assert.ok((await list()).losses[0].send)
 await wx(a.session,'lossDeliver',{id:x.id,note,rev:await rev()})
 const store=(op='list',params={})=>post(2,{op,store:1,...params})
 const so=(await store()).orders.find(o=>o.id===egg)
 assert.ok(so.losses[0].canReceive)
 await store('lossSign',{id:egg,lossId:x.id,rev:await rev()})
 const first={amount:50,ref:'XP001',mode:'cash',fundAccount:1}
 await loss('collect',first)
 await post(0,{op:'loss',id:x.id,action:'collect',...first,rev:await rev()},400)
 const final=await loss('collect',{amount:x.amount-51,ref:'XP002',mode:'offset'})
 const o=final.db.orders.find(o=>o.id===egg)
 assert.equal(o.lossCredit,x.amount-1);assert.equal(o.lossFee,400)
 const available=db=>localStock(db).filter(r=>!r.material&&r.lot===x.lot).reduce((n,r)=>n+r.qty,0)
 assert.equal(available(snap.db)-available(final.db),2)
 const claims=final.db.funds.events.filter(e=>e.key?.startsWith('claim:'))
 assert.equal(claims.length,1);assert.equal(claims[0].account,1);assert.equal(claims[0].amount,50)
 const lines=charges(final.db).filter(e=>e.key==='h'+x.id)
 assert.equal(lines[0].due,400-(x.amount-51))
 const metrics=db=>summarize(buildLedger(db,true).filter(r=>r.order?.id===egg))
 const beforeLoss=metrics(snap.db),afterLoss=metrics(final.db)
 assert.equal(afterLoss.damage,x.amount)
 assert.equal(afterLoss.recovery,x.amount-1)
 assert.equal(afterLoss.delivery-beforeLoss.delivery,400)
 assert.equal(afterLoss.profit-beforeLoss.profit,-401)
 const restored=restoreBook(final.db)
 assert.equal(metrics(restored).profit,afterLoss.profit)
 console.log('补送通过')
 for(const [i,id] of ids.entries()){
   const report={id,trip:job.id,line:0,qty:1,note,rev:await rev(),reason:i?'wrong':'short'}
   if(i)await post(2,{op:'lossReport',store:2,...report})
   else await customer('lossReport',report)
   const c=(await read()).db.losses[0]
   await admin({op:'loss',id:c.id,action:'review',party:'warehouse',due:0,note})
   const stock=db=>localStock(db).filter(r=>!r.material&&r.lot===c.lot).reduce((n,r)=>n+r.qty,0)
   const startQty=stock((await read()).db)
   const result=await admin({op:'lossResolve',lossId:c.id,method:i?'back':'refund',checked:true,amount:13800})
   assert.equal(stock(result.db)-startQty,i&&c.lot?1:0)
   assert.equal(result.db.losses[0].refund,13800)
   restoreBook(result.db)
 }
 const backEgg=(await customer('submit',{store:1,date:day,nonce:randomUUID(),sum:1680,name:'联调',phone:'18000001111',items:[{kind:'egg',size:10,label:'盒',price:1680,count:1}]})).submitted
 await admin({op:'move',ids:[backEgg],to:'paid'})
 const backReady=await admin({op:'move',ids:[backEgg],to:'packed'})
 await store('lossReport',{id:backEgg,trip:0,line:0,qty:10,reason:'wrong',note,rev:await rev()})
 const wrongId=(await read()).db.losses[0].id
 await admin({op:'loss',action:'review',id:wrongId,party:'warehouse',due:0,note})
 const restock={op:'lossResolve',lossId:wrongId,method:'back',amount:1680}
 await post(0,{...restock,rev:await rev()},400)
 const restocked=await admin({...restock,checked:true})
 assert.equal(available(restocked.db)-available(backReady.db),10)
 assert.equal(restocked.db.losses[0].written,undefined)
 restoreBook(restocked.db)
 const wc=async(op,data={})=>{
   const r=await fetch(base(3)+'/wx/customer',{method:'POST',headers:{'X-XLX-Client':'miniprogram','content-type':'application/json',authorization:'Bearer '+other.session},body:JSON.stringify({op,book:'demo',mode:'mock',...data})})
   const v=await r.json()
   assert.equal(r.status,200,v.error);return v
 }
 const freshOrder=await wc('submit',{date:day,store:1,name:'微信测试',community:'演练',phone:'18000001119',nonce:(await wc('browse')).nextNonce,sum:1680,items:[{kind:'egg',size:10,label:'盒',price:1680,count:1}]})
 const id=freshOrder.submitted,pre=await wc('payPrepare',{id,amount:1680})
 await wc('payMock',{id,number:pre.number,amount:1680})
 await admin({op:'move',ids:[id],to:'packed'})
 await store('arrive',{ids:[id],rev:await rev()})
 await admin({op:'move',ids:[id],to:'done'})
 const beforeEarning=(await read()).db.orders.find(o=>o.id===id).earning
 assert.equal(beforeEarning.at(-1).net,1680)
 const afterReport=await wc('lossReport',{id,trip:0,line:0,qty:2,note,image,rev:await rev(),reason:'quality'})
 const mine=afterReport.orders.find(v=>v.id===id)
 assert.ok(mine.blocked&&!mine.png)
 const lossId=mine.losses[0].id
 await admin({op:'loss',id:lossId,action:'review',party:'supplier',due:0,note})
 const back={op:'lossResolve',lossId,method:'refund',amount:336}
 const queued=await admin(back)
 assert.ok(queued.paymentPending)
 for(let i=0;i<60&&(await read()).db.losses[0].state!=='closed';i++)await new Promise(r=>setTimeout(r,100))
 const end=(await read()).db
 assert.equal(end.losses[0].refund,336)
 const changed=end.orders.find(x=>x.id===id)
 assert.equal(changed.returned,336)
 assert.equal(changed.earning.at(-1).net,1344)
 assert.equal(changed.earning.at(-1).commission,Math.round(1344*changed.rate/10000))
 assert.equal(end.funds.events.filter(e=>e.amount===-336).length,1)
 await post(0,{...back,rev:await rev()},400)
 restoreBook(end)
 console.log('微信模拟支付、破损部分退款与回调核对通过')
 const spare=await wx('','login'),sessions=[other.session,spare.session]
 for(const [i,s] of sessions.entries())await wx(s,'claim',{code:(await desk('rosterCode',{id:drivers[i]})).code})
 const two=await customer('submit',{store:1,date:day,nonce:randomUUID(),sum:27600,name:'分批货损',phone:'18000002222',items:[{kind:'chicken',size:0,label:'只',price:13800,count:2}]})
 const big=two.submitted
 await admin({op:'move',ids:[big],to:'paid'})
 await set('vehicles',{id:vehicles[2],capacity:3200,volume:24000,base:3000,perKm:120})
 const start={...request,keys:['PS-'+big+'-1']}
 const published=await publish(start)
 assert.equal(published.db.transit.splits.at(-1).parts.length,2)
 const sign=async(batch,status=200)=>post(2,{op:'arrive',ids:[big],batch,store:1,rev:await rev()},status)
 for(const [i,s] of sessions.entries()){
   const task=(await wx(s,'list')).tasks.find(t=>!t.finished)
   await wx(s,'depart',{id:task.id,generation:task.generation,rev:await rev()})
   const doc=(await store()).deliveries.find(d=>d.batch&&d.pending.includes(big))
   if(!i){
     const row=(await store()).orders.find(o=>o.id===big)
     assert.equal(row.lossOptions[0].max,1)
     const p={op:'lossReport',store:1,id:big,trip:task.id,key:doc.key,line:0,note,reason:'lost',rev:await rev()}
     await post(2,{...p,qty:2},400)
     await post(2,{...p,qty:1})
     await sign(doc.key,400)
     const lossId=(await read()).db.losses[0].id
     await admin({op:'loss',id:lossId,action:'review',party:'carrier',due:0,note})
     const part=await admin({op:'lossResolve',lossId,method:'refund',amount:13800})
     restoreBook(part.db)
   }
   await sign(doc.key)
 }
 const both=(await read()).db
 assert.ok(both.orders.find(o=>o.id===big).arrived)
 restoreBook(both)
 const legs=buildLedger(both,true).filter(r=>r.order?.id===big)
 assert.equal(summarize(legs).refund,13800)
 assert.equal(legs.find(r=>r.trip===both.losses[0].trip).refund,13800)
 assert.equal(summarize(legs).loss,both.losses[0].amount)
 console.log('拆单货损、限量、分批签收通过')
 await stop();await boot()
 const persisted=(await read()).db
 assert.equal(persisted.losses.length,6)
 const history=(await store()).lossHistory
 assert.ok(history.some(h=>h.order===ids[0])&&!history.some(h=>h.order===ids[1]))
 assert.ok(persisted.losses.find(v=>v.id===x.id).photo)
 const tampered=structuredClone(persisted)
 tampered.losses[0].amount++
 assert.throws(()=>restoreBook(tampered),/货损金额/)
 assert.ok(!restoreBook(persisted).losses.some(x=>x.photo))
 console.log('货损联调通过')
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





