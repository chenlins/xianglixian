// Only aggregates. Never retain request bodies, nonces or customer fields.
// v7.3 and older samples omit the service gate; missing does not mean false.
export function failoverMetrics(){
  const http=new Map(),ongoing=new Map(),windows=[]
  let gaps=0,last=0
  function close(zone,end,observed){
    const w=ongoing.get(zone)
    if(!w)return
    ongoing.delete(zone)
    const seconds=Math.round((end-w.start)/100)/10
    if(seconds<10&&w.maxLag<2&&!w.offline&&!w.withdrawn)return
    windows.push({zone,from:new Date(w.start).toISOString(),to:new Date(end).toISOString(),observed,seconds,
      offlineSamples:w.offline,withdrawnSamples:w.withdrawn,maxLag:w.maxLag,peakPending:w.peak})
    windows.sort((x,y)=>y.seconds-x.seconds)
    if(windows.length>30)windows.pop()
  }
  function sample(r){
    const t=Date.parse(r.at)
    if(!Number.isFinite(t)||t<last)return
    if(!Array.isArray(r.n)||last&&t-last>15000){
      gaps++
      for(const z of ongoing.keys())close(z,last,'采样中断')
    }
    last=t
    if(!Array.isArray(r.n))return
    for(const [z,up,lag,pending,,,matched,,,serving] of r.n){
      if(!['a','b','c'].includes(z))continue
      if(up&&lag===0&&matched!==false&&serving!==false){close(z,t,'观测恢复');continue}
      const w=ongoing.get(z)||{start:t,maxLag:0,offline:0,withdrawn:0,peak:0}
      w.maxLag=Math.max(w.maxLag,lag||0)
      w.peak=Math.max(w.peak,pending||0)
      if(!up)w.offline++
      else if(serving===false)w.withdrawn++
      ongoing.set(z,w)
    }
  }
  function error(r,status){
    if(![502,503,504].includes(Number(status)))return
    const name=[r.zone,r.op,status].join(' ')
    const m=http.get(name)||{name,count:0,empty:0,over12s:0,over29s:0,maxMs:0,first:r.at}
    m.count++;m.last=r.at
    if(r.bytes===0)m.empty++
    if(r.ms>=12000)m.over12s++
    if(r.ms>=29000)m.over29s++
    m.maxMs=Math.max(m.maxMs,r.ms||0)
    http.set(name,m)
  }
  function finish(){
    for(const z of ongoing.keys())close(z,last,'末次采样尚未恢复')
    return {http:[...http.values()],gaps,windows,
      note:'UTC 时间。仅展示最长 30 段失联、摘流或落后，忽略少于 10 秒且只落后 1 版的瞬时变化。采样中断不判为恢复。旧记录未记录接单状态时只看心跳和同步。窗口与错误时间相近不能单独证明因果。'}
  }
  return {sample,error,finish}
}
