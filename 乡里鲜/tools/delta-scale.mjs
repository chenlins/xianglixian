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
  const {gzipSync}=await import('node:zlib')
  const {strict:assert}=await import('node:assert')
  const {setTimeout:pause}=await import('node:timers/promises')
  const {migrateRows,rowDDL,hydrate,storeRows,bookStats}=await import('./src/book-rows.mjs')
  const {captureChanges}=await import('./src/mesh-delta.mjs')
  const {Feed}=await import('./src/mesh-feed.mjs')
  const {head,publish}=await import('./src/mesh-consensus.mjs')
  const etcd=spawn('/usr/local/bin/etcd',['--data-dir=/tmp/scale.etcd','--max-request-bytes=16777216','--log-level=error'],{stdio:'inherit'})
  try{
    let ready=false
    for(let i=0;i<120&&!ready;i++){
      try{assert.equal(await head(),null);ready=true}catch{await pause(100)}
    }
    assert.ok(ready)
    let h=await publish(null,{seq:0,epoch:1,term:'1',id:'a'})
    const path='/tmp/work.sqlite',db=new DatabaseSync(path)
    db.exec('CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER NOT NULL,body TEXT NOT NULL);CREATE TABLE history(id TEXT,rev INTEGER,body TEXT,PRIMARY KEY(id,rev))')
    db.exec(rowDDL)
    const dirty=captureChanges(db)
    const sender=new Feed('/tmp/source.sqlite',path,'a'),receiver=new Feed('/tmp/remote.sqlite','/tmp/unused','b')
    sender.connect()
    const orders=Array.from({length:30000},(_,id)=>({id:id+1,store:id%10+1,status:'unpaid',amount:1680,
      detail:randomBytes(300).toString('base64'),lines:[{kind:'egg',qty:10}]}))
    const body=JSON.stringify({orders})
    const old=gzipSync(body,{level:3}).length
    assert.ok(old>6*1024*1024)
    db.prepare('INSERT INTO books VALUES(?,?,?)').run('demo',1,body)
    assert.ok(Buffer.byteLength(body)>12*1024*1024)
    migrateRows(db)
    const commit=async action=>{
      const started=performance.now()
      h=await sender.commit(h,action,action,dirty)
      const ms=Math.round(performance.now()-started)
      const sent=h.feed.recent
      const start=performance.now()
      await receiver.pull(h)
      const applied=Math.round(performance.now()-start)
      assert.equal(receiver.replica.digest,sender.replica.digest)
      assert.equal(receiver.replica.book.get('demo').body,db.prepare('SELECT body FROM books').get().body)
      return {action,orders:h.orders,seq:h.seq,bytes:sent,blocks:h.feed.blocks,shards:h.feed.changed,commitMs:ms,applyMs:applied}
    }
    const first=await commit('基线导入')
    assert.ok(first.bytes>6*1024*1024&&first.blocks>16)
    const changed=JSON.parse(body)
    changed.orders[11001].status='paid'
    const before=db.prepare('SELECT body FROM books').get().body
    db.exec('BEGIN IMMEDIATE; INSERT INTO history SELECT * FROM books')
    const meta=storeRows(db,'demo',2,changed)
    db.prepare('UPDATE books SET body=?,rev=2').run(meta)
    db.exec('COMMIT')
    const one=await commit('更新一个订单')
    assert.ok(one.bytes<4096)
    const other=receiver.replica.db
    assert.equal(other.prepare('SELECT body FROM history').get().body,before)
    assert.equal(JSON.stringify(hydrate(other,'demo',1,before,true)),body)
    assert.equal(JSON.stringify(hydrate(other,'demo',2,meta)),JSON.stringify(changed))
    assert.equal(hydrate(other,'demo',2,meta).orders[11001].status,'paid')
    await receiver.pull(h)
    assert.equal(receiver.meter.applied,2)
    console.log(JSON.stringify({oldGzip:old,first,one,logicalBytes:Buffer.byteLength(body),storage:bookStats(other),consistent:true}))
    receiver.reset();sender.reset();db.close()
  }finally{etcd.kill('SIGTERM')}
}
