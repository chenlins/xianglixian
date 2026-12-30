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

const home=mkdtempSync(join(tmpdir(),'xlx-trio-')),folder=join(home,'data'),local=join(home,'backups'),remote=join(home,'remote')
mkdirSync(remote);mkdirSync(folder)
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
const secret=randomUUID()
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,['src/host.mjs'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,
    env:{...process.env,XLX_HA_STRONG:'on',XLX_NOTICE_TRIAL:'',XLX_MONITOR_LIVE:'',XLX_MONITOR_CONFIG:'',XLX_PORT:String(port),XLX_HA_BOOTSTRAP:'',XLX_HA_PORT:String(port+110),XLX_TRIO_PORT:String(port+45),XLX_TRIO_BOOTSTRAP:'off',XLX_DATA:folder,XLX_BACKUP_CONFIG_DIR:'',XLX_RECOVERY_KEY_FILE:'',XLX_BACKUP_DIR:local,XLX_OFFSITE_DIR:remote,XLX_PAY_LIVE:'',XLX_PAY_DEMO:'on',XLX_WX_APPID:'',XLX_WX_SECRET:''}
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
  const r=await fetch(base(0)+'/cluster',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify({action,...args})})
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
const manage=async(action,extra={})=>{
 const {term,revision}=await deskHA()
 return deskHA(action,{term,revision,...extra})
}
const fault=(node,fault)=>manage('fail',{node,fault,confirm:node})
const restore=node=>manage('restore',{node})
const dir=join(folder,'.ha-trio')
const cluster=()=>JSON.parse(readFileSync(join(dir,'control.json'),'utf8'))
const verifyFile=(d,name)=>{
 const root=join(dir,name,'disk-'+d.disks[name])
 const member=JSON.parse(readFileSync(join(root,'member.json'),'utf8'))
 const slot=member.copies.findIndex(s=>s?.seq===d.commit.seq&&s.hash===d.commit.hash)
 assert.notEqual(slot,-1)
 const file=join(root,'copy-'+slot+'.sqlite')
 assert.equal(audit(file).hash,d.commit.hash)
 const db=new DatabaseSync(file,{readOnly:true})
 try{
   const book=JSON.parse(db.prepare("SELECT body FROM books WHERE id='demo'").get().body)
   const jobs=db.prepare("SELECT * FROM wx_jobs WHERE status='posted'").all()
   return {book,jobs}
 }finally{db.close()}
}
try{
 await boot()
 await until(async()=>!(await desk()).busy)
 const anon=await globalThis.fetch(base(0)+'/cluster',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:'{"action":"list"}'})
 assert.equal(anon.status,401)
 const before=await read()
 const state=await manage('start')
 assert.ok(state.writable,state.problem)
 assert.equal(state.leader,'A')
 assert.equal(state.commit.acks.length,2)
 for(const i of [0,1,2,3]){
   const h=await globalThis.fetch(base(45+i)+'/health')
   assert.equal(h.headers.get('x-xlx-drill'),'A')
   assert.ok((await h.json()).ok)
 }
 assert.equal((await globalThis.fetch(base(55)+'/health')).status,403)
 assert.equal((await globalThis.fetch(origin+'/session',{method:'POST',headers:{origin:'https://invalid.example'}})).status,403)
 await sign('setup')
 const lost=await fault('A','disk')
 assert.ok(lost.writable,lost.problem)
 assert.equal(lost.leader,'B')
 assert.equal(dirname(home),resolve(tmpdir()))
 assert.ok(basename(home).startsWith('xlx-trio-'))
 assert.equal(dir,join(home,'data','.ha-trio'))
 renameSync(join(dir,'A'),join(dir,'offline-A'))
 await deskHA('stop',{term:state.term,revision:state.revision},400)
 await sign()
 console.log('主盘移走，B 取得多数选票接管，过期控制拒绝')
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
 const validate=data=>{
   const {book,jobs}=data
   assert.equal(book.orders.filter(o=>o.id===id).length,1)
   assert.equal(book.orders.find(o=>o.id===id).returned,360)
   assert.equal(stock(book),stock0-20)
   for(const t of [pay,...refunds]){
     assert.equal(book.funds.events.filter(e=>e.ref===t.number).length,1)
     assert.equal(jobs.filter(j=>j.number===t.number).length,1)
   }
 }
 let d=cluster()
 assert.deepEqual([...d.commit.acks].sort(),['B','C'])
 for(const k of ['B','C'])validate(verifyFile(d,k))
 console.log('仅 B、C 在线，顾客下单、模拟微信收款、两次退款及库存变动双份一致')
 // DEGRADED
 const stopped=await fault('C','network')
 assert.ok(!stopped.writable&&!stopped.leader)
 await lab('/api/demo',{op:'refund',id,amount:60},503)
 await wx('login',{},'',503)
 assert.equal(cluster().commit.seq,stopped.commit.seq)
 // BLOCKED
 const rebuilt=await restore('A')
 assert.ok(rebuilt.writable,rebuilt.problem)
 assert.equal(rebuilt.leader,'B')
 await sign()
 await monitor('replay',args)
 for(const refund of refunds)await monitor('replay',refund)
 const add=async name=>lab('/api/demo',{op:'save',k:'suppliers',rev:(await snap()).rev,p:{name}})
 await add('断网时供货方')
 assert.deepEqual([...cluster().commit.acks].sort(),['A','B'])
 const all=await restore('C')
 assert.ok(all.writable&&all.nodes.every(n=>n.matched&&n.lag===0),JSON.stringify(all.nodes))
 for(const k of ['A','B','C'])validate(verifyFile(cluster(),k))
 console.log('失去多数停写、更换空白盘从 B 补建、C 自动追平，收退款回放未重复')
 const partition=await fault('B','network')
 assert.ok(partition.writable,partition.problem)
 assert.equal(partition.leader,'A')
 await sign()
 await add('多数分区新增记录')
 assert.deepEqual([...cluster().commit.acks].sort(),['A','C'])
 assert.ok((await restore('B')).nodes.every(n=>n.matched))
 const crashed=await fault('A','crash')
 assert.ok(crashed.writable&&crashed.leader==='B',crashed.problem)
 await sign()
 assert.ok((await snap()).db.suppliers.some(x=>x.name==='多数分区新增记录'))
 await add('宕机后新增')
 await restore('A')
 await manage('check')
 // NORMAL
 await stop()
 await boot()
 await until(async()=>(await deskHA()).writable)
 await sign()
 assert.ok((await snap()).db.suppliers.some(x=>x.name==='宕机后新增'))
 await manage('check')
 for(const k of ['A','B','C'])validate(verifyFile(cluster(),k))
 await manage('stop')
 assert.equal((await read()).rev,before.rev)
 console.log('主机网络隔离、重新选主、宕机接管、重启保留与原站隔离通过')
}finally{
 await stop()
 if(dirname(home)===resolve(tmpdir())&&basename(home).startsWith('xlx-trio-'))rmSync(home,{recursive:true,force:true,maxRetries:4})
}
