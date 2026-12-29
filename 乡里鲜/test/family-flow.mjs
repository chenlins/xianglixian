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
const folder=mkdtempSync(join(tmpdir(),'xlx-family-'))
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
import {prep} from '../src/public/family.js'
import {storeLedger} from '../src/public/storefees.js'
import {buildLedger,summarize} from '../src/public/profit.js'
const day=dateStr()
const wait=async fn=>{
  for(let i=0;i<100;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}
  throw Error('等待收退款超时')
}
try{
 await boot()
 const p={title:'家常鲜蛋',lead:3,cycle:'week',step:1,count:4,price:1380,items:[{kind:'egg',size:10,label:'盒',count:1}]}
 const after=await admin({op:'family',action:'plan',p})
 const plan=after.db.family.plans[0].id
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

 globalThis.wx.showActionSheet=o=>o.success({tapIndex:0})
 globalThis.wx.showModal=o=>{if(!o.showCancel&&o.title==='请核对')throw Error(o.content);o.success({confirm:true})}
 const event=dataset=>({currentTarget:{dataset}})
 await import('../wechat/miniprogram/pages/family/index.js')
 await page.refresh()
 page.form(event({id:plan}))
 Object.assign(page.data,{mode:0,name:'订购测试',phone:'18000001110',point:page.data.stores.findIndex(s=>s.id===1)})
 await page.submit()
 const first=page.data.current,bill=first.bills[0]
 assert.equal(bill.amount,5520)
 const api=(path,body,auth)=>fetch(base(3)+'/wx/'+path,{method:'POST',headers:{'content-type':'application/json','X-XLX-Client':'miniprogram',...(auth?{Authorization:'Bearer '+auth}:{})},body:JSON.stringify({mode:'mock',book:'demo',...body})})
 const other=await (await api('login',{})).json()
 assert.ok(other.session)
 const attempt={op:'payPrepare',id:bill.id,amount:5520}
 assert.equal((await api('customer',attempt,other.session)).status,403)
 await page.payment(event({id:bill.id}))
 await assert.rejects(app.customer('payPrepare',attempt),/已支付/)
 const sub=async()=> (await read()).db.family.subs[0]
 const id=(await sub()).slots[0].order
 assert.ok(id)
 const b=(await read()).db
 assert.equal(b.funds.events.filter(x=>x.key==='sale:'+bill.id).length,1)
 assert.equal(b.funds.events.find(x=>x.key==='sale:'+bill.id).amount,5520)
 assert.equal(b.orders.filter(o=>o.family).length,1)
 assert.equal(prep(b)[0].needs[0].filled,10)
 const guest=(op='browse',a={})=>app.customer(op,a)
 const rev=(await read()).rev
 assert.equal((await user()).family.subs.length,0)
 await post(1,{token,op:'subscription',action:'pause',rev,id:first.id},400)
 const storeData=await store('list')
 assert.equal(storeData.periods.length,4)
 assert.ok(!storeData.campaigns.some(g=>g.id===b.orders.find(x=>x.id===id).campaign))
 assert.equal((await store('list',{store:2})).periods.length,0)
 const session2=await app.call('customer','browse')
 assert.ok(session2.orders.find(x=>x.id===id).ticket)
 console.log('通过 · 小程序一次付清、每期出单与预收分离、两店隔离和跨身份拦截')
 await admin({op:'campaign',action:'delivery',id:b.orders.find(o=>o.id===id).campaign,store:1,amount:100,note:'演示路线'})
 await store('arrive',{ids:[id]})
 const ticket=(await guest()).orders.find(o=>o.id===id).ticket
 await store('pickup',{ticket,id})
 const verified=(await read()).db
 assert.equal(verified.orders.find(o=>o.id===id).status,'done')
 assert.equal(storeLedger(verified,total,1)[0].rows.find(r=>r.id===id).commission,83)
 const result=summarize(buildLedger(verified).filter(x=>x.order?.id===id))
 assert.equal(result.gross,1380)
 assert.equal(result.tripDelivery,100)
 await page.refresh()
 await page.manage(event({act:'skip',no:2}))
 assert.equal(page.data.current.slots[1].date,shift(day,14))
 await page.manage(event({act:'cancel'}))
 assert.equal(page.data.current.due,4140)
 const repay={op:'family',action:'repay',id:bill.id,amount:4140}
 assert.ok((await admin(repay)).paymentPending)
 await wait(async()=> (await read()).db.family.bills[0].back===4140)
 await post(0,{...repay,rev:(await read()).rev},400)
 await admin({op:'refund',id,amount:100})
 await wait(async()=> (await read()).db.orders.find(o=>o.id===id).returned===100)
 const final=(await read()).db
 assert.deepEqual(final.funds.events.filter(e=>e.key==='refund:'+bill.id).map(e=>e.amount),[-4140,-100])
 assert.equal(storeLedger(final,total,1)[0].rows.find(r=>r.id===id).commission,77)
 assert.equal(summarize(buildLedger(final).filter(x=>x.order?.id===id)).net,1280)
 restoreBook(final)
 console.log('通过 · 配送与二维码核销、跳期、提前取消原路退、首期再部分退款、佣金及利润')
 const wxInfo=async(body)=>await (await fetch(base(0)+'/wxpay/demo',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify(body)})).json()
 const list=await wxInfo({action:'list'})
 assert.equal(list.rows.find(t=>t.kind==='pay').subscription,first.id)
 await wxInfo({action:'replay',number:list.rows.find(t=>t.kind==='pay').number})
 const balance=await wxInfo({action:'bill',day})
 assert.deepEqual(balance.reports[0].diff,[])
 await stop();await boot()
 const reboot=(await read()).db
 assert.equal(reboot.orders.filter(o=>o.family).length,1)
 assert.equal(reboot.family.bills[0].back,4140)
 console.log('通过 · 重放模拟支付通知、原交易多笔退款逐分对账、重启不重复出单')
 await page.refresh()
 page.form(event({id:plan}))
 Object.assign(page.data,{start:shift(day,10),mode:1,name:'订购测试',phone:'18000001110',point:page.data.stores.findIndex(x=>x.id===1)})
 await page.submit()
 assert.equal(page.data.current.mode,'part')
 assert.equal(page.data.current.bills.length,1)
 const payments=[]
 for(let i=1;i<=2;i++){
   const next=page.data.current.bills[0]
   assert.equal(next.period,'第 '+i+' 期')
   assert.equal(next.amount,1380)
   await page.payment(event({id:next.id}))
   payments.push(next.id)
   assert.equal(page.data.current.unused,1380*i)
 }
 assert.notEqual(payments[0],payments[1])
 assert.equal((await read()).db.orders.filter(o=>o.family).length,1)
 await page.manage(event({act:'cancel'}))
 assert.equal(page.data.current.due,2760)
 for(const id of payments){
   assert.ok((await admin({op:'family',action:'repay',id,amount:1380})).paymentPending)
   await wait(async()=> (await read()).db.family.bills.find(x=>x.id===id).back===1380)
 }
 const settled=restoreBook((await read()).db)
 assert.equal(settled.family.bills.filter(b=>b.status==='cancel').length,2)
 assert.equal(settled.funds.events.filter(x=>payments.includes(+x.key.split(':')[1])).reduce((n,x)=>n+x.amount,0),0)
 assert.deepEqual((await wxInfo({action:'bill',day})).reports[0].diff,[])
 console.log('通过 · 小程序逐期付款、只收两期、未到期不出单、按两笔原交易分别退款，剩余两期免收')
}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-family-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}
