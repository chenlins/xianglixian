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
const folder=mkdtempSync(join(tmpdir(),'xlx-routing-'))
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
 const sent=await admin({op:'trip',action:'depart',id:t.id})
 assert.deepEqual(localStock(sent.db),localStock(paid.db))
 assert.equal(summarize(buildLedger(sent.db,true).filter(x=>x.trip===t.id)).tripDelivery,tripTotal(t))
 assert.equal(sent.db.funds.events.length,plan.db.funds.events.length+1)
 await store('arrive',{ids:[ids[0]]})
 const arrived=(await customer('browse')).orders.find(o=>o.id===ids[0])
 assert.ok(!arrived.eta&&arrived.code)
 await store('pickup',{id:ids[0],confirm:true,code:arrived.code})
 const data=await read()
 assert.equal(data.db.orders.find(o=>o.id===ids[0]).status,'done')
 restoreBook(data.db)
 await stop();await boot()
 assert.deepEqual((await read()).db.trips[0],data.db.trips[0])
 assert.ok(!JSON.stringify(await read()).includes(key))
 console.log('通过 · 模拟高德地址、定向路网、更新失败回滚、公司隔离、选仓、两站返仓、装车记账、顾客到店时间、门店签收及核销、重启恢复')

}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-routing-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}

