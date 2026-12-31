import {VersionConflict} from './mesh-write.mjs'
import {spawn} from 'node:child_process'
import {insist} from './archive.mjs'
export const members=['a','b','c']
const encode=x=>Buffer.from(x).toString('base64')
const pack=x=>encode(JSON.stringify(x))
const parse=x=>JSON.parse(Buffer.from(x,'base64').toString('utf8'))
const control=encode('shop/head'),blob=encode('snapshot/current')
const get=key=>({request_range:{key}})
const put=(key,value)=>({request_put:{key,value}})
export function startMember(id){
  insist(members.includes(id),'未知成员')
  const peer='http://xlx'+id+':2380'
  const args=['--name='+id,'--data-dir=/state/etcd','--listen-client-urls=http://127.0.0.1:2379',
    '--advertise-client-urls=http://127.0.0.1:2379','--listen-peer-urls=http://0.0.0.0:2380',
    '--initial-advertise-peer-urls='+peer,'--initial-cluster-token='+(process.env.XLX_REGION==='1'?'xlx-regions-local-v1':'xlx-mesh-local-v1'),
    '--initial-cluster='+members.map(k=>k+'=http://xlx'+k+':2380').join(','),
    '--initial-cluster-state=new','--max-request-bytes=16777216','--quota-backend-bytes='+(process.env.XLX_REGION==='1'?2147483648:1073741824),
    '--auto-compaction-mode=revision','--auto-compaction-retention=40','--heartbeat-interval=150',
    '--election-timeout=1500','--log-level=warn']
  return spawn('/usr/local/bin/etcd',args,{stdio:['ignore','ignore','inherit'],env:{PATH:process.env.PATH}})
}
// A connection failure may occur after the HTTP headers, while waiting
// for the quorum response body. Keep both in the same timeout boundary.
// Only the two read-only RPCs below may be issued a second time.
export async function rpc(path,body={},ms=2400){
  const observe=['kv/range','maintenance/status'].includes(path)&&ms===2400
  const payload=JSON.stringify(body)
  for(let attempt=1;;attempt++){
    try{
      const r=await fetch('http://127.0.0.1:2379/v3/'+path,{method:'POST',headers:{'content-type':'application/json'},
        body:payload,signal:AbortSignal.timeout(ms)})
      if(!r.ok){
        await r.body?.cancel().catch(()=>{})
        throw Object.assign(Error('多数派不可用或存储拒绝请求 '+r.status),{status:r.status})
      }
      const value=await r.json()
      insist(!value.error,'一致性服务不可用')
      return value
    }catch(e){
      const code=e.cause?.code||e.code
      const transient=[502,503,504].includes(e.status)||e.name==='TimeoutError'||['ECONNRESET','ECONNREFUSED','EPIPE','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT'].includes(code)
      if(observe&&attempt===1&&transient){
        // Avoid hammering the local member as its service is coming up.
        if(e.name!=='TimeoutError')await new Promise(resolve=>setTimeout(resolve,e.status?300:80))
        continue
      }
      throw Error('一致性接口 '+path+' '+attempt+' 次 × '+ms+'ms '+(code||e.name)+' '+e.message,{cause:e})
    }
  }
}
// Route only after a fresh linearizable quorum observation. Coalesce
// concurrent preflights, never cache a past success across an election.
let observing
export function quorumAvailable(){
  if(!observing){
    observing=rpc('kv/range',{key:control,count_only:true},470)
      .then(r=>Number(r.count)===1,()=>false)
      .finally(()=>{observing=null})
  }
  return observing
}
export const memberState=()=>rpc('maintenance/status')
export async function head(){
  const r=await rpc('kv/range',{key:control})
  const p=r.kvs?.[0]
  return p?{...parse(p.value),rev:p.mod_revision}:null
}
// Use only before touching a worker, or after confirming a no-op.
// A failed observation closes the gate. It does not invalidate a clean copy.
// Never use this wrapper for the publication of business transactions.
export async function observeHead(){
  try{return await head()}catch(e){e.observeOnly=true;throw e}
}
// 对同一个 head 版本做条件比较。旧进程即使在选举期间仍在工作，也无法覆盖新任期的记录。
export function compareHead(current){
  return current?{key:control,target:'MOD',result:'EQUAL',mod_revision:current.rev}:
    {key:control,target:'VERSION',result:'EQUAL',version:'0'}
}
export async function publish(expected,next,compressed,extra=[]){
  const {rev,...value}=next
  const success=[put(control,pack(value)),...extra]
  if(compressed){
    insist(compressed.length<=6*1024*1024,'压缩快照超过 6 MiB 本地演练上限，未确认本次变动')
    success.push(put(blob,encode(compressed)))
  }
  const r=await rpc('kv/txn',{compare:[compareHead(expected)],success},5500)
  insist(r.header?.revision&&[true,false,undefined].includes(r.succeeded),'提交结果未知，请核对原单')
  if(!r.succeeded)throw new VersionConflict()
  return {...value,rev:r.header.revision}
}
export async function snapshot(current){
  // Fetch the head and the matching blob at one revision. A concurrent
  // commit can advance the pair, without invalidating a healthy follower.
  const r=await rpc('kv/txn',{success:[get(control),get(blob)]},5500)
  const kv=r.responses?.[0]?.response_range?.kvs?.[0]
  const raw=r.responses?.[1]?.response_range?.kvs?.[0]?.value
  insist(r.succeeded&&kv?.value&&raw&&BigInt(kv.mod_revision)>=BigInt(current.rev),'快照不完整或版本落后')
  const latest={...parse(kv.value),rev:kv.mod_revision}
  insist(latest.seq>=current.seq&&latest.epoch>=current.epoch,'快照序号或任期回退')
  return {latest,bytes:Buffer.from(raw,'base64')}
}
export const beat=info=>rpc('kv/put',{key:encode('shop/node/'+info.id),value:pack(info)})

