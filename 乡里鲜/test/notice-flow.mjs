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
const folder=mkdtempSync(join(tmpdir(),'xlx-notices-'))
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
const secret=randomUUID()
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,['src/server.mjs'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,
    env:{...process.env,XLX_NOTICE_TRIAL:'',XLX_PORT:String(port),XLX_DATA:folder,XLX_PAY_LIVE:'',XLX_PAY_DEMO:'on',XLX_WX_APPID:'',XLX_WX_SECRET:''}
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
const token=randomUUID()
const user=(op='browse',a={})=>post(1,{op,token,...a})
const store=async(op,a={},status=200)=>post(2,{op,store:1,rev:(await read()).rev,...a},status)
import {total,restoreBook} from '../src/public/domain.js'
import {balanceRows} from '../src/public/stock.js'
const wx=async(path,data,token='',status=200)=>{
 const r=await fetch(base(3)+'/wx/'+path,{method:'POST',headers:{'content-type':'application/json','X-XLX-Client':'miniprogram',Authorization:'Bearer '+token},body:JSON.stringify({book:'demo',mode:'mock',...data})})
 const d=await r.json()
 assert.equal(r.status,status,path+' '+(d.error||''));return d
}
const monitor=async(action='list',options={})=>{
 const res=await fetch(base(0)+'/wxpay/demo',{method:'POST',headers:{'content-type':'application/json',origin:base(0)},body:JSON.stringify({action,...options})})
 const d=await res.json()
 assert.equal(res.status,200,d.error);return d
}
async function until(fn){
 for(let i=0;i<100;i++){
   if(await fn())return
   await new Promise(r=>setTimeout(r,120))
 }
 console.log((await desk()).rows)
 throw Error('自动回调未入账')
}
try{
 await boot()
 const login=await wx('login',{})
 let token=login.session
 const customer=(op,params={},status=200)=>wx('customer',{op,...params},token,status)
 const submit=async()=>{
   const x=await customer('browse')
   const p={date:dateStr(),store:1,name:'渠道联调',community:'模拟小区',phone:'18000001111',nonce:x.nextNonce,sum:3360,items:[{kind:'egg',count:2,label:'盒',size:10,price:1680}]}
   const r=await customer('submit',p)
   assert.equal((await customer('submit',p)).submitted,r.submitted)
   return {id:r.submitted,amount:3360}
 }
 const desk=async(action='list',options={},status=200)=>{
  const res=await fetch(base(0)+'/notices/demo',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify({action,...options})})
  const d=await res.json();assert.equal(res.status,status,d.error);return d
 }
 const notices=(action='list',params={},status=200)=>customer('notices',{action,...params},status)
 const before=await read()
 const cfg=(await desk()).config
 assert.equal(cfg.rules.length,9)
 cfg.rules[0].text='测试下单 {order} · {store} · {amount}'
 await desk('save',{config:cfg})
 await desk('save',{config:cfg},400)
 await desk('fault',{kind:'order'})
 const first=await notices()
 const grant=async d=>notices('grant',{rev:d.rev,channel:'mock',items:d.rows.slice(0,3).map(r=>({...r,accept:true}))})
 for(let i=0;i<9;i+=3)await grant({...first,rows:first.rows.slice(i)})
 await notices('grant',{rev:first.rev,channel:'mock',items:[{...first.rows[0],accept:true}]},400)
 assert.ok((await notices()).rows.every(r=>r.active))
 assert.equal((await read()).rev,before.rev)
 const {id,amount}=await submit()
 await until(async()=>(await desk()).counts.retry)
 const fail=(await desk()).rows[0]
 assert.equal(fail.attempts,1)
 assert.equal(fail.oid,id)
 assert.match(fail.text,/测试下单 XL.*33.60元/)
 assert.equal((await notices()).inbox.length,0)
 await desk('retry',{id:fail.id,attempts:1})
 await until(async()=>(await notices()).inbox.length===1)
 await desk('retry',{id:fail.id,attempts:1},400)
 assert.equal((await desk()).rows[0].history.length,2)
 const other=await wx('login',{})
 const alt=await wx('customer',{op:'notices',action:'list',owner:login.device},other.session)
 assert.equal(alt.inbox.length,0);assert.ok(alt.rows.every(r=>!r.active))
 const p=await customer('payPrepare',{id,amount})
 const args={id,amount,number:p.number}
 await customer('payMock',args)
 await monitor('replay',args)
 await until(async()=>(await desk()).counts.sent===2)
 await admin({op:'pickupManage',action:'rules',rules:[{kind:'egg',days:1,time:'12:00'}]})
 await admin({op:'move',to:'packed',ids:[id]})
 await store('arrive',{ids:[id]})
 await until(async()=>(await desk()).counts.sent===4)
 const mine=async()=>(await customer('browse')).orders.find(o=>o.id===id)
 const item=(await mine()).lossOptions[0]
 assert.ok(item)
 await customer('lossReport',{id,items:[{...item,qty:2,reason:'damage',note:'包装破损',wish:'refund'}],rev:(await read()).rev})
 const x=(await read()).db.losses[0]
 await admin({op:'loss',action:'review',id:x.id,party:'company',due:0,note:'核实退款'})
 await admin({op:'lossResolve',method:'refund',lossId:x.id,amount:336})
 await until(async()=>(await desk()).counts.sent===6)
 const rows=(await desk()).rows
 assert.deepEqual(rows.filter(r=>r.state==='sent').map(x=>x.kind).sort(),['order','paid','arrived','ready','refund','service'].sort())
 assert.match(rows.find(r=>r.kind==='refund').text,/3.36元/)
 assert.equal((await mine()).returned,336)
 const t=n=>new Date(Date.now()+28800000+n*60000).toISOString().slice(0,16)
 const spec={kind:'egg',price:1450,cap:12,label:'盒',size:10}
 const group=(await admin({op:'campaign',action:'create',p:{title:'订阅成团演练',start:t(-10),end:t(40),pickup:t(90),hold:20,limit:5,min:2,stores:[1],items:[spec]}})).db.campaigns[0]
 const join=await customer('submit',{store:1,campaign:group.id,items:[{...spec,count:2}],sum:2900,name:'渠道联调',community:'模拟小区',date:group.pickup.slice(0,10),nonce:(await customer('browse')).nextNonce,phone:'18000001111'})
 await admin({op:'move',to:'paid',ids:[join.submitted]})
 await admin({op:'campaign',action:'close',id:group.id})
 await until(async()=>(await desk()).counts.sent===7)
 const inbox=(await notices()).inbox
 assert.equal(inbox[0].label,'团购成团')
 assert.ok(!JSON.stringify(inbox).includes('18000001111'))
 await stop();await boot()
 token=(await wx('login',{device:login.device})).session
 assert.deepEqual((await notices()).inbox,inbox)
 assert.equal((await desk()).counts.sent,7)
 console.log('模拟授权、撤权防重、下单失败手动重试、付款重复回调、成团、到店可提、售后退款、顾客隔离与重启通过')
}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-notices-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}
