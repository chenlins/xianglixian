import {spawn,spawnSync} from 'node:child_process'
import {networkInterfaces} from 'node:os'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {setTimeout as wait} from 'node:timers/promises'

const {XLX_GATEWAY:id,XLX_MESH_KEY:secret,XLX_VIP:vip}=process.env
const machines=process.env.XLX_HOST_MODE==='1'
const port=machines?29186:8100
if(!(machines?['g1','g2','g3']:['g1','g2']).includes(id)||!secret||!/^10\.203\.\d{1,3}\.100$/.test(vip))throw Error('网关配置无效')
const boot=randomUUID(),prefix=vip.slice(0,vip.lastIndexOf('.')+1)
const interfaces=()=>Object.entries(networkInterfaces())
const nic=()=>interfaces().find(([,ips])=>ips.some(x=>x.family==='IPv4'&&x.address.startsWith(prefix)&&x.address!==vip))?.[0]
const bound=()=>interfaces().find(([,ips])=>ips.some(x=>x.address===vip))?.[0]
const log=msg=>console.log(new Date().toISOString(),id,msg)
const clock=()=>performance.now()
let expires=0,healthyUntil=0,stopping=false,peer=id==='g1'?0:1
const caddy=spawn('caddy',['run','--config','/etc/caddy/Caddyfile','--adapter','caddyfile'],{
  stdio:'inherit',env:{PATH:process.env.PATH,HOME:'/tmp',XLX_GATEWAY:id}
})
function change(op,dev){
  const args=['addr',op,vip+'/32','dev',dev]
  if(machines&&op==='replace')args.push('valid_lft','4','preferred_lft','3')
  const p=spawnSync('ip',args,{timeout:500})
  if(p.status!==0&&(op!=='del'||bound())){
    log('地址配置异常，停止网关')
    process.exit(1)
  }
}
function withdraw(){
  expires=0
  const dev=bound()
  if(dev){change('del',dev);log('撤下虚拟 IP')}
}
function advertise(dev){
  // Notify the bridge and its neighbors immediately after the address moves.
  for(const mode of ['-U','-A']){
    spawn('arping',[mode,'-c','1','-I',dev,vip],{stdio:'ignore'}).on('error',()=>log('地址通告失败'))
  }
}
function shutdown(code){
  if(stopping)return
  stopping=true
  withdraw()
  caddy.kill('SIGTERM')
  process.exit(code)
}
caddy.on('exit',()=>shutdown(1))
caddy.on('error',()=>shutdown(1))
for(const s of ['SIGINT','SIGTERM'])process.on(s,()=>shutdown(0))

// Stop advertising well before etcd's 5 second lease can expire. The deadline
// starts before the request, so delayed responses cannot extend authority.
setInterval(()=>{
  if(expires&&(clock()>=expires||!nic()||!bound()))withdraw()
},120)
createServer((req,res)=>{
  res.writeHead(!stopping&&clock()<healthyUntil&&nic()?200:503)
  res.end()
}).listen(8199,'127.0.0.1')
async function probe(){
  if(!nic())return false
  try{
    const statuses=await Promise.all(Array.from({length:5},(_,i)=>port+i).map(async port=>{
      const r=await fetch('http://127.0.0.1:'+port+'/_gate-live',{signal:AbortSignal.timeout(450)})
      return r.ok&&await r.text()==='ok'
    }))
    return statuses.every(Boolean)
  }catch{return false}
}
async function pulse(){
  const ready=await probe()
  if(!ready){withdraw();healthyUntil=0}
  for(let i=0;i<3;i++){
    const start=clock()
    try{
      const r=await fetch('http://'+(machines?'127.0.0.1':'xlx'+'abc'[peer])+':8105/claim',{method:'POST',
        signal:AbortSignal.timeout(780),headers:{'content-type':'application/json','x-xlx-gate-key':secret},
        body:JSON.stringify({id,boot,ready,bound:!!bound()})})
      if(!r.ok)throw Error()
      const s=await r.json()
      const dev=nic()
      if(!dev||!ready||stopping||clock()-start>=1100){withdraw();return}
      healthyUntil=start+3000
      if(!s.own){withdraw();return}
      expires=start+3000
      const acquired=!bound()
      if(machines)change('replace',dev)
      else if(acquired)change('add',dev)
      if(acquired){
        advertise(dev)
        log('持有虚拟 IP '+vip+'，入口任期 '+s.epoch)
      }
      return
    }catch{peer=(peer+1)%3}
  }
}
while(!stopping){
  await pulse()
  await wait(690)
}
