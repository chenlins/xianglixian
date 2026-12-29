// 使用本次生成的临时数据库和随机端口，只有测试进程的四个服务都已启动才会提交订单。
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {dirname,basename,resolve,join} from 'node:path'
import {mkdtempSync,readFileSync,rmSync,writeFileSync,mkdirSync,renameSync} from 'node:fs'
import {once} from 'node:events'
import {spawn} from 'node:child_process'

const home=mkdtempSync(join(tmpdir(),'xlx-watch-')),folder=join(home,'data'),local=join(home,'backups'),remote=join(home,'remote')
mkdirSync(remote);mkdirSync(folder)
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
const secret=randomUUID()
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,['src/host.mjs'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,
    env:{...process.env,XLX_NOTICE_TRIAL:'',XLX_MONITOR_LIVE:'',XLX_MONITOR_CONFIG:'',XLX_PORT:String(port),XLX_DATA:folder,XLX_BACKUP_CONFIG_DIR:'',XLX_RECOVERY_KEY_FILE:'',XLX_BACKUP_DIR:local,XLX_OFFSITE_DIR:remote,XLX_PAY_LIVE:'',XLX_PAY_DEMO:'on',XLX_WX_APPID:'',XLX_WX_SECRET:''}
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
 for(let i=0;i<100;i++){
   if(await fn())return
   await new Promise(r=>setTimeout(r,120))
 }
 throw Error('等待服务超时')
}
const monitor=async(action='list',args={},expected=200)=>{
  const r=await fetch(base(0)+'/monitor',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify({action,...args})})
  const data=await r.json()
  assert.equal(r.status,expected,data.error)
  return data
}
try{
 await boot()
 await until(async()=>!(await desk()).busy)
 const anon=await globalThis.fetch(base(0)+'/monitor',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:'{"action":"list"}'})
 assert.equal(anon.status,401)
 await until(async()=>!!(await monitor()).current)
 const first=await monitor()
 assert.equal(first.channels.mode,'mock')
 assert.equal(first.current.services.filter(x=>x.ok).length,4)
 assert.ok(first.current.db.ok&&first.current.disk.total&&first.current.memory.total)
 await monitor('settings',{settings:{...first.settings,slow:4000}})
 await monitor('settings',{settings:first.settings},400)
 await monitor('test')
 await monitor('test',{},400)
 await until(async()=> (await monitor()).outbox.filter(j=>j.status==='mock').length>=2)
 const raw=randomUUID()
 for(const k of ['pay','refund','pay']){
   const r=await fetch(base(3)+'/wxpay/notify/'+k,{method:'POST',body:raw})
   assert.ok(r.status>=400)
 }
 renameSync(remote,remote+'.offline')
 const missing=(await desk('backup')).records[0]
 assert.equal(missing.copy,'error')
 await until(async()=> (await monitor()).incidents.some(x=>x.key==='backup:copy'))
 const d=await monitor(),pay=d.incidents.find(x=>x.key==='callback:pay')
 assert.equal(pay.count,2)
 assert.equal(JSON.stringify(d).includes(raw),false)
 assert.equal(d.incidents.filter(x=>x.key==='callback:pay').length,1)
 assert.equal(d.requests.callbacks,3)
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
    await raw(member,'/monitor',{action:'list'},403)
    await raw(member,'/monitor',{action:'settings',settings:first.settings},403)
    await raw(member,'/monitor',{action:'resolve',id:pay.id,note:'未授权的修改'},403)
  }
 await monitor('ack',{id:pay.id,note:'已开始核对渠道账单'})
 await monitor('resolve',{id:pay.id,note:'隔离演练，无真实业务变化'})
 renameSync(remote+'.offline',remote)
 await desk('copy',{id:missing.id})
 await until(async()=> (await monitor()).incidents.find(x=>x.key==='backup:copy').status==='resolved')
 const before=(await read()).db.orders.length
 const file=join(folder,'local.key'),key=readFileSync(file,'utf8')
 const pid=first.service.pid
 // 仅终止本次随机目录、随机端口、已认证的测试站业务子进程。
 assert.equal(Number(readFileSync(join(folder,'.recovery','host.pid'),'utf8')),service.pid)
 assert.ok(Number.isSafeInteger(pid)&&pid>1&&![process.pid,service.pid].includes(pid))
 assert.equal((await monitor()).service.pid,pid)
 process.kill(pid,'SIGKILL')
 await until(async()=>{try{return readFileSync(file,'utf8')!==key&&(await fetch(base(0)+'/health')).ok}catch{return false}})
 await login()
 await until(async()=> (await monitor()).incidents.some(x=>x.key==='process'&&x.status==='resolved'))
 const after=await monitor()
 assert.notEqual(after.service.pid,pid)
 assert.ok(after.events.some(x=>x.action==='自动重启完成'))
 assert.equal(after.settings.slow,4000)
 assert.equal((await read()).db.orders.length,before)
 assert.ok(!JSON.stringify(after).includes(secret))
 await stop()
 const saved=JSON.parse(readFileSync(join(folder,'.monitor','state.json'),'utf8'))
 assert.equal(saved.restarts.length,1)
 assert.equal(saved.incidents.find(x=>x.id===pay.id).status,'resolved')
 assert.ok(saved.outbox.every(x=>x.mode==='mock'))
 console.log('独立健康探测、店主鉴权、支付与退款回调、备份副本告警、双通道模拟、业务进程强制退出及拉起、正常关服通过')
}finally{
 await stop()
 if(dirname(home)===resolve(tmpdir())&&basename(home).startsWith('xlx-watch-'))rmSync(home,{recursive:true,force:true,maxRetries:4})
}
