// Associate request intervals with observed cut changes. Log no request bodies or keys.
import {existsSync,createReadStream} from 'node:fs'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {resolve,join} from 'node:path'
import assert from 'node:assert/strict'
async function scan(dir,name,fn){
  const file=join(dir,name+'.jsonl')
  if(!existsSync(file))return
  const lines=createInterface({input:createReadStream(file),crlfDelay:Infinity})
  for await(const line of lines){
    if(!line.trim())continue
    let r
    try{r=JSON.parse(line)}catch(e){
      if(!lines.input.readableEnded)throw e
      console.warn('末行尚未完整，稍后重新核实 '+name)
      continue
    }
    fn(r)
  }
}
const inc=(m,k)=>m[k]=(m[k]||0)+1
export function overlap(cuts,r){
  const end=Date.parse(r.at),start=end-r.ms
  let l=0,h=cuts.length
  while(l<h){
    const m=(l+h)>>>1
    if(cuts[m].end<start)l=m+1
    else h=m
  }
  return cuts[l]?.start<=end?cuts[l]:null
}
export async function cutReport(dir){
  const cuts=[],errors={},groups={},m={gaps:0,samples:0}
  let prev
  await scan(dir,'采样',r=>{
    const t=Date.parse(r.at)
    if(!Number.isFinite(t)||!Number.isSafeInteger(r.cut)){prev=null;m.gaps++;return}
    if(prev){
      if(t-prev.t>15000||t<=prev.t||prev.cut>r.cut)m.gaps++
      else if(r.cut>prev.cut)cuts.push({cut:r.cut,start:prev.t,end:t,from:prev.at,to:r.at,success:0,errors:{}})
    }
    prev={t,at:r.at,cut:r.cut}
    m.samples++
  })
  const pending=[]
  const add=(r,ok)=>{
    const w=overlap(cuts,r)
    const key=r.zone+'/'+r.op
    const group=groups[key]??={overlap:{success:0,errors:{}},other:{success:0,errors:{}}}
    const item=w?group.overlap:group.other
    if(ok){item.success++;if(w)w.success++;return}
    if(![502,503,504].includes(r.status))return
    inc(errors,r.status);inc(item.errors,r.status)
    if(w)inc(w.errors,r.status)
    if(r.op==='submit'&&w&&pending.length<100)pending.push({at:r.at,ms:r.ms,zone:r.zone,code:r.status,cut:w.cut})
  }
  await scan(dir,'分时请求',r=>add(r,true))
  await scan(dir,'请求异常',r=>add(r,false))
  let i=0
  await scan(dir,'三地核账',r=>{
    if(!r.sites||r.sites.length!==3||!r.sites.every(s=>s.total===r.sites[0].total))return
    while(i<pending.length&&Date.parse(pending[i].at)<=Date.parse(r.at)){
      pending[i++].nextEqual={at:r.at,seq:r.seq,ordersEach:r.sites[0].total}
    }
  })
  return {note:'按请求开始至结束与相邻两次采样间的快照切换窗口是否相交计数。采样间隔超过 15 秒不归因。仅表示同时发生。相同总量须另配合逐笔核账。',...m,errors,groups,cuts,submitExamples:pending}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const project=process.argv[2]
  assert.match(project,/^xlx-(million|probe|frozen|compare)[0-9]{2}-[a-z0-9-]+$/)
  const dir=fileURLToPath(new URL('../data/soak/'+project+'/',import.meta.url))
  assert.ok(existsSync(join(dir,'采样.jsonl')),'等待该批次开始采样')
  console.log(JSON.stringify({project,...await cutReport(dir)},null,2))
}
