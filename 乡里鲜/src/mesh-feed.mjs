import {gzipSync,gunzipSync} from 'node:zlib'
import {randomUUID} from 'node:crypto'
import {countOrders,rowEnabled} from './book-rows.mjs'
import {DatabaseSync} from 'node:sqlite'
import {existsSync,readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs'
import {hash,Replica,count,empty,schema} from './mesh-delta.mjs'
import {rpc,publish,compareHead} from './mesh-consensus.mjs'
import {VersionConflict,committed,refreshWorker} from './mesh-write.mjs'
import {insist} from './archive.mjs'
const code=x=>Buffer.from(x).toString('base64')
const put=(key,value)=>({request_put:{key:code(key),value:code(value)}})
const read=key=>({request_range:{key:code(key)}})
const key=s=>'delta/v1/commit/'+s
const path=(id,part,i)=>'delta/v1/shard/'+part+'/'+id+'/'+i
const limit=384*1024
// A short-lived FIFO admission ticket bounds contention for popular stock.
// A ticket grants no write authority. The final head CAS is mandatory even
// if the ticket expires. Failed sites cannot hold the queue indefinitely.
export async function admission(onWait){
  // Elections can outlast the 2.4 s read timeout. Wait for the original
  // grant once. Never replay a grant, write, order or payment on timeout.
  const lease=await rpc('lease/grant',{TTL:'14'},5200)
  insist(lease.ID,'未获得调度凭据')
  let revoked
  const release=()=>revoked??=rpc('lease/revoke',{ID:lease.ID},800).then(()=>true,()=>false)
  const self=code('delta/turn/'+randomUUID())
  try{
    await rpc('kv/put',{key:self,value:code('1'),lease:lease.ID})
    const until=performance.now()+12800
    let last=0
    while(performance.now()<until){
      const list=await rpc('kv/range',{key:code('delta/turn/'),range_end:code('delta/turn0'),sort_order:'ASCEND',sort_target:'MOD'})
      insist(list.kvs?.some(x=>x.key===self),'调度凭据已过期')
      if(list.kvs[0].key===self)return release
      if(onWait&&performance.now()-last>=150){
        last=performance.now()
        await onWait(release)
        if(revoked)return null
      }
      await new Promise(done=>setTimeout(done,45))
    }
    throw Error('排队超时，请核对原单')
  }catch(e){await release();throw e}
}
// Yield the global FIFO when a local replay enters a physical checkpoint.
// At most one re-entry, before the worker has seen any order. An uncertain
// lease outcome or a failed read is never a reason to re-submit a request.
export async function orderTurn(cold,sync,ready){
  for(let pass=0;pass<2;pass++){
    if(cold.copying)await cold.copying
    if(!ready())throw Error('本机正在追平')
    let yielded=false,revoked=false
    const refresh=async release=>{
      if(!ready())throw Error('本机正在追平')
      const yieldTurn=async()=>{
        if(yielded)return
        yielded=true
        revoked=await release()
      }
      const base=await sync(yieldTurn)
      // The last applied packet can itself have started the copy.
      if(cold.copying)await yieldTurn()
      if(yielded&&!revoked)throw Error('排队凭据释放未确认，请核对原单')
      return base
    }
    const release=await admission(refresh)
    if(!release)continue
    try{
      const base=await refresh(release)
      if(!yielded)return {base,release}
    }catch(e){await release();throw e}
  }
  throw Error('连续快照复制，未执行下单，请核对原单')
}
const value=v=>v?.response_range?.kvs?.[0]?.value
export function segment(delta,seq,prev,digest,ddl){
  const meta=gzipSync(Buffer.from(JSON.stringify({rows:delta.rows,ddl})))
  const blocks=[],parts=[]
  const id=randomUUID()
  let bytes=0
  for(const p of [...delta.parts,{shard:'meta',bytes:meta,items:0}]){
    const n=Math.ceil(p.bytes.length/limit)
    parts.push({shard:p.shard,n,len:p.bytes.length,hash:hash(p.bytes),items:p.items})
    for(let i=0;i<n;i++)blocks.push([path(id,p.shard,i),p.bytes.subarray(i*limit,(i+1)*limit)])
    bytes+=p.bytes.length
  }
  return {entry:{id,seq,prev,digest,bytes,parts},blocks}
}
export function unpack(entry,blocks){
  const parts=[]
  let data
  for(const p of entry.parts){
    const bytes=Buffer.concat(Array.from({length:p.n},(_,i)=>{
      const b=blocks.get(path(entry.id,p.shard,i))
      insist(b,'缺少增量块');return b
    }))
    insist(bytes.length===p.len&&hash(bytes)===p.hash,'分片校验失败')
    if(p.shard==='meta')data=JSON.parse(gunzipSync(bytes,{maxOutputLength:256*1024*1024}))
    else parts.push({shard:p.shard,bytes})
  }
  insist(data&&Array.isArray(data.rows),'提交清单不完整')
  return {...data,parts}
}
async function batch(keys){
  const result=[]
  for(let n=0;n<keys.length;n+=8){
    const r=await rpc('kv/txn',{success:keys.slice(n,n+8).map(read)},12000)
    insist(r.succeeded&&r.responses?.length===Math.min(8,keys.length-n),'读取增量失败')
    for(const x of r.responses){
      const v=value(x)
      insist(v,'增量尚未就绪')
      result.push(Buffer.from(v,'base64'))
    }
  }
  return result
}
export async function readSegment(seq){
  const [header]=await batch([key(seq)])
  const entry=JSON.parse(header)
  insist(entry.seq===seq,'增量序号不一致')
  const names=entry.parts.flatMap(x=>Array.from({length:x.n},(_,i)=>path(entry.id,x.shard,i)))
  const data=await batch(names)
  const blocks=names.map((k,i)=>[k,data[i]])
  return {entry,blocks,...unpack(entry,new Map(blocks))}
}
// Large transactions stage immutable, uniquely named blocks first. Only a
// single majority CAS can publish their manifest, version and complete head.
export async function publishSegment(base,next,{entry,blocks}){
  const extra=[put(key(entry.seq),JSON.stringify(entry))]
  const staged=entry.bytes>3*1024*1024||blocks.length>96
  const marker='delta/pending/'+entry.id
  if(!staged)for(const b of blocks)extra.push(put(...b))
  else extra.push({request_delete_range:{key:code(marker)}})
  try{
    if(staged)for(let i=0;i<blocks.length;i+=8){
      const success=blocks.slice(i,i+8).map(b=>put(...b))
      if(!i)success.push(put(marker,JSON.stringify({at:Date.now(),rev:base.rev,entry})))
      const r=await rpc('kv/txn',{compare:[compareHead(base)],success},20000)
      insist(r.header?.revision,'暂存结果未确认')
      if(!r.succeeded)throw new VersionConflict()
    }
    return await publish(base,next,null,extra)
  }catch(e){
    if(staged&&e instanceof VersionConflict){
      // Reclaim only when this attempt lost an explicit head comparison.
      // A failed cleanup leaves the durable marker for the periodic sweep.
      try{
        for(let i=0;i<blocks.length;i+=48)await rpc('kv/txn',{success:blocks.slice(i,i+48).map(([k])=>({request_delete_range:{key:code(k)}}))})
        await rpc('kv/deleterange',{key:code(marker)})
      }catch{}
    }
    throw e
  }
}
function manifest(base,packet,now,id){
  const {entry}=packet
  const f=base.feed
  const shards=(f?.shards||Array.from({length:count},()=>({bytes:0,items:0}))).map(x=>({...x}))
  for(const part of entry.parts)if(part.shard!=='meta'){
    const s=shards[part.shard]
    s.bytes+=part.len;s.items+=part.items
  }
  return {start:f?.start||entry.seq,base:f?.base||entry.prev,shards,bytes:(f?.bytes||0)+entry.bytes,
    recent:entry.bytes,changed:entry.parts.length-1,blocks:packet.blocks.length,rows:packet.entry.parts.reduce((v,x)=>v+x.items,0),
    digest:entry.digest,last:id,at:now}
}
export class Meter{
  constructor(){
    this.events=[];this.sent=0;this.received=0;this.applied=0;this.delay=0;this.pending=0;this.peak=0
    this.since=Date.now();this.batches=0;this.joined=0
  }
  request(start,write,failed){
    this.events.push({at:Date.now(),ms:Math.round(performance.now()-start),write,failed})
    this.trim()
  }
  trim(){const from=Date.now()-60000;while(this.events.length&&this.events[0].at<from)this.events.shift()}
  summary(pending){
    this.trim()
    const span=Math.max(1,Math.min(60,(Date.now()-this.since)/1000))
    const rate=k=>Math.round(k/span*100)/100
    const stats=items=>{
      const sorted=items.map(x=>x.ms).sort((a,b)=>a-b)
      return {n:items.length,rps:rate(items.length),p95:sorted[Math.ceil(.95*items.length)-1]||0}
    }
    return {read:stats(this.events.filter(x=>!x.write&&!x.failed)),write:stats(this.events.filter(x=>x.write&&!x.failed)),
      failures:this.events.filter(x=>x.failed).length,sent:this.sent,received:this.received,delay:this.delay,applied:this.applied,
      pending,peak:this.peak,batches:this.batches,joined:this.joined}
  }
}
export class Feed{
  constructor(local,work,id){
    this.file=local;this.work=work;this.id=id;this.cursor=local+'.cursor'
    this.seq=0;this.meter=new Meter()
  }
  save(seq){
    this.seq=seq
    const tmp=this.cursor+'.next'
    writeFileSync(tmp,JSON.stringify({seq,digest:this.replica.digest}),{mode:0o600,flush:true})
    renameSync(tmp,this.cursor)
  }
  load(h){
    if(this.replica)return
    if(existsSync(this.file)&&existsSync(this.cursor)){
      try{
        const c=JSON.parse(readFileSync(this.cursor))
        if(c.seq>=h.feed.start-1&&c.seq<=h.seq){
          const cached=new Replica(this.file)
          if(cached.digest===c.digest&&(c.seq!==h.seq||c.digest===h.hash)){this.replica=cached;this.seq=c.seq;return}
          cached.close()
        }
      }catch{}
    }
    this.seq=h.feed.start-1
  }
  // On upgrade, the last 6.7 replica is the base. It is never rewritten to
  // the network; a blank replacement node can still read the old seed once.
  adopt(seq){
    this.replica=new Replica(this.file)
    this.save(seq)
  }
  create(ddl){
    const tmp=this.file+'.init'
    if(existsSync(tmp))unlinkSync(tmp)
    empty(tmp,ddl)
    renameSync(tmp,this.file)
    this.replica=new Replica(this.file)
  }
  connect(){
    if(!this.replica){
      const db=new DatabaseSync(this.work,{readOnly:true})
      try{this.create(schema(db))}finally{db.close()}
    }
    this.replica.connect(this.work)
  }
  async waitForCopy(onCopy){
    const copy=this.cold.copying
    if(onCopy)await onCopy()
    await copy
  }
  async pull(h,seed,onCopy){
    if(!h?.feed)return
    // Both files are immutable while we observe this exact local revision.
    // A background copy must fence writers, not verified same-revision reads.
    // Do not skip the digest check, even for a matching sequence number.
    if(this.replica&&this.seq===h.seq){
      insist(this.replica.digest===h.feed.digest&&h.hash===h.feed.digest,'同步结果与多数派不符')
      return
    }
    if(this.cold?.copying)await this.waitForCopy(onCopy)
    this.load(h)
    if(!this.replica&&this.cold)await this.cold.recover(this,h)
    if(!this.replica&&this.seq){
      await seed()
      this.adopt(this.seq)
    }
    insist(this.seq<=h.seq,'拒绝回退本地副本')
    for(let n=this.seq+1;n<=h.seq;n++){
      let packet
      try{packet=await readSegment(n)}catch(e){
        if(!this.cold||!await this.cold.recover(this,h))throw e
        n=this.seq
        continue
      }
      const {entry,ddl,rows,parts}=packet
      if(!this.replica&&n===1&&ddl)this.create(ddl)
      const r=this.replica
      insist(r?.digest===entry.prev,'缺失前置版本，拒绝增量应用')
      const edits=r.decode(rows,parts),stage=r.stage(edits)
      insist(stage.digest===entry.digest,'增量应用后的摘要不一致')
      if(this.cold?.copying)await this.waitForCopy(onCopy)
      r.apply(edits,stage,true)
      this.save(n)
      this.cold?.record(this.file,packet)
      this.meter.received+=entry.bytes
      this.meter.applied++
    }
    insist(this.replica.digest===h.feed.digest&&h.hash===h.feed.digest,'同步结果与多数派不符')
  }
  async commit(base,reason,action,dirty){
    const r=this.replica
    if(base.seq)insist(base.seq===this.seq&&(!base.feed||base.hash===r.digest),'本地版本已变化')
    if(!r.dirty())return null
    const edits=await r.captureAsync(await dirty())
    if(!edits.length)return null
    const stage=r.stage(edits)
    const seq=base.seq+1,at=Date.now()
    const packet=segment(r.encode(edits),seq,r.digest,stage.digest,seq===1?r.ddl:undefined)
    const orders=r.work.prepare('SELECT sum('+countOrders+') n FROM books').get().n
    const next={...base,seq,at,orders,reason,hash:stage.digest,feed:manifest(base,packet,at,this.id),bytes:packet.entry.bytes}
    if(action)next.writes=committed(base,this.id,action,seq,at)
    next.feed.rowStore=rowEnabled(r.work)
    next.feed.cut=base.feed?.cut||0
    next.feed.cutBytes=base.feed?.cutBytes||0
    // Keep the first proof at 24. Large stores need much less frequent
    // full disk copies for small deltas. The byte ceiling remains unchanged.
    const interval=orders>=250000&&next.feed.cut?192:24
    if(this.cold&&(seq-next.feed.cut>=interval||next.feed.bytes-next.feed.cutBytes>=8*1024*1024)){
      packet.entry.cut=true
      next.feed.cut=seq
      next.feed.cutBytes=next.feed.bytes
    }
    let confirmed
    try{confirmed=await publishSegment(base,next,packet)}
    catch(e){
      if(e instanceof VersionConflict){
        if(edits.some(x=>x.t==='staff_audit')){
          // The candidate may include append-only audit rows. Never issue a
          // DELETE against the immutable log, even in a private scratch file.
          // This recovery only reads the local confirmed disk, no RPC.
          await refreshWorker(this.file,this.work)
          r.seen=r.version.get().data_version
        }else r.rollback(edits)
      }
      throw e
    }
    if(this.cold?.copying)await this.cold.copying
    r.apply(edits,stage,false)
    this.save(seq)
    this.cold?.record(this.file,packet)
    this.meter.sent+=packet.entry.bytes
    return confirmed
  }
  reset(){
    this.replica?.close();this.replica=null;this.seq=0
  }
}
