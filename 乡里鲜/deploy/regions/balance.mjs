// Extra path cost (milliseconds) for the three simulated client origins.
const distance={a:[0,48,38],b:[48,0,35],c:[38,35,0]}
export const ids=['a','b','c']
export function cost(x,origin){
  const geo=ids.includes(origin)?distance[origin][ids.indexOf(x.id)]:0
  const busy=Math.max(0,x.cpu-55)*2.5+x.inflight*15+Math.max(0,x.pending-1)*10
  return Math.max(1,x.rtt)+geo+busy
}
export function choose(rows,origin,previous){
  const candidates=rows.filter(x=>x.ready)
  if(!candidates.length)return
  if(ids.includes(origin)){
    const best=candidates.reduce((a,b)=>cost(a,origin)<=cost(b,origin)?a:b)
    const old=candidates.find(x=>x.id===previous)
    return old&&cost(old,origin)<=cost(best,origin)+7?old:best
  }
  // Smooth weighted round robin when no location is known.
  let total=0,best
  for(const x of candidates){
    const weight=1/(8+cost(x))
    total+=weight
    x.credit=(x.credit||0)+weight
    if(!best||x.credit>best.credit)best=x
  }
  best.credit-=total
  return best
}
export function createBalance(saved={}){
  const events=saved.events?.slice(0,100)||[],paths={},rows=ids.map(id=>{
    const before=saved.rows?.find(x=>x.id===id)
    return {id,ready:false,rtt:0,cpu:0,pending:0,inflight:0,total:before?.total||0,errors:before?.errors||0,
      kinds:before?.kinds||[0,0,0,0],successes:0,credit:0,samples:[],seen:[]}
  })
  let availability='',started=false
  const record=event=>{events.unshift({at:Date.now(),...event});events.length=Math.min(events.length,100)}
  function update(x,reading){
    if(!reading){x.successes=0;x.credit=0;return}
    x.cpu=reading.cpu;x.pending=reading.pending
    x.rtt=x.successes?Math.round(.55*x.rtt+.45*reading.rtt):reading.rtt
    x.successes=Math.min(2,x.successes+1)
  }
  function reconcile(allowed){
    for(const x of rows)x.ready=allowed.includes(x.id)&&x.successes>=2
    const next=rows.filter(x=>x.ready).map(x=>x.id).join('')
    if(next!==availability){
      const reason=!started?'启动接入':!next?'暂停调度':!availability?'重新接入':
        [...availability].some(id=>!next.includes(id))?'机房摘除':'恢复接入'
      record({from:availability,to:next,reason})
      availability=next
      started=true
    }
  }
  function begin(kind,origin,exclude){
    const key=kind+'-'+origin,prev=paths[key]
    const x=choose(exclude?rows.filter(r=>r.id!==exclude):rows,origin,prev)
    if(!x)return
    if(ids.includes(origin)){
      if(prev&&prev!==x.id){
        const old=rows.find(y=>y.id===prev)
        const reason=!old.ready?'故障接管':x.id===origin?'就近回切':
          cost(old,origin)-old.rtt>cost(x,origin)-x.rtt?'负载分流':'链路择优'
        record({origin,kind,from:prev,to:x.id,reason})
      }
      paths[key]=x.id
    }
    x.total++;x.inflight++;x.kinds[kind]++
    x.seen.push(Date.now())
    const start=performance.now()
    let ended=false
    return {id:x.id,finish(ok){
      if(ended)return
      ended=true;x.inflight--
      if(!ok)x.errors++
      x.samples.push(Math.round(performance.now()-start))
      if(x.samples.length>100)x.samples.shift()
    }}
  }
  function summary(){
    const now=Date.now()
    return {now,events,rows:rows.map(({id,ready,rtt,cpu,pending,inflight,total,errors,kinds,samples,seen})=>{
      while(seen.length&&seen[0]<now-60000)seen.shift()
      const sorted=samples.slice().sort((a,b)=>a-b)
      return {id,ready,rtt,cpu,pending,inflight,total,errors,kinds,minute:seen.length,
        p95:sorted.length?sorted[Math.ceil(sorted.length*.95)-1]:null}
    })}
  }
  return {begin,summary,rows,update,reconcile}
}
