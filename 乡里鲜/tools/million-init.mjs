// Only mounted during disposable Docker tests. Build one synthetic genesis,
// verify the three local copies and publish the initial head by majority CAS.
// After the init process exits, the normal, unmodified image starts.
import {primary,halt} from './src/ha-lab.mjs'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as delay} from 'node:timers/promises'
import {existsSync,copyFileSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import assert from 'node:assert/strict'
import {Feed} from './src/mesh-feed.mjs'
import {head,publish,startMember,memberState} from './src/mesh-consensus.mjs'
import {dateStr,shift,total} from './src/public/domain.js'
import {exportFunds} from './src/public/funds.js'
import {hydrate,storeRows,migrateRows,rowDDL} from './src/book-rows.mjs'
const id=process.env.XLX_MEMBER,file='/state/replica.sqlite',base='/fixture/seed/shop.sqlite'
assert.ok(['a','b','c'].includes(id)&&process.env.XLX_COMPARE_TEST&&process.env.XLX_MILLION==='isolated'&&!existsSync(file)&&!existsSync('/state/etcd'))
const end=Date.now()+1800000
async function until(fn){
  while(Date.now()<end){if(await fn())return;await delay(500)}
  throw Error('fixture deadline')
}
const signal=(k,v)=>{writeFileSync('/fixture/seed/'+k+'.new',v);renameSync('/fixture/seed/'+k+'.new','/fixture/seed/'+k)}
const all=async k=>until(()=>[...'abc'].every(z=>existsSync('/fixture/seed/'+k+z)))
if(id==='a'){
  assert.ok(!existsSync(base))
  const probe={async call(op,{port,secret}){
    return Promise.all([0,1,2,3].map(async i=>{
      const r=await fetch('http://127.0.0.1:'+(port+i)+'/health',{headers:{'x-xlx-lab':secret}}).catch(()=>null)
      return {ok:!!r?.ok}
    }))
  }}
  const child=await primary('A','/fixture/seed',18086,probe,false,true)
  await halt(child)
  const sql=new DatabaseSync(base)
  sql.exec('PRAGMA journal_mode=DELETE;PRAGMA temp_store=FILE;PRAGMA cache_size=-49152;PRAGMA synchronous=NORMAL')
  migrateRows(sql)
  const raw=sql.prepare("SELECT rev,body FROM books WHERE id='demo'").get()
  const b=hydrate(sql,'demo',raw.rev,raw.body)
  b.funds=exportFunds(b,total)
  const rev=raw.rev+1
  sql.exec('BEGIN')
  const hdr=JSON.parse(storeRows(sql,'demo',rev,b))
  const bulk=existsSync('/app/src/facts.mjs')
  // Only for this brand-new fixture. Build the exact indexes once after
  // importing the rows. The running business service never bypasses triggers.
  if(bulk){
    const original=sql.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='xl_records'").get().sql
    for(const key of ['xl_group_po','xl_earned','xl_cleared','xl_paid_store','xl_po','xl_po_queue','xl_receipt','xl_spent','xl_voucher','xl_po_flow'])sql.exec('DROP TABLE IF EXISTS '+key)
    sql.exec("CREATE TEMP TABLE small AS SELECT * FROM xl_records;DROP TABLE xl_refs;DROP TABLE xl_cases;DROP TABLE xl_mat;DROP TABLE xl_todo;DROP TABLE xl_fee_day;DROP TABLE xl_sales;DROP TABLE xl_records;"+original+";INSERT INTO xl_records SELECT * FROM small;DROP TABLE temp.small")
  }
  const choices=b.orders.filter(x=>x.status==='done'&&!x.returned&&!x.lines.some(l=>l.lot)&&!x.supplies)
  assert.ok(choices.length)
  const n=hdr.__xlRows,dates=Array.from({length:1250},(_,i)=>shift(dateStr(),-21-i))
  const add=sql.prepare("INSERT INTO xl_records(book,kind,entity,pos,born,payload) VALUES('demo','orders',?,?,?,?)")
  // Imported historical sales, without manufacturing current cash receipts.
  while(n.orders<1000000){
    const i=n.orders-b.orders.length,o={...choices[i%choices.length],id:++hdr.seq,date:dates[Math.floor(i/800)],note:'合成历史 '+i}
    add.run(String(o.id),n.orders++,rev,JSON.stringify(o))
    if(n.orders%200000===0)console.log('synthetic',n.orders)
  }
  sql.prepare("UPDATE books SET rev=?,body=? WHERE id='demo'").run(rev,JSON.stringify(hdr))
  if(bulk){
    console.log('building indexes');sql.exec(rowDDL);console.log('building facts')
    const {refreshFacts}=await import('./src/facts.mjs')
    refreshFacts(sql)
    assert.equal(sql.prepare("SELECT COUNT(*) n FROM xl_sales WHERE book='demo'").get().n,1000000)
  }
  sql.exec('COMMIT');sql.close();signal('ready','ok')
}
await until(()=>existsSync('/fixture/seed/ready'))
copyFileSync(base,file)
const db=new DatabaseSync(file,{readOnly:true})
const count=db.prepare("SELECT count(*) n FROM xl_records INDEXED BY xl_list WHERE book='demo' AND kind='orders' AND ended IS NULL").get().n
db.close();assert.equal(count,1000000)
const feed=new Feed(file,'',id)
feed.adopt(1)
const digest=feed.replica.digest
feed.replica.close()
signal('root'+id,digest)
await all('root')
for(const z of 'abc')assert.equal(readFileSync('/fixture/seed/root'+z,'utf8'),digest)
console.log('verified',id,count,digest)
const member=startMember(id)
try{
  await until(async()=>{
    const s=await memberState().catch(()=>null)
    if(!s||s.leader==='0')return false
    const old=await head().catch(()=>undefined)
    if(old){assert.equal(old.hash,digest);return true}
    if(id==='a'){
      const at=Date.now()
      await publish(null,{id,epoch:1,term:String(s.raftTerm),boot:'fixture',events:[],seq:1,hash:digest,at,orders:count,bytes:0,reason:'独立合成基线',
        feed:{start:2,base:digest,digest,at,rowStore:true,shards:Array.from({length:16},()=>({bytes:0,items:0})),bytes:0,cut:0,cutBytes:0,rows:0,recent:0,changed:0,blocks:0,last:id}})
    }
    return false
  })
  signal('ok'+id,'ok');await all('ok')
}finally{member.kill('SIGTERM');await once(member,'exit')}