// The two Caddy processes compete for a single, leased key. Keep the history
// outside the lease so an expired owner or a full restart cannot erase it.
export const gatewayIDs=process.env.XLX_HOST_MODE==='1'?['g1','g2','g3']:['g1','g2']
const activeKey='shop/gate/live',historyKey='shop/gate/history'
const gateKey=id=>'shop/gate/'+id
const revision=(key,kv)=>({...compareHead(kv?{rev:kv.mod_revision}:null),key:encode(key)})
const assign=(key,value)=>put(encode(key),pack(value))
const owns=(live,g)=>live?.id===g.id&&live.boot===g.boot
export function gatewaySummary(data,now,vip){
  const live=data[activeKey],events=data[historyKey]?.events||[]
  const rows=gatewayIDs.map(id=>{
    const g=data[gateKey(id)]
    const up=!!g&&now-g.at<3700&&g.ready
    const holder=!!g&&owns(live,g)&&up&&g.bound
    return {id,up,holder,bound:!!g?.bound&&up,at:g?.at||0,
      state:holder?'active':!up?'offline':live?.id===id?'claiming':'standby'}
  })
  if(process.env.XLX_REGION==='1'){
    // No exclusive lease for active-active sites. Retain earlier lease history for audit.
    const live=rows.filter(x=>x.up).map(x=>x.id)
    return {active:live.join(','),rows:rows.map(x=>({...x,rerouted:data[gateKey(x.id)]?.rerouted||0,lastRoute:data[gateKey(x.id)]?.lastRoute,holder:false,state:x.up?'active':'offline'})),events}
  }
  const current=rows.find(x=>x.holder)
  return {vip,active:current?.id||'',epoch:live?.epoch||events[0]?.epoch||0,rows,events}
}
export async function gatewayClaim(g){
  insist(gatewayIDs.includes(g?.id)&&/^[a-f0-9-]{36}$/.test(g.boot)
    &&typeof g.ready==='boolean'&&typeof g.bound==='boolean','网关标识无效')
  if(process.env.XLX_REGION==='1'){
    const info={id:g.id,boot:g.boot,ready:g.ready,bound:g.ready,at:Date.now(),
      rerouted:Number.isSafeInteger(g.rerouted)?g.rerouted:0,
      lastRoute:members.includes(g.lastRoute?.to)?{to:g.lastRoute.to,at:g.lastRoute.at}:undefined}
    await rpc('kv/put',{key:encode(gateKey(g.id)),value:pack(info)})
    return {active:g.ready}
  }
  const q=await rpc('kv/txn',{success:[get(encode(activeKey)),get(encode(historyKey))]})
  const [lock,history]=q.responses.map(item=>item.response_range?.kvs?.[0])
  const live=lock&&parse(lock.value)
  const now=Date.now(),info={id:g.id,boot:g.boot,ready:g.ready,bound:g.bound,at:now}
  const pulse=assign(gateKey(g.id),info)
  if(!g.ready||live&&!owns(live,g)){
    await rpc('kv/txn',{success:[pulse]})
    return {own:false}
  }
  // A fresh short lease replaces the previous one atomically. Only its most
  // recent lease can delete this key. No clock comparisons between hosts.
  const lease=await rpc('lease/grant',{TTL:'5'})
  insist(lease.ID&&lease.ID!=='0'&&Number(lease.TTL)>=5,'入口租约不可用')
  const events=history?parse(history.value).events:[]
  const epoch=live?.epoch||((events[0]?.epoch||0)+1)
  const key=assign(activeKey,{id:g.id,boot:g.boot,epoch})
  key.request_put.lease=lease.ID
  const success=[key,pulse],compare=[revision(activeKey,lock)]
  if(!live){
    const prev=events[0]
    compare.push(revision(historyKey,history))
    const event={epoch,from:prev?.to||'',to:g.id,at:now}
    success.push(assign(historyKey,{events:[event,...events].slice(0,100)}))
  }
  const result=await rpc('kv/txn',{compare,success})
  return {own:!!result.succeeded,epoch}
}
// Separate from shop/head, so logging a conflict cannot provoke another one.
export async function recordRace(id,event){
  insist(members.includes(id),'未知写入机房')
  const key='shop/races/'+id
  for(let i=0;i<4;i++){
    const r=await rpc('kv/range',{key:encode(key)})
    const current=r.kvs?.[0],old=current?parse(current.value):{count:0,rows:[]}
    const value={count:old.count+1,rows:[{...event,id},...old.rows].slice(0,40)}
    const put=await rpc('kv/txn',{compare:[revision(key,current)],success:[assign(key,value)]})
    if(put.succeeded)return
  }
  throw Error('未能记录冲突，请检查监控')
}
export async function report(){
  const r=await rpc('kv/range',{key:encode('shop/'),range_end:encode('shop0')})
  const now=Date.now(),data=Object.fromEntries((r.kvs||[]).map(x=>[Buffer.from(x.key,'base64').toString(),parse(x.value)]))
  const h=data['shop/head']
  insist(h&&h.seq,'集群正在初始化')
  const regional=process.env.XLX_REGION==='1'
  const nodes=members.map(id=>{
    const x=data['shop/node/'+id]||{}
    const up=!!x.at&&now-x.at<4600
    const writer=regional?{writes:h.writes?.[id]||{total:0},conflicts:data['shop/races/'+id]?.count||0}:undefined
    return {...x,id,up,...writer,matched:up&&x.seq===h.seq&&x.hash===h.hash.slice(0,12),lag:Math.max(0,h.seq-(x.seq||0))}
  })
  const leader=nodes.find(n=>n.id===h.id)
  const races=regional?members.flatMap(k=>data['shop/races/'+k]?.rows||[]).sort((a,b)=>b.at-a.at):undefined
  const available=regional?nodes.filter(n=>n.up&&n.serving).length>=2:!!leader?.up&&leader.serving&&leader.epoch===h.epoch
  return {now,races,hosts:gatewayIDs.length===3,gateway:gatewaySummary(data,now,process.env.XLX_VIP),leader:h.id,term:h.term,epoch:h.epoch,seq:h.seq,orders:h.orders,events:h.events,at:h.at,
    archive:regional?data['shop/archive']:undefined,feed:h.feed,bytes:h.bytes,hash:h.hash.slice(0,12),nodes,active:available}
}
