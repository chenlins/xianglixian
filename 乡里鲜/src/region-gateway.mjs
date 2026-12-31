import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'

import http from 'node:http'
import {writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

// All callers sharing an in-flight health check also share its reported
// headroom. Charge only the selected peer. Unselected probes cost no seats.
// Each fresh check stands alone. Actual admission remains node-authoritative.
export function createRegionPicker(observe,reserve){
  const inflight=new Map()
  function read(z){
    if(!inflight.has(z)){
      const p=Promise.resolve().then(()=>observe(z)).then(x=>{
        if(x?.id!==z||x.ready!==true)throw Error('尚未就绪')
        // Old nodes only implement the ready flag.
        if(x.room===undefined)return {z,left:Infinity}
        if(!Number.isSafeInteger(x.room)||x.room<1)throw Error('本机队列已满')
        return {z,left:x.room,strict:x.reservations===true}
      }).finally(()=>inflight.delete(z))
      inflight.set(z,p)
    }
    return inflight.get(z)
  }
  const take=async (x,active)=>{
    if(!active()||!x||x.left<=0)return
    x.left--
    if(!reserve)return x.z
    if(!x.strict)return {z:x.z}
    // Only the chosen site gets a claim. No order body has been forwarded.
    try{
      const receipt=await reserve(x.z)
      if(receipt?.id===x.z&&typeof receipt.ticket==='string'&&/^[a-f0-9-]{36}$/.test(receipt.ticket))
        return {z:x.z,ticket:receipt.ticket}
    }catch{/* Any unobserved reservation expires at that site. */}
  }
  return async (self,peers,active=()=>true)=>{
    if(!active())return
    const local=await take(await read(self).catch(()=>null),active)
    if(local||!active())return local
    const pair=peers.map(read)
    const first=await Promise.any(pair)
    const selected=await take(first,active)
    if(selected||!active())return selected
    const other=pair[peers.findIndex(z=>z!==first.z)]
    return take(await other,active)
  }
}

// Only the preflight can be abandoned here. A completed response may have
// handed the ticket to Caddy already, even if its socket later closes.
export function regionSelector({self,peers,pick,release,onRoute}){
  return async(req,res)=>{
    if(req.url!=='/choose'||req.method!=='GET'){res.writeHead(403);res.end();return}
    let choice,revoking=false
    const active=()=>!req.aborted&&!res.destroyed
    const undo=()=>{
      if(!choice?.ticket||revoking||res.writableFinished)return
      revoking=true
      // The issuing node's timers still cover a failed or lost cancellation.
      void Promise.resolve().then(()=>release(choice.z,choice.ticket)).catch(()=>{})
    }
    res.once('close',undo)
    const start=performance.now()
    for(let attempt=0;attempt<10&&!choice;attempt++){
      if(!active())return
      if(attempt){
        if(performance.now()-start>5600)break
        await wait(Math.min(450,150*attempt))
        if(!active())return
      }
      try{choice=await pick(self,peers,active)}catch{}
      if(!active())return undo()
    }
    if(!choice){
      res.writeHead(503,{'retry-after':'2','content-type':'application/json;charset=utf-8','cache-control':'no-store'})
      res.end(JSON.stringify({error:'暂无健康机房，本次请求未转交'}));return
    }
    if(choice.z!==self)res.once('finish',()=>onRoute(choice.z))
    const out={'X-XLX-Selected':choice.z}
    if(choice.ticket)out['X-XLX-Admission']=choice.ticket
    res.writeHead(200,out);res.end()
  }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await startGateway()

async function startGateway(){
  // Advertise every healthy local gateway, independently of the elected writer.
  const {XLX_GATEWAY:id,XLX_MESH_KEY:secret}=process.env
  if(!['g1','g2','g3'].includes(id)||!secret||process.env.XLX_REGION!=='1')throw Error('机房网关配置无效')
  const boot=randomUUID()
  // Caddy asks the loopback selector before it sends a body. Only the
  // synthetic health probe can be retried. Each business request gets one
  // statically addressed backend, including payments and callback requests.
  const self='abc'[Number(id[1])-1],sites=[...'abc'],peers=sites.filter(x=>x!==self)
  const host=z=>z===self?'127.0.0.1':'xlx'+z
  let rerouted=0,lastRoute
  const pick=createRegionPicker(async z=>{
    const r=await fetch('http://'+host(z)+':8100/_dispatch',{
      headers:{'x-xlx-observer':secret},redirect:'error',signal:AbortSignal.timeout(680)})
    if(!r.ok){await r.body.cancel();throw Error('摘流')}
    return r.json()
  },async z=>{
    const r=await fetch('http://'+host(z)+':8100/_reserve-room',{
      method:'POST',headers:{'x-xlx-observer':secret},redirect:'error',signal:AbortSignal.timeout(500)})
    if(!r.ok){await r.body.cancel();return}
    return r.json()
  })
  const selector=http.createServer(regionSelector({
    self,peers,pick,
    onRoute(z){rerouted++;lastRoute={at:Date.now(),to:z}},
    async release(z,ticket){
      const r=await fetch('http://'+host(z)+':8100/_release-room',{
        method:'POST',headers:{'x-xlx-observer':secret,'x-xlx-admission':ticket},
        redirect:'error',signal:AbortSignal.timeout(420)})
      await r.body.cancel()
    }
  }))
  selector.listen(8199,'127.0.0.1')
  function proxy(z,i){
    return `    reverse_proxy ${i===4?'':'@site'+z+' '}${host(z)}:${8100+i} {
      header_up -X-XLX-Selected
      transport http {
        keepalive 2s
        dial_timeout 600ms
        response_header_timeout 30s
      }
    }`
  }
  function listener(i){
    const business=i!==4
    const rules=business?`    ${i===0?'reverse_proxy /_site-load 127.0.0.1:8100':''}
    request_header -X-XLX-Selected
    request_header -X-XLX-Admission
    forward_auth 127.0.0.1:8199 {
      uri /choose
      copy_headers X-XLX-Selected X-XLX-Admission
      transport http {
        keepalive 2s
      }
    }
${sites.map(z=>'    @site'+z+' header X-XLX-Selected '+z+'\n'+proxy(z,i)).join('\n')}
    respond 503`:proxy(self,i)
    return `:${29186+i} {
  header X-XLX-Gateway "${id}"
  route {
    respond /_gate-live "ok" 200
${rules}
  }
}`
  }
  const config=`{
  admin off
  auto_https off
  log {
    level ERROR
  }
}
${[0,1,2,3,4].map(listener).join('\n')}
`
  writeFileSync('/tmp/region.Caddyfile',config,{mode:0o600})
  const caddy=spawn('caddy',['run','--config','/tmp/region.Caddyfile','--adapter','caddyfile'],{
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
        headers:{'content-type':'application/json','x-xlx-gate-key':secret},body:JSON.stringify({id,boot,ready,bound:ready,rerouted,lastRoute})})
      await r.arrayBuffer()
    }catch{}
    await wait(650)
  }
}
