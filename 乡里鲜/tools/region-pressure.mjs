import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {test,ready,complete} from './vm.mjs'
import {dateStr} from '../src/public/domain.js'

const sites=['a','b','c']
function summary(samples,start){
  const ms=samples.map(x=>x.ms).sort((a,b)=>a-b)
  const ok=samples.filter(x=>x.status===200)
  const seconds=(performance.now()-start)/1000
  const percentile=p=>Math.round(ms[Math.ceil(ms.length*p)-1]||0)
  return {sent:samples.length,ok:ok.length,errors:ms.length-ok.length,seconds:+seconds.toFixed(2),
    successPerSecond:+(ok.length/seconds).toFixed(2),p50:percentile(.50),p95:percentile(.95),p99:percentile(.99),
    retries:samples.reduce((n,x)=>n+(x.conflicts||0),0),maxBatch:Math.max(0,...ok.map(x=>x.batch)),
    sites:sites.map(id=>ok.filter(x=>x.id===id).length)}
}
// The endpoint, book, identities and private VM ports are deliberately fixed.
// Never point an automated load test at the operator's own store.
export async function pressure(lab,password,setupPassword){
  assert.equal(lab.base,lab.compare73?36186:lab.compare72?35186:lab.compare71?34186:lab.standalone70?33186:32186)
  assert.equal(lab.regional,true)
  let auth
  async function request(port,path,body,zone){
    const start=performance.now(),origin='http://127.0.0.1:'+(lab.standalone70?lab.port(port,zone):lab.base+port)
    try{
      const r=await fetch(origin+path,{method:body?'POST':'GET',headers:{origin,'content-type':'application/json',
        ...(auth&&port===0?{authorization:'Bearer '+auth}:{}),...(zone?{'x-xlx-zone':zone}:{})},
        body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(35000)})
      const h=k=>r.headers.get('x-xlx-'+k)
      const text=await r.text()
      let data
      try{data=JSON.parse(text)}catch{data={error:'无有效内容 HTTP '+r.status};assert.ok(!r.ok)}

      if(!r.ok)lab.failure?.({zone,op:body?.op||body?.action||path,nonce:body?.nonce,status:r.status,error:data.error,bytes:text.length,ms:Math.round(performance.now()-start)})
      if(r.ok)assert.equal(lab.standalone70?zone||'a':h('site'),h('executor'))
      return {ms:performance.now()-start,status:r.status,data,id:lab.standalone70?h('node'):h('site'),batch:+h('batch'),conflicts:+h('conflicts')}
    }catch(e){
      if(e.code==='ERR_ASSERTION')throw e
      lab.failure?.({zone,op:body?.op||body?.action||path,nonce:body?.nonce,status:0,error:e.cause?.code||e.name,ms:Math.round(performance.now()-start)})
      return {ms:performance.now()-start,status:0,data:{error:e.name}}
    }
  }
  async function admin(path,body){
    let r=await request(0,path,body)
    for(let i=0;lab.verify&&[0,502,503,504].includes(r.status)&&i<8;i++){
      await new Promise(done=>setTimeout(done,4000))
      await lab.waitReady()
      if(body?.action==='setup'){
        const check=await request(0,path,{action:'state'})
        if(check.status!==200)continue
        if(!check.data.setup)body={action:'login',login:'owner',password:setupPassword}
      }
      r=await request(0,path,body)
    }
    assert.equal(r.status,200,r.data.error)
    return r.data
  }
  const initial=await admin('/session',{action:'state'})
  assert.ok(initial.regions&&initial.mesh)
  if(password)assert.ok(!initial.setup)
  else assert.ok(initial.setup,'只在新建的临时集群执行')
  auth=(await admin('/session',{name:'压测店主',action:password?'login':'setup',login:'owner',password:password||setupPassword||randomUUID()})).token
  const state=async()=>lab.verify?{db:await lab.verify()}:admin('/api/demo')
  const firstDb=(await state()).db,before=firstDb.total??firstDb.orders.length
  const base=await ready(lab,complete)
  const mark=randomUUID(),orders=[],confirmed=new Map(),reports=[],transient=[]
  const make=i=>({op:'submit',token:randomUUID(),nonce:randomUUID(),store:1,date:dateStr(),name:'模拟顾客'+i,
    community:'验收小区',phone:String(18000010000+i),note:mark,sum:13800,items:[{kind:'chicken',count:1,label:'只',size:0,price:13800}]})
  const records=[]
  async function run(name,n,width,task){
    const start=performance.now(),samples=[]
    let pos=0
    await Promise.all(Array.from({length:width},async()=>{
      for(;;){
        const i=pos++
        if(i>=n)return
        const r=await task(i,sites[i%3])
        samples.push(r)
      }
    }))
    const report={name,width,...summary(samples,start)}
    reports.push(report);lab.results?.(report)
    console.log(JSON.stringify(report))
    if(report.errors)console.log('失败状态',samples.filter(x=>x.status!==200).slice(0,5).map(x=>[x.status,x.data.error]))
    return samples
  }
  await run('门店读取',240,24,(_,zone)=>request(2,'/api/demo',{op:'points'},zone))
  const start=await ready(lab,complete)
  for(const [width,n] of [[6,36],[12,120],[24,240]]){
    if(lab.verify)await lab.waitReady()
    await run('独立下单',n,width,async(_,zone)=>{
      const p=make(orders.length)
      orders.push(p)
      const r=await request(1,'/api/demo',p,zone)
      if(r.status===200){
        assert.ok(r.data.submitted)
        confirmed.set(p.nonce,r.data.submitted)
        records.push(p)
      }else if([0,502,503,504].includes(r.status))transient.push(p)
      return r
    })
  }
  const end=await ready(lab,complete,lab.verify?240000:100000)
  const written=end.feed.bytes-start.feed.bytes
  const unique=end.seq-start.seq
  assert.ok(records.length>0)
  await run('重提已确认订单',60,12,async(i,zone)=>{
    const p=records[i%records.length]
    const r=await request(1,'/api/demo',p,zone)
    if(r.status===200)assert.equal(r.data.submitted,confirmed.get(p.nonce))
    return r
  })
  // Explicit, separate recovery pass for this isolated order workload only.
  // After a majority read, replay absent orders using the original nonce,
  // identity and payload. Never resubmit payments or refunds here.
  const raw=reports.slice()
  const snapshot=(await state()).db.orders.filter(o=>o.note.includes(mark))
  const first=new Map(snapshot.map(o=>[o.web.nonce,o.id]))
  const firstConfirmed=confirmed.size
  assert.equal(snapshot.length,first.size)
  for(const [nonce,id] of confirmed)assert.equal(first.get(nonce),id)
  const missing=transient.filter(p=>!first.has(p.nonce))
  const recoveredByQuery=transient.length-missing.length
  for(const p of transient)if(first.has(p.nonce))confirmed.set(p.nonce,first.get(p.nonce))
  if(missing.length){
    await run('核账后按原标识重提未入账订单',missing.length,Math.min(missing.length,4),async(i,zone)=>{
      const p=missing[i]
      let r=await request(1,'/api/demo',p,zone)
      for(let j=0;lab.verify&&[0,502,503,504].includes(r.status)&&j<3;j++){
        await lab.waitReady()
        r=await request(1,'/api/demo',p,zone)
      }
      if(r.status===200){
        assert.ok(r.data.submitted)
        confirmed.set(p.nonce,r.data.submitted)
      }
      return r
    })
  }
  const lastDb=(await state()).db,actual=lastDb.orders
  const selected=actual.filter(o=>o.note.includes(mark))
  const names=new Map(selected.map(x=>[x.web.nonce,x.id]))
  const duplicate=selected.length-names.size
  const lost=[...confirmed].filter(([nonce,id])=>names.get(nonce)!==id).length
  const ambiguous=selected.filter(x=>!confirmed.has(x.web.nonce)).length
  assert.equal((lastDb.total??actual.length)-before,selected.length)
  assert.equal(duplicate,0)
  assert.equal(lost,0)
  assert.equal(new Set(confirmed.values()).size,confirmed.size)
  const stable=await ready(lab,complete)
  assert.ok(stable.active&&stable.nodes.every(x=>x.matched&&x.hash===stable.hash))
  assert.equal(stable.feed.shards.length,16)
  assert.ok(stable.nodes.every(x=>x.writes.total>0))
  assert.ok(stable.feed.bytes>base.feed.bytes)
  const result={reports,firstConfirmed,firstActual:first.size,recoveredByQuery,replayed:missing.length,confirmed:confirmed.size,actual:selected.length,duplicate,lost,ambiguous,commits:unique,bytes:written,
    perOrder:Math.round(written/first.size),seq:stable.seq,hash:stable.hash,shards:stable.feed.shards.length,
    nodes:stable.nodes.map(x=>({site:x.id,matched:x.matched,performance:x.performance}))}
  lab.results?.(result)
  console.log('核对结果',JSON.stringify(result))
  assert.equal(confirmed.size,orders.length,'核账后仍有下单请求未完成')
  assert.ok(raw.filter(x=>x.name!=='独立下单').every(x=>!x.errors),'读取或重提失败')
  if(transient.length)console.warn('首轮有未确认请求，请单独查看各并发档位的失败率与核账后重提结果')
  assert.equal(ambiguous,0)
  return result
}
if(process.argv[1]===fileURLToPath(import.meta.url))await test(true,undefined,lab=>pressure(lab))
