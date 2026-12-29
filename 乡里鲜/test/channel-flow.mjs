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
const folder=mkdtempSync(join(tmpdir(),'xlx-channel-'))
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
import {channelStats} from '../src/public/channelstats.js'
import {exportFunds} from '../src/public/funds.js'
import {emptyPickup} from '../src/public/pickup.js'
const channels=async(body,status=200)=>{
 const res=await fetch(base(0)+'/channels/demo',body?{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify(body)}:{})
 const data=await res.json()
 assert.equal(res.status,status,data.error)
 return data
}
const create=async(name,kind,store)=>(await admin({op:'channel',p:{name,kind,store,active:true,note:'店主内部备注'}})).db.channels[0]
const stats=async(c,open=false)=>channelStats((await read()).db,(await channels()).hits,dateStr(),dateStr(),open).find(r=>r.id===c.id)
const payload=(phone='18000001018')=>({nonce:randomUUID(),store:1,date:dateStr(),name:'测试甲',community:'黄舣',phone,items:[{kind:'chicken',label:'只',size:0,count:1,price:13800}],sum:13800})
try{
 await boot()
 const a=await create('门店甲','门店推荐',1),b=await create('群乙','微信群',0)
 assert.notEqual(a.code,b.code)
 assert.equal((await globalThis.fetch(base(0)+'/channels/demo')).status,401)
 const qr=await channels({id:a.id})
 assert.equal(qr.link,base(1)+'/?promo='+a.code)
 assert.equal((await fetch(qr.link)).status,200)
 assert.match(qr.png,/^data:image\/png;base64,/)
 await channels({id:a.id,native:true},400)
 const shop=await store('list')
 assert.equal(shop.promos.length,1)
 assert.doesNotMatch(JSON.stringify(shop),/店主内部备注|群乙|"profit"|"hits"/)
 assert.equal((await store('promoImage',{id:a.id})).png,qr.png)
 await store('promoImage',{store:2,id:a.id},403)
 await store('promoImage',{id:b.id},403)
 console.log('通过 · 店主生成独立码、门店隔离、仅展示公开字段')
 // 用真实小程序页面脚本，模拟系统组件。请求仍经过独立的本机服务。
 let app,page
 const storage=new Map()
 globalThis.App=x=>app=x
 globalThis.getApp=()=>app
 globalThis.Page=x=>page={...x,setData:d=>Object.assign(page.data,d)}
 globalThis.wx={
   getStorageSync:key=>storage.get(key),setStorageSync:(key,v)=>storage.set(key,v),removeStorageSync:key=>storage.delete(key),
   showToast:({title})=>assert.fail(title),
   request:r=>{
     const path=new URL(r.url).pathname
     if(r.method==='GET'){
       assert.equal(path,'/companies/demo')
       return fetch(base(3)+path).then(async res=>r.success({statusCode:res.status,data:await res.json()}))
     }
     assert.match(path,/^\/wx\//)
     fetch(base(3)+path,{method:'POST',headers:r.header,body:JSON.stringify(r.data)}).then(async res=>r.success({statusCode:res.status,data:await res.json()})).catch(r.fail)
   }
 }
 await import('../wechat/miniprogram/app.js')
 app.cfg.baseURL=base(3)
 await app.login()
 await import('../wechat/miniprogram/pages/store/index.js')
 const counter=page
 app.staff={store:1}
 await counter.refresh()
 assert.equal(counter.data.promos[0].code,a.code)
 await counter.promoImage({currentTarget:{dataset:{id:a.id}}})
 assert.equal(counter.data.promoPNG,qr.png)
 const share=counter.onShareAppMessage({target:{dataset:{code:a.code}}})
 assert.equal(share.path,'/'+qr.path)
 assert.equal(app.capturePromo({q:encodeURIComponent(qr.link)}),true)
 assert.equal(app.capturePromo({q:'pages/shop/index?scene='+a.code}),true)
 assert.equal(app.capturePromo({scene:'L'+a.code.slice(1)}),false)
 app.onShow({query:{scene:a.code}})
 await import('../wechat/miniprogram/pages/shop/index.js')
 page.onLoad({promo:a.code})
 await page.refresh()
 assert.equal(page.data.promoKind,a.kind)
 assert.equal(page.data.point.id,1)
 assert.equal((await channels()).hits.length,1)
 console.log('通过 · 小程序选购与门店脚本加载，启动参数、二维码识别与卡片路径核对')
 const rev=(await read()).rev
 const invalid=await user('browse',{promo:'L'+a.code.slice(1),attribution:a.id})
 assert.equal(invalid.promotion,undefined)
 assert.equal((await channels()).hits.length,1)
 for(const promo of [a.code,a.code,b.code]){
   const r=await user('browse',{promo})
   assert.deepEqual(r.promotion,{kind:a.kind,store:1})
   assert.doesNotMatch(JSON.stringify(r),/店主内部备注|门店甲|"origin"|"hits"/)
 }
 assert.equal((await read()).rev,rev)
 const p=payload()
 const first=await user('submit',p)
 assert.equal((await user('submit',p)).submitted,first.submitted)
 // 小程序访客浏览未下单，网页顾客已预订。
 let s=await stats(a)
 assert.deepEqual([s.visitors,s.newPeople,s.conversion,s.firstPaid,s.net],[2,1,0.5,0,0])
 await admin({op:'move',ids:[first.submitted],to:'paid'})
 assert.equal((await stats(a,true)).net,13800)
 assert.equal((await stats(a)).net,0)
 await admin({op:'move',ids:[first.submitted],to:'packed'})
 await store('arrive',{ids:[first.submitted]})
 const ready=(await user()).orders[0]
 await store('pickup',{id:first.submitted,code:ready.code})
 await admin({op:'save',k:'expenses',p:{date:dateStr(),category:'营销推广',amount:1500,channel:a.id}})
 s=await stats(a)
 assert.deepEqual([s.net,s.spend,s.firstPaid,s.cac],[13800,1500,1,1500])
 console.log('通过 · 访客查重不改账本版本，首次来源、下单转化、实际核销、费用与利润')
 const login=await wx('login',{})
 const customer=(op,args={})=>wx('customer',{op,...args},login.session)
 const visit=await customer('browse',{promo:b.code})
 assert.equal(visit.orders.length,0)
 assert.equal(visit.promotion.kind,'微信群')
 const second=await customer('submit',payload())
 assert.equal(second.orders[0].promoLabel,b.kind)
 const secondId=second.submitted
 const payment=await customer('payPrepare',{id:secondId,amount:13800})
 await customer('payMock',{id:secondId,number:payment.number,amount:13800})
 const all=(await read()).db
 const by=id=>all.orders.find(x=>x.id===id)
 assert.equal(by(first.submitted).customerId,by(secondId).customerId)
 assert.equal(by(secondId).web.promo,b.id)
 assert.deepEqual([(await stats(a,true)).net,(await stats(b,true)).newPeople,(await stats(b)).converted],[27600,0,1])
 assert.equal((await customer('browse')).orders.length,1)
 assert.equal((await user()).orders.length,1)
 const wxStore=await wx('store',{op:'list',store:1},login.session)
 assert.equal(wxStore.promos[0].code,a.code)
 assert.equal(wxStore.orders.find(o=>o.id===secondId).promoLabel,undefined)
 await admin({op:'refund',id:first.submitted,amount:13800,lost:false})
 s=await stats(a)
 assert.deepEqual([s.net,s.conversion,s.refund],[0,0,13800])
 const pending=await user('submit',{...payload('18000001019'),token:randomUUID(),promo:b.code})
 assert.equal((await stats(b)).converted,2)
 await admin({op:'move',ids:[pending.submitted],to:'cancel'})
 assert.equal((await stats(b)).converted,1)
 console.log('通过 · 微信模拟付款、同手机不抢来源、订单各自可见、全退及取消重算转化')
 await admin({op:'channel',id:a.id,p:{...a,active:false}})
 assert.equal((await store('list')).promos.length,0)
 await channels({id:a.id},400)
 const test=await user('browse',{promo:a.code,token:randomUUID()})
 assert.equal(test.promotion,undefined)
 await stop();await boot()
 assert.equal((await stats(a)).visitors,2)
 const db=(await read()).db,hits=(await channels()).hits
 const backup={version:24,book:'demo',hits,db:{...db,funds:exportFunds(db,total),pickup:db.pickup||emptyPickup(),quality:db.quality||{gate:false,events:[]},trips:db.trips||[],campaigns:db.campaigns||[],storeVersion:1,storeBills:db.storeBills||[],termsVersion:1,settlements:db.settlements||[],settlementVersion:1,purchases:db.purchases||[]}}
 restoreBook(backup.db)
 await post(0,{rev:(await read()).rev,op:'restore',data:{...backup,hits:[...hits,hits[0]]}},400)
 assert.deepEqual((await channels()).hits,hits)
 await admin({op:'restore',data:backup})
 assert.deepEqual((await channels()).hits,hits)
 assert.equal((await stats(a)).spend,1500)
 console.log('通过 · 暂停与重启、v24 备份恢复、非法记录回滚')
}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-channel-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}
