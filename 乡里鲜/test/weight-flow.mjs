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
const folder=mkdtempSync(join(tmpdir(),'xlx-weigh-'))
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
 const orig=(await read()).db.products.find(x=>x.id==='chicken')
 await admin({op:'product',id:orig.id,p:{...orig,price:15000,scale:{each:5,unit:'斤'}}})
 const order=async id=>(await read()).db.orders.find(o=>o.id===id)
 const browse=async id=>(await customer('browse')).orders.find(o=>o.id===id)
 const submit=async()=>{
   const x=await customer('browse')
   assert.equal(x.products.find(p=>p.id===orig.id).specs[0].scale.each,5)
   const data=await customer('submit',{date:dateStr(),store:1,name:'称重测试',community:'演练',phone:'18000001119',nonce:x.nextNonce,sum:15000,items:[{kind:'chicken',count:1,label:'只',size:0,price:15000}]})
   const id=data.submitted,p=await customer('payPrepare',{id,amount:15000})
   await customer('payMock',{id,amount:15000,number:p.number})
   assert.equal((await browse(id)).weight.state,'new')
   assert.equal((await browse(id)).png,undefined)
   return id
 }
 const weigh=(id,actual,delta)=>admin({op:'weigh',id,items:[{index:0,actual}],delta,note:'复秤通过'})
 const id=await submit()
 await post(0,{op:'move',ids:[id],to:'packed',rev:(await read()).rev},400)
 await post(0,{op:'weigh',id,items:[{index:0,actual:4.8}],delta:-9999,rev:(await read()).rev},400)
 await weigh(id,4.8,-600)
 await until(async()=> (await order(id)).returned===600)
 const light=await browse(id)
 assert.deepEqual([light.paid,light.weight.label,light.weight.rows[0].actual],[14400,'已退差价',4.8])
 const ret=(await monitor()).rows.find(x=>x.oid===id&&x.kind==='refund')
 assert.equal(ret.amount,600)
 await monitor('replay',ret)
 assert.equal(total(await order(id)).net,14400)
 await admin({op:'move',ids:[id],to:'packed'})
 const storeRow=(await store('list')).orders.find(x=>x.id===id)
 assert.equal(storeRow.weight.label,'已退差价')
 assert.doesNotMatch(JSON.stringify(storeRow),/"cost"|"payer"|"funds"/)
 await store('arrive',{ids:[id]})
 const done=await browse(id)
 await store('pickup',{id,code:done.code})
 assert.equal((await order(id)).earning[0].net,14400)
 console.log('通过 · 预付150元，实称4.8斤，自动退6元；门店签收、核销和佣金')
 const big=await submit()
 await weigh(big,5.3,900)
 const info=await browse(big)
 assert.equal(info.wepay.supplement,true)
 assert.equal(info.weight.delta,900)
 const args={id:big,amount:900,weightAt:info.weight.at}
 await customer('payPrepare',{...args,amount:15000},409)
 await customer('payPrepare',{...args,weightAt:'过期'},409)
 await post(0,{op:'settleWeight',id:big,at:info.weight.at,delta:900,rev:(await read()).rev},409)
 const prep=()=>customer('payPrepare',args)
 const expired=await prep()
 await customer('payClose',{id:big,number:expired.number})
 const [p,p2]=await Promise.all([prep(),prep()])
 assert.equal(p.number,p2.number)
 assert.notEqual(p.number,expired.number)
 assert.notEqual(p.number,info.wepay.original)
 await post(0,{op:'unweigh',id:big,at:info.weight.at,delta:900,rev:(await read()).rev},409)
 await customer('payMock',{...args,number:p.number,scenario:'delay'})
 await stop();await boot()
 token=(await wx('login',{device:login.device})).session
 await customer('payCheck',{id:big,number:p.number})
 await monitor('replay',p)
 const heavy=await browse(big)
 assert.equal(heavy.weight.label,'已补款')
 assert.equal(heavy.paid,15900)
 assert.ok(heavy.png)
 const list=(await monitor()).rows.filter(x=>x.oid===big)
 assert.equal(list.find(t=>!t.parent&&t.status==='posted').remaining,15900)
 assert.equal(list.find(t=>t.number===p.number).parent,info.wepay.original)
 const flows=async()=> (await read()).db.funds.events.filter(e=>e.key==='sale:'+big||e.key==='refund:'+big).map(x=>x.amount)
 assert.deepEqual(await flows(),[15000,900])
 restoreBook((await read()).db)
 console.log('通过 · 5.3斤补9元，拒绝重复收款和过期报价；补款关闭重试、回调丢失重启后查单')
 await admin({op:'refund',id:big,amount:15900})
 await until(async()=> (await order(big)).status==='refund')
 assert.deepEqual(await flows(),[15000,900,-900,-15000])
 const rs=(await monitor()).rows.filter(t=>t.kind==='refund'&&t.oid===big)
 for(const r of rs)await monitor('replay',r)
 assert.equal(rs.length,2)
 const end=(await read()).db
 assert.equal(total(end.orders.find(o=>o.id===big)).profit,0)
 restoreBook(end)
 const report=(await monitor('bill',{day:dateStr()})).reports[0]
 assert.deepEqual([report.count,report.paid,report.refunded,report.diff],[6,30900,16500,[]])
 console.log('通过 · 补款后全退，原交易与补款分别原路退回，六笔对账一致')

 const multi=await submit()
 await weigh(multi,5.3,900)
 const mass=await browse(multi)
 const extra={id:multi,amount:900,weightAt:mass.weight.at}
 const next=await customer('payPrepare',extra)
 await customer('payMock',{...extra,number:next.number})
 await admin({op:'refund',id:multi,amount:500})
 await until(async()=> (await order(multi)).returned===500)
 await admin({op:'refund',id:multi,amount:1000})
 await until(async()=> (await order(multi)).returned===1500)
 const final=(await read()).db
 assert.deepEqual(final.funds.events.filter(e=>e.key==='refund:'+multi).map(x=>x.amount),[-500,-400,-600])
 assert.equal(total(await order(multi)).net,14400)
 assert.equal((await monitor()).rows.find(t=>t.oid===multi&&t.kind==='pay'&&!t.parent).remaining,14400)
 restoreBook(final)
 const result=(await monitor('bill',{day:dateStr()})).reports[0]
 assert.deepEqual([result.count,result.paid,result.refunded,result.diff],[11,46800,18000,[]])
 console.log('通过 · 先退5元再跨两笔交易退10元，剩余可退144元，11笔收退全部核平')
}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-weigh-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}
