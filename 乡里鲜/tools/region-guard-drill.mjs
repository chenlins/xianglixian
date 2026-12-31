// Disposable containers only. Never addresses an existing compose project.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomUUID,randomBytes} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {dateStr} from '../src/public/domain.js'
const cwd=fileURLToPath(new URL('../',import.meta.url))
const id='xlx-guard-'+randomBytes(6).toString('hex'),token=randomBytes(32).toString('hex')
const env={...process.env,XLX_LAB_TOKEN:token,XLX_LAB_ENGINE:'guard-local',XLX_LAB_VERSION:'drill'}
function docker(...args){
  return execFileSync('docker',args,{cwd,env,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:75000}).trim()
}
const compose=(...args)=>docker('compose','-p',id,'-f','compose.guard.yaml',...args)
const sites=['a','b','c']
const endpoint=(z,n)=>'http://127.0.0.1:'+(38186+sites.indexOf(z)*100+n)
const started=Date.now()
const log=(step,data)=>console.log(JSON.stringify({step,ms:Date.now()-started,...data}))
const events=[]
async function until(fn,ms=50000){
  const deadline=Date.now()+ms
  let last
  do{
    try{const r=await fn();if(r)return r}catch(e){last=e}
    await sleep(260)
  }while(Date.now()<deadline)
  throw last||Error('超过等待期限')
}
async function status(z='b'){
  const r=await fetch(endpoint(z,4)+'/status',{headers:{'x-xlx-observer':token},signal:AbortSignal.timeout(2100)})
  if(!r.ok){await r.body.cancel();return null}
  return r.json()
}
async function local(z){
  const r=await fetch(endpoint(z,1)+'/health',{signal:AbortSignal.timeout(1000)})
  await r.arrayBuffer()
  return r.ok?r.headers.get('x-xlx-node'):null
}
async function settled(away='a',predicate=()=>true){
  return until(async()=>{
    const s=await status(away==='b'?'c':'b')
    if(!s?.active||!s.nodes.every(n=>n.up&&n.serving&&n.matched&&n.storage.orders===s.orders&&n.guard?.checks===2))return
    if(predicate(s.nodes.find(n=>n.id===away))&&await local(away)===away)return s
  })
}
function inject(z,mode,pid){
  assert.ok(sites.includes(z))
  const container=compose('ps','-q','xlx'+z)
  assert.match(container,/^[a-f0-9]{12,64}$/)
  assert.equal(docker('inspect','-f','{{index .Config.Labels "com.docker.compose.project"}}',container),id)
  const cmd=['exec','-u','node',container]
  if(mode==='lag')return docker(...cmd,'touch','/state/stall-next')
  assert.ok(Number.isInteger(pid)&&pid>1)
  const argv=docker(...cmd,'cat','/proc/'+pid+'/cmdline')
  assert.ok(argv.includes(mode==='worker'?'server.mjs':'mesh-node.mjs'))
  docker(...cmd,'kill','-STOP',String(pid))
}
let count=0,dups=0
async function submit(z,order){
  const origin=endpoint(z,1)
  const r=await fetch(origin+'/api/demo',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify(order),signal:AbortSignal.timeout(18000)})
  const at=r.headers.get('x-xlx-node'),s=await r.text()
  events.push(r.status)
  assert.equal(r.status,200,'提交失败 '+r.status+' '+s.slice(0,95))
  const key=JSON.parse(s).submitted
  assert.ok(key)
  return {key,at}
}
function payload(){
  count++
  return {op:'submit',token:randomUUID(),nonce:randomUUID(),store:1,date:dateStr(),name:'恢复演练'+count,community:'测试区',
    phone:String(18002000000+count),note:id,sum:13800,items:[{kind:'chicken',count:1,label:'只',size:0,price:13800}]}
}
async function fault(z,mode){
  const before=await settled(z)
  const n=before.nodes.find(x=>x.id===z)
  const pid=mode==='worker'?n.worker:n.supervisor
  inject(z,mode,pid)
  const at=Date.now()
  log('注入故障',{z,mode,leader:before.leader,seq:before.seq})
  if(mode==='lag')await submit('b',payload())
  if(mode==='lag')await until(async()=>{const next=await local(z);return next&&next!==z},19000)
  // Send the very first order immediately after SIGSTOP, before periodic
  // gateway probes have had a chance to observe the failed process.
  const order=payload(),first=await submit(z,order)
  const switched=Date.now()-at
  const route=first.at
  assert.notEqual(first.at,z)
  log('原地址下单成功',{z,mode,switched,route,executor:first.at})
  const origin=endpoint(z,2)
  const q=await fetch(origin+'/api/demo',{method:'POST',headers:{origin,'content-type':'application/json','x-xlx-selected':z},
    body:JSON.stringify({op:'points'}),signal:AbortSignal.timeout(9000)})
  assert.equal(q.status,200)
  assert.ok((await q.json()).stores.length)
  assert.notEqual(q.headers.get('x-xlx-node'),z)
  events.push(q.status)
  const after=await settled(z,x=>(mode==='worker'?x.worker!==pid:x.supervisor!==pid)&&x.guard.events[0]?.kind==='核账通过'&&x.guard.events[0]?.at>n.guard.events[0]?.at)
  const healed=Date.now()-at,node=after.nodes.find(x=>x.id===z)
  if(before.leader===z&&mode==='supervisor')assert.notEqual(after.leader,z)
  assert.equal(after.orders,initial+count)
  assert.ok(node.guard.events.some(e=>e.kind==='核账通过'))
  if(mode!=='worker')assert.ok(node.guard.events.some(e=>e.kind==='自动重启'))
  const replay=await submit(z,order)
  assert.equal(replay.key,first.key);assert.equal(replay.at,z);dups++
  const end=await settled(z)
  assert.equal(end.orders,initial+count)
  log('核账后自动回流',{z,mode,healed,leader:end.leader,seq:end.seq,orders:end.orders,hash:end.hash,events:node.guard.events.slice(0,4)})
}
let initial
log('开始',{id})
try{
  compose('up','-d','--no-build','--pull','never')
  const s=await settled()
  initial=s.orders
  log('三站就绪',{initial,leader:s.leader,seq:s.seq})
  await fault('a','supervisor')
  const leader=(await settled()).leader
  if(leader!=='a')await fault(leader,'supervisor')
  await fault('a','worker')
  await fault('a','lag')
  const pack=Array.from({length:24},()=>payload())
  const results=await Promise.all(pack.map((p,i)=>submit(sites[i%3],p)))
  assert.equal(new Set(results.map(x=>x.key)).size,pack.length)
  const final=await settled()
  assert.ok(final.gateway.rows.find(r=>r.id==='g1')?.rerouted>0,'未上报故障转交')
  assert.equal(final.orders,initial+count)
  for(const z of sites){
    const startup=compose('logs','xlx'+z).split('\n').filter(l=>l.includes('核查工作库启动变更'))
    assert.equal(startup.length,0,'副本启动时产生未确认写入')
  }
  log('通过',{initial,newOrders:count,replays:dups,requests:events.length,errors:events.filter(n=>n>=500),
    nodes:final.nodes.map(n=>({id:n.id,orders:n.storage.orders,seq:n.seq,hash:n.hash}))})
}catch(e){
  log('失败',{message:e.message.slice(0,230)})
  for(const slot of ['xlxa','xlxb','xlxc','gatea']){
    try{console.error(compose('logs','--tail=35',slot).replaceAll(token,'***').split('\n').filter(l=>!l.includes('"level"')).slice(-9).join('\n').slice(-1250))}catch{}
  }
  process.exitCode=1
}finally{
  compose('down','--volumes','--timeout','6')
  log('已清理独立演练项目',{id})
}
