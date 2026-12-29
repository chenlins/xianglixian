import {audit} from '../src/ha-copy.mjs'
import {renameSync} from 'node:fs'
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

const home=mkdtempSync(join(tmpdir(),'xlx-strong-')),folder=join(home,'data'),local=join(home,'backups'),remote=join(home,'remote')
mkdirSync(remote);mkdirSync(folder)
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
const secret=randomUUID()
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,['src/host.mjs'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,
    env:{...process.env,XLX_HA_STRONG:'on',XLX_NOTICE_TRIAL:'',XLX_MONITOR_LIVE:'',XLX_MONITOR_CONFIG:'',XLX_PORT:String(port),XLX_HA_BOOTSTRAP:'',XLX_HA_PORT:String(port+45),XLX_DATA:folder,XLX_BACKUP_CONFIG_DIR:'',XLX_RECOVERY_KEY_FILE:'',XLX_BACKUP_DIR:local,XLX_OFFSITE_DIR:remote,XLX_PAY_LIVE:'',XLX_PAY_DEMO:'on',XLX_WX_APPID:'',XLX_WX_SECRET:''}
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
  if(res.status!==status)console.log('请求异常',path,status,res.status,(await deskHA()).problem)
  if(res.status===200)assert.ok(Number(res.headers.get('x-xlx-commit'))>0)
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
 assert.ok(state.strict&&state.writable,state.problem)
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
 assert.equal((await deskHA()).writable,true)
 const x=await customer('browse')
 const p={date:dateStr(),store:1,name:'渠道联调',community:'模拟小区',phone:'18000001111',nonce:x.nextNonce,sum:3360,items:[{kind:'egg',count:2,label:'盒',size:10,price:1680}]}
 const id=(await customer('submit',p)).submitted
 assert.equal((await customer('submit',p)).submitted,id,'同一提交标识重试不重复下单')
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
 const dir=join(folder,'.ha-lab')
 const cluster=()=>JSON.parse(readFileSync(join(dir,'cluster.json'),'utf8'))
 const verifyFile=(d,name)=>{
   const file=join(dir,name,d.dirs[name],'shop.sqlite')
   assert.equal(audit(file).hash,d.commit.hash)
   const db=new DatabaseSync(file,{readOnly:true})
   try{
     const book=JSON.parse(db.prepare("SELECT body FROM books WHERE id='demo'").get().body)
     assert.equal(book.orders.filter(o=>o.id===id).length,1)
     assert.equal(book.orders.find(o=>o.id===id).returned,360)
     assert.equal(stock(book),stock0-20)
     assert.equal(book.funds.events.filter(e=>e.ref===pay.number).length,1)
     for(const x of refunds)assert.equal(book.funds.events.filter(e=>e.ref===x.number).length,1)
     assert.equal(db.prepare("SELECT count(*) AS n FROM wx_jobs WHERE oid=? AND status='posted'").get(id).n,3)
   }finally{db.close()}
 }
 const committed=cluster()
 for(const name of ['A','B'])verifyFile(committed,name)
 console.log('响应返回后立即检查两个确认槽，订单、微信支付、两笔退款和库存一致',committed.commit.seq)
 await deskHA('fail',{epoch:1,fault:'disk',confirm:'A'})
 // 只移走本次临时测试 A 节点目录，模拟整盘离线，不操作项目业务数据。
 assert.equal(dirname(home),resolve(tmpdir()))
 assert.ok(basename(home).startsWith('xlx-strong-'))
 assert.equal(dir,join(home,'data','.ha-lab'))
 renameSync(join(dir,'A'),join(dir,'disconnected-A'))
 const waitSingle=epoch=>until(async()=>{const x=await deskHA();return x.epoch===epoch&&x.isolated&&!x.writable})
 await waitSingle(2)
 const after=await deskHA()
 assert.equal(after.active,'B')
 assert.equal(after.commit.seq,committed.commit.seq)
 verifyFile(cluster(),'B')
 await lab('/api/demo',{op:'refund',id,amount:100},503)
 await deskHA('switch',{confirm:'A',epoch:1},400)
 // SCREEN_SINGLE
 assert.ok((await deskHA('recover',{epoch:2})).writable)
 await sign()
 await monitor('replay',args)
 for(const refund of refunds)await monitor('replay',refund)
 for(const key of ['A','B'])verifyFile(cluster(),key)
 console.log('原机目录不可用，备机保全已确认交易，单份拒写，重建并重复投递回调通过')
 const b=await snap()
 const save={op:'save',k:'suppliers',p:{name:'断网重试'},rev:b.rev}
 await deskHA('fail',{epoch:2,fault:'link',confirm:'B'})
 await lab('/api/demo',save,503)
 assert.equal((await deskHA()).writable,false)
 // SCREEN_LINK
 assert.ok((await deskHA('reconnect',{epoch:2})).writable)
 await sign()
 assert.ok(!(await snap()).db.suppliers.some(x=>x.name===save.p.name))
 const revision=(await snap()).rev
 const write=()=>globalThis.fetch(origin+'/api/demo',{method:'POST',headers:{origin,authorization:'Bearer '+labToken,'content-type':'application/json'},body:JSON.stringify({...save,rev:revision})})
 const results=await Promise.all([write(),write()])
 assert.equal(results.filter(r=>r.status===200).length,1)
 assert.equal((await snap()).db.suppliers.filter(x=>x.name===save.p.name).length,1)
 console.log('链路故障拒写、恢复校验、并发相同版本只提交一次通过')
 await deskHA('fail',{epoch:2,fault:'power',confirm:'B'})
 await waitSingle(3)
 assert.ok((await deskHA('recover',{epoch:3})).writable)
 await sign()
 assert.equal((await snap()).db.suppliers.filter(x=>x.name===save.p.name).length,1)
 // SCREEN_NORMAL
 const switchedState=await deskHA('switch',{epoch:3,confirm:'A'})
 assert.equal(switchedState.active,'B')
 assert.ok(switchedState.writable)
 for(const key of ['A','B'])verifyFile(cluster(),key)
 await stop()
 await boot()
 await until(async()=> (await deskHA()).writable)
 await sign()
 assert.equal((await snap()).db.suppliers.filter(x=>x.name===save.p.name).length,1)
 await deskHA('fail',{epoch:4,fault:'network',confirm:'B'})
 await lab('/api/demo',save,503)
 await waitSingle(5)
 assert.equal((await deskHA()).active,'A')
 assert.ok((await deskHA('recover',{epoch:5})).writable)
 for(const key of ['A','B'])verifyFile(cluster(),key)
 await deskHA('consistency',{epoch:5,mode:'async',confirm:'切换异步演练'},400)
 await deskHA('stop',{epoch:5})
 await deskHA('consistency',{epoch:5,mode:'async',confirm:'取消'},400)
 const off=await deskHA('consistency',{epoch:5,mode:'async',confirm:'切换异步演练'})
 assert.equal(off.strict,false)
 assert.equal((await deskHA('start',{epoch:6})).strict,false)
 await deskHA('stop',{epoch:6})
 await deskHA('consistency',{epoch:6,mode:'strict'})
 assert.ok((await deskHA('start',{epoch:7})).writable)
 for(const key of ['A','B'])verifyFile(cluster(),key)
 await deskHA('stop',{epoch:7})
 console.log('确认主机断网并隔离、拒绝在线降级、异步和强一致模式切换通过')
 assert.equal((await read()).rev,before.rev)
 console.log('断电、计划切换、监督进程重启、主站隔离通过')
}finally{
 await stop()
 if(dirname(home)===resolve(tmpdir())&&basename(home).startsWith('xlx-strong-'))rmSync(home,{recursive:true,force:true,maxRetries:4})
}
