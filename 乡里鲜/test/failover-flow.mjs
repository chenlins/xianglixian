// 使用本次生成的临时数据库和随机端口，只有测试进程的四个服务都已启动才会提交订单。
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {dirname,basename,resolve,join} from 'node:path'
import {mkdtempSync,readFileSync,rmSync,mkdirSync} from 'node:fs'
import {once} from 'node:events'
import {spawn} from 'node:child_process'

const home=mkdtempSync(join(tmpdir(),'xlx-ha-')),folder=join(home,'data'),local=join(home,'backups'),remote=join(home,'remote')
mkdirSync(remote);mkdirSync(folder)
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
const secret=randomUUID()
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,['src/host.mjs'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,
    env:{...process.env,XLX_HA_STRONG:'off',XLX_NOTICE_TRIAL:'',XLX_MONITOR_LIVE:'',XLX_MONITOR_CONFIG:'',XLX_PORT:String(port),XLX_HA_PORT:String(port+45),XLX_DATA:folder,XLX_BACKUP_CONFIG_DIR:'',XLX_RECOVERY_KEY_FILE:'',XLX_BACKUP_DIR:local,XLX_OFFSITE_DIR:remote,XLX_PAY_LIVE:'',XLX_PAY_DEMO:'on',XLX_WX_APPID:'',XLX_WX_SECRET:''}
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
 {
    const raw=async(key,url,p,status=200)=>{
      const headers={origin:base(0),authorization:'Bearer '+key,'content-type':'application/json'}
      const res=await globalThis.fetch(base(0)+url,{method:p?'POST':'GET',headers,body:p&&JSON.stringify(p)})
      const data=await res.json()
      assert.equal(res.status,status,url+' '+(data.error||''))
      return data
    }
    const team=(action,args={},status)=>raw(session,'/team',{action,...args},status)
    const credentials={login:'member1',password:randomUUID()}
    const login=(info,status)=>raw('','/session',{action:'login',...info},status)
    const role=async()=> (await team('list')).roles.find(r=>r.name==='单店测试')
    await raw('','/api/demo',null,401)
    await raw('','/session',{action:'setup',login:'again',password:randomUUID()},409)
    await team('role',{name:'单店测试',rights:{orders:'rcu',dispatch:'ru',counter:'ru',customers:'r',products:'r',after:'ru'}})
    const r=await role()
    const assignment={role:r.id,book:'demo',stores:[1],name:'单店员工'}
    await team('user',{...assignment,...credentials})
    const tmp=(await login(credentials)).token
    await raw(tmp,'/api/demo',null,403)
    const original=credentials.password
    credentials.password=randomUUID()
    await raw(tmp,'/session',{action:'password',old:original,password:credentials.password})
    await raw(tmp,'/api/demo',null,401)
    const member=(await login(credentials)).token
    await raw(member,'/failover',{action:'list'},403)
    await raw(member,'/failover',{action:'fail',fault:'network',epoch:1,confirm:'A'},403)
 }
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
 const snap=await lab('/api/demo')
 await lab('/api/demo',{op:'save',rev:snap.rev,k:'orders',p:{date:dateStr(),store:1,customer:'双机切换前订单',status:'paid',lines:[{kind:'chicken',supplier:snap.db.suppliers[0].id,price:10000,cost:7000,qty:1}]}})
 await until(async()=> (await deskHA()).sync.books.find(b=>b.id==='demo').orders===snap.db.orders.length+1)

 await deskHA('fail',{epoch:1,fault:'network',confirm:'A'})
 assert.equal((await globalThis.fetch(origin+'/health')).status,503)
 await switched(2)
 await deskHA('switch',{epoch:1,confirm:'A'},400)
 assert.equal((await globalThis.fetch(origin+'/health')).headers.get('x-xlx-drill'),'B')
 await sign()
 const second=await lab('/api/demo')
 assert.ok(second.db.orders.some(x=>x.customer==='双机切换前订单'))
 await lab('/api/demo',{op:'save',rev:second.rev,k:'suppliers',p:{name:'接管后新增供应商'}})
 const report=await deskHA('recover',{epoch:2})
 assert.ok(report.checked.ok,JSON.stringify(report.checked))
 assert.ok(report.checked.drift.includes('books'))
 assert.ok(report.notices.some(x=>x.mode==='mock'))
 const back=await deskHA('switch',{epoch:2,confirm:'B'})
 assert.equal(back.active,'A')
 assert.ok(back.checked.ok)
 await sign()
 assert.ok((await lab('/api/demo')).db.suppliers.some(x=>x.name==='接管后新增供应商'))
 await deskHA('fail',{epoch:3,fault:'power',confirm:'A'})
 await switched(4)
 const dir=join(folder,'.ha-lab')
 const d=JSON.parse(readFileSync(join(dir,'cluster.json'),'utf8'))
 const db=new DatabaseSync(join(dir,'A',d.dirs.A,'shop.sqlite'))
 db.exec("UPDATE books SET rev=rev+1 WHERE id='demo'")
 db.close()
 const conflict=await deskHA('recover',{epoch:4})
 assert.ok(conflict.checked.diff.includes('books'))
 assert.ok(conflict.checked.conflict)
 await deskHA('rebuild',{epoch:4,confirm:'错误',checked:conflict.checked.at},400)
 const fixed=await deskHA('rebuild',{epoch:4,confirm:'保留原库并重建',checked:conflict.checked.at})
 assert.ok(fixed.checked.ok&&fixed.checked.manual)
 assert.equal(fixed.isolated,null)
 assert.equal((await read()).rev,before.rev)
 assert.equal((await read()).db.orders.length,before.db.orders.length)
 await stop()
 await boot()
 await switched(4)
 assert.equal((await deskHA()).active,'B')
 await sign()
 await deskHA('stop',{epoch:4})
 assert.ok(!(await deskHA()).enabled)
 console.log('四端代理、实单同步、断网断电自动接管、反向同步、计划回切、旧库分歧拦截、保留重建、重启和账本隔离通过')
}finally{
 await stop()
 if(dirname(home)===resolve(tmpdir())&&basename(home).startsWith('xlx-ha-'))rmSync(home,{recursive:true,force:true,maxRetries:4})
}
