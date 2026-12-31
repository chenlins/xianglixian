// Join client errors to the nearest source-site samples without copying
// request bodies, customer data, or order keys into the diagnostic report.
import {createReadStream,existsSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

function bound(rows,t){
  let lo=0,hi=rows.length
  while(lo<hi){
    const mid=(lo+hi)>>>1
    if(rows[mid].time<t)lo=mid+1
    else hi=mid
  }
  return lo
}
export function correlate(rows,{zone,at,ms}){
  const end=Date.parse(at),start=end-ms
  if(!Number.isFinite(start)||!Number.isFinite(ms)||ms<0)return null
  const left=bound(rows,start),l=rows[left]?.time===start?left:left-1,r=bound(rows,end)
  if(l<0||r>=rows.length)return null
  let offline=false,lagging=false,drained=false,cut=false,peak=null,maxLag=null
  for(let i=l;i<=r;i++){
    const row=rows[i],prev=i>l?rows[i-1]:null
    if(prev&&(row.time-prev.time>15000||row.time<=prev.time))return null
    const n=row.n?.find(x=>x[0]===zone)
    if(!n||typeof n[1]!=='boolean')return null
    if(!n[1])offline=true
    if(n[2]>0||n[6]===false)lagging=true
    if(n[9]===false)drained=true
    if(Number.isInteger(n[3]))peak=Math.max(peak??0,n[3])
    if(Number.isInteger(n[2]))maxLag=Math.max(maxLag??0,n[2])
    if(prev&&Number.isSafeInteger(prev.cut)&&Number.isSafeInteger(row.cut)&&row.cut>prev.cut)cut=true
  }
  return {offline,lagging,drained,cut,peak,maxLag}
}

async function scan(file,fn){
  for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
    if(line.trim())fn(JSON.parse(line))
  }
}
export async function inspect(project,until=Infinity){
  assert.match(project,/^xlx-(million|probe|frozen|compare)[0-9]{2}-[a-z0-9-]+$/)
  const dir=fileURLToPath(new URL('../data/soak/'+project+'/',import.meta.url))
  const rows=[],groups={}
  await scan(join(dir,'采样.jsonl'),({at,n,cut})=>{
    const time=Date.parse(at)
    if(Number.isFinite(time))rows.push({time,n,cut})
  })
  assert.ok(rows.length)
  const file=join(dir,'请求异常.jsonl')
  if(existsSync(file))await scan(file,row=>{
    const {status,at,ms,op,zone}=row
    if(![502,503,504].includes(status)||Date.parse(at)>until)return
    const key=[zone,op,status].join(' ')
    const g=groups[key]??={errors:0,over29s:0,gaps:0,offline:0,lagging:0,drained:0,cut:0,peak:null,maxLag:null}
    g.errors++
    if(ms>=29000)g.over29s++
    const info=correlate(rows,row)
    if(!info){g.gaps++;return}
    for(const k of ['offline','lagging','drained','cut'])if(info[k])g[k]++
    for(const k of ['peak','maxLag'])if(info[k]!=null)g[k]=Math.max(g[k]??0,info[k])
  })
  return {project,groups,note:'按请求起止两端向外各取最近源站样本，含期间采样。相邻超过15秒、缺站或边界缺失计 gaps。离线、落后或不一致、摘流、快照切换可重叠。旧版缺摘流字段，零不代表一定可接单。源站不一定是执行站。仅供相关性排查。'}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  console.log(JSON.stringify(await inspect(process.argv[2]),null,2))
}
