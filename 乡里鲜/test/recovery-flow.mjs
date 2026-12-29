// 使用本次生成的临时数据库和随机端口，只有测试进程的四个服务都已启动才会提交订单。
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {dirname,basename,resolve,join} from 'node:path'
import {mkdtempSync,readFileSync,rmSync,writeFileSync,mkdirSync,renameSync} from 'node:fs'
import {once} from 'node:events'
import {spawn,execFileSync} from 'node:child_process'

const home=mkdtempSync(join(tmpdir(),'xlx-recover-')),folder=join(home,'data'),local=join(home,'backups'),remote=join(home,'remote')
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
const send=(n,body)=>fetch(base(n)+'/api/demo',{method:'POST',headers:{'content-type':'application/json',origin:base(n)},body:JSON.stringify(body)})
async function post(n,body,status=200){
  const res=await send(n,body)
  const data=await res.json()
  assert.equal(res.status,status,data.error)
  return data
}
const admin=async a=>post(0,{...a,rev:(await read()).rev})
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
try{
 await boot()
 await until(async()=>!(await desk()).busy)
 const old=(await desk()).settings
 const settings={...old,auto:false,days:7,time:'03:15'}
 await desk('settings',{settings})
 await desk('settings',{settings},400)
 const photo=join(folder,'images','sample.jpg'),cfg=join(folder,'amap.json')
 mkdirSync(dirname(photo))
 writeFileSync(photo,'测试图片A')
 writeFileSync(cfg,'{"v":1}')
 await admin({op:'save',k:'suppliers',p:{name:'黄舣蛋品测试场'}})
 const before=(await read()).db.suppliers.length
 let state=await desk('backup')
 const item=state.records[0],id=item.id,source='mirror'
 assert.equal(item.copy,'ok',item.copyError)
 assert.equal(item.photos>=1,true)
 assert.equal(item.stats.owners,1)
 assert.equal(item.configs>=1,true)
 assert.equal((await desk('drill',{id,source})).records[0].drill.ok,true)
 // PREVIEW
 await admin({op:'save',k:'suppliers',p:{name:'恢复前新增农场'}})
 writeFileSync(photo,'测试图片B');writeFileSync(cfg,'{"v":2}')
 renameSync(remote,remote+'.offline')
 const fail=(await desk('backup')).records[0]
 assert.equal(fail.copy,'error')
 assert.equal((await desk('badge')).count,1)
 renameSync(remote+'.offline',remote)
 assert.equal((await desk('copy',{id:fail.id})).records[0].copy,'ok')
 await desk('ack',{key:(await desk()).alerts[0].key})
 assert.equal((await desk('badge')).count,0)
 const bad=join(local,id,'000000.bin'),buf=readFileSync(bad)
 buf[0]^=1
 writeFileSync(bad,buf)
 await desk('drill',{id,source:'local'},400)
 const action={id,source,password:secret,confirm:'恢复全站'}
 await desk('restore',{...action,source:'local'},400)
 await desk('restore',{...action,password:'错误'},400)
 await desk('restore',{...action,confirm:''},400)
 assert.equal((await read()).db.suppliers.length,before+1)
 const getKey=()=>readFileSync(join(folder,'local.key'),'utf8')
 const oldKey=getKey(),started=Date.now()
 assert.equal((await desk('restore',action)).restarting,true)
 await until(async()=>{try{return getKey()!==oldKey&&(await fetch(base(0)+'/health')).ok}catch{return false}})
 assert.ok(Date.now()-started<10000,'空闲代理连接阻塞切换')
 assert.equal((await fetch(base(0)+'/api/demo')).status,401)
 await login()
 state=await desk()
 assert.equal(state.records[0].kind,'safety')
 assert.equal(state.events.find(e=>e.type==='restore').state,'ok')
 assert.equal(state.settings.days,7)
 assert.equal((await read()).db.suppliers.length,before)
 assert.equal(readFileSync(photo,'utf8'),'测试图片A')
 assert.equal(readFileSync(cfg,'utf8'),'{"v":1}')
 await stop()
 const out=join(home,'offline')
 execFileSync(process.execPath,['src/recovery-cli.mjs','restore-to',join(remote,state.records[0].id),join(folder,'.recovery','recovery.key'),out])
 assert.equal(readFileSync(join(out,'images','sample.jpg'),'utf8'),'测试图片B')
 console.log('全站恢复、隔离演练、密码复核、损坏拦截、副本重传、故障告警与离线还原通过')
}finally{
 await stop()
 if(dirname(home)===resolve(tmpdir())&&basename(home).startsWith('xlx-recover-'))rmSync(home,{recursive:true,force:true,maxRetries:4})
}
