// Client simulator on the routed network. No business state, login or replay.
import http from 'node:http'
import {writeFileSync,renameSync,readFileSync,existsSync} from 'node:fs'
import {Resolver} from 'node:dns/promises'
import {setTimeout as wait} from 'node:timers/promises'
import {createBalance,ids} from './balance.mjs'
const ips=[11,12,13].map(n=>'10.219.'+n+'.11'),domain='shop.xlx.test'
const ip=id=>ips[ids.indexOf(id)]
async function lookup(server){
  const r=new Resolver({timeout:850,tries:1})
  r.setServers([server+':5354'])
  try{
    const a=await r.resolve4(domain,{ttl:true})
    if(a.length&&a.length<=3&&a.every(x=>ips.includes(x.address)&&x.ttl===2)){
      const addresses=[...new Set(a.map(x=>x.address))].sort()
      if(addresses.length===a.length)return {server,address:addresses.join(','),ttl:2}
    }
  }catch{}
  return {server,address:''}
}
if(process.argv[2]==='check'){
  console.log(JSON.stringify(await Promise.all(ips.map(lookup))))
  process.exit(0)
}
const path='/tmp/totals.json'
const pool=createBalance(existsSync(path)?JSON.parse(readFileSync(path,'utf8')):{})
let saved='',expires=0,allowed=[],generation=0,issued=0
function save(){
  const {events,rows}=pool.summary()
  const json=JSON.stringify({events,rows:rows.map(({id,total,errors,kinds})=>({id,total,errors,kinds}))})
  if(saved===json)return
  try{
    writeFileSync('/tmp/next.json',json,{mode:0o600,flush:true})
    renameSync('/tmp/next.json',path)
    saved=json
  }catch(e){console.error('Metric checkpoint',e.code)}
}
setInterval(save,2000)
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{save();process.exit(0)})
function refresh(){
  pool.reconcile(performance.now()<expires?allowed:[])
}
function dns(){
  const round=++issued,start=performance.now(),votes=new Map()
  for(const server of ips)lookup(server).then(({address,ttl})=>{
    if(!address||generation>=round||performance.now()>=start+ttl*1000)return
    const count=(votes.get(address)||0)+1
    votes.set(address,count)
    if(count===2){
      generation=round;expires=start+ttl*1000
      allowed=address.split(',').map(x=>ids[ips.indexOf(x)])
      refresh()
    }
  })
}
async function probe(x){
  const start=performance.now()
  try{
    const r=await fetch('http://'+ip(x.id)+':29186/_site-load',{signal:AbortSignal.timeout(1050),redirect:'error'})
    const data=await r.json()
    if(!r.ok||data.id!==x.id||!Number.isFinite(data.cpu)||!Number.isFinite(data.pending))throw Error()
    pool.update(x,{...data,rtt:Math.max(1,Math.round(performance.now()-start))})
  }catch{pool.update(x,null)}
  refresh()
}
async function monitor(x){
  for(;;){await probe(x);await wait(550)}
}
const skip=new Set(['connection','keep-alive','transfer-encoding','upgrade','proxy-authorization','proxy-authenticate','te','trailer'])
function clean(headers){
  return Object.fromEntries(Object.entries(headers).filter(([name])=>!skip.has(name)&&!name.startsWith('x-forwarded-')))
}
function refuse(res){
  if(res.headersSent){res.destroy();return}
  res.writeHead(503,{'content-type':'application/json;charset=utf-8','cache-control':'no-store','retry-after':'2'})
  res.end(JSON.stringify({error:'正在切换机房，请稍后核对原单，勿重复付款'}))
}
let waiting=0
function relay(n,req,res,attempt=0,deadline=performance.now()+3600){
  if(res.destroyed||res.writableEnded)return
  // An unsent request can wait briefly for two fresh DNS votes. Once sent,
  // only bodyless, allowlisted display GETs are safe to resolve again.
  const get=n<4&&req.method==='GET'&&!req.headers['transfer-encoding']&&!req.headers['content-length']
  const asset=get&&n<3&&/^\/(?:[\w-]+\.(?:css|js|svg|png|html))?$/.test(req.url)
  const display=get&&(req.url==='/health'||n===0&&/^\/(?:revision|api)\/(?:demo|live)$/.test(req.url))
  const retry=asset||display
  function defer(delay){
    if(waiting>=160||performance.now()+delay>deadline||req.aborted)return false
    waiting++
    setTimeout(()=>{waiting--;relay(n,req,res,attempt+1,deadline)},delay)
    return true
  }
  let failed=false
  function unavailable(){
    if(failed||res.destroyed||res.writableEnded)return
    failed=true
    visit?.finish(false)
    if(retry&&!res.headersSent&&attempt<8&&defer(Math.min(600,180*(attempt+1))))return
    refuse(res)
  }
  if(!req.url.startsWith('/')||req.url.startsWith('//')||req.url.startsWith('/_')){
    res.writeHead(403);res.end();return
  }
  let host,visit,port=29186+n
  if(n>=5){host=ips[n-5];port=8104}
  else{
    refresh()
    if(n===4){
      host=ip(pool.rows.find(x=>x.ready)?.id)
    }else{
      const zone=req.headers['x-xlx-zone']
      visit=pool.begin(n,ids.includes(zone)?zone:'')
      host=ip(visit?.id)
    }
  }
  if(!host){
    // No upstream has been opened, and the request body is still untouched.
    if(n<4&&defer(160))return
    unavailable();return
  }
  const headers=clean(req.headers)
  delete headers['x-xlx-zone']
  // One upstream per attempt. A failed dynamic request is returned to the caller.
  const upstream=http.request({hostname:host,port,path:req.url,method:req.method,headers,agent:false},response=>{
    if(retry&&response.statusCode>=500){response.resume();unavailable();return}
    if(failed||res.destroyed){response.destroy();return}
    const out=clean(response.headers)
    if(visit){
      out['x-xlx-ingress']=visit.id
      out['x-xlx-site']=ids.includes(out['x-xlx-node'])?out['x-xlx-node']:visit.id
    }
    res.writeHead(response.statusCode,out)
    response.on('error',()=>res.destroy())
    response.pipe(res)
  })
  const connect=setTimeout(()=>upstream.destroy(Error('connect timeout')),1250)
  upstream.once('socket',s=>s.once('connect',()=>clearTimeout(connect)))
  upstream.on('error',unavailable)
  upstream.setTimeout(32000,()=>upstream.destroy(Error('timeout')))
  req.on('error',()=>upstream.destroy())
  res.on('close',()=>{
    clearTimeout(connect)
    visit?.finish(res.writableFinished&&res.statusCode<500)
    if(!res.writableFinished)upstream.destroy()
  })
  if(retry)upstream.end()
  else req.pipe(upstream)
}
for(let i=0;i<8;i++)http.createServer((req,res)=>relay(i,req,res)).listen(29186+i,'0.0.0.0')
// Aggregate telemetry only. No request identifiers, headers or business payloads.
http.createServer((req,res)=>{
  if(!ips.includes(req.socket.remoteAddress)||req.url!=='/status'||req.method!=='GET'){
    res.writeHead(403);res.end();return
  }
  res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'})
  res.end(JSON.stringify(pool.summary()))
}).listen(8155,'0.0.0.0')
for(const x of pool.rows)monitor(x)
setInterval(dns,475);dns()
setInterval(refresh,120)
writeFileSync('/tmp/ready','ok')
