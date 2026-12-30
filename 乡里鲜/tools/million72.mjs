// Isolated loopback-only 7.2 trial. No live endpoint or account is accepted.
import {randomBytes,randomUUID} from 'node:crypto'
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {resolve,join} from 'node:path'
import {setTimeout as pause} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
const cwd=fileURLToPath(new URL('..',import.meta.url))
const soak=process.argv.includes('--24h')
const project=(soak?'xlx-million72-':'xlx-probe72-')+randomBytes(5).toString('hex')
const out=resolve(process.env.XLX_TEST_REPORT||join(cwd,'data','soak'),project)
mkdirSync(out,{recursive:true})
const record=(phase,detail={})=>{
  const line={at:new Date().toISOString(),phase,project,...detail}
  writeFileSync(join(out,'进程状态.json'),JSON.stringify(line,null,2))
  console.log(JSON.stringify(line))
}
const env={...process.env,XLX_LAB_TOKEN:randomBytes(32).toString('hex')}
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',windowsHide:true,cwd,env,timeout:120000}).trim()
env.XLX_LAB_ENGINE=docker('info','--format','{{.ID}}')
env.XLX_LAB_VERSION=docker('version','--format','{{.Server.Version}}')
const compose=(...args)=>docker('compose','-p',project,'-f','compose.million72.yaml',...args)
const port=(i,zone='a')=>35186+100*'abc'.indexOf(zone)+i
const endpoint=async z=>{
  const r=await fetch('http://127.0.0.1:'+port(4,z)+'/status',{headers:{'x-xlx-observer':env.XLX_LAB_TOKEN},signal:AbortSignal.timeout(3800)})
  if(!r.ok)throw Error('观察接口 '+r.status)
  return r.json()
}
const lab={base:35186,regional:true,port,standalone70:true,compare72:true,diagnostics:()=>Promise.any(Array.from('abc',endpoint))}
const complete=s=>s.active&&s.nodes.length===3&&s.nodes.every(n=>n.matched&&n.machine.engine)&&s.regions?.confirmed===3&&s.gateway.rows.every(x=>x.up)
const deadline=Date.now()+2100000
let ok=false,reportOK=false
record('准备启动三地 7.2')
try{
  compose('up','-d','--no-build','--pull','never')
  let state
  while(!complete(state||{})){
    if(Date.now()>deadline)throw Error('三地未就绪 '+JSON.stringify(state?.nodes.map(n=>[n.id,n.up,n.error])))
    await pause(2500)
    state=await lab.diagnostics().catch(()=>null)
  }
  for(const z of 'abc'){
    const r=await fetch('http://127.0.0.1:'+port(0,z)+'/health')
    if((await r.json()).version!=='7.2.0'||r.headers.get('x-xlx-node')!==z)throw Error('节点身份或版本不符')
  }
  const {pressure}=await import('./region-pressure.mjs')
  const {longRun}=await import('./region-soak.mjs')
  const {observe}=await import('./million-observe.mjs')
  await observe(lab,compose,out,state)
  record('初次就绪，等待三个节点完成首次变更扫描')
  await pause(45000)
  await lab.waitReady()
  record(process.argv.includes('--soak-only')?'独立长测基线':'三地并发压测',{initial:state.seq})
  const longOnly=soak&&process.argv.includes('--soak-only')
  const password=longOnly?undefined:randomUUID()
  if(!longOnly)try{
    const report=await pressure(lab,undefined,password)
    writeFileSync(join(out,'并发.json'),JSON.stringify(report,null,2));reportOK=true
  }catch(e){
    record('并发阶段有异常，将单独记录',{error:e.message.slice(0,200)})
    writeFileSync(join(out,'并发异常.txt'),String(e.stack))
  }
  if(soak){
    if(!reportOK&&!longOnly){
      await lab.waitReady()
      const session=async payload=>{
        const origin='http://127.0.0.1:'+port(0)
        const r=await fetch(origin+'/session',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(60000)})
        if(!r.ok)throw Error('HTTP '+r.status)
        return r.json()
      }
      const state=await session({action:'state'})
      if(state.setup)await session({action:'setup',name:'压测店主',login:'owner',password})
    }

    record('开始 1440 分钟混合读写',{reportOK,longOnly})
    await longRun(lab,{minutes:1440,password,out})
  }else if(!reportOK)throw Error("并发对照失败")
  ok=true
}catch(e){
  try{writeFileSync(join(out,'诊断.log'),compose('logs','--tail','70'))}catch{}
  record('未完成',{error:String(e.stack).slice(0,320)})
  process.exitCode=1
}finally{
  // This random Compose project exclusively owns its three synthetic volumes.
  compose('down','-v','--timeout','12')
  if(ok)record(soak?'长测结束，结论以结果.json为准':'压测已停止，结论以并发.json为准')
}
