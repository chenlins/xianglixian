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
  const {randomBytes,randomUUID}=await import('node:crypto')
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
    const third=new Feed('/tmp/site-c.sqlite','/tmp/unused-c','c')
    sender.connect()
    const {demo,total,dateStr,stats,change,cloneTrade}=await import('./src/public/domain.js')
    const {exportFunds,readFunds}=await import('./src/public/funds.js')
    const {tradeWindow,commitWindow}=await import('./src/trade-window.mjs')
    const {portal}=await import('./src/portal.mjs')
    const {quickQueries}=await import('./src/quick-query.mjs')
    const b=demo(),template=b.orders.find(o=>o.status==='done'&&!o.returned)
    while(b.orders.length<30000)b.orders.push({...template,id:++b.seq,note:randomBytes(240).toString('base64')})
    b.funds=exportFunds(b,total)
    const body=JSON.stringify(b)
    const old=gzipSync(body,{level:3}).length
    assert.ok(old>6*1024*1024&&Buffer.byteLength(body)>12*1024*1024)
    db.prepare('INSERT INTO books VALUES(?,?,?)').run('demo',1,body)
    migrateRows(db)
    const commit=async action=>{
      const started=performance.now()
      h=await sender.commit(h,action,action,dirty)
      const sent=h.feed.recent
      await Promise.all([receiver.pull(h),third.pull(h)])
      for(const other of [receiver,third]){
        assert.equal(other.replica.digest,sender.replica.digest)
        assert.equal(other.replica.book.get('demo').body,db.prepare('SELECT body FROM books').get().body)
      }
      return {action,seq:h.seq,bytes:sent,ms:Math.round(performance.now()-started)}
    }
    const first=await commit('导入历史订单')
    const q=quickQueries(db,path)
    function elapsed(start){return Math.round((performance.now()-start)*100)/100}
    const firstRead=performance.now(),meta=db.prepare('SELECT body FROM books').get().body
    const all=hydrate(db,'demo',1,meta)
    const fullReadMs=elapsed(firstRead)
    assert.equal(all.orders.length,30000)
    const start=performance.now()
    const list=await q.query('demo',new URLSearchParams())
    const pageMs=elapsed(start)
    const cached=performance.now()
    for(let i=0;i<100;i++)assert.ok((await q.query('demo',new URLSearchParams())).cached)
    const cached100Ms=elapsed(cached)
    assert.equal(list.rows.length,20)
    const r=performance.now()
    const {summary}=await q.query('demo',new URLSearchParams('kind=summary&rev=1'))
    const statsMs=elapsed(r)
    assert.equal(summary.profit,stats(b.orders).profit)
    const a={op:'submit',token:randomUUID(),nonce:randomUUID(),store:1,date:dateStr(),name:'联调测试',
      phone:'18001111122',community:'测试',sum:3360,items:[{kind:'egg',count:2,label:'盒',size:10,price:1680}]}
    const baseline=performance.now()
    const full=hydrate(db,'demo',1,meta)
    portal(full,'customer','demo',a,null,1,false,null)
    db.exec('BEGIN IMMEDIATE')
    storeRows(db,'demo',2,full)
    db.exec('ROLLBACK')
    const fullSubmitMs=elapsed(baseline)
    const steps=[]
    async function trade(cmd,role='admin'){
      const start=performance.now()
      db.exec('BEGIN IMMEDIATE')
      const w=tradeWindow(db,'demo',cmd,role)
      assert.ok(w)
      const next=cloneTrade(w.db)
      if(role==='admin')change(next,cmd,true)
      else {
        const result=portal(next,'customer','demo',cmd,null,w.rev,false,null,w.used)
        if(!result.changed){db.exec('ROLLBACK');return result.data.submitted}
      }
      const body=commitWindow(db,w,next)
      db.exec('INSERT INTO history SELECT * FROM books')
      db.prepare('UPDATE books SET body=?,rev=rev+1').run(body)
      db.exec('COMMIT')
      const localMs=elapsed(start)
      steps.push({localMs,loadedOrders:w.db.orders.length,loadedEvents:w.db.funds.events.length,...await commit(cmd.op)})
      return next.orders[0].id
    }
    const id=await trade(a,'customer')
    assert.equal(await trade(a,'customer'),id)
    await trade({op:'move',ids:[id],to:'paid'})
    await trade({op:'refund',id,amount:360})
    await trade({op:'refund',id,amount:3000})
    const hashes=[]
    for(const site of [sender,receiver,third]){
      const other=site.replica.db
      const {body,rev}=other.prepare('SELECT * FROM books').get()
      assert.equal(rev,5)
      const view=hydrate(other,'demo',rev,body)
      assert.equal(view.orders.length,30001)
      assert.equal(view.orders[0].status,'refund')
      assert.equal(view.orders[0].returned,3360)
      assert.equal(view.funds.events.length,3)
      readFunds(view.funds,view,total)
      assert.equal(other.prepare('PRAGMA quick_check').get().quick_check,'ok')
      hashes.push(site.replica.digest)
    }
    await third.pull(h)
    assert.equal(third.meter.applied,5)
    assert.ok(steps.every(x=>x.loadedOrders<=1&&x.bytes<30000))
    // Three independent writable SQLite copies submit against exactly the
    // same head. Each conflict must roll back before replaying the winner.
    const {copyFileSync}=await import('node:fs')
    const {VersionConflict}=await import('./src/mesh-write.mjs')
    const {balanceRows}=await import('./src/public/stock.js')
    const {supplyValues}=await import('./src/public/materials.js')
    const sites=[{site:sender,work:db,dirty}]
    for(const site of [receiver,third]){
      copyFileSync(site.file,site.work)
      const work=new DatabaseSync(site.work),dirty=captureChanges(work)
      site.connect()
      sites.push({site,work,dirty})
    }
    const races=[],same={...a,nonce:randomUUID(),token:randomUUID()}
    const physical=x=>[balanceRows(x).map(l=>l.qty),supplyValues(x).map(m=>m.qty)]
    for(const item of sites){
      const r=item.site.replica
      if(r.dirty())assert.equal(r.capture(item.dirty()).length,0)
    }
    let oid,openingStock,paid
    for(const op of ['submit','move','refund']){
      const cmd=op==='submit'?same:op==='move'?{op,ids:[oid],to:'paid'}:{op,id:oid,amount:3360}
      for(const {work} of sites){
        work.exec('BEGIN IMMEDIATE')
        const w=tradeWindow(work,'demo',cmd,op==='submit'?'customer':'admin')
        const draft=cloneTrade(w.db)
        if(op==='submit'){
          openingStock=physical(draft)
          const out=portal(draft,'customer','demo',cmd,null,w.rev,false,null,w.used)
          assert.ok(out.changed)
          oid??=out.data.submitted
          assert.equal(oid,out.data.submitted)
        }else change(draft,cmd,true)
        const body=commitWindow(work,w,draft)
        work.exec('INSERT INTO history SELECT * FROM books')
        work.prepare('UPDATE books SET body=?,rev=rev+1').run(body)
        work.exec('COMMIT')
      }
      const settled=await Promise.allSettled(sites.map(({site,dirty})=>site.commit(h,cmd.op,cmd.op,dirty)))
      const wins=settled.filter(r=>r.status==='fulfilled'),conflicts=settled.filter(r=>r.reason instanceof VersionConflict)
      if(wins.length!==1||conflicts.length!==2)throw Error(JSON.stringify(settled.map(x=>x.reason?.stack||x.status)))
      h=wins[0].value
      await Promise.all(sites.map(({site})=>site.pull(h)))
      for(const {site,work} of sites){
        assert.equal(site.replica.digest,h.hash)
        const w=tradeWindow(work,'demo',same,'customer')
        const replay=portal(cloneTrade(w.db),'customer','demo',same,null,w.rev,false,null,w.used)
        assert.ok(!replay.changed)
        assert.equal(replay.data.submitted,oid)
        assert.equal(w.counts.orders,30002)
        assert.equal(w.counts['funds.events'],op==='submit'?3:op==='move'?4:5)
        if(op==='move'){
          paid=physical(w.db)
          assert.notDeepEqual(paid[0],openingStock[0])
          assert.notDeepEqual(paid[1],openingStock[1])
        }
        if(op==='refund')assert.deepEqual(physical(w.db),openingStock)
        if(op!=='submit')assert.throws(()=>change(cloneTrade(w.db),cmd,true))
        assert.equal(work.prepare("SELECT count(*) n FROM xl_records WHERE kind='orders' AND ended IS NULL AND json_extract(payload,'$.web.owner')=?").get(w.db.orders[0].web.owner).n,1)
      }
      races.push({op,seq:h.seq,winner:sites[settled.indexOf(wins[0])].site.id,conflicts:conflicts.length,digest:h.hash})
    }
    for(const {work} of sites.slice(1))work.close()
    console.log(JSON.stringify({races,originalOrders:30000,oldGzip:old,logicalBytes:Buffer.byteLength(body),fullReadMs,pageMs,cached100Ms,statsMs,fullSubmitMs,first,steps,hashes,consistent:true}))
    receiver.reset();third.reset();sender.reset();db.close()
  }finally{etcd.kill('SIGTERM')}
}
