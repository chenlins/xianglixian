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
const folder=mkdtempSync(join(tmpdir(),'xlx-partners-'))
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
const secret=randomUUID()
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,['src/server.mjs'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,
    env:{...process.env,XLX_PORT:String(port),XLX_DATA:folder,XLX_PAY_LIVE:'',XLX_PAY_DEMO:'on',XLX_WX_APPID:'',XLX_WX_SECRET:''}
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
import {shift} from '../src/public/domain.js'
const chicken={kind:'chicken',count:1,size:0,label:'只',price:13800}
const order=(phone,extras={})=>({nonce:randomUUID(),date:day,store:1,phone,community:'演练',name:'试用'+phone.slice(-2),items:[chicken],sum:13800,...extras})
const pickup=async(id,guest)=>{
 await admin({op:'move',ids:[id],to:'packed'})
 await store('arrive',{ids:[id]})
 const o=(await guest('browse')).orders.find(o=>o.id===id)
 await store('pickup',{id,code:o.code})
}
import {standard} from '../src/public/partnership.js'
import {storeReport} from '../src/public/storestats.js'
const day=dateStr()
try{
 await boot()
 const sign={op:'partner',action:'sign',store:1,p:{ref:'XL-1',start:day,end:shift(day,25),terms:'早晚清点',note:'协议私密',rate:400,piece:35,term:{cycle:'week',day:3},targets:standard}}
 const {db,rev}=await admin(sign)
 const contract=db.partners.contracts[0]
 await post(0,{...sign,rev:rev-1},409)
 await post(0,{...sign,rev},400)
 const summary=async()=> (await store('performance',{days:7})).report
 const first=await summary()
 assert.equal(first.agreement.ref,'XL-1')
 assert.equal((await read()).rev,rev)
 await store('performance',{days:60},400)
 const phone='18000000041'
 const id=(await user('submit',order(phone))).submitted
 const check=async()=> (await read()).db.orders.find(x=>x.id===id)
 assert.equal((await check()).agreement,contract.id)
 await admin({op:'move',ids:[id],to:'paid'})
 await pickup(id,user)
 assert.equal(total(await check()).fee,587)
 assert.equal((await store('earnings')).statement.rows.find(r=>r.id===id||r.no.endsWith(String(id).padStart(4,'0'))).commission,552)
 const view=async()=>storeReport((await read()).db,shift(day,-6),day).rows.find(x=>x.id===1)
 const previous=await view()
 assert.equal((await summary()).metrics.find(m=>m.label==='净销售额').value,'¥'+(previous.now.net/100).toFixed(2))
 const {db:saved}=await admin({op:'partner',store:1,action:'review',p:{from:shift(day,-6),to:day,decision:'继续合作',next:day,note:'考核私密',message:'请及时告知提货时间'}})
 const review=saved.partners.reviews[0]
 assert.equal(review.snapshot.profit,previous.now.profit)
 await admin({op:'refund',id,amount:1000})
 const after=await view()
 assert.equal(after.now.profit,previous.now.profit-960)
 assert.equal(after.now.after,previous.now.after+1)
 assert.equal(after.account.commission,previous.account.commission-40)
 assert.equal(after.reviews[0].snapshot.profit,previous.now.profit)
 const expected=await summary()
 assert.doesNotMatch(JSON.stringify(expected),/利润|私密|profit|delivery|purchase|decision|snapshot|customerId/)
 assert.doesNotMatch(JSON.stringify(await store('performance',{store:2})),/XL-1|及时告知/)
 assert.doesNotMatch(JSON.stringify(await user()),/及时告知|协议私密|早晚清点/)
 console.log('通过 · 线上下单、协议政策锁定、核销、退款与净利润、复核快照、跨店与顾客信息隔离')
  let app,page
 const storage=new Map()
 globalThis.App=x=>app=x
 globalThis.getApp=()=>app
 globalThis.Page=x=>page={...x,setData:d=>Object.assign(page.data,d)}
 globalThis.wx={
   getStorageSync:key=>storage.get(key),setStorageSync:(key,v)=>storage.set(key,v),removeStorageSync:key=>storage.delete(key),
   showToast:()=>{},showModal:e=>assert.fail(e.content),
   request:r=>{
     const path=new URL(r.url).pathname
     fetch(base(3)+path,{method:'POST',headers:r.header,body:JSON.stringify(r.data)}).then(async res=>r.success({statusCode:res.status,data:await res.json()})).catch(r.fail)
   }
 }
 await import('../wechat/miniprogram/app.js')
 app.cfg.baseURL=base(3)
 await app.login()

 await import('../wechat/miniprogram/pages/store/index.js')
 app.staff={store:1};await page.refresh()
 await page.performance({currentTarget:{dataset:{days:7}}})
 assert.deepEqual(page.data.report,expected)
 assert.equal(page.data.panel,'performance')
 assert.match(page.data.report.notices[0].message,/及时告知/)
 page.clearFees()
 assert.equal(page.data.report,null)
 await admin({op:'partner',store:1,action:'finish',id:review.id,p:{result:'已回访'}})
 await admin({op:'partner',store:1,action:'end',id:contract.id,p:{reason:'提前续签'}})
 const final=(await read()).db
 assert.ok(restoreBook(final).partners.reviews[0].completed)
 await stop();await boot()
 assert.equal((await summary()).state,'已终止')
 assert.equal((await check()).rate,400)
 assert.equal((await view()).now.profit,after.now.profit)
 console.log('通过 · 小程序门店脚本与网页一致、复查、提前解约、重启保留原结算')
}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-partners-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}
