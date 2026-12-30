import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'

// Advertise every healthy local gateway, independently of the elected writer.
const {XLX_GATEWAY:id,XLX_MESH_KEY:secret}=process.env
if(!['g1','g2','g3'].includes(id)||!secret||process.env.XLX_REGION!=='1')throw Error('机房网关配置无效')
const boot=randomUUID()
const caddy=spawn('caddy',['run','--config','/etc/caddy/Caddyfile','--adapter','caddyfile'],{
  stdio:'inherit',env:{PATH:process.env.PATH,HOME:'/tmp',XLX_GATEWAY:id}
})
let stop=false
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{stop=true;caddy.kill('SIGTERM')})
caddy.on('exit',()=>process.exit(stop?0:1))
async function probe(){
  const checks=await Promise.all([29186,29187,29188,29189,29190,8100].map(async port=>{
    const r=await fetch('http://127.0.0.1:'+port+(port===8100?'/_mesh-ready':'/_gate-live'),{signal:AbortSignal.timeout(600)})
    const text=await r.text()
    return r.ok&&(port===8100||text==='ok')
  }))
  return checks.every(Boolean)
}
while(!stop){
  const ready=await probe().catch(()=>false)
  try{
    const r=await fetch('http://127.0.0.1:8105/claim',{method:'POST',signal:AbortSignal.timeout(1200),
      headers:{'content-type':'application/json','x-xlx-gate-key':secret},body:JSON.stringify({id,boot,ready,bound:ready})})
    await r.arrayBuffer()
  }catch{}
  await wait(650)
}
