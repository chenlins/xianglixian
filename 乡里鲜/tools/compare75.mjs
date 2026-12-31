// Two pinned builds, four independent cohorts. Keep only aggregate timings and counts.
import {createReadStream,existsSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
const base=["xlx-probe75-final-d25a5a3e","xlx-million75-final-7ef51d92"],tuned=["xlx-probe75-tune-0385d119","xlx-million75-tune-42c7b5d3"]
const platforms=[{"node":"sha256:2961cf472b63b0983718e638c56b773735edb8ee0d6d419754ea09216afed4c8","gateway":"sha256:dcb5ab5a71e267b757dbe3d0e3373dd5c2b646d8d77b95fd6166cc2155a62fd4"},{"node":"sha256:da1413f1341e99259e649a55de4f6bc42c4d936976bbbb06a3de8c6768dda3dd","gateway":"sha256:da2034dba4b89be2663307cf4fbfc5e855b35259d6cb5ce2d051c0314b3a724e"}]
const seed='4fdb2500a7c11f2ae7b4308ba877f7e3e47cb8612831b67088f196624a83116a'
export const title='7.5原版与调优版对比'
const get=(folder,name)=>{
  const p=join(folder,name+'.json')
  if(existsSync(p))return JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''))
}
async function scan(dir,name,fn){
  const p=join(dir,name+'.jsonl')
  if(!existsSync(p))return
  const lines=createInterface({input:createReadStream(p),crlfDelay:Infinity})
  for await(const text of lines)if(text.trim())fn(JSON.parse(text))
}
const inc=(obj,key,n=1)=>obj[key]=(obj[key]||0)+n
const pct=(a,b)=>b?Math.round(a*1e5/b)/1e3:null
const meter=()=>({n:0,ok:0,times:new Map()})
function add(m,r){
  m.n++
  if(r.ok){
    m.ok++
    m.times.set(r.ms,(m.times.get(r.ms)||0)+1)
  }
}
function summary(m){
  const hist=[...m.times].sort(([x],[y])=>x-y)
  const quantile=p=>{
    let left=Math.ceil(m.ok*p)
    for(const [ms,n] of hist)if((left-=n)<=0)return ms
    return null
  }
  return {attempts:m.n,ok:m.ok,failed:m.n-m.ok,successPct:pct(m.ok,m.n),p95:quantile(.95),p99:quantile(.99)}
}
const note='成功请求时延以毫秒统计。首发仅含 first，查后补交和主动重提分开计数。各站错误按请求来源归集，空响应不能单独判定根因。时段覆盖从注入前检查结束到核账通过。'
export async function measure(root,side,kind){
  const id=[base,tuned][side][kind],dir=join(root,id),mode=kind?'soak':'burst'
  const result=get(dir,'结果'),state=get(dir,'进程状态')
  const item={id,mode,phase:result?.phase||state?.phase||(existsSync(dir)?'等待结果':'尚未开始'),ready:false}
  if(!result)return item
  const image=get(dir,'镜像'),start=get(dir,'基线'),burst=get(dir,'并发')
  const errors={502:0,503:0,504:0},groups={},load={read:meter(),submit:meter(),retry:meter(),duplicate:meter()}
  const hours={},rates={},stages=[],windows=[],causes={},events={}
  let last,checkpoints=0,bad=0,prev=0,pendingAtAudit=0
  await scan(dir,'三地核账',x=>{
    if(x.unknown>0)pendingAtAudit++
    if(!x.digest||!Number.isSafeInteger(x.seq)||x.seq<prev||x.sites?.length!==3||
      ![...'abc'].every(z=>x.sites.some(s=>s.z===z&&s.total===1000000+x.checked)))bad++
    prev=x.seq;checkpoints++;last=x
  })
  await scan(dir,'分档',x=>stages.push({...x,okPerSec:x.seconds>0?+(x.ok/x.seconds).toFixed(2):null}))
  await scan(dir,'故障',x=>{
    if(x.event==='开始')windows.push({mode:x.mode,z:x.z,from:x.at,leader:x.leader,errors:{}})
    const w=windows.at(-1)
    if(w&&x.event==='核验回流成功'&&w.mode===x.mode)Object.assign(w,{end:x.at,to:x.to,tookMs:x.tookMs,healedMs:x.healedMs,
      before:x.seq,after:x.seqAfter,orders:x.orders,passed:x.passed})
  })
  await scan(dir,'节点事件统计',r=>{
    for(const e of r.events||[])inc(events,e.node+' '+e.event,e.count)
  })
  const accept=(r,ok)=>{
    const type=r.kind==='duplicate'?'duplicate':r.kind==='absent-after-check'?'retry':r.op==='points'?'read':'submit'
    add(load[type],{ok,ms:r.ms})
    const at=Date.parse(r.at)
    const hour=new Date(at+28800000).toISOString().slice(0,13).replace('T',' ')
    const work=hours[hour]??={read:meter(),submit:meter(),failed:0}
    if(type==='read'||type==='submit')add(work[type],{ok,ms:r.ms})
    if(ok)return
    work.failed++
    const status=String(r.status||'transport')
    inc(errors,status)
    const group=r.zone+'/'+r.op+'/'+status
    const g=groups[group]??={total:0,empty:0,over12s:0,over29s:0,maxMs:0,first:r.at,attempts:{}}
    g.total++;g.last=r.at;g.maxMs=Math.max(g.maxMs,r.ms||0)
    if(r.bytes===0)g.empty++
    if(r.ms>=12000)g.over12s++
    if(r.ms>=29000)g.over29s++
    inc(g.attempts,r.kind)
    const w=windows.find(w=>at>=Date.parse(w.from)&&(!w.end||at<=Date.parse(w.end)))
    if(w)inc(w.errors,status)
    inc(causes,w?w.mode:'常规读写')
  }
  await scan(dir,'分时请求',r=>accept(r,true))
  await scan(dir,'请求异常',r=>accept(r,false))
  for(const [k,v] of Object.entries(load))rates[k]=summary(v)
  for(const h of Object.values(hours)){h.read=summary(h.read);h.submit=summary(h.submit)}
  const tags=platforms[side]
  const source=image?.expected?.node===tags.node&&image.expected.gateway===tags.gateway&&image.fixture===seed&&!image.small&&!image.fast
  const million=start?.orders===1000000&&start.sites?.length===3&&[...'abc'].every(z=>start.sites.some(a=>a[0]===z&&a[2]===1000000))
  const counts=Object.values(rates).reduce((n,m)=>n+m.attempts,0)===result.requests&&
    Object.values(errors).reduce((n,v)=>n+v,0)===result.failures&&rates.submit.attempts===result.orders&&
    rates.submit.ok===result.firstConfirmed&&rates.read.ok===result.reads&&rates.retry.attempts===result.replayed&&rates.duplicate.ok===result.duplicates&&
    result.firstConfirmed+result.recoveredByQuery+rates.retry.ok===result.confirmed
  const reconciled=!!last&&checkpoints>0&&!bad&&last.unknown===0&&result.unknown===0&&last.digest===(kind?result.hash:burst?.hash)&&result.checked===result.confirmed&&last.checked===result.orders&&result.checked===result.orders
  const shape=kind?result.phase==='已完成'&&result.minutes===1440&&result.elapsed>=86400&&!result.interrupted&&result.maxGapMs<=120000&&result.archive>=24&&
    windows.length===3&&['freeze','lag','network'].every((m,i)=>windows[i].mode===m&&windows[i].z==='abc'[i]&&windows[i].passed&&windows[i].to&&windows[i].to!==windows[i].z&&windows[i].after>windows[i].before):
    result.phase==='并发核账完成'&&burst?.actual===396&&burst.duplicate===0&&burst.lost===0&&burst.ambiguous===0&&
    JSON.stringify(stages.map(x=>[x.width,x.sent]))===JSON.stringify([[24,240],[6,36],[12,120],[24,240],[12,60]])
  let passed=false
  await scan(root,side?'7.5-tune逐批结果':'7.5逐批结果',x=>{if(x.id===id)passed=x.passed===true&&x.code===0})
  const released=state?.project===id&&state?.mode===mode&&state?.phase==='已清理演练项目，结果已保存'
  const checks={source,million,counts,reconciled,shape:!!shape,released,passed}
  return {...item,ready:Object.values(checks).every(Boolean),checks,elapsed:result.elapsed,at:result.at,requests:result.requests,
    orders:result.orders,checked:result.checked,unknown:result.unknown,firstConfirmed:result.firstConfirmed,
    found:result.recoveredByQuery,extraAttempts:result.replayed,extraConfirmed:rates.retry.ok,
    duplicatesChecked:result.duplicates,redirected:result.redirected,errors,groups,causes,rates,stages,windows,hours,events,
    checkpoints,bad,pendingAtAudit,last,maxGapMs:result.maxGapMs,archive:result.archive}
}
const diff=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?+(b-a).toFixed(3):null
export function deltas(a,b){
  if(!a.ready||!b.ready)return null
  const get=r=>Object.fromEntries([502,503,504].map(k=>[k,r.errors[k]]))
  const old=get(a),newer=get(b)
  return {count:Object.fromEntries(Object.keys(old).map(k=>[k,newer[k]-old[k]])),
    per10000:Object.fromEntries(Object.keys(old).map(k=>[k,diff(10000*old[k]/a.requests,10000*newer[k]/b.requests)])),
    firstSubmitPctPoints:diff(a.rates.submit.successPct,b.rates.submit.successPct),
    firstReadPctPoints:diff(a.rates.read.successPct,b.rates.read.successPct),
    readP95Ms:diff(a.rates.read.p95,b.rates.read.p95),writeP95Ms:diff(a.rates.submit.p95,b.rates.submit.p95),
    recoveredMs:a.windows.map((w,i)=>[w.mode,diff(w.healedMs,b.windows[i]?.healedMs)])}
}
export async function report(root){
  const sections=[]
  for(const k of [0,1]){
    const a=await measure(root,0,k),b=await measure(root,1,k)
    sections.push({name:k?'连续 24 小时':'并发基准',original:a,tune:b,delta:deltas(a,b)})
  }
  const now=new Date().toISOString()
  const lines=['# 7.5 原版与 7.5-tune 实测对比','','报告生成于 '+new Date(Date.parse(now)+28800000).toISOString().slice(0,19).replace('T',' ')+' 北京时间。','',note,'',
    '只有两边的镜像、百万基线、请求计数、三地核账和测试进度都验证通过，才计算差值。差值为调优版减原版。未运行或未结束的批次不填零。','']
  for(const section of sections){
    const {name,original:a,tune:b,delta}=section
    lines.push('## '+name,'','| 版本 | 状态 | 读 / 写首发成功率 | 读 / 写 P95 | 502 / 503 / 504 | 核账 / 新单 | 查回 / 补交次数 |','|---|---|---|---|---|---|---|')
    for(const [label,r] of [['7.5',a],['7.5-tune',b]]){
      const rate=x=>x==null?'—':x+'%'
      const values=r.rates?[rate(r.rates.read.successPct)+' / '+rate(r.rates.submit.successPct),
        (r.rates.read.p95??'—')+' / '+(r.rates.submit.p95??'—'),[502,503,504].map(k=>r.errors[k]).join(' / '),r.checked+' / '+r.orders,r.found+' / '+r.extraAttempts]:Array(5).fill('—')
      lines.push('| '+[label,r.phase+(r.rates&&!r.ready?'（待核实）':''),...values].join(' | ')+' |')
    }
    for(const [label,r] of [['7.5',a],['7.5-tune',b]]){
      if(!r.rates)continue
      if(!r.ready)lines.push('',label+' 待核实的项目为 '+Object.keys(r.checks).filter(k=>!r.checks[k]).join('、')+'。')
      lines.push('',label+' 共 '+r.requests+' 次请求，最终快照未决 '+r.unknown+' 单。'+(r.bad?'异常核账快照 '+r.bad+' 次。':''))
      if(Object.keys(r.groups).length)lines.push('','| 来源 / 接口 / 状态 | 失败次数 | 空响应 | ≥12 秒 | ≥29 秒 | 最慢毫秒 |','|---|---|---|---|---|---|',
        ...Object.entries(r.groups).map(([k,g])=>'| '+[k,g.total,g.empty,g.over12s,g.over29s,g.maxMs].join(' | ')+' |'))
    }
    if(delta){
      lines.push('','每万次请求的 502 / 503 / 504 变化为 '+Object.values(delta.per10000).join(' / ')+'。读、写 P95 变化分别为 '+delta.readP95Ms+'、'+delta.writeP95Ms+' 毫秒。')
      if(a.stages.length)lines.push('','| 项目 | 并发 | 原版成功请求/秒 | 调优版成功请求/秒 | 原版 / 调优版全请求 P95（毫秒） |','|---|---|---|---|---|',
        ...a.stages.map((s,i)=>'| '+[s.name,s.width,s.okPerSec,b.stages[i].okPerSec,s.p95+' / '+b.stages[i].p95].join(' | ')+' |'))
      if(a.windows.length)lines.push('','| 故障 | 原版转交 / 恢复（毫秒） | 调优版转交 / 恢复（毫秒） |','|---|---|---|',
        ...a.windows.map((w,i)=>'| '+['进程冻结','回放停滞','网络断开'][i]+' | '+w.tookMs+' / '+w.healedMs+' | '+b.windows[i].tookMs+' / '+b.windows[i].healedMs+' |'))
    }else lines.push('','尚无符合条件的成对结果。')
    lines.push('')
  }
  for(const [ext,s] of [['json',JSON.stringify({at:now,note,sections},null,2)],['md',lines.join('\n')]]){
    const path=join(root,title+'.'+ext),tmp=path+'.'+process.pid+'.tmp'
    writeFileSync(tmp,s+'\n');renameSync(tmp,path)
  }
  return sections
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  for(const s of await report('D:/xianglixian/乡里鲜/data/soak'))console.log(s.name,s.original.phase,s.tune.phase,s.delta??'等待完整结果')
}
