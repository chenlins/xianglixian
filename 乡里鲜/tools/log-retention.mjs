import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
// Supply the exact same module to a throwaway process in the project image.
// A private, empty etcd member has no route to any application cluster.
if(process.env.XLX_SCALE_ISOLATED!=='1'){
  const input=readFileSync(new URL(import.meta.url))
  const r=spawnSync('docker',['run','--rm','--network','none','-i','-e','XLX_SCALE_ISOLATED=1',
    '--entrypoint','node','xlx-region-node:7.4','--input-type=module','-'],{input,stdio:['pipe','inherit','inherit'],windowsHide:true})
  if(r.error)throw r.error
  process.exitCode=r.status??1
}else{
  const {spawn}=await import('node:child_process')
  const {randomBytes}=await import('node:crypto')
  const {DatabaseSync}=await import('node:sqlite')
  const {gzipSync,gunzipSync}=await import('node:zlib')
  const {strict:assert}=await import('node:assert')
  const {setTimeout:pause}=await import('node:timers/promises')
  const {migrateRows,rowDDL,hydrate,storeRows,bookStats}=await import('./src/book-rows.mjs')
  const {ColdStore}=await import('./src/mesh-archive.mjs')
  const {segment,publishSegment,readSegment,unpack}=await import('./src/mesh-feed.mjs')
  const {rpc,head,publish,memberState}=await import('./src/mesh-consensus.mjs')
  const {hash}=await import('./src/mesh-delta.mjs')
  const {mkdirSync}=await import('node:fs')
  const quota=128*1024*1024
  const etcd=spawn('/usr/local/bin/etcd',['--data-dir=/tmp/retention.etcd','--quota-backend-bytes='+quota,'--max-request-bytes=16777216','--log-level=fatal'],{stdio:'inherit'})
  const enc=s=>Buffer.from(s).toString('base64')
  const find=async name=>(await rpc('kv/range',{key:enc(name)})).kvs?.[0]
  try{
    let ok=false
    for(let i=0;i<100&&!ok;i++)try{await memberState();ok=true}catch{await pause(120)}
    assert.ok(ok)
    mkdirSync('/tmp/retention')
    const cold=new ColdStore('/tmp/retention','a','local',readSegment,unpack)
    let h=await publish(null,{seq:0,epoch:1,term:'1',id:'a',hash:'seed'})
    const started=Date.now()
    let total=0,peak=0
    // Transport boundary test only. Distinct, incompressible synthetic blocks
    // in a private etcd member, with an explicit physical MVCC compaction.
    // No business tables or production keys are used.
    for(let n=1;n<=132;n++){
      const src=randomBytes(8*1024*1024)
      const digest=hash(src)
      const packet=segment({rows:[],parts:[{shard:n%16,bytes:gzipSync(src,{level:0}),items:1}]},n,h.hash,digest)
      h=await publishSegment(h,{...h,seq:n,hash:digest},packet)
      const verified=await readSegment(n)
      assert.equal(hash(gunzipSync(verified.parts[0].bytes)),digest)
      cold.store(verified)
      assert.equal(cold.entry(n).digest,digest)
      total+=verified.entry.bytes
      if(n%4)continue
      const status=await memberState()
      peak=Math.max(peak,Number(status.dbSize))
      const kv=await find('shop/archive')
      const a=kv?{...JSON.parse(Buffer.from(kv.value,'base64')),rev:kv.mod_revision}:{cleaned:0,bytes:0}
      a.floor=n;a.count=n/4
      assert.ok(await cold.trim(a,{start:1}))
      const result=await find('shop/archive')
      const after=JSON.parse(Buffer.from(result.value,'base64'))
      assert.equal(after.cleaned,n)
      assert.equal(after.bytes,total)
      assert.ok(!await find('delta/v1/commit/'+n))
      assert.ok(!await find(packet.blocks[0][0]))
      await rpc('kv/compaction',{revision:result.mod_revision,physical:true},30000)
      if(n>=12)cold.expire({history:[{seq:n},{seq:n-4},{seq:n-8}]})
      if(n%32===0)console.log('已核对字节',total)
    }
    const s=await memberState()
    assert.ok(total>1024**3&&peak<quota)
    assert.equal((await head()).seq,132)
    assert.equal((await rpc('kv/range',{key:enc('delta/v1/'),range_end:enc('delta/v10'),count_only:true})).count||'0','0')
    console.log(JSON.stringify({total,quota,peak,dbSize:Number(s.dbSize),inUse:Number(s.dbSizeInUse),rounds:33,hotKeys:0,seconds:Math.round((Date.now()-started)/1000)}))
    cold.db.close()
  }finally{etcd.kill('SIGTERM')}
}
