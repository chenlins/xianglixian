import http from 'node:http'
import {serveDNS,observe,domain} from './region-dns.mjs'
import os from 'node:os'
import {statfsSync} from 'node:fs'
import {copyFile as copyWorkerFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {join} from 'node:path'
import {readFileSync,writeFileSync,existsSync,unlinkSync,renameSync} from 'node:fs'
import {gzipSync,gunzipSync} from 'node:zlib'
import {DatabaseSync,backup} from 'node:sqlite'
import {safeDir,inspect,insist} from './archive.mjs'
import {audit,verify} from './ha-copy.mjs'
import {primary,halt} from './ha-lab.mjs'
import {committed,describe,localTransaction,refreshWorker,VersionConflict} from './mesh-write.mjs'
import {ColdStore} from './mesh-archive.mjs'
import {bookStats} from './book-rows.mjs'
import {Feed,orderTurn,unpack,readSegment} from './mesh-feed.mjs'
import {rpc,quorumAvailable,memberState,recordRace,head,observeHead,publish,snapshot,beat,report,gatewayClaim,startMember,members} from './mesh-consensus.mjs'

const id=process.env.XLX_MEMBER,token=process.env.XLX_MESH_KEY
insist(process.env.XLX_MESH_NODE==='1'&&members.includes(id)&&token?.length>=32,'请用独立容器启动')
const boot=randomUUID(),root='/state',folder=join(root,'worker'),work=join(folder,'shop.sqlite')
const local=join(root,'replica.sqlite'),incoming=join(root,'incoming.sqlite')
const hostMode=process.env.XLX_HOST_MODE==='1'
const regional=hostMode&&process.env.XLX_REGION==='1'
import {limits,supervise,verified,createQueueClaims} from './region-guard.mjs'
if(regional&&process.platform==='linux'&&!process.send){
  await supervise(id,token)
  process.exit(0)
}
let guardEvents=[],checks=0,progress=0,workerAt=0,lagSince=0,probeFails=0
if(regional&&process.send){
  process.on('message',m=>{if(Array.isArray(m?.events))guardEvents=m.events})
  process.on('disconnect',()=>process.exit(1))
}
const feed=regional?new Feed(local,work,id):null
if(feed)feed.cold=new ColdStore(root,id,token,readSegment,unpack)
// In host network mode /proc/stat describes the local VM. Sample off the request path.
function cpuTimes(){
  let total=0,idle=0
  for(const {times} of os.cpus()){
    total+=Object.values(times).reduce((v,x)=>v+x,0)
    idle+=times.idle
  }
  return {total,idle}
}
let cpu=0
if(regional){
  let prev=cpuTimes()
  setInterval(()=>{
    const now=cpuTimes(),total=now.total-prev.total
    if(total>0)cpu=Math.round(Math.max(0,Math.min(100,100*(1-(now.idle-prev.idle)/total))))
    prev=now
  },1000).unref()
}
const hostInfo=hostMode?{
  ip:process.env.XLX_HOST_IP,engine:process.env.XLX_ENGINE_ID?.slice(0,12),version:process.env.XLX_ENGINE_VERSION,
  kernel:os.release(),boot:readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim().slice(0,12)
}:undefined
function machine(){
  if(!hostMode)return
  const fs=statfsSync(root)
  return {...hostInfo,uptime:Math.round(os.uptime()),free:Math.floor(fs.bavail*fs.bsize/1048576)}
}
safeDir(folder)
const member=startMember(id)
let closing=false,child,current,copyHash,dirty=true,initialized=false,serving=false,okAt=0,lastClock=0
let workerHash='',readCount=0,rejectedCount=0
let queue=Promise.resolve(),pending=0,checking=false,fault='',failures=0
const claims=regional?createQueueClaims(()=>pending):null
const log=s=>console.log(new Date().toISOString(),id,s)
member.once('exit',code=>{if(!closing){log('一致性服务退出 '+code);process.exit(1)}})
const sequence=task=>{
  insist(pending<80&&!closing,'正在切换或排队已满')
  pending++
  const result=queue.then(task)
  queue=result.catch(()=>{}).finally(()=>pending--)
  return result
}
function guardReason(now=performance.now()){
  if(closing)return '正在退出'
  if(!child||child.dead||dirty)return '业务进程恢复中'
  if(now-progress>limits.drain&&progress&&pending)return '请求队列无进展'
  if(!serving||checks<2)return '追平并复核中'
  if(now-workerAt>4400)return '业务探测超时'
  if(now-progress>limits.drain)return '请求队列无进展'
  if(lagSince&&now-lagSince>limits.drain)return '持续落后于多数派'
  if(!current?.seq||Date.now()-okAt>=4400)return '多数派确认超时'
  return ''
}
const locallyReady=()=>regional?!guardReason():!closing&&child&&!child.dead&&current?.seq&&Date.now()-okAt<4400
function guardPulse(){
  if(!process.connected)return
  const reason=guardReason()
  if(reason&&serving){serving=false;checks=0}
  process.send({pulse:true,reason,ready:!reason,seq:feed.seq},()=>{})
}
function agrees(h){
  const r=feed.replica
  return !!r?.work&&!dirty&&verified(h,feed.seq,r.digest,bookStats(r.db).orders)&&
    workerHash===h.hash&&bookStats(r.work).orders===h.orders
}
async function proof(){
  if(!locallyReady())return
  const w=child
  const [h,rows]=await Promise.all([observeHead(),probe.call('probe',w)])
  if(!locallyReady()||child!==w||!rows.every(x=>x.ok)||!agrees(h))return
  return {id,seq:h.seq,hash:h.hash,epoch:h.epoch,orders:h.orders,ready:true}
}
const matches=(h,s)=>h&&h.id===id&&h.boot===boot&&String(s.raftTerm)===h.term&&s.leader===s.header.member_id
const probe={async call(op,{port,secret}){
  return Promise.all(['admin','customer','store','wechat'].map(async(role,i)=>{
    try{
      const r=await fetch('http://127.0.0.1:'+(port+i)+'/health',{headers:{'x-xlx-lab':secret},signal:AbortSignal.timeout(800)})
      return {role,ok:r.ok&&(await r.json()).role===role}
    }catch{return {role,ok:false}}
  }))
}}
function install(bytes,h){
  writeFileSync(incoming,bytes,{flush:true,mode:0o600})
  verify(incoming,h)
  renameSync(incoming,local)
  copyHash=h.hash
}
async function pull(h,onCopy){
  if(h?.feed&&regional){
    const prior=feed.seq
    await feed.pull(h,async()=>{
      const key=Buffer.from('snapshot/current').toString('base64')
      const r=await rpc('kv/range',{key},12000)
      insist(r.kvs?.[0]?.value,'缺少旧版初始副本')
      writeFileSync(incoming,gunzipSync(Buffer.from(r.kvs[0].value,'base64'),{maxOutputLength:256*1024*1024}),{flush:true,mode:0o600})
      inspect(incoming,true)
      renameSync(incoming,local)
    },onCopy)
    if(prior<h.seq&&feed.replica.work)feed.meter.delay=Math.max(0,Date.now()-h.at)
    copyHash=workerHash=h.hash
    return h
  }
  if(!h?.seq||h.hash===copyHash)return h
  if(!copyHash&&existsSync(local)){
    try{verify(local,h);copyHash=h.hash;return h}catch{}
  }
  const {latest,bytes}=await snapshot(h)
  install(gunzipSync(bytes,{maxOutputLength:256*1024*1024}),latest)
  return latest
}
async function startWorker(h){
  serving=false;checks=0;workerAt=0;probeFails=0
  feed?.replica?.closeWork()
  await halt(child)
  // Only the private scratch database of this node is replaced. Raft data and verified replicas are separate.
  for(const suffix of ['-wal','-shm','-journal',''])if(existsSync(work+suffix))unlinkSync(work+suffix)
  if(h?.seq){
    if(!h.feed)verify(local,h)
    if(regional&&!feed.replica)feed.adopt(h.seq)
    // startWorker holds the local serialization queue. Keep the supervisor's
    // HTTP listener responsive while rebuilding a large disposable worker.
    await copyWorkerFile(local,work)
  }
  child=await primary(id.toUpperCase(),folder,18086,probe,false,true)
  feed?.connect()
  // Compare the full disposable SQLite copy off the first order's critical path.
  // A recovery must never turn a startup edit into a new business transaction.
  if(feed&&h?.feed?.rowStore){
    const r=feed.replica
    const edits=await r.captureAsync(null)
    if(edits.length)log('核查工作库启动变更 '+[...new Set(edits.map(x=>x.t))].join(',')+' 行数='+edits.length)
    insist(!edits.length,'工作库与已核账副本不符')
  }
  // Pre-copying all regional databases at once can exhaust a shared host.
  // Explicit opt-in for machines with a separate disk budget per replica.
  if(process.env.XLX_PRIME_CHECKPOINT==='on'&&feed&&h?.feed?.rowStore)await feed.cold.prime(local,h.seq,h.hash)
  initialized=true
  workerHash=h?.hash||''
  dirty=false
}
async function prepareLocal(h){
  if(!initialized||dirty||child?.dead)return startWorker(h)
  if(workerHash!==h.hash){
    // The node queue serializes both replacement and all non-static requests.
    await refreshWorker(local,work)
    verify(work,h)
    workerHash=h.hash
  }
}
async function writeBack(base,reason,localAction){
  if(!localAction)insist(matches(base,await memberState()),'主机任期已变化')
  insist(!child?.dead,'等待本机服务恢复')
  if(regional){
    const confirmed=await feed.commit(base,reason,localAction,async()=>{
      const r=await fetch('http://127.0.0.1:'+child.port+'/_ha-changes',{method:'POST',headers:{'x-xlx-lab':child.secret},signal:AbortSignal.timeout(4000)})
      insist(r.ok,'无法读取本地变更')
      return r.json()
    })
    if(confirmed){
      workerHash=copyHash=confirmed.hash
      return confirmed
    }
    insist((await observeHead())?.seq>=base.seq,'读取未获多数派确认')
    return base
  }
  const a=audit(work)
  if(a.hash===base.hash){
    // A live, linearizable quorum read fences responses even when this was a read-only request.
    const observed=await head()
    // A read is valid at the revision obtained after the request began.
    // Still require a reachable majority before returning a result.
    insist(regional?observed?.seq>=base.seq:observed?.rev===base.rev,'版本已变化')
    return base
  }
  const db=new DatabaseSync(work,{readOnly:true})
  try{await backup(db,incoming)}finally{db.close()}
  inspect(incoming,true)
  verify(incoming,a)
  const bytes=gzipSync(readFileSync(incoming),{level:3})
  const next={...base,seq:base.seq+1,hash:a.hash,at:Date.now(),orders:a.books.reduce((sum,b)=>sum+b.orders,0),
    bytes:bytes.length,reason}
  if(localAction)next.writes=committed(base,id,localAction,next.seq,next.at)
  const confirmed=await publish(base,next,bytes)
  renameSync(incoming,local)
  workerHash=copyHash=next.hash
  return confirmed
}
async function lead(h,s){
  const term=String(s.raftTerm)
  insist(!h||BigInt(term)>=BigInt(h.term),'不能回退到旧任期')
  const event={from:h?.id||'',to:id,term,at:Date.now(),seq:h?.seq||0,epoch:(h?.epoch||0)+1}
  const claimed=await publish(h,{...h,id,term,boot,epoch:event.epoch,seq:h?.seq||0,
    events:[event,...(h?.events||[])].slice(0,100)})
  log('取得任期 '+term+'，从序号 '+claimed.seq+' 恢复')
  return claimed
}
async function convertRows(h){
  const r=await fetch('http://127.0.0.1:'+child.port+'/_ha-rows',{method:'POST',headers:{'x-xlx-lab':child.secret},signal:AbortSignal.timeout(45000)})
  insist(r.ok&&(await r.json()).ok,'行存储迁移失败')
  return writeBack(h,'行存储迁移')
}
async function localClock(){
  const started=Date.now()
  try{
    const r=await fetch('http://127.0.0.1:'+child.port+'/_ha-clock',{method:'POST',headers:{'x-xlx-lab':child.secret},signal:AbortSignal.timeout(4500)})
    insist(r.ok&&(await r.json()).ok,'后台任务异常')
  }catch(e){throw Object.assign(Error('后台任务耗时 '+(Date.now()-started)+'ms '+e.message,{cause:e}),{workerOnly:true})}
}
async function reconcile(){
  const h0=await observeHead()
  let h=await pull(h0)
  const s=await memberState().catch(e=>{e.observeOnly=true;throw e})
  insist(s.leader&&s.leader!=='0','尚未选主')
  if(regional){
    // The Raft leader bootstraps the first database and runs periodic jobs.
    // Every site can publish business transactions at the current revision.
    const coordinator=s.leader===s.header.member_id
    try{
      if(coordinator&&!matches(h,s))h=await lead(h,s)
      if(!h?.seq){
        insist(coordinator&&h,'等待数据库初始化')
        await startWorker(h)
        h=await convertRows(h)
      }else await prepareLocal(h)
      if(!h.feed?.rowStore){
        if(!coordinator){serving=false;return}
        h=await convertRows(h)
        insist(h.feed?.rowStore,'等待账本转换')
      }
      if(!serving||performance.now()-workerAt>=1750){
        const rows=await probe.call('probe',child)
        if(!rows.every(x=>x.ok)){
          if(++probeFails>=3)dirty=true
          throw Object.assign(Error('业务健康检查未通过'),{observeOnly:true,workerOnly:dirty})
        }
        workerAt=performance.now()
        probeFails=0
      }
      // The clock may itself write. Defer it briefly behind real requests,
      // not indefinitely under sustained load. Keep the same quorum fence.
      if(serving&&coordinator&&Date.now()-lastClock>2100&&(pending<=1||Date.now()-lastClock>=12000)){
        await localClock()
        h=await writeBack(h,'后台任务')
        lastClock=Date.now()
      }
    }catch(e){
      if(!(e instanceof VersionConflict))throw e
      h=await pull(await observeHead())
      insist(h?.seq,'等待同步')
      await prepareLocal(h)
    }
    insist(h.feed?.rowStore,'等待行存储确认')
    insist(agrees(h),'副本、工作库订单数或版本摘要不一致')
    // Re-read the head after potentially slow disk work. Two consecutive
    // verified rounds are required on startup and after each withdrawal.
    const observed=await observeHead()
    if(agrees(observed)){
      h=observed
      checks=Math.min(2,checks+1)
      lagSince=0
    }else{
      lagSince||=performance.now()
      if(!serving||performance.now()-lagSince>limits.drain)checks=0
    }
    progress=performance.now()
    serving=checks>=2
    if(serving)guardPulse()
  }else if(s.leader===s.header.member_id){
    if(!matches(h,s))h=await lead(h,s)
    if(!serving||dirty||child?.dead||current?.rev!==h.rev){
      await startWorker(h)
      h=await writeBack(h,'主机初始化')
      serving=true
    }
    if(Date.now()-lastClock>2100){
      const r=await fetch('http://127.0.0.1:'+child.port+'/_ha-clock',{method:'POST',headers:{'x-xlx-lab':child.secret},signal:AbortSignal.timeout(4500)})
      insist(r.ok&&(await r.json()).ok,'后台任务异常')
      h=await writeBack(h,'后台任务')
      lastClock=Date.now()
    }
  }else{
    serving=false
    if(h?.seq&&(!initialized||dirty||child?.dead))await startWorker(h)
  }
  insist(h?.seq&&child&&!child.dead,'等待首次同步')
  current=h
  await heartbeat(h,s).catch(e=>{e.observeOnly=true;throw e})
  if(regional)void feed.cold.cycle(feed,h,s.leader===s.header.member_id)
  fault='';failures=0
}
let lastBeat=0,pulsing=false
async function heartbeat(h,s){
  const at=Date.now(),worker=child
  await beat({id,at,machine:machine(),seq:h.seq,hash:h.hash.slice(0,12),epoch:h.epoch,localTerm:String(s.raftTerm),serving:regional?serving&&checks>=2:serving,
    guard:regional?{checks,events:guardEvents,lagMs:lagSince?Math.round(performance.now()-lagSince):0}:undefined,worker:worker.child.pid,
    storage:feed?.replica?bookStats(feed.replica.db):undefined,cold:feed?.cold.sizes(),inUse:Number(s.dbSizeInUse||0),
    performance:feed?.meter.summary(pending),readCount,rejectedCount,supervisor:process.pid,index:s.raftAppliedIndex,bytes:Number(s.dbSize||0),uptime:Math.floor(process.uptime())})
  if(child===worker&&!dirty&&!closing)okAt=lastBeat=Date.now()
}
// A batch can remain in the queue for several seconds. Advertise only the
// last applied revision, after checking the worker and a live majority.
async function pulse(){
  if(pulsing||closing||!serving||dirty||!pending||child?.dead||!current?.seq||Date.now()-lastBeat<950)return
  pulsing=true
  try{
    const w=child,s=await memberState()
    const response=await fetch('http://127.0.0.1:'+w.port+'/health',{headers:{'x-xlx-lab':w.secret},signal:AbortSignal.timeout(1000)})
    if(response.ok&&(await response.json()).ok&&w===child&&serving&&!dirty&&!closing){
      workerAt=performance.now()
      await heartbeat(current,s)
    }
  }catch{}finally{pulsing=false}
}
function protect(e){
  checks=0
  if(regional&&e.workerOnly){
    serving=false;dirty=true;okAt=0;fault='重建业务工作库'
    feed.replica?.closeWork()
    return
  }
  // Fail closed on lost quorum, but do not destroy an unchanged verified
  // replica on an observation error. Reconcile before accepting more work.
  if(regional&&e.observeOnly&&!dirty&&!child?.dead){
    serving=false;okAt=0
    fault=String(e.message).slice(0,125)
    log('暂停交易，等待多数派复核 '+fault)
    return
  }
  okAt=0;serving=false;dirty=true
  if(feed){feed.reset();copyHash=workerHash=''}
  const reason=String(e.message||'暂时不可用').slice(0,125)
  if(reason!==fault)log('写入保护 '+reason)
  fault=reason
}
function tick(){
  if(checking||closing||pending>=64||claims?.room()===0)return
  checking=true
  sequence(reconcile).catch(e=>{
    protect(e)
    if(++failures>=10&&!regional&&child?.dead&&!closing)process.exit(1)
  }).finally(()=>{checking=false})
}
function reply(res,status,data){
  res.writeHead(status,{'cache-control':'no-store','content-type':'application/json; charset=utf-8'})
  res.end(JSON.stringify(data))
}
import {pipeline} from 'node:stream/promises'
function send(hostname,port,path,method,headers,body){
  return new Promise((resolve,reject)=>{
    const q=http.request({hostname,port,path,method,headers,agent:false},r=>{
      if(r.headers['x-book-revision']){
        const out={...r.headers}
        for(const k of ['transfer-encoding','connection','keep-alive'])delete out[k]
        // The body stays paused until the local transaction has been confirmed.
        r.on('error',()=>{})
        r.setTimeout(120000,()=>r.destroy())
        resolve({status:r.statusCode,headers:out,stream:r})
        return
      }
      const parts=[]
      r.on('data',x=>parts.push(x))
      r.once('error',reject)
      r.on('end',()=>{
        if(!r.complete)return reject(Error('响应中断'))
        const out={...r.headers}
        for(const k of ['transfer-encoding','connection','keep-alive'])delete out[k]
        resolve({status:r.statusCode,headers:out,body:Buffer.concat(parts)})
      })
    })
    q.on('error',reject)
    q.setTimeout(/^\/(?:panel|companies|export|care|daily|forecast|advisor)\//.test(path)||path.startsWith('/companies?')?310000:18000,()=>q.destroy(Error('请求超时')))
    q.end(body)
  })
}
function worker(i,path,method,headers,body){
  const port=child.port+i,host='127.0.0.1:'+port
  const h={...headers,host,'x-xlx-lab':child.secret}
  if(headers.origin)h.origin='http://'+host
  return send('127.0.0.1',port,path,method,h,body)
}
let waiting=null
function enqueue(action,args){
  const start=performance.now()
  // Only the simulation's replay-safe order and mock payment paths can
  // share a commit. Unrelated requests keep their own response boundary.
  const [i,url,method]=args
  const bundle=method==='POST'&&(i===1&&url==='/api/demo'||i===3&&url==='/wx/customer')&&
    ['创建订单','创建支付单','确认收款'].includes(action)
  if(!claims.room())throw Error('排队已满')
  const p=new Promise((resolve,reject)=>{
    const j={action,args,resolve,reject}
    if(bundle&&waiting?.action===action&&waiting.jobs.length<(action==='创建订单'?16:8)){waiting.jobs.push(j);return}
    const batch={action,jobs:[j]}
    waiting=bundle?batch:null
    sequence(async()=>{
      let release
      try{
        if(bundle&&batch.jobs.length===1)await new Promise(done=>setTimeout(done,15))
        let prepared
        if(bundle&&action==='创建订单'){
          const turn=await orderTurn(feed.cold,async onCopy=>{
            try{
              current=await pull(await observeHead(),onCopy)
              okAt=Date.now()
              return current
            }catch(e){protect(e);throw e}
          },locallyReady)
          release=turn.release
          prepared=turn.base
        }
        if(waiting===batch)waiting=null
        return await runBatch(batch.jobs,prepared)
      }finally{
        if(waiting===batch)waiting=null
        if(release)await release()
      }
    }).then(rows=>batch.jobs.forEach((x,i)=>x.resolve(rows[i])),e=>{
      // Log operation, timings and state only. No order body or customer fields.
      log('请求未确认 '+action+' 数量='+batch.jobs.length+' 等待ms='+Math.round(performance.now()-start)+
        ' 本地序号='+(feed?.seq||0)+' 复制中='+!!feed?.cold?.copying+' '+String(e.message).slice(0,120))
      batch.jobs.forEach(x=>x.reject(e))
    })
  })
  feed.meter.peak=Math.max(feed.meter.peak,pending)
  return p.then(r=>{
    feed.meter.request(start,r.headers['x-xlx-mode']==='write',r.status>=400)
    return r
  },e=>{feed.meter.request(start,false,true);throw e})
}
async function runBatch(jobs,prepared){
      const action=jobs[0].action
      let pending=[]
      const discard=()=>{for(const r of pending)r.stream?.destroy();pending=[]}
      try{
        if(!(locallyReady()&&!dirty&&serving))throw Object.assign(Error('本机正在追平'),{observeOnly:true})
        const result=await localTransaction({
          load:async()=>{
            // The refreshed FIFO head is valid only for the first attempt.
            // A rejected CAS always reloads the current majority revision.
            const base=prepared??await pull(await observeHead())
            prepared=undefined
            insist(base?.seq,'尚无已确认账本')
            await prepareLocal(base)
            current=base
            return base
          },
          execute:async()=>{
            const rows=[]
            // Each request sees reservations made by earlier requests here.
            pending=rows
            try{for(const j of jobs)rows.push(await worker(...j.args))}
            catch(e){e.workerOnly=true;throw e}
            return {rows,status:Math.max(...rows.map(r=>r.status))}
          },
          commit:base=>writeBack(base,action,action),
          discard,
          retry:process.env.XLX_REGION==='1'&&!process.env.XLX_PAY_FILE,
          record:async event=>{
            const row={...event,action,at:Date.now()}
            try{await recordRace(id,row)}catch{log('冲突日志保存失败 '+JSON.stringify(row))}
          }
        })
        if(result.rejected){
          rejectedCount+=jobs.length
          return jobs.map(()=>({status:409,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify({error:'并发更新频繁，未提交，请核对原单后刷新'}))}))
        }
        const {next,response,written,retries}=result
        current=next
        progress=workerAt=performance.now()
        okAt=Date.now()
        if(jobs.length>1){feed.meter.batches++;feed.meter.joined+=jobs.length}
        for(const row of response.rows){
          if(!written)readCount++
          if(row.status>=400)rejectedCount++
          Object.assign(row.headers,{'x-xlx-writer':id,'x-xlx-executor':id,'x-xlx-epoch':String(next.epoch),
          'x-xlx-commit':String(next.seq),'x-xlx-batch':String(jobs.length),'x-xlx-mode':written&&row.status<400?'write':'read','x-xlx-conflicts':String(retries)})
        }
        return response.rows
      }catch(e){discard();protect(e);throw e}

}
async function handle(i,req,res){
  const {url,method,headers}=req
  if(i===5){
    if(headers['x-xlx-gate-key']!==token||method!=='POST'||url!=='/claim')return reply(res,403,{error:'禁止访问'})
    let body=''
    for await(const chunk of req){
      body+=chunk
      if(body.length>768)return reply(res,413,{error:'请求过大'})
    }
    return reply(res,200,await gatewayClaim(JSON.parse(body)))
  }
  if(regional&&i===0&&url==='/_release-room'){
    if(headers['x-xlx-observer']!==token||method!=='POST')return reply(res,403,{error:'禁止访问'})
    return reply(res,200,{released:claims.cancel(headers['x-xlx-admission'])})
  }
  if(regional&&i===0&&url==='/_reserve-room'){
    if(headers['x-xlx-observer']!==token||method!=='POST')return reply(res,403,{error:'禁止访问'})
    if(!locallyReady())return reply(res,503,{ready:false})
    const ticket=claims.reserve()
    return ticket?reply(res,200,{id,ticket}):reply(res,409,{ready:false})
  }
  if(regional&&i===0&&url==='/_dispatch'){
    if(headers['x-xlx-observer']!==token||method!=='GET')return reply(res,403,{error:'禁止访问'})
    const w=child
    if(claims.room()&&locallyReady()){
      const [responsive,quorum]=await Promise.all([
        fetch('http://127.0.0.1:'+w.port+'/health',{headers:{'x-xlx-lab':w.secret},signal:AbortSignal.timeout(550)})
          .then(async r=>r.ok&&(await r.json()).ok).catch(()=>false),
        quorumAvailable()
      ])
      if(responsive&&quorum&&w===child&&claims.room()&&locallyReady())return reply(res,200,{id,ready:true,room:claims.room(),reservations:true})
    }
    return reply(res,503,{ready:false})
  }
  if(regional&&i===0&&url==='/_site-load'&&method==='GET')return reply(res,locallyReady()?200:503,{id,cpu,pending,room:claims.room()})
  if(url==='/_mesh-ready'&&method==='GET')return reply(res,i===4||locallyReady()?200:503,{id})
  if(i===4){
    if(regional&&url==='/_guard-proof'){
      if(headers['x-xlx-observer']!==token||method!=='GET')return reply(res,403,{error:'禁止访问'})
      const p=await proof()
      return reply(res,p?200:503,p||{ready:false})
    }
    if(regional&&feed.cold.serve(req,res))return
    if(headers['x-xlx-observer']!==token||url!=='/status'||method!=='GET')return reply(res,403,{error:'仅允许本机店主读取'})
    try{
      const s=await report()
      if(regional)s.regions=await observe(s,hostInfo.ip)
      return reply(res,200,s)
    }
    catch{return reply(res,503,{error:'无法取得多数派状态，已暂停交易，请检查三个节点'})}
  }
  const host=headers.host
  const byDNS=regional&&[29186,Number(process.env.XLX_MESH_PUBLIC)].some(p=>host===domain+':'+(p+i))
  const byVIP=hostMode&&!regional&&host===process.env.XLX_VIP+':'+(29186+i)
  if((!byDNS&&!byVIP&&!/^((127\.0\.0\.1|localhost):\d+)$/.test(host))||!url.startsWith('/')||url.startsWith('//')||
      (headers.origin&&headers.origin!=='http://'+host)||url.startsWith('/_')||url.startsWith('/quit'))return reply(res,403,{error:'演练站入口无效'})
  if(!locallyReady())throw Error('等待选主')
  const forwarded=headers['x-mesh-hop']
  if(forwarded&&(regional||forwarded!==token))return reply(res,403,{error:'无效转发'})
  const h={host,connection:'close'}
  for(const key of ['origin','authorization','content-type','x-xlx-client','x-xlx-report','accept','cookie','x-requested-with'])
    if(headers[key])h[key]=headers[key]
  for(const key of Object.keys(headers))if(key.startsWith('wechatpay-'))h[key]=headers[key]
  const chunks=[]
  const ticket=regional?headers['x-xlx-admission']:undefined
  const release=ticket===undefined?null:claims.begin(ticket)
  if(ticket!==undefined&&!release)throw Error('排队名额无效或已过期')
  let size=0,valid=true
  try{
    for await(const part of req){
      if((size+=part.length)>32*1024*1024)return reply(res,413,{error:'请求过大'})
      chunks.push(part)
    }
  }finally{if(release)valid=release()}
  // Do not await between the release and synchronous enqueue below.
  if(!valid||regional&&!locallyReady())throw Error('等待转交期间节点状态已变化')
  const body=Buffer.concat(chunks)
  if(size||method==='POST')h['content-length']=size
  const assets=method==='GET'&&/^\/(?:health|live|[\w-]+\.(?:css|js|svg|png|html))?$/.test(url)
  let out
  if(assets)out=await worker(i,url,method,h,body)
  else if(regional)out=await enqueue(describe(url,body),[i,url,method,h,body])
  else{
    // A fresh linearizable read locates the current writer. No retry of an ambiguous payment or order.
    const leader=await head()
    insist(leader?.seq&&members.includes(leader.id),'等待新主机')
    if(leader.id!==id){
      insist(!forwarded,'主机正在更换')
      out=await send('xlx'+leader.id,8100+i,url,method,{...h,'x-mesh-hop':token},body)
    }else{
      out=await sequence(async()=>{
        const base=current
        insist(serving&&!dirty&&locallyReady()&&base?.epoch===leader.epoch&&base.boot===boot,'等待主机恢复')
        try{
          const fresh=await head()
          insist(fresh.rev===base.rev&&matches(fresh,await memberState()),'主机已经切换')
          const result=await worker(i,url,method,h,body)
          current=await writeBack(base,'业务请求')
          okAt=Date.now()
          Object.assign(result.headers,{'x-xlx-writer':id,'x-xlx-epoch':String(current.epoch),'x-xlx-commit':String(current.seq)})
          return result
        }catch(e){protect(e);throw e}
      })
    }
  }
  out.headers['x-xlx-node']=id
  res.writeHead(out.status,out.headers)
  if(out.stream){
    if(res.destroyed){out.stream.destroy();return}
    return pipeline(out.stream,res)
  }
  res.end(out.body)
}
const servers=[]
for(let i=0;i<6;i++){
  const s=http.createServer((req,res)=>handle(i,req,res).catch(()=>{
    if(!res.headersSent)reply(res,503,{error:'集群切换或未确认，请稍后核实原订单，勿重复支付'})
    else res.destroy()
  }))
  s.listen(8100+i,hostMode&&i===5?'127.0.0.1':'0.0.0.0')
  await once(s,'listening')
  servers.push(s)
}
const closeDNS=regional?serveDNS(hostInfo.ip,report):null
if(regional&&process.send)setInterval(guardPulse,500).unref()
const liveBeat=regional?setInterval(pulse,400):null
const timer=setInterval(tick,950)
tick()
async function shutdown(){
  if(closing)return
  closing=true;clearInterval(timer);clearInterval(liveBeat);closeDNS?.()
  servers.forEach(s=>s.close())
  await queue
  feed?.reset()
  await halt(child)
  const done=once(member,'exit')
  member.kill('SIGTERM')
  await done
  process.exit(0)
}
process.on('SIGTERM',shutdown)
process.on('SIGINT',shutdown)
