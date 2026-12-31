// Seven frozen builds, matched loads and a separate ingress trial.
import {createReadStream,existsSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
import {cutReport} from './soak-cuts.mjs'
const retry=["xlx-probe75-retry-ce9f42d7","xlx-million75-retry-88dd6aa6","xlx-compare75-retry-5a742d07"]
const release=["xlx-probe75-release-37e1d55a","xlx-million75-release-048492ea","xlx-compare75-release-d28ed9e7"]
const claim=["xlx-probe75-claim-d39ac00c","xlx-million75-claim-88f2894f","xlx-compare75-claim-bffd44bb"]
const route=["xlx-probe75-route-1df0c464","xlx-million75-route-32a0cfc8","xlx-compare75-route-e444b3e6"]
const dev=["xlx-probe75-dev-0b4d6fc6","xlx-million75-dev-63656f3f","xlx-compare75-dev-ec84987f"]
const base=["xlx-probe75-final-d25a5a3e","xlx-million75-final-7ef51d92"],tuned=["xlx-probe75-tune-0385d119","xlx-million75-tune-42c7b5d3"]
const platforms=[{"node":"sha256:2961cf472b63b0983718e638c56b773735edb8ee0d6d419754ea09216afed4c8","gateway":"sha256:dcb5ab5a71e267b757dbe3d0e3373dd5c2b646d8d77b95fd6166cc2155a62fd4"},{"node":"sha256:da1413f1341e99259e649a55de4f6bc42c4d936976bbbb06a3de8c6768dda3dd","gateway":"sha256:da2034dba4b89be2663307cf4fbfc5e855b35259d6cb5ce2d051c0314b3a724e"}]
platforms.push({"gateway":"sha256:696e9814c53b35a5dd962964b3760e142b84f2ea0ad93842ae15e44679ef6792","node":"sha256:d8f19fe9a2c1c99c931757a77642281a5ffae826ed7c6be435fb57d61d6ad1bf"})
platforms.push({"gateway":"sha256:8758852853412568879d3b2659f7bf184fe8a57977b34afa35a6d995d3f90b44","node":"sha256:8aea41ff32601c399b78e1e81d8dd006dfa62cc9e83f0a266177f387b08ad6aa"})
platforms.push({"node":"sha256:1e66f3027f305e79cdc6822a62d268b277780cc61ddbb5d37191cf5c9117c820","gateway":"sha256:74f2cc79fbd0633311293fab2ef98383ebb17cf1b87ada4ea52d9f245efc5d80"})
platforms.push({"node":"sha256:bafa2e4eb58510760d7b05321c62ab84e15932b8014fc27ed0b3d9d1ce5884f5","gateway":"sha256:1bd8de65cb1ec2913a9f20064e5447da923643c698500f2517abba8a0ac85a30"})
platforms.push({"node":"sha256:ef34c4112ecea1dde8f4b3c823957e20e1e2f075a39987b6be0716e69ba2d2d6","gateway":"sha256:18fc75bcf0d7fc1a5ce0ff16c7cf01a6f2fa07451009d306c5ee7cdc5cdcafd7"})
const seed='4fdb2500a7c11f2ae7b4308ba877f7e3e47cb8612831b67088f196624a83116a'
export const title='7.5七版百万单对比'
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
  const id=[base,tuned,dev,route,claim,release,retry][side][kind],dir=join(root,id),mode=kind?'soak':'burst'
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
  await scan(root,side===6?'7.5-retry逐批结果':side===5?'7.5-release逐批结果':side===4?'7.5-claim逐批结果':side===3?'7.5-route逐批结果':side===2?'7.5-dev逐批结果':side?'7.5-tune逐批结果':'7.5逐批结果',x=>{if(x.id===id)passed=x.passed===true&&x.code===0})
  const released=state?.project===id&&state?.mode===mode&&state?.phase==='已清理演练项目，结果已保存'
  const checks={source,million,counts,reconciled,shape:!!shape,released,passed}
  return {...item,ready:Object.values(checks).every(Boolean),checks,elapsed:result.elapsed,at:result.at,requests:result.requests,
    orders:result.orders,checked:result.checked,unknown:result.unknown,firstConfirmed:result.firstConfirmed,
    found:result.recoveredByQuery,extraAttempts:result.replayed,extraConfirmed:rates.retry.ok,
    duplicatesChecked:result.duplicates,redirected:result.redirected,errors,groups,causes,rates,stages,windows,hours,events,
    cuts:await cutReport(dir),checkpoints,bad,pendingAtAudit,last,maxGapMs:result.maxGapMs,archive:result.archive}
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
    readP99Ms:diff(a.rates.read.p99,b.rates.read.p99),writeP99Ms:diff(a.rates.submit.p99,b.rates.submit.p99),
    throughput:a.stages.map((s,i)=>[s.name,s.width,diff(s.okPerSec,b.stages[i]?.okPerSec)]),
    readP95Ms:diff(a.rates.read.p95,b.rates.read.p95),writeP95Ms:diff(a.rates.submit.p95,b.rates.submit.p95),
    recoveredMs:a.windows.map((w,i)=>[w.mode,diff(w.healedMs,b.windows[i]?.healedMs)])}
}
const display=v=>v??'—'
const ratio=(x,y)=>x==null||y==null?'—':x+' / '+y
const row=a=>'| '+a.map(display).join(' | ')+' |'
const all=[502,503,504]
const versions=['7.5','7.5-tune','7.5-dev','7.5-route','7.5-claim','7.5-release','7.5-retry']
async function focusResult(root){
  const id=retry[2],dir=join(root,id),data=get(dir,'专项'),state=get(dir,'进程状态'),r=get(dir,'结果')
  let exited=false
  await scan(root,'7.5-retry逐批结果',x=>{if(x.id===id)exited=x.passed===true&&x.code===0})
  const passed=exited&&data?.passed===true&&data.expected?.node===platforms[6].node&&data.expected?.gateway===platforms[6].gateway&&
    data.fixture===seed&&r?.phase==='专项核账完成'&&r.unknown===0&&r.orders===r.checked&&r.checked===5&&data.final?.orders===1000005&&data.outcomes?.length===5&&data.outcomes.every(o=>o.passed&&o.switched===24&&o.single&&o.matched)&&
    state?.phase==='已清理演练项目，结果已保存'&&state?.project===id
  return {id,passed:!!passed,phase:state?.phase||'尚未开始',data,checked:r?.checked,unknown:r?.unknown}
}
export async function report(root){
  const sections=[]
  const at=new Date().toISOString(),lines=['# 7.5 七版百万订单压测对比','','生成时间为北京时间 '+new Date(Date.parse(at)+28800000).toISOString().slice(0,19).replace('T',' ')+'。',note,
    '','每组三站各有同一份百万历史订单。各组独立建卷和计时。只读重试版与每个基准分别比较，差值为只读重试版减基准，证据不完整时不计算差值。专项流量单列。','']
  for(const k of [0,1]){
    const original=await measure(root,0,k),tune=await measure(root,1,k),development=await measure(root,2,k),routing=await measure(root,3,k),confirmed=await measure(root,4,k),dropped=await measure(root,5,k),current=await measure(root,6,k)
    const name=k?'独立连续 24 小时':'分档并发'
    const comparisons=[deltas(original,current),deltas(tune,current),deltas(development,current),deltas(routing,current),deltas(confirmed,current),deltas(dropped,current)]
    sections.push({name,original,tune,dev:development,route:routing,claim:confirmed,release:dropped,retry:current,comparisons})
    const runs=[original,tune,development,routing,confirmed,dropped,current]
    lines.push('## '+name,'','| 版本 | 阶段 | 全部请求 | 读 / 写首发成功率 % | 成功读 P95 / P99 | 成功写 P95 / P99 | 502 / 503 / 504 | 查回 / 补交 | 核账 / 新单 |','|---|---|---:|---|---|---|---|---|---|')
    runs.forEach((r,i)=>{
      const read=r.rates?.read,w=r.rates?.submit
      lines.push(row([versions[i],r.phase+(r.rates&&!r.ready?'（待核实）':''),r.requests,ratio(read?.successPct,w?.successPct),ratio(read?.p95,read?.p99),ratio(w?.p95,w?.p99),r.errors?all.map(n=>r.errors[n]).join(' / '):null,ratio(r.found,r.extraAttempts),ratio(r.checked,r.orders)]))
    })
    lines.push('')
    for(const [i,d] of comparisons.entries()){
      lines.push(d?'相对 '+versions[i]+'，每万次 502 / 503 / 504 变化为 '+all.map(n=>d.per10000[n]).join(' / ')+'。读写 P95 变化为 '+ratio(d.readP95Ms,d.writeP95Ms)+' 毫秒，首发下单成功率变化 '+display(d.firstSubmitPctPoints)+' 个百分点。':'与 '+versions[i]+' 尚无可比的成对结果。')
    }
    for(const [i,r] of runs.entries()){
      if(!r.rates)continue
      lines.push('','### '+versions[i],'')
      if(!r.ready)lines.push('待核实项目为 '+Object.entries(r.checks).filter(([,v])=>!v).map(([k])=>k).join('、')+'。')
      lines.push('已核账 '+r.checked+' 单，当前未决 '+r.unknown+' 单，查后补交成功 '+r.extraConfirmed+' 单。')
      if(!k&&r.stages.length)lines.push('','| 项目 | 并发 | 成功 / 发出 | 成功请求每秒 | 全部 P95 / P99 |','|---|---:|---:|---:|---|',
        ...r.stages.map(x=>row([x.name,x.width,ratio(x.ok,x.sent),x.okPerSec,ratio(x.p95,x.p99)])))
      if(k&&r.windows.length)lines.push('','| 故障 | 原站 / 接管站 | 转交 / 恢复毫秒 | 502 / 503 / 504 | 核验 |','|---|---|---|---|---|',
        ...r.windows.map(x=>row([({freeze:'节点卡死',lag:'同步停滞',network:'网络中断'})[x.mode],ratio(x.z,x.to),ratio(x.tookMs,x.healedMs),all.map(n=>x.errors[n]||0).join(' / '),x.passed?'通过':'待核实'])))
      if(Object.keys(r.groups).length)lines.push('','| 来源 / 操作 / 状态 | 失败 | 空响应 | ≥12 秒 | ≥29 秒 | 最慢毫秒 |','|---|---|---|---|---|---|',
        ...Object.entries(r.groups).map(([key,g])=>row([key,g.total,g.empty,g.over12s,g.over29s,g.maxMs])))
      const c=r.cuts
      if(c.samples)lines.push('','观测到 '+c.cuts.length+' 个快照切换窗口，采样缺口 '+c.gaps+' 次。时间重叠仅供排查，不能直接确定原因。','',
        '| 下单来源 | 重叠成功 | 重叠 502 / 503 / 504 | 其余成功 | 其余 502 / 503 / 504 |','|---|---|---|---|---|',
        ...Object.entries(c.groups).filter(([k])=>k.endsWith('/submit')).map(([key,v])=>row([key,v.overlap.success,all.map(n=>v.overlap.errors[n]||0).join(' / '),v.other.success,all.map(n=>v.other.errors[n]||0).join(' / ')])))
    }
    lines.push('')
  }
  const focus=await focusResult(root),x=focus.data
  const entry=get(join(root,retry[1]),'入口汇总')
  lines.push('## 统一入口的独立读探针','',
    '原始并发及长测的请求序列延续前六版。新版长测另外按分钟检查三站统一入口，故障时加密采样。独立探针产生少量额外负载，结果不并入主请求。观察到第二次尝试仅指收到了标记响应，空响应不会据此推断重试次数。','')
  if(entry){
    lines.push('入口验证 '+(entry.continuous?'已覆盖整轮及三种故障':'尚未完整')+'。请求 '+entry.requests+' 次，成功 '+entry.ok+' 次，失败 '+entry.failed+' 次，重试成功 '+entry.recovered+' 次。成功延迟 P95 / P99 为 '+ratio(entry.p95,entry.p99)+' 毫秒。','',
      '| 阶段 | 入口请求 | 成功 | 重试成功 |','|---|---:|---:|---:|',...Object.entries(entry.phases).map(([k,v])=>row([k,v.requests,v.ok,v.recovered])))
  }else lines.push('尚无统一入口长测数据。')
  lines.push('','## 五类故障与写入核账','',focus.passed?'所有故障注入和三站核账通过。':'目前阶段为'+focus.phase+'，尚未通过全部检查。','')
  if(x?.outcomes){
    lines.push('| 故障 | 切换成功 / 要求 | 下单、收款、退款均只转交一次 | 三站核账和回调一致 |','|---|---:|---|---|',
      ...x.outcomes.map(v=>row([v.fault,ratio(v.switched,24),v.single?'是':'待核实',v.matched?'是':'待核实'])))
    for(const outcome of x.outcomes){
      const paths={}
      for(const p of outcome.paths){const k=[p.first,p.second,p.executed].map(q=>q||'?').join('→');paths[k]=(paths[k]||0)+1}
      lines.push('',outcome.fault+' 的首站、备用入口和实际执行站分布为 '+Object.entries(paths).map(([k,n])=>k+' 共 '+n+' 次').join('，')+'。')
    }
    lines.push('','主动故障和回调重放单列。每笔演示单应有一笔 138 元收款、一笔 3.60 元退款、两条资金流水，净额 134.40 元。每台服务器保存同一交易的副本。')
  }
  for(const [ext,s] of [['json',JSON.stringify({at,note,sections,focus,entry},null,2)],['md',lines.join('\n')]]){
    const p=join(root,title+'.'+ext),tmp=p+'.'+process.pid+'.tmp'
    writeFileSync(tmp,s+'\n');renameSync(tmp,p)
  }
  return {sections,focus}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const r=await report('D:/xianglixian/乡里鲜/data/soak')
  for(const s of r.sections)console.log(s.name,s.original.phase,s.tune.phase,s.dev.phase,s.route.phase,s.claim.phase,s.release.phase,s.retry.phase)
  console.log('专项',r.focus.phase)
}
