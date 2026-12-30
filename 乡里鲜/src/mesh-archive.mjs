// Offline copies live on the three distinct VM disks. Only immutable
// checkpoint identities and a short audit trail belong in the consensus KV.
import {copyFile,open} from 'node:fs/promises'
import {DatabaseSync} from 'node:sqlite'
import {createReadStream,copyFileSync,createWriteStream,existsSync,renameSync,statSync,unlinkSync,openSync,closeSync,fsyncSync} from 'node:fs'
import {pipeline} from 'node:stream/promises'
import {join} from 'node:path'
import {serialize,deserialize} from 'node:v8'
import {Worker} from 'node:worker_threads'
import {verifyDisk,hash} from './mesh-delta.mjs'
import {rpc,members,report} from './mesh-consensus.mjs'
import {insist} from './archive.mjs'
const enc=s=>Buffer.from(s).toString('base64')
const key=enc('shop/archive')
const remove=(name,end)=>({request_delete_range:{key:enc(name),...(end?{range_end:enc(end)}:{})}})
const sync=p=>{const fd=openSync(p,process.platform==='win32'?'r+':'r');try{fsyncSync(fd)}finally{closeSync(fd)}}
const disk=p=>existsSync(p)?statSync(p).size:0
export const quota=2147483648
export function pickProof(nodes,floor,seq){
  const ready=nodes.filter(n=>n.up&&n.serving&&n.cold?.proof)
  for(const n of ready){
    const p=n.cold.proof
    if(p.floor!==floor||p.seq<=floor||p.seq>seq||n.seq<p.seq)continue
    const sites=[...new Set(ready.filter(m=>{
      const q=m.cold.proof
      return members.includes(m.id)&&m.seq>=p.seq&&p.seq===q.seq&&floor===q.floor&&
        p.digest===q.digest&&p.chain===q.chain&&p.bytes===q.bytes
    }).map(m=>m.id))].sort()
    if(sites.length>=2)return {...p,sites}
  }
}
export function purgeOps(e){
  insist(Number.isSafeInteger(e.seq)&&/^[a-f0-9-]{36}$/.test(e.id),'归档编号异常')
  const ops=[remove('delta/v1/commit/'+e.seq)]
  for(const p of e.parts){
    insist(p.shard==='meta'||Number.isInteger(p.shard)&&p.shard>=0&&p.shard<16,'分片越界')
    const prefix='delta/v1/shard/'+p.shard+'/'+e.id
    ops.push(remove(prefix+'/',prefix+'0'))
  }
  return ops
}
export async function sweepStaged(h,now=Date.now()){
  const list=await rpc('kv/range',{key:enc('delta/pending/'),range_end:enc('delta/pending0'),limit:'40',sort_order:'ASCEND',sort_target:'MOD'})
  for(const item of list.kvs||[]){
    const p=JSON.parse(Buffer.from(item.value,'base64'))
    // The old compare-head can no longer commit, and a committed packet
    // atomically removed its staging marker. Never delete commit keys here.
    if(now-p.at<300000||BigInt(h.rev)<=BigInt(p.rev))continue
    insist(enc('delta/pending/'+p.entry.id)===item.key,'暂存键不匹配')
    await rpc('kv/txn',{compare:[{target:'MOD',result:'EQUAL',key:item.key,mod_revision:item.mod_revision}],
      success:[...purgeOps(p.entry).slice(1),{request_delete_range:{key:item.key}}]})
  }
}
async function state(){
  const kv=(await rpc('kv/range',{key})).kvs?.[0]
  return kv?{rev:kv.mod_revision,...JSON.parse(Buffer.from(kv.value,'base64'))}:{floor:0,cleaned:0,bytes:0,history:[],count:0}
}
async function advance(old,next,ops=[]){
  const {rev,...data}=next
  const compare=old.rev?{key,target:'MOD',result:'EQUAL',mod_revision:old.rev}:{key,target:'VERSION',result:'EQUAL',version:'0'}
  const r=await rpc('kv/txn',{compare:[compare],success:[...ops,{request_put:{key,value:enc(JSON.stringify(data))}}]},10000)
  return !!r.succeeded
}
function identity(path){
  const f=statSync(path,{bigint:true})
  return [f.dev,f.ino,f.size,f.ctimeNs,f.mtimeNs].join('/')
}
function validate(path,digest,replay){
  if(!replay&&disk(path)<16777216)return verifyDisk(path,digest)
  return new Promise((resolve,reject)=>{
    const w=new Worker(new URL('./checkpoint-worker.mjs',import.meta.url),{workerData:{path,digest,replay}})
    w.once('message',resolve);w.once('error',reject)
    w.once('exit',()=>reject(Error('校验线程中断')))
  })
}
export class ColdStore{
  constructor(dir,id,token,read,unpack){
    this.dir=dir;this.id=id;this.token=token;this.read=read;this.unpack=unpack
    this.path=join(dir,'log-store.sqlite')
    this.db=new DatabaseSync(this.path)
    this.db.exec(`PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE;
    CREATE TABLE IF NOT EXISTS logs(seq INTEGER PRIMARY KEY,digest TEXT,packed BLOB);
    CREATE TABLE IF NOT EXISTS copies(seq INTEGER PRIMARY KEY,digest TEXT,size INTEGER);`)
    this.put=this.db.prepare('INSERT OR REPLACE INTO logs VALUES(?,?,?)')
    this.get=this.db.prepare('SELECT digest,packed FROM logs WHERE seq=?')
    this.error='';this.rebuilt=0;this.floor=0
  }
  file(n){
    insist(Number.isSafeInteger(n)&&n>0,'恢复版本越界')
    return join(this.dir,'checkpoint-'+n+'.sqlite')
  }
  sizes(){
    const copies=this.db.prepare('SELECT sum(size) size,max(seq) seq FROM copies').get()
    return {proof:this.proof,error:this.error,restored:this.rebuilt,archives:disk(this.path),
      snapshots:copies.size||0,latest:copies.seq||0,quota}
  }
  async prime(file,seq,digest){
    // Only called on the serialized startup path, before the worker is ready.
    // No live writer may change the baseline until this copy completes.
    if(!seq||this.saving||this.seed||disk(file)<268435456||this.db.prepare('SELECT 1 FROM copies LIMIT 1').get())return
    const path=join(this.dir,'checkpoint-initial.tmp')
    try{
      await copyFile(file,path)
      this.seed={path,seq,digest}
    }catch(e){this.error='预备快照失败 '+e.message.slice(0,75)}
  }
  snapshot(file,seq,digest){
    if(this.saving)return this.saving
    const dest=this.file(seq),tmp=dest+'.next'
    // Writers await only the immutable copy. The heartbeat and observation
    // handlers keep serving while the filesystem, validation and sync run.
    const large=disk(file)>=16777216
    const finish=()=>{
      renameSync(tmp,dest)
      if(process.platform!=='win32')sync(this.dir)
      // One validation per immutable local file. Restart, replacement or
      // any modification requires a fresh verification before attesting.
      this.verified={seq,digest,file:identity(dest)}
      this.db.prepare('INSERT OR REPLACE INTO copies VALUES(?,?,?)').run(seq,digest,disk(dest))
    }
    if(!large){
      copyFileSync(file,tmp)
      verifyDisk(tmp,digest);sync(tmp)
      return finish()
    }
    // Replay from an immutable baseline off the foreground request path.
    // The accepted hot log remains authoritative until a majority verifies.
    const prev=this.db.prepare('SELECT seq,digest FROM copies WHERE seq<? ORDER BY seq DESC LIMIT 1').get(seq)
    const base=this.seed||(prev&&{...prev,path:this.file(prev.seq)})
    if(!this.rebuild&&base&&base.seq<seq&&existsSync(base.path)){
      const initial=base===this.seed
      const stage=initial?Promise.resolve().then(()=>renameSync(base.path,tmp)):copyFile(base.path,tmp)
      if(initial)this.seed=null
      this.saving=stage.then(()=>validate(tmp,digest,{base,seq,log:this.path})).then(finish).catch(e=>{
        this.proof=null;this.rebuild=true;this.error=('快照重放失败 '+e.message).slice(0,100);throw e
      }).finally(()=>{this.saving=null})
      return this.saving
    }
    this.rebuild=false
    const copy=copyFile(file,tmp)
    const release=()=>{this.copying=null}
    this.copying=copy.then(release,release)
    this.saving=copy.then(async()=>{
      const fd=await open(tmp,process.platform==='win32'?'r+':'r')
      try{await fd.sync()}finally{await fd.close()}
      await validate(tmp,digest)
    }).then(finish).catch(e=>{this.error=String(e.message).slice(0,100);this.proof=null;throw e}).finally(()=>{this.saving=null})
    return this.saving
  }
  store(packet){
    const {entry,blocks}=packet
    const data=serialize({entry,blocks})
    this.put.run(entry.seq,hash(data),data)
  }
  record(file,packet){
    try{
      this.store(packet)
      const e=packet.entry
      if(e.cut)this.snapshot(file,e.seq,e.digest)?.catch(()=>{})
    }catch(e){this.error=String(e.message).slice(0,100);this.proof=null}
  }
  entry(seq){
    const r=this.get.get(seq)
    insist(r&&hash(r.packed)===r.digest,'冷日志缺失或损坏')
    const {entry,blocks}=deserialize(r.packed)
    insist(entry.seq===seq,'冷日志序号错误')
    this.unpack(entry,new Map(blocks))
    return entry
  }
  async prove(h,a,cut){
    const from=a.floor||h.feed.start-1
    let digest=a.history[0]?.digest||h.feed.base,bytes=0,chain=digest
    for(let n=from+1;n<=cut.seq;n++){
      let e
      try{e=this.entry(n)}catch{
        const packet=await this.read(n)
        this.store(packet)
        e=this.entry(n)
      }
      insist(e.prev===digest,'冷日志前置版本不符')
      digest=e.digest;bytes+=e.bytes
      chain=hash(chain+'|'+e.seq+'|'+e.id+'|'+e.digest)
    }
    insist(digest===cut.digest,'归档与恢复基线不符')
    const last=this.verified,path=this.file(cut.seq)
    if(last?.seq!==cut.seq||last.digest!==cut.digest||last.file!==identity(path))await validate(path,cut.digest)
    this.proof={floor:a.floor,seq:cut.seq,from:from+1,chain,bytes,digest}
  }
  expire(a){
    // Only discard old cold data when two subsequent recoverable generations exist.
    if(a.history.length<3)return
    const keep=a.history[1].seq
    this.db.prepare('DELETE FROM logs WHERE seq<=?').run(a.history[2].seq)
    for(const {seq} of this.db.prepare('SELECT seq FROM copies WHERE seq<?').all(keep)){
      const f=this.file(seq)
      if(existsSync(f))unlinkSync(f)
      this.db.prepare('DELETE FROM copies WHERE seq=?').run(seq)
    }
  }
  async trim(a,feed){
    // Never move clean progress independently of deleting the exact immutable keys.
    let cleaned=Math.max(a.cleaned,feed.start-1),bytes=a.bytes,ops=[]
    for(let n=cleaned+1;n<=a.floor;n++){
      let e
      try{e=this.entry(n)}catch{e=(await this.read(n)).entry}
      const group=purgeOps(e)
      if(ops.length+group.length>88)break
      ops.push(...group)
      bytes+=e.bytes;cleaned=n
    }
    insist(cleaned>a.cleaned,'清理游标异常')
    if(cleaned===a.floor&&a.count===1)ops.push(remove('snapshot/current'))
    return advance(a,{...a,cleaned,bytes,cleanAt:Date.now()},ops)
  }
  async cycle(feed,h,leader){
    if(this.saving||this.busy||!h?.feed?.rowStore||feed.seq!==h.seq||!feed.replica)return
    this.busy=true
    try{
      let a=await state()
      if(!feed.replica||feed.seq<h.seq||a.floor>feed.seq)return
      if(this.floor!==a.floor){
        this.proof=null
        this.expire(a)
        this.floor=a.floor
      }
      if(leader&&(!this.swept||Date.now()-this.swept>60000)){
        await sweepStaged(h)
        this.swept=Date.now()
      }
      if(leader&&a.cleaned<a.floor){
        for(let i=0;i<12&&a.cleaned<a.floor;i++){
          if(!await this.trim(a,h.feed))return
          a=await state()
        }
      }
      if(leader&&a.rev&&a.bytes-(this.compacted||0)>=16777216){
        // Physical MVCC compaction reuses freed pages without blocking the
        // cluster on simultaneous member defragmentation.
        this.compacted=a.bytes
        await rpc('kv/compaction',{revision:a.rev,physical:true},30000)
      }
      if(a.cleaned!==a.floor)return
      let cut=this.db.prepare('SELECT * FROM copies WHERE seq>? ORDER BY seq DESC LIMIT 1').get(a.floor)
      if(!cut&&feed.seq===h.seq&&h.seq>a.floor&&(h.at<Date.now()-300000||h.seq===h.feed.cut||h.feed.bytes-a.bytes>=8388608)){
        await this.snapshot(feed.file,h.seq,h.hash)
        cut=this.db.prepare('SELECT * FROM copies WHERE seq=?').get(h.seq)
      }
      if(cut&&cut.seq<=h.seq&&(!this.proof||this.proof.seq!==cut.seq))await this.prove(h,a,cut)
      if(leader&&h.seq>a.floor&&cut){
        const s=await report()
        const verified=pickProof(s.nodes,a.floor,s.seq)
        if(verified){
          const event={...verified,at:Date.now()}
          await advance(a,{...a,floor:event.seq,count:a.count+1,history:[event,...a.history].slice(0,24)})
        }
      }
      this.error=''
    }catch(e){this.error=String(e.message).slice(0,100);this.proof=null}
    finally{this.busy=false}
  }
  serve(req,res){
    if(req.method!=='GET'||req.headers['x-xlx-archive']!==this.token)return false
    const match=/^\/_checkpoint\/([1-9]\d{0,14})$/.exec(req.url)
    if(!match)return false
    const seq=Number(match[1]),p=this.file(seq)
    if(!this.db.prepare('SELECT 1 FROM copies WHERE seq=?').get(seq)||!existsSync(p))return false
    res.writeHead(200,{'content-type':'application/octet-stream','content-length':disk(p),'cache-control':'no-store'})
    pipeline(createReadStream(p),res).catch(()=>res.destroy())
    return true
  }
  async recover(feed,h){
    const a=await state()
    const cp=a.history[0]
    if(!cp||cp.seq<=feed.seq||cp.seq>h.seq)return false
    if(this.copying)await this.copying
    if(feed.replica?.work)throw Error('离线版本已归档，正在切换至已核验的恢复基线')
    feed.reset()
    const tmp=feed.file+'.restore'
    for(const site of [this.id,...members.filter(k=>k!==this.id)]){
      try{
        if(site===this.id){
          if(!existsSync(this.file(cp.seq)))continue
          copyFileSync(this.file(cp.seq),tmp)
        }else{
          const r=await fetch('http://xlx'+site+':8104/_checkpoint/'+cp.seq,{
            headers:{'x-xlx-archive':this.token},redirect:'error',signal:AbortSignal.timeout(60000)})
          if(!r.ok){await r.body.cancel();continue}
          await pipeline(r.body,createWriteStream(tmp,{mode:0o600}))
        }
        sync(tmp)
        await validate(tmp,cp.digest)
        renameSync(tmp,feed.file)
        feed.adopt(cp.seq)
        this.rebuilt=cp.seq
        return true
      }catch(e){this.error='恢复校验未通过，正在核查其他机房'}
    }
    throw Error('缺少可信的恢复基线，保持停写')
  }
}
