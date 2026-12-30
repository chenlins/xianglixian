// Only the synthetic database created by tools/seed-million.mjs is eligible.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {resolve,join} from 'node:path'
import {readFileSync,existsSync} from 'node:fs'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {dateStr,shift} from '../src/public/domain.js'
const folder=resolve('data/million-72')
const proof=JSON.parse(readFileSync(join(folder,'synthetic.json')))
assert.equal(proof.size,1000000)
const passwordFile=join(folder,'test-secret')
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
import {writeFileSync} from 'node:fs'
const secret=existsSync(passwordFile)?readFileSync(passwordFile,'utf8'):randomUUID()
if(!existsSync(passwordFile))writeFileSync(passwordFile,secret)
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,['--max-old-space-size=192','--import','./test/memory-probe.mjs','src/server.mjs'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,
    env:{...process.env,XLX_STRICT_PAGING:"1",XLX_NOTICE_TRIAL:'',XLX_PORT:String(port),XLX_DATA:folder,XLX_PAY_LIVE:'',XLX_PAY_DEMO:'on',XLX_WX_APPID:'',XLX_WX_SECRET:''}
  })
  service.stderr.pipe(process.stderr)
  await new Promise((yes,no)=>{
    const watchdog=setTimeout(()=>no(Error('测试服务启动超时')),75000)
    service.on('error',no)
    service.on('exit',()=>{clearTimeout(watchdog);no(Error('测试端口被占用或服务启动失败'))})
    let response=''
    service.stdout.setEncoding('utf8')
    service.stdout.on('data',s=>{
      response+=s
      if([0,1,2,3].every(i=>response.includes(base(i)))){clearTimeout(watchdog);yes()}
    })
  })
  const action=session||existsSync(join(folder,'test-setup'))?'login':'setup'
  const res=await globalThis.fetch(base(0)+'/session',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify({action,name:'测试店主',login:'owner',password:secret})})
  assert.equal(res.status,200)
  session=(await res.json()).token;writeFileSync(join(folder,'test-setup'),'1')
}
async function stop(){
  const proc=service
  if(!proc||proc.exitCode!==null||proc.signalCode)return
  const exit=once(proc,'exit')
  const watchdog=setTimeout(()=>proc.kill(),6000)
  try{await fetch(base(0)+'/quit',{method:'POST',headers:{'x-local-key':readFileSync(join(folder,'local.key'),'utf8')}})}
  catch{proc.kill()}
  await exit
  clearTimeout(watchdog)
}
const send=(n,body)=>fetch(base(n)+'/api/demo',{method:'POST',headers:{'content-type':'application/json',origin:base(n)},body:JSON.stringify(body)})
async function post(n,body,status=200){
  const res=await send(n,body)
  const data=await res.json()
  assert.equal(res.status,status,data.error)
  return data
}
async function contention(){
  const before=await get(full+'books')
  const baseline=before.orderCount
  const stream=await fetch(base(0)+'/export/demo?kind=orders&rev='+before.rev)
  assert.equal(stream.status,200)
  const copy=(async()=>{
    let rows=0,bytes=0
    for await(const chunk of stream.body){
      let pos=-1
      while((pos=chunk.indexOf(10,pos+1))!==-1)rows++
      bytes+=chunk.length
    }
    assert.equal(rows,baseline+1)
    return {snapshot:before.rev,rows,bytes}
  })()
  const reads=[]
  const readWork=Promise.all(Array.from({length:8},async()=>{
    for(let i=0;i<80;i++){
      const s=performance.now(),x=await fetch(base(0)+'/query/demo?limit=20')
      assert.equal(x.status,200)
      assert.equal((await x.json()).rows.length,20)
      reads.push(performance.now()-s)
    }
  }))
  const actions=Array.from({length:240},(_,i)=>({op:'submit',token:randomUUID(),nonce:randomUUID(),store:1,date:dateStr(),name:'压力测试'+i,phone:String(18001200000+i),community:'并发测试区',sum:13800,items:[{kind:'chicken',count:1,label:'只',size:0,price:13800}]}))
  const queue=actions.flatMap((a,i)=>i%4?[a]:[a,a]),times=[],ids=new Map()
  const begin=performance.now()
  await Promise.all(Array.from({length:16},async()=>{
    while(queue.length){
      const a=queue.shift(),start=performance.now()
      const result=await post(1,a)
      times.push(performance.now()-start)
      assert.ok(result.submitted)
      if(ids.has(a.nonce))assert.equal(result.submitted,ids.get(a.nonce))
      else ids.set(a.nonce,result.submitted)
    }
  }))
  const elapsed=performance.now()-begin
  assert.equal(ids.size,actions.length)
  assert.equal(new Set(ids.values()).size,actions.length)
  await readWork
  const p95=xs=>+xs.sort((a,b)=>a-b)[Math.floor(xs.length*.95)].toFixed(2)
  console.log(JSON.stringify({baseline,writeN:times.length,ms:Math.round(elapsed),unique:ids.size,writeP95:p95(times),readN:reads.length,readP95:p95(reads)}))
  const end=await get(full+'books')
  assert.equal(end.orderCount,baseline+ids.size)
  const raw=new DatabaseSync(join(folder,'shop.sqlite'),{readOnly:true})
  try{
    const lookup=raw.prepare("SELECT json_extract(payload,'$.web.nonce') nonce FROM xl_records WHERE book='demo' AND kind='orders' AND ended IS NULL AND entity=?")
    for(const [nonce,id] of ids)assert.equal(lookup.get(String(id)).nonce,nonce)
  }finally{raw.close()}
  console.log('pinned',await copy)
  assert.equal((await fetch(base(0)+'/export/demo?rev='+before.rev)).status,409)
}

