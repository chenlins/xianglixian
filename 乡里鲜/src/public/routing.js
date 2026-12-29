// 内部节点编号用正数表示自提门店，用负数表示仓库。所有方向分别存储。
const check=(v,m)=>{if(!v)throw Error(m)}
const numeric=(x,lo,hi)=>Number.isFinite(x)&&x>=lo&&x<=hi
const int=(n,lo=0,hi=1e8)=>Number.isSafeInteger(n)&&n>=lo&&n<=hi
const minute=t=>/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(t)&&Number.isFinite(Date.parse(t+'Z'))&&new Date(t+'Z').toISOString().slice(0,16)===t
const clock=(start,sec)=>new Date(Date.parse(start+'Z')+Math.ceil(sec/60)*60000).toISOString().slice(0,16)
const uniq=xs=>[...new Set(xs)]
export const baseRules={mode:'mixed',goal:'balanced',fuel100:8,price:7.5,hourly:24,wear:0.2,wait:8,ratio:1.35,speed:32,age:24,deadline:'18:00'}
export const sourceNames={amap:'高德驾车',manual:'手工路段',estimate:'离线估算'}
export const goals={balanced:'时间与费用均衡',fast:'耗时优先',cheap:'费用优先'}
export const mapActive=b=>!!b.routing&&b.routing.rules.mode!=='off'
export const km=m=>(m/1000).toFixed(2)
export const minutes=s=>Math.ceil(s/60)
export const coordinate=p=>p.lng+','+p.lat
export const mapLink=(p,label)=>'https://uri.amap.com/marker?position='+coordinate(p)+'&name='+encodeURIComponent(label)+'&coordinate=gaode&callnative=1'
export const navigation=(p,q)=>'https://uri.amap.com/navigation?from='+coordinate(p)+'&to='+coordinate(q)+'&mode=car&coordinate=gaode&callnative=1'
export function nodes(b){
  return [...(b.network?.warehouses||[{id:1,name:'默认仓',address:''}]).map(w=>({id:-w.id,name:w.name,address:w.address})),
    ...b.stores.map(s=>({id:s.id,name:s.name,address:s.address}))]
}
export function routingDefaults(b){
  const points=(b.routeBook?.points||[]).map(p=>({...p,id:p.id||-1}))
  return {rules:{...baseRules},points,roads:[]}
}
function rules(x){
  check(x&&['off','mixed','strict'].includes(x.mode)&&Object.hasOwn(goals,x.goal)&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x.deadline),'请选择计算策略和普通订单送达时间')
  for(const [k,lo,hi] of [['fuel100',0,100],['price',0,100],['hourly',0,999],['wear',0,99],['wait',0,180],['ratio',1,4],['speed',1,150],['age',1,168]])
    check(numeric(x[k],lo,hi),'请核对车辆成本、服务时间、路网有效期和估算速度')
  return Object.fromEntries(Object.keys(baseRules).map(k=>[k,x[k]]))
}
function point(x){
  check(Number.isSafeInteger(x.id)&&x.id!==0&&numeric(x.lng,-180,180)&&numeric(x.lat,-90,90)&&(x.lng||x.lat),'请填写有效经纬度')
  return {id:x.id,lng:+x.lng.toFixed(6),lat:+x.lat.toFixed(6)}
}
function edge(x){
  const {a,b,meters,seconds,toll,source,at}=x
  check(Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a!==b&&int(meters,0,18000000)&&int(seconds,0,1728000)&&int(toll)&&
    (meters===0||seconds>0)&&Object.hasOwn(sourceNames,source),'距离、时间或收费无效')
  check(source!=='amap'||int(at,1,Date.now()+60000),'路况采集时间无效')
  return {a,b,meters,seconds,toll,source,...(source==='amap'?{at}:{})}
}
export function readRouting(b,input){
  if(!input)return
  const ids=new Set(nodes(b).map(n=>n.id))
  const points=input.points.map(point)
  check(points.every(p=>ids.has(p.id))&&uniq(points.map(x=>x.id)).length===points.length,'坐标重复或站点不存在')
  const seen=new Set(),valid=new Set(points.map(x=>x.id))
  const roads=input.roads.map(raw=>{
    const r=edge(raw),key=[r.a,r.b,r.source].join('/')
    check(valid.has(r.a)&&valid.has(r.b)&&r.source!=='estimate'&&!seen.has(key),'路段重复或站点缺失')
    seen.add(key);return r
  })
  b.routing={rules:rules(input.rules),points,roads}
}
export const roadSync=Symbol('verifiedAmap')
export function mapChange(b,a){
  const old=b.routing||routingDefaults(b)
  if(a.action==='settings'){
    const next=a.p.points.map(point)
    const unchanged=new Set(next.filter(x=>old.points.some(y=>y.id===x.id&&y.lat===x.lat&&y.lng===x.lng)).map(x=>x.id))
    readRouting(b,{rules:a.p.rules,points:next,roads:old.roads.filter(x=>unchanged.has(x.a)&&unchanged.has(x.b))})
  }else if(a.action==='road'){
    const {a:from,b:to}=a.p
    const roads=old.roads.filter(x=>x.source!=='manual'||x.a!==from||x.b!==to)
    if(!a.remove)roads.push({...a.p,source:'manual'})
    readRouting(b,{...old,roads})
  }else{
    check(a.action==='sync'&&a[roadSync]===true,'请由服务端获取高德路网')
    const pairs=new Set(a.edges.map(x=>x.a+'/'+x.b))
    readRouting(b,{...old,roads:[...old.roads.filter(x=>x.source!=='amap'||!pairs.has(x.a+'/'+x.b)),...a.edges]})
  }
}
export const freshRoad=(r,x,now=Date.now())=>x.source!=='amap'||now-x.at<=r.age*3600000
export function graph(b,now=Date.now()){
  const {points,roads,rules:r}=b.routing
  const map=new Map(points.map(x=>[x.id,x])),by=new Map()
  for(const x of roads)if(freshRoad(r,x,now)){
    const k=x.a+'/'+x.b
    if(!by.has(k)||x.source==='manual')by.set(k,x)
  }
  return (a,dest)=>{
    const k=a+'/'+dest
    if(by.has(k))return by.get(k)
    const p=map.get(a),q=map.get(dest)
    if(!p||!q||r.mode==='strict')return null
    const rad=Math.PI/180,h=Math.sin((p.lat-q.lat)*rad/2)**2+Math.cos(p.lat*rad)*Math.cos(q.lat*rad)*Math.sin((p.lng-q.lng)*rad/2)**2
    const meters=Math.round(12742000*Math.asin(Math.min(1,Math.sqrt(h)))*r.ratio)
    const leg={a,b:dest,meters,seconds:Math.ceil(meters*3.6/r.speed),toll:0,source:'estimate'}
    by.set(k,leg)
    return leg
  }
}
const fee=(r,m,s,toll)=>({fuel:Math.round(m*r.fuel100*r.price/1000),labor:Math.round(s*r.hourly/36),other:Math.round(m*r.wear/10),toll})
const total=x=>x.fuel+x.labor+x.toll+x.other
// 均衡策略在现金成本上再计每小时 30 元的时间价值，只参与排序。
function score(r,m,s,toll){
  const cost=total(fee(r,m,s,toll))
  return r.goal==='fast'?s+cost/1e9:cost+(r.goal==='cheap'?s/1e8:s*3000/3600)
}
export function candidates(b,store,priority){
  if(!mapActive(b)||!store)return priority.map(id=>({id}))
  const read=graph(b),r=b.routing.rules
  const rows=priority.map(id=>{
    const leg=read(-id,store)
    if(!leg)return {id}
    const {meters:m,seconds:s,toll}=leg
    return {id,leg,cost:total(fee(r,m,s,toll)),score:score(r,m,s,toll)}
  })
  return rows.sort((a,d)=>(a.score??Infinity)-(d.score??Infinity))
}
export function quoteOf(x){
  if(!x?.leg)return
  const {meters,seconds,source}=x.leg
  return {meters,seconds,source,cost:x.cost}
}
export function readQuote(x){
  const {meters,seconds,source,cost}=x
  check(int(meters)&&int(seconds)&&int(cost,0,1e10)&&Object.hasOwn(sourceNames,source),'发货仓估算数据无效')
  return {meters,seconds,source,cost}
}
export function ranked(b,store,priority){
  const list=candidates(b,store,priority)
  if(mapActive(b)&&b.routing.rules.mode==='strict'&&store){
    const ids=list.filter(x=>x.leg).map(x=>x.id)
    check(ids.length,'该门店缺少有效道路数据，请同步高德路网或补录路段')
    return ids
  }
  return list.map(x=>x.id)
}
function evaluate(r,start,legs,deadlines,back){
  let meters=0,seconds=0,toll=0,drive=0,late=0,over=0
  const arrivals=[]
  for(const [i,l] of legs.entries()){
    meters+=l.meters;toll+=l.toll;seconds+=l.seconds;drive+=l.seconds
    const end=back&&i===legs.length-1
    const at=clock(start,seconds)
    const due=deadlines.get(l.b)
    const delay=due?Math.max(0,(Date.parse(at+'Z')-Date.parse(due+'Z'))/60000):0
    if(delay>0){late++;over+=delay}
    arrivals.push({id:l.b,at,delay,due:due||''})
    if(!end)seconds+=r.wait*60
  }
  const costs=fee(r,meters,seconds,toll)
  return {meters,seconds,toll,drive,late,over,costs,amount:total(costs),arrivals,end:clock(start,Math.max(60,seconds)),
    estimated:legs.some(l=>l.source==='estimate'),rank:score(r,meters,seconds,toll)}
}
function bestOrder(shops,pickups,read,back,limits,r,start){
  const origin=pickups[0],last=pickups.at(-1)
  const edges=ids=>ids.slice(1).map((s,i)=>read(ids[i],s))
  const fixed=edges(pickups)
  check(fixed.every(Boolean),'缺少集货仓之间的路段')
  const costs=new Map(shops.map(k=>[k,(Date.parse(limits.get(k)+'Z')-Date.parse(start+'Z'))/1000]))
  let winner,result
  const compare=(a,b)=>a.late-b.late||a.over-b.over||a.rank-b.rank||a.meters-b.meters
  function test(ids){
    let m=0,s=0,t=0,late=0,over=0
    function add(l){m+=l.meters;s+=l.seconds;t+=l.toll}
    for(const l of fixed){add(l);s+=r.wait*60}
    let prev=last
    for(const id of ids){
      const l=read(prev,id)
      if(!l)return
      add(l)
      if(s>costs.get(id)){late++;over+=Math.ceil((s-costs.get(id))/60)}
      s+=r.wait*60;prev=id
    }
    if(back){
      const l=read(prev,origin)
      if(!l)return
      add(l)
    }
    const q={meters:m,late,over,rank:score(r,m,s,t)}
    if(!result||compare(q,result)<0){winner=ids.slice();result=q;return true}
  }
  test(shops)
  if(shops.length<=7){
    const walk=(part,left)=>{
      if(!left.length){test(part);return}
      for(const id of left)walk([...part,id],left.filter(i=>i!==id))
    }
    walk([],shops)
  }else{
    const ids=[],pool=[...shops]
    while(pool.length){
      const weight=id=>{
        const l=read(ids.at(-1)??last,id)
        return l?score(r,l.meters,l.seconds,l.toll):Infinity
      }
      pool.sort((a,b)=>weight(a)-weight(b))
      ids.push(pool.shift())
    }
    test(ids)
    test([...shops].sort((a,b)=>costs.get(a)-costs.get(b)))
    if(winner)for(let round=0;round<5;round++){
      let better=false
      for(let i=0;i<shops.length-1;i++)for(let j=i+1;j<shops.length;j++){
        const q=winner.slice()
        q.splice(i,j-i+1,...q.slice(i,j+1).reverse())
        if(test(q))better=true
      }
      if(!better)break
    }
  }
  check(winner,'当前路网不能覆盖全部门店，请补全坐标及路段，或分车配送')
  return winner
}
export function pickupNodes(docs){
  return uniq(docs.flatMap(d=>d.live.map(o=>-(o.wh||1)))).sort((a,b)=>b-a)
}
export function planRoute(db,docs,{stops,start,back,origin},optimize=false,roads=null){
  check(mapActive(db)&&docs.length&&minute(start),'请先设置地图、选择配送单和出发时间')
  const r=db.routing.rules,read=roads||graph(db),pickups=pickupNodes(docs)
  check(pickups.includes(origin),'请选择本车装货的出发仓')
  const pending=pickups.filter(id=>id!==origin),warehouses=[origin]
  while(pending.length){
    const cost=id=>{const l=read(warehouses.at(-1),id);return l?score(r,l.meters,l.seconds,l.toll):Infinity}
    pending.sort((a,b)=>cost(a)-cost(b))
    warehouses.push(pending.shift())
  }
  const deadlines=new Map()
  for(const d of docs)if(!deadlines.has(d.store)||d.g.pickup<deadlines.get(d.store))deadlines.set(d.store,d.g.pickup)
  check(stops.length===deadlines.size&&stops.every(s=>deadlines.has(s))&&uniq(stops).length===stops.length,'配送门店有变化，请重选')
  if(optimize)stops=bestOrder(stops,warehouses,read,back,deadlines,r,start)
  const path=[...warehouses,...stops,...(back?[origin]:[])]
  const legs=path.slice(1).map((id,i)=>read(path[i],id))
  check(legs.every(Boolean),'请补全仓库和门店坐标。严格模式还须补全有效路段')
  const points=path.slice(0,back?-1:undefined).map(id=>db.routing.points.find(p=>p.id===id))
  return {rules:{...r},warehouses,stops:[...stops],legs,points,...evaluate(r,start,legs,deadlines,back)}
}
export function restoreJourney(t,raw,rows){
  const j=raw.journey
  if(!j)return
  const {warehouses,stops}=j,r=rules(j.rules)
  check(warehouses.length&&uniq(warehouses).length===warehouses.length&&warehouses.every(x=>Number.isSafeInteger(x)&&x<0)&&
    stops.length===t.stops.length&&stops.every((s,i)=>t.stops[i]===s),'车次装货仓或送货顺序不一致')
  const ids=[...warehouses,...stops],legs=j.legs.map(edge),points=j.points.map(point)
  check(points.length===ids.length&&points.every((p,i)=>p.id===ids[i])&&legs.length===ids.length-1+Number(t.back)&&
    legs.every((l,i)=>l.a===ids[i]&&l.b===(ids[i+1]??ids[0])),'路线起终点有误')
  const deadlines=new Map()
  for(const d of rows){
    const due=d.g.id<0?d.day+'T'+r.deadline:d.g.pickup
    if(!deadlines.has(d.store)||due<deadlines.get(d.store))deadlines.set(d.store,due)
  }
  const summary=evaluate(r,t.start,legs,deadlines,t.back)
  check(summary.end===t.end&&t.km===summary.meters/1000&&t.road===!summary.estimated&&j.amount===summary.amount&&j.seconds===summary.seconds,'车次里程、预计时间或费用不一致')
  t.journey={rules:r,warehouses:[...warehouses],stops:[...stops],legs,points,...summary}
}
export function etaFor(t,store){
  if(!t?.journey||t.cancelled)return ''
  const stop=t.journey.arrivals.find(x=>x.id===store)
  if(!stop)return ''
  const at=t.sent?clock(t.sent,(Date.parse(stop.at+'Z')-Date.parse(t.start+'Z'))/1000):stop.at
  return (t.journey.estimated?'估算到店 ':'预计到店 ')+at.replace('T',' ')
}

