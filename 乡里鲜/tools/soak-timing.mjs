// Read-only report for this application's local soak runs. No customer bodies.
import {failoverMetrics} from './failover-metrics.mjs'
import {createReadStream,existsSync,readFileSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {strict as assert} from 'node:assert'
const root=fileURLToPath(new URL('../data/soak/',import.meta.url))
const json=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
const project=process.argv[2]||json(join(root,'迁移后压测队列.json')).project
assert.match(project,/^xlx-(million|probe|frozen|compare)[0-9]{2}-[a-z0-9-]+$/)
const dir=resolve(root,project)
const read=name=>existsSync(join(dir,name+'.json'))?json(join(dir,name+'.json')):null
const progress=read('结果'),burst=read('并发')
const series=new Map(),errors={},events={}
const add=(m,k,n=1)=>m[k]=(m[k]||0)+n
const hour=at=>new Date(Date.parse(at)+28800000).toISOString().slice(0,13).replace('T',' ')+'时'
const times=(at,op)=>{
 const key=hour(at)+' '+op
 if(!series.has(key))series.set(key,{n:0,fail:0,hist:new Map()})
 return series.get(key)
}
const percentile=m=>{
 if(!m.n)return null
 let left=Math.ceil(.95*m.n)
 for(const ms of [...m.hist.keys()].sort((a,b)=>a-b))if((left-=m.hist.get(ms))<=0)return ms
}
const incidents=failoverMetrics()
let checked
for(const name of ['分时请求','请求异常','三地核账','节点事件统计','采样']){
 const file=join(dir,name+'.jsonl')
 if(!existsSync(file))continue
 const stream=createInterface({input:createReadStream(file),crlfDelay:Infinity})
 for await(const line of stream){
   if(!line.trim())continue
   let r
   try{r=JSON.parse(line)}catch(e){
     // A live writer may not have finished the last line yet.
     if(!stream.input.readableEnded)throw e
     console.warn(name+' 末行解析失败，需在下次复核')
     continue
   }
   if(name==='采样'){incidents.sample(r);continue}
   if(name==='分时请求'){
     const m=times(r.at,r.op)
     m.n++;m.hist.set(r.ms,(m.hist.get(r.ms)||0)+1)
   }else if(name==='请求异常'){
     const status=r.status||/HTTP (\d+)/.exec(r.error||'')?.[1]||'网络或校验'
     incidents.error(r,status)
     add(errors,[r.zone,r.op,status].join(' '))
     times(r.at,r.op).fail++
   }else if(name==='节点事件统计'){
     for(const e of r.events)add(events,e.node+' '+e.event,e.count)
   }else if(r.sites){
     const totals=r.sites.map(s=>s.total)
     checked={at:r.at,seq:r.seq,hash:r.hash,totals,equal:totals.length===3&&new Set(totals).size===1}
   }
 }
}
const summary={project,clock:progress&&{since:progress.since,phase:progress.phase,at:progress.at,elapsed:progress.elapsed,minutes:progress.minutes,reads:progress.reads,orders:progress.orders,checked:progress.checked,failures:progress.failures,unknown:progress.unknown},
  burst:burst&&{first:burst.firstConfirmed,found:burst.recoveredByQuery,replay:burst.replayed,actual:burst.actual,duplicate:burst.duplicate,lost:burst.lost,unresolved:burst.ambiguous},
  checked,errors,events,incidents:incidents.finish(),
  note:'成功请求延迟按北京时间分小时统计，失败含所有重试。汇总与实时日志可能相差一个核账周期。旧批次无分时成功日志时不推算成功率。',
  byHour:[...series].sort(([a],[b])=>a.localeCompare(b)).map(([period,m])=>({period,loggedSuccess:m.n,fail:m.fail,p95ms:percentile(m)}))}
console.log(JSON.stringify(summary,null,2))
