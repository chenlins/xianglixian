import {balanceRows} from '../src/public/stock.js'
// 使用本次生成的临时数据库和随机端口，只有测试进程的四个服务都已启动才会提交订单。
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {dirname,basename,resolve,join} from 'node:path'
import {mkdtempSync,readFileSync,rmSync,mkdirSync} from 'node:fs'
import {once} from 'node:events'
import {spawn} from 'node:child_process'

const home=mkdtempSync(join(tmpdir(),'xlx-sync-')),folder=join(home,'data'),local=join(home,'backups'),remote=join(home,'remote')
mkdirSync(remote);mkdirSync(folder)
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
const secret=randomUUID()
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,['src/host.mjs'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,
    env:{...process.env,XLX_HA_STRONG:'off',XLX_NOTICE_TRIAL:'',XLX_MONITOR_LIVE:'',XLX_MONITOR_CONFIG:'',XLX_PORT:String(port),XLX_HA_BOOTSTRAP:'',XLX_HA_PORT:String(port+45),XLX_DATA:folder,XLX_BACKUP_CONFIG_DIR:'',XLX_RECOVERY_KEY_FILE:'',XLX_BACKUP_DIR:local,XLX_OFFSITE_DIR:remote,XLX_PAY_LIVE:'',XLX_PAY_DEMO:'on',XLX_WX_APPID:'',XLX_WX_SECRET:''}
  })
  service.stderr.on('data',buf=>process.stderr.write(buf))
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
  await login()
}
async function login(){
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
const desk=async(action='list',args={},status=200)=>{
 const res=await fetch(base(0)+'/recovery',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify({action,...args})})
 if(action==='restore'&&status===200)assert.equal(res.headers.get('connection'),'close')
 const d=await res.json()
 assert.equal(res.status,status,d.error)
 return d
}
async function until(fn){
 for(let i=0;i<165;i++){
   if(await fn())return
   await new Promise(r=>setTimeout(r,120))
 }
 throw Error('等待服务超时')
}
const deskHA=async(action='list',args={},expected=200)=>{
  const r=await fetch(base(0)+'/failover',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify({action,...args})})
  const data=await r.json()
  assert.equal(r.status,expected,data.error)
  return data
}
import {dateStr} from '../src/public/domain.js'
import {DatabaseSync} from 'node:sqlite'
let labToken
const origin=base(45),auth=randomUUID()
async function lab(path,p,status=200){
  const res=await globalThis.fetch(origin+path,{method:p?'POST':'GET',headers:{origin,authorization:'Bearer '+labToken,'content-type':'application/json'},body:p&&JSON.stringify(p)})
  const data=await res.json()
  assert.equal(res.status,status,data.error)
  return data
}
async function sign(action='login'){
  labToken=(await lab('/session',{action,name:'演练店主',login:'owner',password:auth})).token
}
async function switched(epoch){
  await until(async()=>{
    const x=await deskHA()
    if(x.phase==='blocked')throw Error(x.problem)
    return x.epoch===epoch&&x.online&&!x.busy
  })
}
try{
 await boot()
 await until(async()=>!(await desk()).busy)
 const anon=await globalThis.fetch(base(0)+'/failover',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:'{"action":"list"}'})
 assert.equal(anon.status,401)
 const before=await read()
 const state=await deskHA('start',{epoch:1})
 assert.equal(state.active,'A')
 assert.ok(state.sync?.tables>=36,state.problem)
 for(const i of [0,1,2,3]){
   const h=await globalThis.fetch(base(45+i)+'/health')
   assert.equal(h.headers.get('x-xlx-drill'),'A')
   assert.ok((await h.json()).ok)
 }
 assert.equal((await globalThis.fetch(base(55)+'/health')).status,403)
 assert.equal((await globalThis.fetch(origin+'/session',{method:'POST',headers:{origin:'https://invalid.example'}})).status,403)
 await sign('setup')
 const wx=async(path,data,token='',status=200)=>{
   const r=await globalThis.fetch(base(48)+'/wx/'+path,{method:'POST',headers:{'content-type':'application/json','X-XLX-Client':'miniprogram',Authorization:'Bearer '+token},body:JSON.stringify({book:'demo',mode:'mock',...data})})
   const d=await r.json()
   assert.equal(r.status,status,path+' '+(d.error||''));return d
 }
 const stock=b=>balanceRows(b).filter(l=>l.kind==='egg').reduce((v,l)=>v+l.qty,0)
 const snap=()=>lab('/api/demo')
 const token=(await wx('login',{})).session
 const customer=(op,params={})=>wx('customer',{op,...params},token)
 const stock0=stock((await snap()).db)
 await until(async()=>{const p=(await deskHA()).progress;return p.confirmed>0&&p.confirmed===p.received})
 await deskHA('pause',{epoch:1,paused:true})
 const x=await customer('browse')
 const p={date:dateStr(),store:1,name:'渠道联调',community:'模拟小区',phone:'18000001111',nonce:x.nextNonce,sum:3360,items:[{kind:'egg',count:2,label:'盒',size:10,price:1680}]}
 const id=(await customer('submit',p)).submitted
 const selection={id,amount:3360}
 const pay=await customer('payPrepare',selection)
 const args={...selection,number:pay.number}
 await customer('payMock',args)
 await until(async()=> (await snap()).db.orders.find(o=>o.id===id)?.status==='paid')
 for(const [amount,expected] of [[200,200],[160,360]]){
   await lab('/api/demo',{op:'refund',id,amount,rev:(await snap()).rev})
   await until(async()=> (await snap()).db.orders.find(o=>o.id===id)?.returned===expected)
 }
 const monitor=(action='list',other={})=>lab('/wxpay/demo',{action,...other})
 const refunds=(await monitor()).rows.filter(x=>x.kind==='refund')
 assert.equal(refunds.length,2)
 assert.equal(stock((await snap()).db),stock0-20)
 await until(async()=>{const p=(await deskHA()).progress;return p.received>p.confirmed})
 await deskHA('fail',{epoch:1,fault:'power',confirm:'A'})
 await switched(2)
 await sign()
 assert.ok(!(await snap()).db.orders.some(x=>x.id===id))
 await lab('/wxpay/demo',{action:'replay',...args},409)
 await lab('/api/demo',{op:'save',rev:(await snap()).rev,k:'orders',p:{date:dateStr(),store:1,customer:'接管后另下单',status:'paid',lines:[{kind:'chicken',supplier:(await snap()).db.suppliers[0].id,price:10000,cost:7000,qty:1}]}})
 const result=await deskHA('recover',{epoch:2})
 const plan=result.checked?.plan
 console.log('旧库差异',plan?.items?.map(x=>[x.kind,x.mode,x.id]).slice(0,20),plan?.reason)
 assert.ok(result.checked.ok&&plan.applied)
 const verify=async()=>{
   const b=(await snap()).db
   assert.equal(b.orders.filter(o=>o.id===id).length,1)
   assert.equal(b.orders.find(o=>o.id===id).returned,360)
   assert.equal(b.orders.filter(o=>o.customer==='接管后另下单').length,1)
   assert.equal(b.funds.events.filter(e=>e.ref===pay.number).length,1)
   for(const refund of refunds)assert.equal(b.funds.events.filter(e=>e.ref===refund.number).length,1)
   assert.equal(stock(b),stock0-20)
   assert.equal((await monitor()).rows.filter(x=>x.number===pay.number||refunds.some(r=>r.number===x.number)).length,3)
 }
 await verify()
 await monitor('replay',args)
 for(const refund of refunds)await monitor('replay',refund)
 await verify()
 await deskHA('recover',{epoch:2},400)
 await verify()
 // PREVIEW
 const change=async name=>{
   const db=await snap()
   const supplier=db.db.suppliers[0]
   await lab('/api/demo',{op:'save',rev:db.rev,k:'suppliers',id:supplier.id,p:{...supplier,name}})
 }
 await deskHA('pause',{epoch:2,paused:true})
 await change('原机供应商')
 await deskHA('fail',{epoch:2,fault:'crash',confirm:'B'})
 await switched(3)
 await sign()
 await change('现机供应商')
 const conflict=(await deskHA('recover',{epoch:3})).checked
 assert.ok(conflict.conflict)
 const item=conflict.plan.items.find(x=>x.kind==='供应商')
 const choice={epoch:3,token:conflict.plan.token,choices:{[item.key]:'former'}}
 await change('现机供应商更新')
 await deskHA('resolve',choice,400)
 const next=(await deskHA('recover',{epoch:3})).checked
 assert.notEqual(next.plan.token,choice.token)
 choice.token=next.plan.token
 const solved=await deskHA('resolve',choice)
 assert.ok(solved.checked.ok)
 assert.equal((await snap()).db.suppliers[0].name,'原机供应商')
 await deskHA('resolve',choice,400)
 await verify()
 await deskHA('stop',{epoch:3})
 assert.equal((await read()).rev,before.rev)
 console.log('写入触发同步、未同步订单支付退款和库存补齐、回调重放、并发冲突与人工选择、版本过期拦截通过')
}finally{
 await stop()
 if(dirname(home)===resolve(tmpdir())&&basename(home).startsWith('xlx-sync-'))rmSync(home,{recursive:true,force:true,maxRetries:4})
}
