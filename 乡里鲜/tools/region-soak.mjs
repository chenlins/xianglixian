import {randomUUID} from 'node:crypto'
import {existsSync,mkdirSync,writeFileSync,renameSync,appendFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {test,ready,complete} from './vm.mjs'
import {dateStr} from '../src/public/domain.js'

export async function longRun(lab,{minutes=1440,password,drill=false,out}={}){
  assert.equal(lab.base,lab.compare73?36186:lab.compare72?35186:lab.compare71?34186:lab.standalone70?33186:32186)
  assert.equal(lab.regional,true)
  assert.ok(Number.isInteger(minutes)&&minutes>0&&minutes<=10080)
  const start=Date.now(),since=new Date(start).toISOString(),run=randomUUID(),zones=['a','b','c']
  const dir=out||resolve('data','soak',since.slice(0,19).replaceAll(':','-'))
  mkdirSync(dir,{recursive:true})
  const path=join(dir,'结果.json'),stop=join(dir,'停止测试.txt')
  let auth
  const totals={since,minutes,phase:'启动',reads:0,orders:0,duplicates:0,requests:0,failures:0,unknown:0,checked:0,p95Read:0,p95Write:0}
  const record=(phase,extra={})=>{
    const row={...totals,...extra,phase,at:new Date().toISOString(),elapsed:Math.floor((Date.now()-start)/1000)}
    writeFileSync(path+'.new',JSON.stringify(row,null,2))
    renameSync(path+'.new',path)
    appendFileSync(join(dir,'过程.jsonl'),JSON.stringify(row)+'\n')
    console.log(JSON.stringify(row))
  }
  const kept=new Map(),read=[],write=[]
  async function req(i,body,zone,path='/api/demo'){
    const origin='http://127.0.0.1:'+(lab.standalone70?lab.port(i,zone):lab.base+i),t=performance.now()
    totals.requests++
    try{
      const r=await fetch(origin+path,{method:body?'POST':'GET',headers:{origin,'content-type':'application/json','x-xlx-zone':zone,
        ...(i===0&&auth?{authorization:'Bearer '+auth}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(35000)})
      const text=await r.text()
      let x
      try{x=JSON.parse(text)}catch{throw Error('HTTP '+r.status+' Unexpected end, bytes '+text.length)}
      if(!r.ok)throw Error('HTTP '+r.status+' '+String(x.error||'').slice(0,60))
      if(i===1||i===2){
        const log=i===1?write:read
        log.push(Math.ceil(performance.now()-t));if(log.length>1000)log.shift()
        assert.equal(lab.standalone70?zone:r.headers.get('x-xlx-site'),r.headers.get('x-xlx-executor'))
      }
      return x
    }catch(e){totals.failures++;lab.failure?.({zone,op:body?.op||path,nonce:body?.nonce,ms:Math.round(performance.now()-t),error:(e.cause?.code||e.message).slice(0,120)});throw e}
  }
  // Bound recovery time, keep every unsuccessful attempt in the counters.
  // Never retry a failed invariant, a business rejection or an ambiguous payment.
  const transient=e=>e.code!=='ERR_ASSERTION'&&(/HTTP (502|503|504)|fetch failed|timeout|aborted|Unexpected token|Unexpected end/i.test(e.message)||e.name==='TimeoutError')
  const tolerate=async fn=>{
    const start=Date.now()
    for(let retry=0;;retry++){
      try{return await fn()}catch(e){
        if(!transient(e)||retry>=(lab.verify?62:8)||Date.now()-start>(lab.verify?900000:120000))throw e
        record('短暂异常，等待恢复',{retry:retry+1,reason:e.message.slice(0,75)})
        await wait(Math.min(15000,1500*2**retry))
      }
    }
  }
  let loginAt=Date.now()
  const db=async()=>{
    if(password&&Date.now()-loginAt>6*3600000){
      auth=(await tolerate(()=>req(0,{action:'login',login:'owner',password},'a','/session'))).token
      assert.ok(auth);loginAt=Date.now()
    }
    if(lab.verify)return lab.verify()
    return (await tolerate(()=>req(0,undefined,'a'))).db
  }
  const stores=async z=>{
    const result=await req(2,{op:'points'},z)
    assert.ok(result.stores.length)
    totals.reads++
  }
  const order=i=>({op:'submit',token:randomUUID(),nonce:randomUUID(),store:1,date:dateStr(),name:'长测'+i,community:'测试区',
    phone:String(18001000000+i),note:run,sum:13800,items:[{kind:'chicken',count:1,label:'只',size:0,price:13800}]})
  async function submit(p,z){
    const r=await req(1,p,z)
    assert.ok(r.submitted)
    if(kept.has(p.nonce)){
      assert.equal(r.submitted,kept.get(p.nonce).id)
      totals.duplicates++
    }else{
      kept.set(p.nonce,{id:r.submitted,p});totals.orders++
    }
  }
  const percentile=a=>a.length?[...a].sort((a,b)=>a-b)[Math.ceil(.95*a.length)-1]:0
  let initial,old
  async function check(phase,extra={}){
    const b=await db(),rows=b.orders.filter(x=>x.note.includes(run))
    const actual=new Map(rows.map(x=>[x.web.nonce,x.id]))
    assert.equal(new Set(rows.map(x=>x.id)).size,rows.length)
    assert.equal(rows.length,actual.size)
    assert.equal(b.total??b.orders.length,initial+rows.length)
    assert.equal(actual.size,kept.size)
    for(const [nonce,value] of kept)assert.equal(actual.get(nonce),value.id)
    const s=await ready(lab,complete,150000)
    assert.ok(s.nodes.every(n=>n.hash===s.hash&&n.seq===s.seq&&n.storage?.orders===(b.total??b.orders.length)))
    assert.ok(s.seq>=old.seq)
    const a=s.archive
    totals.checked=actual.size
    totals.p95Read=percentile(read);totals.p95Write=percentile(write)
    record(phase,{...extra,seq:s.seq,hash:s.hash,cleaned:a?.cleaned||0,archives:a?.count||0,
      hot:s.feed.bytes-(a?.bytes||0),sites:s.nodes.map(n=>({site:n.id,used:n.storage.used,rows:n.storage.rows,etcd:n.bytes,
        inUse:n.inUse,cold:n.cold.archives,snapshots:n.cold.snapshots,restored:n.cold.restored,lag:n.lag,error:n.cold.error}))})
    assert.ok(!s.nodes.some(n=>n.cold.error),'归档异常')
    return s
  }
  try{
    if(lab.verify&&!password)loginAt=Date.now()
    const state=await tolerate(()=>req(0,{action:'state'},'a','/session'))
    assert.ok(state.mesh&&state.regions&&!!state.setup===!password,'只能在独立测试盘运行')
    const action=password?'login':'setup'
    password??=randomUUID()
    auth=(await tolerate(()=>req(0,{action,login:'owner',name:'长测店主',password},'a','/session'))).token
    assert.ok(auth)
    const base=await db();initial=base.total??base.orders.length
    old=await ready(lab,complete)
    record('已启动',{initial,seq:old.seq})
    let i=0
    async function issue(z){
      const p=order(++i)
      await tolerate(async()=>{
      try{await submit(p,z)}catch(e){
        if(!transient(e))throw e
        totals.unknown++
        await wait(2200)
        const result=(await (lab.lookup?lab.lookup():db())).orders.filter(o=>o.web?.nonce===p.nonce)
        assert.ok(result.length<=1)
        if(result.length){kept.set(p.nonce,{id:result[0].id,p});totals.orders++}
        else await submit(p,z)
      }
      })
    }
    if(drill){
      const lost=zones.find(z=>z!==old.leader),survivors=zones.filter(z=>z!==lost)
      try{
        lab.ops('disconnect',lost)
        await ready(lab,s=>s.active&&s.nodes.filter(x=>x.up).length===2&&!s.nodes.find(n=>n.id===lost).up)
        for(let n=0;n<26;n++)await issue(survivors[n%2])
        const gone=await ready(lab,s=>s.active&&s.archive?.cleaned>old.seq,140000)
        record('离线期间已清理旧日志',{offline:lost,old:old.seq,cleaned:gone.archive.cleaned})
      }finally{lab.ops('recover',lost)}
      const after=await ready(lab,complete,180000)
      assert.ok(after.nodes.find(n=>n.id===lost).cold.restored>old.seq)
      await tolerate(()=>submit(kept.values().next().value.p,lost))
      await check('跨归档恢复通过',{offline:lost})
    }
    const until=Date.now()+60000*minutes
    let tick=0,burst=0,last=Date.now()
    // Sustained concurrent reads plus periodic bursts of independent orders.
    // Do not run unbounded full-speed writes against the small VM disks.
    while(Date.now()<until&&!existsSync(stop)){
      const cycle=performance.now()
      const busy=minutes<60?tick%3===0:tick%24===0
      const jobs=Array.from({length:6},(_,k)=>tolerate(()=>stores(zones[k%3])))
      if(busy)for(let k=0;k<4;k++)jobs.push(issue(zones[k%3]))
      const done=await Promise.allSettled(jobs)
      for(const result of done)if(result.status==='rejected')throw result.reason
      if(busy){
        const entry=[...kept.values()].at(-1)
        const zone=zones[burst++%3]
        await tolerate(()=>submit(entry.p,zone))
      }
      if(Date.now()-last>60000||!tick){
        await check('持续读写中')
        last=Date.now()
      }
      tick++
      await wait(Math.max(0,5000-(performance.now()-cycle)))
    }
    await check(existsSync(stop)?'已按要求提前停止':'已完成')
  }catch(e){record('失败',{error:String(e.message).slice(0,130)});throw e}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const minutes=Number(process.argv[2]||1440)
  assert.ok(Number.isInteger(minutes)&&minutes>=1&&minutes<=10080,'请输入 1 至 10080 分钟')
  process.env.XLX_SOAK_VM='1'
  await test(true,undefined,lab=>longRun(lab,{minutes,drill:true}))
}