const ts=Date.now()
async function get(path){
  const t=Date.now(),r=await fetch(base(0)+path),body=await r.text()
  assert.equal(r.status,200,path+' '+body.slice(0,380))
  console.log(path,body.length,Date.now()-t,'ms')
  return JSON.parse(body)
}
const full='/panel/demo?from=2000-01-01&to=2099-12-31&page='
const verify=s=>{for(const k of ['net','purchase','profit','fee'])assert.equal(s[k],proof.expected[k],k)}
async function stream(path,marker,count){
  const t=Date.now(),r=await fetch(base(0)+path)
  assert.equal(r.status,200)
  let rows=0,bytes=0,tail='',first=0
  const decoder=new TextDecoder()
  for await(const buf of r.body){
    if(!first)first=Date.now()-t
    const str=tail+decoder.decode(buf,{stream:true})
    let i=0,j
    while((j=str.indexOf(marker,i))!==-1){rows++;i=j+marker.length}
    tail=str.slice(Math.max(i,str.length-marker.length+1))
    bytes+=buf.length
  }
  console.log(path,{bytes,rows,first,ms:Date.now()-t})
  assert.equal(rows,count)
}
try{
  await boot();console.log('startup',Date.now()-ts,service.pid)
  if(process.argv.includes('--audit')){
    const range='/panel/demo?from='+shift(dateStr(),-6)+'&to='+dateStr()+'&page='
    const p=await get(range+'profit&basis=all')
    const o=await get(range+'orders')
    assert.equal(p.db.period.now.net,o.selection.sum.net)
    const data=await get(full+'orders')
    assert.ok(data.selection.count>=proof.size);verify(data.selection.sum)
    await get(full+'orders&pn=2');await get(full+'orders&pn=83000')
    const profiles=await get(full+'customers')
    assert.ok(profiles.db.profileRows.length)
    const c=await get(full+'customers&customer='+profiles.db.profileRows[0].id)
    assert.ok(c.db.orders.length<=25)
    await get('/daily/demo');await get('/forecast/demo');await get('/care/demo')
    const start=Date.now()
    await stream('/export/demo?kind=orders','\r\n',data.selection.count+1)
    console.log('audit OK',Date.now()-start)
  }else{
  if(!process.argv.includes('--writes')){
  const data=await get(full+'orders')
  console.log(data.selection.count,data.selection.sum)
  assert.equal(data.selection.count,proof.size);verify(data.selection.sum)
  assert.equal(data.db.orders.length,12)
  const next=await get(full+'orders&pn=2')
  assert.notEqual(next.db.orders[0].id,data.db.orders[0].id)
  await get(full+'orders&pn=83000')
  const r=await fetch(base(0)+'/api/demo')
  assert.equal(r.status,200)
  const reader=r.body.getReader()
  await reader.read();await reader.cancel()
  await stream('/api/demo','合成订单 ',proof.size-180)
  await stream('/export/demo?kind=orders','\r\n',proof.size+1)
  const f=await get(full+'finance')
  verify(f.db.analysis.sum)
  const p=await get(full+'profit&basis=all')
  console.log('profit',p.db.period.now)
  assert.equal(p.db.period.now.net,proof.expected.net)
  assert.equal(p.db.period.now.profit,proof.expected.profit-f.db.expenses.reduce((n,e)=>n+e.amount,0))
  await get(full+'customers')
  }
  await contention()
  }
  console.log('OK',Date.now()-ts)
}finally{await stop()}
