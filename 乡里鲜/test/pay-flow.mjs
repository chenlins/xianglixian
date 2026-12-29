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
const folder=mkdtempSync(join(tmpdir(),'xlx-pays-'))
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
 console.log((await monitor()).rows)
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
 const selection=await submit(),{id}=selection
 const order=async()=> (await read()).db.orders.find(o=>o.id===id)
 const initial=await read()
 const stock=b=>balanceRows(b).filter(l=>l.kind==='egg').reduce((v,l)=>v+l.qty,0)
 await customer('payPrepare',{id,amount:1},409)
 const other=await wx('login',{})
 await wx('customer',{op:'payPrepare',...selection},other.session,403)
 await wx('login',{book:'live'},'',403)
 const pair=await Promise.all([customer('payPrepare',selection),customer('payPrepare',selection)])
 assert.equal(pair[0].number,pair[1].number)
 assert.equal(pair[0].mode,'mock')
 const args={...selection,number:pair[0].number}
 await post(0,{op:'move',ids:[id],to:'paid',rev:initial.rev},409)
 await customer('cancel',{id},409)
 const invalid=await fetch(base(3)+'/wxpay/notify/pay',{method:'POST',headers:{'Wechatpay-Serial':'LOCAL_TEST'},body:'{}'})
 assert.equal(invalid.status,401)
 assert.equal((await order()).status,'unpaid')
 await Promise.all([customer('payMock',args),customer('payMock',args)])
 await monitor('replay',args)
 let b=(await read()).db
 assert.equal(b.orders[0].status,'paid')
 assert.equal(stock(initial.db)-stock(b),20)
 assert.equal(total(b.orders[0]).net,3360)
 assert.equal(b.funds.events.filter(x=>x.ref===args.number).length,1)
 assert.equal(b.funds.events.at(-1).account,2)
 assert.equal(b.funds.events.at(-1).method,'微信')
 const paid=total(b.orders[0])
 const sale=await customer('browse')
 assert.equal(sale.orders[0].wepay.status,'posted')
 assert.doesNotMatch(JSON.stringify(sale),/"secret"|"payer"|"credential"|"funds"|"prepay"|"channel"/)
 const partial={op:'refund',id,amount:360,rev:(await read()).rev}
 const attempts=await Promise.all([send(0,partial),send(0,partial)])
 assert.deepEqual(attempts.map(x=>x.status).sort(),[200,409])
 await until(async()=> (await order()).returned===360)
 b=(await read()).db
 assert.equal(total(b.orders[0]).profit,paid.profit-360+paid.fee-total(b.orders[0]).fee)
 assert.equal(stock(initial.db)-stock(b),20)
 const refund=(await monitor()).rows.find(x=>x.kind==='refund')
 assert.equal(refund.amount,360)
 await monitor('replay',refund)
 assert.equal((await order()).returned,360)
 await post(0,{...partial,rev:(await read()).rev,amount:3001},400)
 await post(0,{...partial,rev:(await read()).rev,amount:3000})
 await until(async()=> (await order()).status==='refund')
 b=(await read()).db
 assert.equal(total(b.orders[0]).net,0)
 assert.equal(stock(initial.db),stock(b))
 assert.deepEqual(b.funds.events.filter(x=>x.key==='refund:'+id).map(x=>x.amount),[-360,-3000])
 restoreBook(b)
 const day=dateStr(),result=(await monitor('bill',{day})).reports.find(r=>r.day===day)
 assert.deepEqual([result.paid,result.refunded,result.count,result.diff],[3360,3360,3,[]])
 console.log('通过 · 小程序并发预支付、核验归属、禁止重复收款、部分退款、全退、成本利润库存、签名与重复回调、渠道三笔对账')
 const another=await submit()
 const pay=await customer('payPrepare',another)
 await customer('payMock',{...another,number:pay.number,scenario:'delay'})
 assert.equal((await read()).db.orders[0].status,'unpaid')
 await stop();await boot()
 token=(await wx('login',{device:login.device})).session
 await monitor('bill',{day})
 assert.equal((await read()).db.orders[0].status,'paid')
 await monitor('replay',{number:pay.number})
 assert.equal((await read()).db.funds.events.filter(x=>x.ref===pay.number).length,1)
 const third=await submit()
 const pending=await customer('payPrepare',third)
 await customer('payClose',{id:third.id,number:pending.number})
 await customer('cancel',{id:third.id})
 assert.equal((await read()).db.orders[0].status,'cancel')
 const report=(await monitor('bill',{day})).reports.find(r=>r.day===day)
 assert.deepEqual([report.count,report.diff],[4,[]])
 console.log('通过 · 回调丢失、重启、自动核对补记、迟到通知去重和关闭支付单后取消')

 const moment=n=>new Date(Date.now()+28800000+60000*n).toISOString().slice(0,16)
 const spec={kind:'egg',size:10,label:'盒',price:1500,cap:4}
 const groupP={title:'微信未成团测试',start:moment(-10),end:moment(60),pickup:moment(90),hold:30,min:2,limit:1,stores:[1],items:[spec]}
 const group=(await admin({op:'campaign',action:'create',p:groupP})).db.campaigns[0]
 const groupOrder=await customer('submit',{nonce:(await customer('browse')).nextNonce,campaign:group.id,date:group.pickup.slice(0,10),store:1,name:'渠道联调',community:'模拟小区',phone:'18000001111',items:[{...spec,count:1}],sum:1500})
 const oid=groupOrder.submitted
 const prepared=await customer('payPrepare',{id:oid,amount:1500})
 await customer('payMock',{id:oid,number:prepared.number,amount:1500})
 await admin({op:'campaign',action:'close',id:group.id})
 await until(async()=>!!(await read()).db.campaigns[0].refunds[0].at)
 const grouped=(await read()).db
 assert.equal(grouped.campaigns[0].result,'failed')
 assert.deepEqual(grouped.funds.events.filter(x=>x.key==='refund:'+oid).map(e=>e.amount),[-1500])
 await monitor('replay',prepared)
 const ret=await submit()
 const pre=await customer('payPrepare',ret)
 await customer('payMock',{...ret,number:pre.number})
 const count=stock((await read()).db)
 await admin({op:'returnItems',id:ret.id,amount:1680,items:[{index:0,qty:1,restock:true}],materials:[],note:'只退一盒'})
 await until(async()=> (await read()).db.orders[0].returned===1680)
 const end=(await read()).db
 assert.equal(stock(end)-count,10)
 assert.equal(total(end.orders[0]).net,1680)
 restoreBook(end)
 const result2=(await monitor('bill',{day})).reports.find(r=>r.day===day)
 assert.deepEqual([result2.count,result2.diff],[8,[]])
 console.log('通过 · 未成团自动原路退回、按商品退一盒回库十枚、八笔交易核平')

 const failed=(await admin({op:'campaign',action:'create',p:{...groupP,title:'迟到通知冲退测试'}})).db.campaigns[0]
 const delayed=await customer('submit',{nonce:(await customer('browse')).nextNonce,campaign:failed.id,date:failed.pickup.slice(0,10),store:1,name:'渠道联调',community:'模拟小区',phone:'18000001111',items:[{...spec,count:1}],sum:1500})
 const late=await customer('payPrepare',{id:delayed.submitted,amount:1500})
 await customer('payMock',{id:delayed.submitted,amount:1500,number:late.number,scenario:'delay'})
 await admin({op:'campaign',action:'close',id:failed.id})
 await monitor('query',{number:late.number})
 await until(async()=> (await monitor()).rows.find(r=>r.number===late.number).status==='reversed')
 const final=(await read()).db
 assert.equal(final.orders[0].status,'cancel')
 assert.deepEqual(final.funds.events.filter(e=>e.kind==='transit').map(e=>e.amount),[1500,-1500])
 assert.equal(stock(end),stock(final))
 restoreBook(final)
 const result3=(await monitor('bill',{day})).reports.find(r=>r.day===day)
 assert.deepEqual([result3.count,result3.diff],[10,[]])
 console.log('通过 · 支付后回调晚于截团，取消订单自动冲退、仅记两笔实收退、十笔核平')
}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-pays-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}
