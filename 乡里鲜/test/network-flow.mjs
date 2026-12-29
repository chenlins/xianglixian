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
const folder=mkdtempSync(join(tmpdir(),'xlx-network-'))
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
import {restoreBook} from '../src/public/domain.js'
import {localStock} from '../src/public/network.js'
const auth=()=>session
async function request(port,path,body,code=200,key=auth()){
 const headers={origin:base(port),'content-type':'application/json',authorization:'Bearer '+key,'x-xlx-client':'miniprogram'}
 const r=await globalThis.fetch(base(port)+path,{headers,...(body?{method:'POST',body:JSON.stringify(body)}:{})})
 const d=await r.json()
 assert.equal(r.status,code,path+' '+d.error)
 return d
}
const get=(b='demo2')=>request(0,'/api/'+b)
const update=async(a,b='demo2',code=200)=>request(0,'/api/'+b,{rev:(await get(b)).rev,...a},code)
const company=(action,name,book='demo',ver=0,code=200)=>request(0,'/companies',{action,name,book,ver},code)
const day=dateStr(),report='/companies?book=demo&from=2000-01-01&to=2099-12-31'
try{
 await boot()
 const before=await read()
 assert.equal((await company('create','二分部')).id,'demo2')
 await company('create','二分部','demo',0,400)
 await company('rename','二分部改名','demo2',1)
 await company('rename','过期写入','demo2',1,400)
 assert.equal((await get()).db.products.length,0)
 assert.equal((await request(3,'/companies/demo')).rows[1].name,'二分部改名')
 assert.equal((await request(1,'/companies/live')).rows.length,1)
 await company('create','正式门店','live')
 for(const b of ['live','live2'])await update({op:'save',k:'stores',p:{name:'测试点',rate:0,piece:0}},b)
 const access=async b=>(await request(0,'/access/'+b)).stores[0]
 const first=await access('live'),second=await access('live2')
 assert.equal(first.id,second.id)
 assert.notEqual(first.access,second.access)
 await request(2,'/api/live2',{op:'list',store:first.id,access:first.access},401)
 await request(2,'/api/live2',{op:'list',store:second.id,access:second.access})
 assert.equal((await request(0,'/wxpay/live2',{action:'list'})).mode,'off')
 await update({op:'reset'})
 const create=await get()
 const staff={action:'user',role:1,login:'member',password:randomUUID(),stores:[1],book:'demo2',name:'员工'}
 await request(0,'/team',staff)
 const login=async()=> (await request(0,'/session',{...staff,action:'login'},200,'')).token
 const original=staff.password,token=await login()
 staff.password=randomUUID()
 await request(0,'/session',{action:'password',old:original,password:staff.password},200,token)
 const sid=await login()
 await request(0,'/api/demo',null,403,sid)
 await request(0,report,null,403,sid)
 await request(0,'/api/demo2',null,200,sid)
 await request(0,'/api/demo2',{op:'network',action:'warehouses',rev:create.rev,p:{name:'无权限'}},403,sid)
 await update({op:'network',action:'warehouses',p:{name:'黄舣仓'}})
 await update({op:'network',action:'areas',p:{name:'黄舣镇',priority:[2,1],keywords:'黄舣',stores:[1]}})
 const stocks=localStock((await get()).db)
 for(const x of stocks.filter(x=>x.name==='鸡蛋'||x.material))await update({op:'network',action:'transfer',p:{from:1,to:2,lot:x.lot,material:x.material,qty:10}})
 const wx=(path,a={},key='',code=200)=>request(3,'/wx/'+path,{mode:'mock',book:'demo2',...a},code,key)
 let app,relaunch
 const storage=new Map()
 globalThis.App=x=>{app=x}
 globalThis.wx={
   getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),
   request:async r=>{
     const response=await fetch(r.url,{method:r.method,headers:r.header,body:r.data?JSON.stringify(r.data):undefined})
     r.success({statusCode:response.status,data:await response.json()})
   },
   showActionSheet:r=>r.success({tapIndex:r.itemList[1]==='二分部改名'?1:0}),
   reLaunch:r=>relaunch(r.url)
 }
 await import('../wechat/miniprogram/app.js')
 app.cfg.baseURL=base(3)
 app.save('bag',['主公司商品'])
 assert.equal(await new Promise(resolve=>{relaunch=resolve;app.chooseCompany()}),'/pages/shop/index')
 assert.equal(app.cfg.book,'demo2')
 assert.equal(app.local('bag'),undefined)
 const mini=await app.login()
 await wx('customer',{op:'browse',book:'demo'},mini.session,401)
 const user=(op,a={})=>wx('customer',{op,...a},mini.session)
 const info=await user('browse')
 const o=await user('submit',{date:day,store:1,name:'用户',community:'黄舣',phone:'18000001111',nonce:info.nextNonce,sum:1680,items:[{kind:'egg',count:1,label:'盒',size:10,price:1680}]})
 const id=o.submitted
 assert.equal(o.orders.find(r=>r.id===id).dispatch,'黄舣镇 · 黄舣仓')
 const pay=await user('payPrepare',{id,amount:1680})
 const args={id,number:pay.number,amount:1680}
 const {default:payMini}=await import('../wechat/miniprogram/pay.js')
 let label
 await payMini(app,{id,wepay:{},sum:1680},x=>{label=x})
 assert.equal(label,'付款已确认')
 await user('payMock',args)
 const data=await get(),order=data.db.orders.find(x=>x.id===id)
 assert.equal(order.status,'paid')
 assert.equal(order.wh,2)
 assert.equal(data.db.movements.find(x=>x.order===id).qty,-10)
 assert.ok(data.db.supplyMoves.find(x=>x.order===id))
 const shop=await request(2,'/api/demo2',{op:'list',store:1})
 assert.equal(shop.orders.find(x=>x.id===id).dispatch,'黄舣镇 · 黄舣仓')
 const result=await request(0,report)
 assert.equal(result.rows[1].cashflow,1680)
 assert.equal(result.combined.profit,result.rows[0].profit+result.rows[1].profit)
 assert.equal(result.combined.stock,result.rows[0].stock+result.rows[1].stock)
 assert.deepEqual(await read(),before)
 restoreBook(data.db)
 await stop()
 await boot()
 assert.deepEqual((await get()).db.network,data.db.network)
 assert.equal((await get()).company.name,'二分部改名')
 console.log('通过 · 多公司独立账本、员工隔离、同号门店访问码、调拨、微信模拟收款、重复通知、门店分仓、合计与重启')

}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-network-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}

