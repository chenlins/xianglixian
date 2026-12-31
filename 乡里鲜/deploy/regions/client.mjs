// Client simulator on the routed network. No business state or replay of mutations.
import {pathToFileURL} from 'node:url'
import http from 'node:http'
import {writeFileSync,renameSync,readFileSync,existsSync} from 'node:fs'
import {Resolver} from 'node:dns/promises'
import {setTimeout as wait} from 'node:timers/promises'
import {createBalance,ids} from './balance.mjs'
const ips=[11,12,13].map(n=>'10.205.'+n+'.11'),domain='shop.xlx.test'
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
const skip=new Set(['connection','keep-alive','transfer-encoding','upgrade','proxy-authorization','proxy-authenticate','te','trailer'])
function clean(headers){
  return Object.fromEntries(Object.entries(headers).filter(([name])=>!skip.has(name)&&!name.startsWith('x-forwarded-')))
}
function refuse(res){
  if(res.headersSent){res.destroy();return}
  res.writeHead(503,{'content-type':'application/json;charset=utf-8','cache-control':'no-store','retry-after':'2'})
  res.end(JSON.stringify({error:'正在切换机房，请稍后核对原单，勿重复付款'}))
}

// Store locations only. Compare every byte, including length, before allowing
// failover. Other requests keep their original streaming and single-send path.
const locations=Buffer.from('{"op":"points"}')
export function createRelay({pool,refresh,send=http.request,readTimeout=2200}){
  let waiting=0
  function relay(n,req,res,state,attempt=0){
    const {deadline,bytes,points}=state
    if(req.aborted||res.destroyed||res.writableEnded)return
    // An unsent request can wait briefly for two fresh DNS votes. Once sent,
    // only display GETs and the exact read-only store query can be retried.
    const get=n<4&&req.method==='GET'&&!req.headers['transfer-encoding']&&!req.headers['content-length']
    const asset=get&&n<3&&/^\/(?:[\w-]+\.(?:css|js|svg|png|html))?$/.test(req.url)
    const display=get&&(req.url==='/health'||n===0&&/^\/(?:revision|api)\/(?:demo|live)$/.test(req.url))
    const retry=asset||display
    function defer(delay){
      if(waiting>=160||performance.now()+delay>deadline||req.aborted)return false
      waiting++
      setTimeout(()=>{waiting--;relay(n,req,res,state,attempt+1)},delay)
      return true
    }
    let failed=false
    function unavailable(){
      if(failed||res.destroyed||res.writableEnded)return
      failed=true
      clearTimeout(connect)
      visit?.finish(false)
      if(points&&visit&&!res.headersSent&&!state.excluded){
        state.excluded=visit.id
        if(defer(120))return
      }
      if(retry&&!res.headersSent&&attempt<8&&defer(Math.min(600,180*(attempt+1))))return
      refuse(res)
    }
    if(!req.url.startsWith('/')||req.url.startsWith('//')||req.url.startsWith('/_')){
      res.writeHead(403);res.end();return
    }
    let host,visit,connect,port=29186+n
    if(n>=5){host=ips[n-5];port=8104}
    else{
      refresh()
      if(n===4){
        host=ip(pool.rows.find(x=>x.ready)?.id)
      }else{
        const zone=req.headers['x-xlx-zone']
        visit=pool.begin(n,ids.includes(zone)?zone:'',state.excluded)
        host=ip(visit?.id)
      }
    }
    if(!host){
      // A disconnected client or a missing alternate cannot open another socket.
      if(!state.excluded&&n<4&&defer(160))return
      unavailable();return
    }
    const headers=clean(req.headers)
    delete headers['x-xlx-zone']
    // Never re-submit an ambiguous business operation.
    const upstream=send({hostname:host,port,path:req.url,method:req.method,headers,agent:false},response=>{
      if((retry&&response.statusCode>=500)||(points&&!state.excluded&&[502,503,504].includes(response.statusCode))){
        response.on('error',()=>{})
        response.resume()
        unavailable()
        return
      }
      if(failed||res.destroyed){response.destroy();return}
      const out=clean(response.headers)
      if(points)out['x-xlx-read-attempts']=state.excluded?'2':'1'
      if(visit){
        out['x-xlx-ingress']=visit.id
        out['x-xlx-site']=ids.includes(out['x-xlx-node'])?out['x-xlx-node']:visit.id
      }
      // Do not expose partial store data. Limit buffering per request, and
      // once any response bytes have been committed never switch sites.
      if(points&&response.statusCode===200){
        const limit=128*1024
        let total=0,streaming=false
        const parts=[]
        const broken=()=>{
          if(failed&&!streaming)return
          if(streaming||res.headersSent){if(!res.writableEnded)res.destroy();return}
          unavailable()
        }
        response.on('error',broken)
        response.once('aborted',broken)
        const collect=part=>{
          if(failed||res.destroyed){response.destroy();return}
          total+=part.length
          if(total<=limit){parts.push(part);return}
          response.pause()
          response.off('data',collect)
          streaming=true
          res.writeHead(response.statusCode,out)
          for(const saved of parts)res.write(saved)
          parts.length=0
          if(res.write(part))response.pipe(res)
          else res.once('drain',()=>response.pipe(res))
        }
        response.on('data',collect)
        response.once('end',()=>{
          if(streaming||failed||res.destroyed)return
          if(!response.complete||!total){broken();return}
          res.writeHead(response.statusCode,out)
          res.end(Buffer.concat(parts,total))
        })
        return
      }
      res.writeHead(response.statusCode,out)
      response.on('error',()=>res.destroy())
      response.pipe(res)
    })
    connect=setTimeout(()=>upstream.destroy(Error('connect timeout')),1250)
    upstream.once('socket',s=>s.once('connect',()=>clearTimeout(connect)))
    upstream.on('error',unavailable)
    upstream.setTimeout(points?readTimeout:32000,()=>upstream.destroy(Error('timeout')))
    req.on('error',()=>upstream.destroy())
    res.on('close',()=>{
      clearTimeout(connect)
      visit?.finish(res.writableFinished&&res.statusCode<500)
      if(!res.writableFinished)upstream.destroy()
    })
    if(bytes)upstream.end(bytes)
    else if(retry)upstream.end()
    else req.pipe(upstream)
  }
  return async(n,req,res)=>{
    const h=req.headers
    const state={deadline:performance.now()+3600}
    if(n===2&&req.method==='POST'&&['/api/demo','/api/live'].includes(req.url)&&
      h['content-length']===String(locations.length)&&!h['transfer-encoding']&&!h['content-encoding']&&
      /^application\/json(?:;\s*charset=utf-8)?$/i.test(h['content-type']||'')){
      const parts=[]
      try{for await(const chunk of req)parts.push(chunk)}catch{res.destroy();return}
      if(!req.complete||req.aborted||res.destroyed)return
      state.bytes=Buffer.concat(parts)
      state.points=state.bytes.equals(locations)
    }
    relay(n,req,res,state)
  }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  if(process.argv[2]==='check'){
    console.log(JSON.stringify(await Promise.all(ips.map(lookup))))
    process.exit(0)
  }
  const path='/metrics/totals.json'
  const pool=createBalance(existsSync(path)?JSON.parse(readFileSync(path,'utf8')):{})
  let saved='',expires=0,allowed=[],generation=0,issued=0
  function save(){
    const {events,rows}=pool.summary()
    const json=JSON.stringify({events,rows:rows.map(({id,total,errors,kinds})=>({id,total,errors,kinds}))})
    if(saved===json)return
    try{
      writeFileSync('/metrics/next.json',json,{mode:0o600,flush:true})
      renameSync('/metrics/next.json',path)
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
  const relay=createRelay({pool,refresh})
  for(let i=0;i<8;i++)http.createServer((req,res)=>relay(i,req,res)).listen(29186+i,'0.0.0.0')
  // Aggregate telemetry only. No request identifiers, headers or business payloads.
  for(const server of ips)http.createServer((req,res)=>{
    if(req.socket.remoteAddress!==server||req.url!=='/status'||req.method!=='GET'){
      res.writeHead(403);res.end();return
    }
    res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'})
    res.end(JSON.stringify(pool.summary()))
  }).listen(8155,server.slice(0,-2)+'1')
  for(const x of pool.rows)monitor(x)
  setInterval(dns,475);dns()
  setInterval(refresh,120)
  writeFileSync('/run/ready','ok')
}
