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
const folder=mkdtempSync(join(tmpdir(),'xlx-deal-'))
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
import {balanceRows} from '../src/public/stock.js'
const wx=async(path,data,token='',status=200)=>{
 const r=await fetch(base(3)+'/wx/'+path,{method:'POST',headers:{'content-type':'application/json','X-XLX-Client':'miniprogram',Authorization:'Bearer '+token},body:JSON.stringify({book:'demo',mode:'mock',...data})})
 const d=await r.json()
 assert.equal(r.status,status,path+' '+(d.error||''));return d
}
import {shift} from '../src/public/domain.js'
import {ticketInfo} from '../src/public/deals.js'
import {returnOptions} from '../src/public/returns.js'
import {summarize,buildLedger} from '../src/public/profit.js'
import {channelStats} from '../src/public/channelstats.js'
const day=dateStr(),phone='18000000041'
const plan=async(kind,p)=>(await admin({op:'deal',p:{kind,name:kind,active:true,start:day,end:shift(day,9),min:5000,stock:10,claims:1,uses:1,off:1000,...p}})).db.deals.plans[0]
const chicken={kind:'chicken',count:1,size:0,label:'只',price:13800}
const order=(phone,extras={})=>({nonce:randomUUID(),date:day,store:1,phone,community:'演练',name:'试用'+phone.slice(-2),items:[chicken],sum:13800,...extras})
const one=async id=>(await read()).db.orders.find(o=>o.id===id)
const wait=async fn=>{
 for(let i=0;i<80;i++){if(await fn())return;await new Promise(r=>setTimeout(r,120))}
 throw Error('等待回调超时')
}
const pickup=async(id,guest)=>{
 await admin({op:'move',ids:[id],to:'packed'})
 await store('arrive',{ids:[id]})
 const o=(await guest('browse')).orders.find(o=>o.id===id)
 await store('pickup',{id,code:o.code})
}
try{
 await boot()
 const newbie=await plan('new',{})
 const rate=await plan('rate',{rate:85,cap:1200})
 const cut=await plan('cut',{stock:1})
 const box=await plan('bundle',{price:14300,limit:2,items:[chicken,{kind:'egg',label:'盒',size:10,count:1}]})
 const program=await plan('invite',{oldGift:800,newGift:500,giftMin:2000,days:7,limit:3,min:14000})
 const ticket=async id=>(await user('claimTicket',{phone,id,nonce:randomUUID()})).benefits.tickets[0]
 const claim=()=>send(1,{token:randomUUID(),op:'claimTicket',phone,id:cut.id,nonce:randomUUID()})
 assert.deepEqual((await Promise.all([claim(),claim()])).map(r=>r.status).sort(),[200,400])
 const t=await ticket(rate.id)
 const locked={op:'submit',token,...order(phone,{ticketId:t.id,payable:12600})}
 await post(1,{...locked,token:randomUUID()},400)
 await post(1,{...locked,payable:1},400)
 const same=await Promise.all([send(1,locked),send(1,{...locked,nonce:randomUUID()})])
 assert.deepEqual(same.map(x=>x.status).sort(),[200,400])
 const held=(await same.find(r=>r.status===200).json()).submitted
 await user('cancel',{id:held})
 const sponsor=(await user('submit',order(phone,{ticketId:t.id,payable:12600}))).submitted
 await admin({op:'move',ids:[sponsor],to:'paid'})
 await post(1,{op:'createInvite',token,id:program.id},400)
 await pickup(sponsor,user)
 const invite=(await user('createInvite',{id:program.id})).benefits.programs[0].code
 assert.match(invite,/^I[0-9a-f]{16}$/)
 assert.equal((await user('createInvite',{id:program.id})).benefits.programs[0].code,invite)
 await post(1,{op:'submit',token,...order(phone,{invite,payable:13800})},400)
 await post(1,{op:'submit',token:randomUUID(),...order(phone,{invite,payable:13800})},400)
 await post(1,{op:'claimTicket',token,phone,id:newbie.id,nonce:randomUUID()},400)
 console.log('通过 · 并发抢券与用券、取消解锁、折扣封顶、篡改价格、跨身份、新人和自邀限制')
 const login=await wx('login',{}),guest=(op,params={},status=200)=>wx('customer',{op,...params},login.session,status)
 const intro=await guest('browse',{invite})
 assert.equal(intro.promotion.kind,'老客户介绍')
 assert.equal(intro.benefits.invited.name,'invite')
 const pack=intro.benefits.bundles[0]
 assert.equal(pack.id,box.id)
 const before=(await read()).db
 const egg=b=>balanceRows(b).filter(l=>l.kind==='egg').reduce((s,l)=>s+l.qty,0)
 const num='18000000042',req={id:newbie.id,phone:num,nonce:intro.nextNonce}
 const gift=(await guest('claimTicket',req)).benefits.tickets[0]
 assert.equal((await guest('claimTicket',req)).benefits.tickets.length,1)
 const payload=order(num,{bundleId:pack.id,units:1,ticketId:gift.id,items:pack.items,sum:pack.original,payable:13300,invite})
 await guest('submit',payload,400)
 await guest('submit',{...payload,units:2},400)
 const other=await plan('invite',{name:'双向奖励',oldGift:800,newGift:500,giftMin:2000,days:7,limit:3,min:13000})
 const code=(await user('createInvite',{id:other.id})).benefits.programs.find(x=>x.id===other.id).code
 const submitted=await guest('submit',{...payload,invite:code})
 const id=submitted.submitted
 assert.equal(submitted.orders[0].sum,13300)
 assert.equal((await guest('submit',{...payload,invite:code})).submitted,id)
 assert.equal((await one(id)).deal.couponCut,1000)
 await guest('submit',{...payload,nonce:randomUUID(),invite:code},400)
 const payment=await guest('payPrepare',{id,amount:13300})
 await guest('payMock',{id,number:payment.number,amount:13300})
 const paid=(await read()).db
 assert.equal(egg(before)-egg(paid),10)
 assert.equal(paid.deals.tickets.filter(t=>t.order===id).length,0)
 assert.equal(paid.customers.find(c=>c.id===paid.orders.find(o=>o.id===id).customerId).origin,program.channel)
 const info=await store('list')
 assert.match(info.orders.find(o=>o.id===id).dealText,/套餐|bundle/)
 assert.doesNotMatch(JSON.stringify(info),/"tickets"|oldGift|"owner"|I[0-9a-f]{16}/)
 await pickup(id,guest)
 let done=(await read()).db
 const rewards=b=>b.deals.tickets.filter(t=>t.order===id)
 assert.equal(rewards(done).length,2)
 assert.equal((await guest('browse')).benefits.tickets.find(x=>x.kind==='cut').off,500)
 const old=(await user()).benefits.tickets.find(x=>x.kind==='cut')
 assert.equal(old.off,800)
 const origin=await one(id)
 assert.equal(total(origin).net,13300)
 assert.deepEqual(done.funds.events.filter(e=>e.key==='sale:'+id).map(x=>x.amount),[13300])
 const attributed=channelStats(done,[],day,day).find(x=>x.id===program.channel)
 assert.equal(attributed.net,13300)
 assert.equal(attributed.savings,pack.original-13300)
 assert.equal(summarize(buildLedger(done).filter(x=>x.date===day)).profit,channelStats(done,[],day,day).reduce((n,x)=>n+x.profit,0))
 restoreBook(done)
 console.log('通过 · 套餐叠券与实付门槛、微信模拟支付、核销发双券、渠道归因、成本利润和资金流水')
 const useReward=(await user('submit',order(phone,{ticketId:old.id,payable:13000}))).submitted
 await admin({op:'move',ids:[useReward],to:'paid'})
 const newId=rewards(done).find(t=>t.side==='new').id
 const reserved=(await guest('submit',order(num,{ticketId:newId,payable:13300}))).submitted
 const inFlight=await guest('payPrepare',{id:reserved,amount:13300})
 const index=origin.lines.findIndex(x=>x.kind==='egg')
 const items=[{index,qty:1,restock:true}]
 const amount=returnOptions(origin,items).amount
 assert.equal(amount,origin.lines[index].price-origin.lines[index].cut)
 await admin({op:'returnItems',id,items,amount})
 await wait(async()=> (await one(id)).returned===amount)
 const after=(await read()).db
 assert.equal(egg(before),egg(after))
 assert.equal(total(await one(id)).net,13300-amount)
 assert.ok(rewards(after).every(x=>x.revoked))
 assert.equal(ticketInfo(after,rewards(after).find(x=>x.side==='old')).state,'已撤回 · 使用待核')
 assert.deepEqual(after.funds.events.filter(e=>e.key==='refund:'+id).map(x=>x.amount),[-amount])
 await guest('submit',order(num,{ticketId:rewards(after).find(x=>x.side==='new').id,payable:13300}),400)
 restoreBook(after)
 await guest('payPrepare',{id:reserved,amount:13300},400)
 await guest('payMock',{id:reserved,amount:13300,number:inFlight.number})
 await wait(async()=> (await one(reserved)).status==='cancel')
 assert.equal(total(await one(reserved)).net,0)
 console.log('通过 · 奖励撤回后拒绝收款，未完成的微信预付迟到后不能履约')
 await admin({op:'refund',id,amount:13300-amount,lost:false})
 await wait(async()=> (await one(id)).status==='refund')
 const end=(await read()).db
 assert.equal(end.funds.events.filter(x=>['sale:'+id,'refund:'+id].includes(x.key)).reduce((n,x)=>n+x.amount,0),0)
 assert.equal(ticketInfo(end,end.deals.tickets.find(t=>t.id===gift.id)).left,0)
 restoreBook(end)
 // 执行真实小程序选购与门店脚本，网络只访问本测试创建的四个随机端口。
 let app,page,route=''
 const storage=new Map()
 globalThis.App=x=>app=x
 globalThis.getApp=()=>app
 globalThis.Page=x=>page={...x,setData:d=>Object.assign(page.data,d)}
 globalThis.wx={
   getStorageSync:key=>storage.get(key),setStorageSync:(key,v)=>storage.set(key,v),removeStorageSync:key=>storage.delete(key),
   showToast:()=>{},showModal:e=>assert.fail(e.content),navigateTo:r=>{route=r.url},
   request:r=>{
     const path=new URL(r.url).pathname
     if(r.method==='GET'){
       assert.equal(path,'/companies/demo')
       return fetch(base(3)+path).then(async res=>r.success({statusCode:res.status,data:await res.json()}))
     }
     fetch(base(3)+path,{method:'POST',headers:r.header,body:JSON.stringify(r.data)}).then(async res=>r.success({statusCode:res.status,data:await res.json()})).catch(r.fail)
   }
 }
 await import('../wechat/miniprogram/app.js')
 app.cfg.baseURL=base(3)
 await app.login()
 app.onShow({query:{invite}})
 await import('../wechat/miniprogram/pages/shop/index.js')
 const action=data=>({currentTarget:{dataset:data}})
 page.onLoad({invite});await page.refresh()
 assert.equal(page.data.invited.name,program.name)
 page.wallet()
 page.data.claimPhone='18000000043'
 await page.claim(action({id:rate.id}))
 assert.equal(page.data.choices.length,1)
 page.checkout(action({bundle:box.id}))
 page.changeTicket({detail:{value:1}})
 assert.equal(page.data.priceText,'¥131.00')
 page.unitStep(action({step:1}))
 assert.equal(page.data.priceText,'¥274.00')
 page.setData({name:'小程序演练'})
 await page.submit()
 assert.match(route,/detail/)
 const latest=(await read()).db.orders[0]
 assert.equal(total(latest).sum,27400)
 assert.ok(latest.deal.link)
 for(const to of ['paid','packed','done'])await admin({op:'move',ids:[latest.id],to})
 await page.refresh()
 await page.makeLink(action({id:program.id}))
 const ownCode=page.data.programs.find(x=>x.id===program.id).code
 assert.match(page.onShareAppMessage({target:{dataset:{code:ownCode}}}).path,/invite=I[0-9a-f]{16}$/)
 await import('../wechat/miniprogram/pages/store/index.js')
 app.staff={store:latest.store}
 await page.refresh()
 assert.ok(page.data.activities.some(x=>x.id===box.id))
 assert.match(page.orders.find(o=>o.id===latest.id).dealText,/bundle/)
 restoreBook((await read()).db)
 console.log('通过 · 小程序领券、两份套餐抵扣、邀请参数、分享路径与门店活动和订单')
 await stop();await boot()
 assert.equal(rewards((await read()).db).length,2)
 console.log('通过 · 只退套餐鸡蛋一盒按分摊金额原路退、回库十枚、撤回与已兑预警、全退核平和重启防重')
}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-deal-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}
