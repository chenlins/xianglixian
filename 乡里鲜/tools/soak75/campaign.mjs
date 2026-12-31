import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {appendFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {stamp,save,zones,url,until} from './lab.mjs'

export const schedule=[['freeze',1800],['lag',28800],['network',57600]]
const zoneFor={freeze:'a',lag:'b',network:'c'}
const elapsed=t=>Math.round(performance.now()-t)
export async function lanes(count,width,fn){
  const a=new Array(count)
  let i=0
  const jobs=Array.from({length:width},async()=>{while(i<count){const n=i++;a[n]=await fn(n)}})
  const all=await Promise.allSettled(jobs)
  for(const x of all)if(x.status==='rejected')throw x.reason
  return a
}
export function compare(rows,known,initial){
  assert.equal(rows.length,3)
  const ids=new Set(),snapshot=new Map()
  for(const r of rows){
    assert.equal(r.total,initial+r.orders.length)
    assert.deepEqual(r.orders,rows[0].orders,'新增订单三站明细不一致')
  }
  for(const [nonce,id] of rows[0].orders){
    assert.ok(nonce&&id&&!ids.has(id)&&!snapshot.has(nonce),'订单标识重复或缺失')
    ids.add(id);snapshot.set(nonce,id)
  }
  for(const [k,v] of known)assert.equal(snapshot.get(k),v,'已确认订单缺失或编号变化')
  return snapshot
}
export function stats(samples){
  const ms=samples.map(x=>x.ms).sort((a,b)=>a-b)
  const pct=p=>ms[Math.ceil(ms.length*p)-1]??null
  return {sent:ms.length,ok:samples.filter(x=>x.ok).length,p50:pct(.50),p95:pct(.95),p99:pct(.99),max:ms.at(-1)}
}
const sql=small=>`const db=new (require('node:sqlite').DatabaseSync)('/state/replica.sqlite',{readOnly:true,timeout:5000})
db.exec('BEGIN')
const from=" FROM xl_records INDEXED BY xl_list WHERE book='demo' AND kind='orders' AND ended IS NULL"
const total=db.prepare("SELECT count(*) n"+from).get().n
const orders=[]
for(const {payload} of db.prepare("SELECT payload"+from+"${small?'':' AND pos<0'} ORDER BY pos").iterate()){
  const x=JSON.parse(payload)
  if(x.note?.includes('xlx75-'))orders.push([x.web?.nonce,x.id,require('node:crypto').createHash('sha256').update(payload).digest('hex')])
}
db.close()
console.log(JSON.stringify({total,orders}))`
export function campaign(lab,out,small,fast){
  const initial=small?180:1000000,mark='xlx75-'+randomUUID()
  const known=new Map(),issued=new Map(),pending=new Map(),faults=[]
  const count={requests:0,reads:0,checked:0,firstConfirmed:0,recoveredByQuery:0,replayed:0,duplicates:0,failures:0,redirected:0,statuses:{},faults}
  const read=[],write=[]
  let sampling=false,started=0,phase='加载基线',prior=0
  const log=(name,data)=>appendFileSync(join(out,name+'.jsonl'),JSON.stringify({at:stamp(),...data})+'\n')
  const report=(next=phase,extra={})=>{
    phase=next
    const item={phase,initial,at:stamp(),since:count.since,elapsed:started?Math.floor((performance.now()-started)/1000):0,
      orders:issued.size,confirmed:known.size,unknown:pending.size,...count,p95Read:stats(read).p95,p95Write:stats(write).p95,...extra}
    log('过程',item);save(join(out,'结果.json'),item)
    console.log(next,item.elapsed,item.orders,item.failures)
  }
  const observe=async()=>{
    if(sampling)return
    sampling=true
    try{
      const s=await lab.status()
      log('采样',{seq:s.seq,cut:s.feed.cut,arch:s.archive?.floor,leader:s.leader,gateways:s.gateway.rows.map(g=>[g.id,g.up,g.rerouted]),
        n:s.nodes.map(n=>[n.id,n.up,n.lag,n.performance?.pending,n.cold?.latest,n.cold?.error,n.matched,n.performance?.peak,n.error,n.serving,n.guard?.checks,n.supervisor,n.worker])})
    }catch{log('采样',{error:'status timeout'})}finally{sampling=false}
  }
  async function query(z,route=z,order,kind='first'){
    const gap=count.lastAttempt?Date.now()-Date.parse(count.lastAttempt):0
    count.maxGapMs=Math.max(count.maxGapMs||0,gap)
    if(gap>120000)count.interrupted=true
    count.lastAttempt=stamp()
    const op=order?'submit':'points',origin=url(route,order?1:2),t=performance.now()
    let status=0,data,site,executor,bytes=0,message
    try{
      const r=await fetch(origin+'/api/demo',{method:'POST',redirect:'error',headers:{origin,'content-type':'application/json','x-xlx-zone':z},
        body:JSON.stringify(order||{op}),signal:AbortSignal.timeout(35000)})
      status=r.status
      site=r.headers.get('x-xlx-node')
      executor=r.headers.get('x-xlx-executor')
      const body=await r.text()
      bytes=Buffer.byteLength(body)
      data=body?JSON.parse(body):{error:'HTTP 空响应'}
      if(!body&&r.ok)data=null
      message=data.error
    }catch(e){message=e.cause?.code||e.name}
    const ok=status===200&&!!data
    const row={zone:z,route,op,kind,site,executor,status,bytes,ms:elapsed(t),ok,nonce:order?.nonce}
    count.requests++
    if(ok){
      assert.ok(zones.includes(site)&&site===executor,'缺失或矛盾的执行节点')
      if(!order){assert.ok(data.stores?.length);count.reads++}
      else assert.ok(data.submitted)
      if(site!==z)count.redirected++
      const a=order?write:read
      a.push(row);if(a.length>1000)a.shift()
      log('分时请求',row)
    }else{
      count.failures++
      count.statuses[status]=(count.statuses[status]||0)+1
      log('请求异常',{...row,error:String(message||'无响应').slice(0,130)})
    }
    return {...row,key:data?.submitted}
  }
  function make(){
    const n=issued.size+1
    const p={op:'submit',token:randomUUID(),nonce:randomUUID(),store:1,date:new Date(Date.now()+28800000).toISOString().slice(0,10),
      name:'试买'+n,community:'测试区',phone:String(18003000000+n),note:mark,sum:13800,items:[{kind:'chicken',count:1,label:'只',size:0,price:13800}]}
    issued.set(p.nonce,p)
    return p
  }
  async function submit(z,route=z,p=make(),kind='first'){
    const result=await query(z,route,p,kind)
    if(result.ok){
      if(known.has(p.nonce)){assert.equal(known.get(p.nonce),result.key,'重放后编号变化');count.duplicates++}
      if(kind==='first')count.firstConfirmed++
      known.set(p.nonce,result.key);pending.delete(p.nonce)
    }else if(!known.has(p.nonce)){
      assert.ok([0,200,502,503,504].includes(result.status),'下单被业务拒绝 HTTP '+result.status)
      pending.set(p.nonce,p)
    }
    return result
  }
  async function audit(label,repair=true){
    for(let attempt=0;attempt<4;attempt++){
      const s=await until(lab.complete,small?150000:1200000)
      assert.ok(s.seq>=prior)
      const rows=zones.map(z=>JSON.parse(lab.compose('exec','-T','xlx'+z,'node','-e',sql(small))))
      const all=compare(rows,known,initial)
      assert.equal(s.orders,rows[0].total)
      for(const [k,id] of all){
        assert.ok(issued.has(k),'发现未发起的订单')
        if(!known.has(k)){count.recoveredByQuery++;known.set(k,id);pending.delete(k)}
      }
      prior=s.seq
      count.checked=all.size
      log('三地核账',{label,seq:s.seq,hash:s.hash,digest:s.feed.digest,leader:s.leader,
        sites:zones.map((z,i)=>({z,total:rows[i].total})),checked:all.size,unknown:pending.size,archive:s.archive?.floor})
      if(!pending.size){
        assert.equal(issued.size,all.size)
        return s
      }
      if(!repair||attempt===3)throw Error('核账仍有未决订单 '+pending.size)
      // A new three-site snapshot is required before EVERY retry. Only
      // synthetic demo orders are retried, never a payment or refund.
      const missing=[...pending.values()]
      await lanes(missing.length,3,async i=>{
        const p=missing[i];count.replayed++
        await submit(zones[i%3],'entry',p,'absent-after-check')
      })
    }
  }
  async function run(name,width,n,task){
    const start=performance.now()
    const samples=await lanes(n,width,i=>task(zones[i%3],i))
    const r={name,width,...stats(samples),seconds:elapsed(start)/1000,
      sites:zones.map(z=>samples.filter(x=>x.site===z&&x.ok).length)}
    log('分档',r);console.log(JSON.stringify(r))
    return r
  }
  async function burst(){
    const results=[]
    results.push(await run('门店读取',24,240,z=>query(z)))
    for(const [width,n] of [[6,36],[12,120],[24,240]]){
      results.push(await run('下单',width,n,z=>submit(z)))
      await audit('并发 '+width)
    }
    const saved=[...issued.values()]
    results.push(await run('原标识复查',12,60,(z,i)=>submit(z,z,saved[i],'duplicate')))
    const s=await audit('并发复核')
    assert.equal(s.orders,initial+396)
    save(join(out,'并发.json'),{...count,results,actual:known.size,duplicate:0,lost:0,ambiguous:pending.size,hash:s.feed.digest})
    report('并发核账完成')
  }
  async function fault(mode,leader=false){
    const before=await audit('故障前 '+mode),z=leader?before.leader:zoneFor[mode]
    const node=before.nodes.find(n=>n.id===z)
    const peers=zones.filter(x=>x!==z)
    const evidence={mode,z,leader:before.leader,seq:before.seq,old:node.supervisor,begin:stamp(),writes:0,reads:0}
    let restored=false,diverted,first,baseline=known.size,startedFault=performance.now()
    log('故障',{...evidence,event:'开始'})
    report('故障演练 '+mode)
    try{
      lab.inject(mode,node.supervisor,z)
      startedFault=performance.now()
      // Trigger B's next pull from another site before testing its gateway.
      if(mode==='lag')await submit('a')
      for(let turn=0;elapsed(startedFault)<(small?170000:1200000);turn++){
        const tick=performance.now(),age=elapsed(startedFault)
        if(mode==='network'&&!restored&&age>=20000){
          lab.link(true,z);restored=true
          log('故障',{mode,z,event:'恢复模拟链路',age})
        }
        const tooEarly=mode==='lag'&&age<(fast?4500:18000)||mode==='network'&&age<3500
        const dest=tooEarly?peers[turn%2]:z
        const route=mode==='network'?'entry':dest
        const jobs=[query(dest,route),query(peers[(turn+1)%2])]
        if(!diverted||turn%4===0)jobs.push(submit(dest,route))
        const samples=await Promise.all(jobs)
        for(const x of samples)if(x.ok){
          if(x.op==='points')evidence.reads++
          if(x.op==='submit'&&x.zone===z&&x.site!==z&&!restored){
            evidence.writes++
            if(!diverted){
              diverted=x.site;first=issued.get(x.nonce)
              evidence.tookMs=elapsed(startedFault)
              log('故障',{mode,z,event:'故障期间转交成功',to:diverted,ms:evidence.tookMs})
            }
          }
        }
        const s=await lab.status().catch(()=>null)
        const n=s?.nodes.find(x=>x.id===z)
        if(n&&(!n.up||!n.serving))evidence.withdrawn=true
        const changed=mode==='network'?restored:n?.supervisor&&n.supervisor!==node.supervisor
        if(changed&&n?.serving&&n.matched&&n.guard?.checks===2&&s.nodes.every(x=>x.up&&x.matched&&x.serving)){
          const again=first&&await submit(z,z,first,'duplicate')
          if(!again?.ok||again.site!==z){
            if(!first)throw Error('未记录故障期间的成功转交')
          }else{
            const final=await audit('故障后 '+mode)
            const events=final.nodes.find(x=>x.id===z).guard.events
            if(mode!=='network')assert.ok(events.some(x=>x.kind==='自动重启'&&x.at>=Date.parse(evidence.begin)-2000),'缺少自动重启记录')
            assert.ok(evidence.withdrawn&&diverted&&known.size>baseline&&evidence.reads>0,'未完整观测到故障与恢复')
            Object.assign(evidence,{to:diverted,healedMs:elapsed(startedFault),new:n.supervisor,seqAfter:final.seq,hash:final.feed.digest,
              leaderAfter:final.leader,orders:final.orders,events,passed:true})
            faults.push(evidence);log('故障',{...evidence,event:'核验回流成功'});report('持续读写中')
            return
          }
        }
        await wait(Math.max(0,3000-elapsed(tick)))
      }
      throw Error('故障恢复超时 '+mode)
    }finally{
      if(mode==='network'&&!restored)lab.link(true,z)
    }
  }
  async function soak(patch=false){
    let last=performance.now(),checkAt=last,turn=0
    started=last;count.since=stamp()
    report('持续读写中')
    if(small){
      await run('预演并发',6,9,z=>submit(z))
      if(patch)for(let i=0;i<3;i++)await fault('network',true)
      else for(const [mode] of schedule)await fault(mode)
    }else{
      const limit=86400000
      count.minutes=1440
      while(performance.now()-started<limit){
        if(existsSync(join(out,'停止测试.txt'))||existsSync(join(out,'../迁移后压测队列.json.stop')))throw Error('收到停止指令，未计为完成')
        const now=performance.now()
        if(now-last>120000)throw Error('读写循环中断超过两分钟，不能认定连续运行')
        last=now
        const next=schedule[faults.length]
        if(next&&now-started>=next[1]*1000){
          await fault(next[0]);last=performance.now();checkAt=last
          continue
        }
        const busy=turn%24===0
        const tasks=Array.from({length:6},(_,i)=>query(zones[i%3]))
        if(busy)for(let i=0;i<4;i++)tasks.push(submit(zones[i%3]))
        await Promise.all(tasks)
        if(busy&&known.size){
          const z=zones[(turn/24)%3]
          await submit(z,z,issued.get([...known.keys()].at(-1)),'duplicate')
        }
        if(!turn||pending.size||now-checkAt>=60000){
          await audit('定时核账')
          checkAt=performance.now();report('持续读写中')
        }
        turn++
        await wait(Math.max(0,5000-elapsed(now)))
      }
    }
    const s=await audit('终检')
    assert.equal(faults.length,3)
    if(!small){
      assert.equal(count.interrupted,undefined,'存在超过两分钟的无请求窗口')
      assert.ok(s.archive?.floor>=24&&s.nodes.every(n=>!n.cold?.error),'归档未核验')
      assert.ok(count.reads>0&&count.checked===issued.size)
    }
    report(small?'小样本预演通过':'已完成',{seq:s.seq,hash:s.feed.digest,archive:s.archive?.floor})
  }
  return {audit,burst,soak,observe,report}
}
