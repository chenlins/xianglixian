// This process owns only the dedicated Linux process group it forks.
// A frozen JS supervisor cannot make its own watchdog tick.
import {randomUUID} from 'node:crypto'
import {fork} from 'node:child_process'
import {readFileSync,writeFileSync,renameSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import {members} from './mesh-consensus.mjs'

export const limits=process.env.XLX_GUARD_DRILL==='1'&&process.env.XLX_COMPARE_TEST==='4'
  ?{drain:3200,stuck:8000,boot:24000,backoff:15000}
  :{drain:16000,stuck:45000,boot:240000,backoff:90000}

// Check the same bound at preflight and at actual enqueue. The remaining
// eight slots are reserved for reconciliation and internal work.
export const queueRoom=pending=>Math.max(0,72-pending)
export const hasQueueSpace=pending=>queueRoom(pending)>0

// One table per accepting worker, shared by all of its gateways. This is
// admission only. It never grants write authority or replaces a ledger CAS.
export function createQueueClaims(pending,now=()=>performance.now()){
  const live=new Map()
  function prune(){
    const t=now()
    for(const [key,x] of live)if(x.until<=t)live.delete(key)
  }
  function room(){
    prune()
    return queueRoom(pending()+live.size)
  }
  function reserve(){
    if(!room())return
    const key=randomUUID()
    live.set(key,{until:now()+3000,reading:false})
    return key
  }
  function begin(key){
    prune()
    const entry=live.get(key)
    if(!entry||entry.reading)return
    entry.reading=true
    entry.until=now()+30000
    // Synchronous release immediately before enqueue, or on an aborted body.
    return ()=>live.delete(key)&&entry.until>now()
  }
  function cancel(key){
    prune()
    const entry=live.get(key)
    // After begin(), only the upload handler or its deadline can free it.
    return !!entry&&!entry.reading&&live.delete(key)
  }
  return {room,reserve,begin,cancel}
}

export function verified(h,seq,digest,total){
  return !!h?.feed?.rowStore&&Number.isSafeInteger(seq)&&seq>0&&seq===h.seq&&
    !!digest&&h.hash===digest&&h.feed.digest===digest&&Number.isSafeInteger(total)&&total===h.orders
}
export function witnesses(id,pair){
  const others=members.filter(k=>k!==id)
  if(others.length!==2||pair.length!==2||!others.every(k=>pair.some(p=>p?.id===k&&p.ready)))return false
  const [a,b]=pair
  return Number.isSafeInteger(a.seq)&&a.seq>0&&Number.isSafeInteger(a.orders)&&a.orders>=0&&
    !!a.hash&&!!a.epoch&&['seq','hash','orders','epoch'].every(k=>a[k]===b[k])
}

// All deadlines use the parent's monotonic clock. A heartbeat is not progress.
// In particular, resetting the worker PID or re-reading the same old cursor
// does not restart the recovery timer.
export function watch(start,policy=limits){
  let last=start,good=start,started=false,reason='等待启动',healthy=false
  return {
    sample(now,msg){
      last=now
      healthy=msg.ready===true
      if(healthy){good=now;started=true}
      reason=msg.reason||'无法完成核账'
    },
    state(now){
      const silent=now-last>policy.drain
      const stalled=now-good>=(started?policy.stuck:policy.boot)
      return {stalled:stalled&&(silent||!healthy),reason:silent?'监督进程无响应':reason,age:now-good}
    }
  }
}
async function proof(site,token){
  try{
    const r=await fetch('http://xlx'+site+':8104/_guard-proof',{
      signal:AbortSignal.timeout(2000),redirect:'error',headers:{'x-xlx-observer':token}})
    if(!r.ok){await r.body?.cancel();return null}
    const x=await r.json()
    return x.id===site?x:null
  }catch{return null}
}
function signalGroup(pid,signal){
  if(!Number.isSafeInteger(pid)||pid<=1)throw Error('缺少独立进程组')
  try{process.kill(-pid,signal);return true}catch(e){if(e.code==='ESRCH')return false;throw e}
}
export async function supervise(id,token){
  const path='/state/guard.json'
  let events=[],stopping=false,child,failures=0,retryAt=0
  try{const data=JSON.parse(readFileSync(path,'utf8'));if(Array.isArray(data))events=data.slice(0,24)}catch{}
  function event(kind,reason,seq){
    const row={at:Date.now(),kind,reason,seq}
    events=[row,...events].slice(0,24)
    console.log(new Date(row.at).toISOString(),id,'站点保护',kind,reason,seq||'')
    try{
      writeFileSync(path+'.next',JSON.stringify(events),{mode:0o600,flush:true})
      renameSync(path+'.next',path)
    }catch{console.error('站点保护记录写入失败')}
    notify()
  }
  function notify(){if(child?.connected)child.send({events:events.slice(0,5)},()=>{})}
  for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>{stopping=true})
  const peers=members.filter(site=>site!==id)
  while(!stopping){
    const monitor=watch(performance.now())
    const unit=child=fork(new URL('./mesh-node.mjs',import.meta.url),[],{
      detached:true,stdio:['ignore','inherit','inherit','ipc'],execArgv:[]})
    let exited=false,wasReady=false,alert=false,stable=0,previous
    unit.on('exit',()=>{exited=true})
    unit.on('error',()=>{if(!unit.pid)exited=true})
    unit.on('message',m=>{
      if(unit!==child||!m?.pulse)return
      const now=performance.now()
      monitor.sample(now,m)
      if(m.ready&&!wasReady){
        event('核账通过','恢复接单',m.seq)
        stable=now;alert=false
      }
      if(m.ready&&now-stable>=limits.backoff)failures=0
      if(!m.ready&&wasReady)event('摘流',m.reason,m.seq)
      wasReady=m.ready
    })
    notify()
    let recycle=false
    while(!stopping&&!exited){
      await wait(550)
      const state=monitor.state(performance.now())
      if(!state.stalled||performance.now()<retryAt){previous=null;continue}
      if(stopping||exited)break
      if(!alert){event('等待双站核验',state.reason);alert=true}
      const pair=await Promise.all(peers.map(site=>proof(site,token)))
      const now=performance.now()
      if(stopping||exited)break
      if(!monitor.state(now).stalled||!witnesses(id,pair)){
        previous=null
        await wait(900)
        continue
      }
      const p=pair[0]
      if(previous&&now-previous.time<5000&&previous.epoch===p.epoch&&p.seq>=previous.seq&&
         (p.seq!==previous.seq||p.hash===previous.hash)){
        event('自动重启',state.reason,p.seq)
        recycle=true;break
      }
      previous={...p,time:now}
    }
    child=null
    if(!recycle&&!stopping)event('异常退出','重建本机服务')
    if(unit.pid){
      // Stop etcd as well so a stuck coordinator relinquishes leadership.
      // Never launch a replacement while the previous group can still write.
      signalGroup(unit.pid,'SIGTERM')
      for(let i=0;i<30&&signalGroup(unit.pid,0);i++)await wait(100)
      if(signalGroup(unit.pid,'SIGKILL')){
        for(let i=0;i<50&&signalGroup(unit.pid,0);i++)await wait(100)
        if(signalGroup(unit.pid,0))throw Error('旧进程组尚未退出，拒绝启动第二份业务')
      }
    }
    if(stopping)break
    const multiplier=2**Math.min(failures++,4)
    retryAt=performance.now()+limits.backoff*multiplier
    for(let i=0;i<(recycle?12:20*multiplier)&&!stopping;i++)await wait(100)
  }
}
