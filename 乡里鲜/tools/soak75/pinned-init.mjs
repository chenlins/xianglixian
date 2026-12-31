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
// Pinned, synthetic 7.3 fixture copied from the previous import without any business test requests.
const seed='/fixture73.sqlite'
copyFileSync(seed,file)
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
