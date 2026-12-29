import {docsFor,pack,postCosts,tripNo,tripState} from './delivery.js'
import {minute,guardGroup,auditReservations} from './campaigns.js'
import {motorDepart,motorRun,refreshCosts} from './motor.js'
import {cargoOf,saveJob} from './scheduler.js'
import {getTransit,occupied,pending,rowKey} from './batches.js'
import {planRoute,graph,mapActive} from './routing.js'
import {problem} from './quality.js'
import {blockedWeight} from './weight.js'
export const verifiedRelay=Symbol('verified dispatch')
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const by=(xs,id)=>xs?.find(x=>x.id===id)
const uniq=xs=>[...new Set(xs)]
const advance=(time,minutes)=>new Date(Date.parse(time+'Z')+minutes*60000).toISOString().slice(0,16)
const active=(b,t)=>!t.cancelled&&(!t.sent||!['已签收','已终止'].includes(tripState(b,t)))
export function distance(a,b){
  const r=Math.PI/180
  const h=Math.sin((a.lat-b.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((a.lng-b.lng)*r/2)**2
  return Math.ceil(12742000*Math.asin(Math.min(1,Math.sqrt(h))))
}
export function carried(b,t,docs=docsFor(b)){
  return docs.filter(d=>d.trip===t&&d.waiting.length).map(d=>({...d,live:d.waiting}))
}
export function remaining(b,t,docs){
  const j=by(b.schedule?.jobs,t.id)
  if(!j)return
  const v=by(b.schedule.vehicles,j.vehicle)
  const c=cargoOf(b,carried(b,t,docs))
  return {grams:c.grams,ml:c.ml,capacity:v.capacity,volume:v.volume}
}
function path(b,docs,point,hub,back,start,access,loading){
  const r=b.routing.rules,read=graph(b)
  const pointOf=id=>by(b.routing.points,id)
  const stores=uniq(docs.map(d=>d.store))
  const due=new Map(stores.map(id=>[id,docs.filter(d=>d.store===id).map(d=>d.g.pickup).sort()[0]]))
  const leg=(id,prev)=>{
    const v=pointOf(id)
    if(!v)return
    if(prev)return read(prev,id)
    const meters=Math.round(distance(point,v)*r.ratio)
    return {meters,seconds:Math.ceil(meters*3.6/r.speed),toll:0}
  }
  function evaluate(ids){
    let at=advance(start,Math.ceil(access*3.6/r.speed/60)+loading),meters=access,toll=0,prev=0
    const arrivals=[]
    for(const id of back?[...ids,hub]:ids){
      const l=leg(id,prev)
      if(!l)return
      meters+=l.meters;toll+=l.toll
      at=advance(at,Math.max(1,Math.ceil(l.seconds/60)))
      if(id>0){
        if(at>due.get(id))return
        arrivals.push({id,at})
        at=advance(at,r.wait)
      }
      prev=id
    }
    return {stops:ids,arrivals,end:at,meters,toll}
  }
  let best
  for(const id of stores.sort((x,y)=>due.get(x).localeCompare(due.get(y)))){
    const prior=best?.stops||[]
    best=Array.from({length:prior.length+1},(_,i)=>evaluate([...prior.slice(0,i),id,...prior.slice(i)]))
      .filter(Boolean).sort((a,b)=>a.end.localeCompare(b.end)||a.meters-b.meters)[0]
    if(!best)return
  }
  return best
}
function ordersFor(b,p,all,source,facts){
  const keys=p.keys
  check(Array.isArray(keys)&&keys.length&&keys.length<=500&&uniq(keys).length===keys.length,'请选择不重复的配送单')
  const rows=keys.map(key=>all.find(d=>d.key===key))
  check(rows.every(x=>x&&x.day===minute().slice(0,10)),'只可调度当天的配送单')
  for(const d of rows){
    check(!d.reserved,'已有进行中的调度')
    if(source){
      check(d.trip===source&&d.waiting.length&&d.waiting.length===d.live.length&&!facts[source.id].visited.includes(d.store),'仅能交接尚未交货、未签收的整批货物')
    }else check(d.available&&d.ready,'请选择未排车并可发货的配送单')
    check(d.live.every(o=>!problem(b,o)&&!blockedWeight(o)),'请先核对批次与称重差价')
  }
  return rows
}
function assess(b,params,facts,ack){
  const {from,keys}=params,all=docsFor(b),source=by(b.trips,from)
  const now=minute(),day=now.slice(0,10),r=b.routing?.rules,s=b.schedule
  check(s&&mapActive(b),'请先配置运力与地图')
  const available=t=>t?.sent&&t.sent.startsWith(day)&&active(b,t)&&!occupied(b,t.id)&&!motorRun(b,t.id)?.done&&facts[t.id]?.open
  if(from)check(available(source)&&facts[from].fix,'请先让交出司机打开定位并上传最近两分钟的位置')
  const incoming=ordersFor(b,params,all,source,facts)
  const cargo=cargoOf(b,incoming)
  check(!cargo.missing.length,'请先补齐商品装载参数')
  check(uniq(cargo.ids).length===cargo.ids.length,'同一订单不同批次请分别调度')
  const wh=uniq(incoming.flatMap(x=>x.live.map(o=>-(o.wh||1))))
  check(from||wh.length===1,'临时加单请按发货仓分别调度')
  const at=from?(ack?.point||facts[from].fix):by(b.routing.points,wh[0])
  check(at,'请补齐仓库坐标')
  const point={lat:at.lat,lng:at.lng}
  const options=[],issues=new Set()
  function tryCrew(vehicle,driver,t,home){
    if(ack&&(vehicle!==ack.vehicle||driver!==ack.driver||(t?.id||0)!==ack.to))return
    const v=by(s.vehicles,vehicle),d=by(s.drivers,driver)
    const car=by(b.motor.vehicles,vehicle),person=by(b.motor.drivers,driver)
    if(!car?.active||!person?.active||!v||!d)return
    if(facts.faults?.includes(car.name)){issues.add('车辆故障未处理');return}
    const origin=t?facts[t.id].fix:by(b.routing.points,home)
    if(!origin){issues.add('缺少近期定位或仓库坐标');return}
    if(t&&(uniq([...t.stops,...incoming.map(d=>d.store)]).length>60||t.load.some(l=>cargo.ids.includes(l.id))||incoming.some(x=>facts[t.id].visited.includes(x.store))))return
    if(source&&facts[source.id].owner===(t?facts[t.id].owner:facts.owners[driver]))return
    const prior=t?carried(b,t,all):[],rows=[...prior,...incoming],load=cargoOf(b,rows)
    if(load.missing.length||load.grams>v.capacity||load.ml>v.volume){issues.add('剩余载重或容积不足');return}
    if(d.areas.length&&load.areas.some(x=>!d.areas.includes(x))){issues.add('超出配送区域');return}
    if(!d.days.includes(new Date(day).getUTCDay()||7)||now<day+'T'+d.from){issues.add('不在班次内');return}
    const access=ack?0:Math.ceil(distance(origin,point)*r.ratio)
    const route=path(b,rows,point,t?.journey.warehouses[0]||home,t?.back||false,now,access,ack?0:5)
    if(!route||route.end>day+'T'+d.to||route.stops.length>60){issues.add('无法准时到店、缺路段或超出班次');return}
    const overlap=b.trips.some(x=>x!==t&&active(b,x)&&(x.vehicle===car.name||x.driver===person.name||x.crew?.split(/[,，、]/).includes(person.name))&&
      (x.sent||x.start<route.end&&now<x.end))
    if(overlap||pending(b).some(m=>m.vehicle===vehicle||m.driver===driver)){issues.add('已有其他排班');return}
    const meter=v.perKm||r.fuel100*r.price+r.wear*100
    const rate=t?motorRun(b,t.id):person
    const labor=rate.mode==='order'?cargo.ids.length*rate.rate:rate.mode==='trip'&&!t?rate.rate:rate.mode==='km'?Math.round(route.meters*rate.rate/1000):0
    const transport=Math.round(route.meters*meter/1000)+(t?0:v.base)
    const quote={labor,transport,toll:route.toll,amount:transport+labor+route.toll}
    if(quote.amount>1e8)return
    options.push({from,keys:[...keys],to:t?.id||0,vehicle,driver,idle:!t,home:home||t?.journey.warehouses[0],
      carName:car.name,driverName:person.name,point,site:from?'故障车交接点':by(b.network.warehouses,-wh[0]).name,
      route,quote,access,grams:cargo.grams,ml:cargo.ml,leftKg:(v.capacity-load.grams)/1000,leftL:(v.volume-load.ml)/1000})
  }
  for(const t of b.trips||[]){
    const j=by(s.jobs,t.id)
    if(t!==source&&j&&available(t))tryCrew(j.vehicle,j.driver,t)
  }
  if(from)for(const d of s.drivers)if(facts.bound.includes(d.id))for(const v of s.vehicles){
    const home=wh.filter(id=>by(b.routing.points,id)).sort((x,y)=>distance(point,by(b.routing.points,x))-distance(point,by(b.routing.points,y)))[0]
    if(home)tryCrew(v.id,d.id,null,home)
  }
  options.sort((a,b)=>a.quote.amount-b.quote.amount||a.route.end.localeCompare(b.route.end)||a.access-b.access)
  return {options,reason:options.length?'':[...issues].join('、')||'没有符合条件且已绑定的司机，请检查定位、运力与排班'}
}
export const alternatives=(b,p,facts)=>assess(b,p,facts)

// Keep the dispatch manifest on the sending leg for costs. Custody moves only on the recipient's confirmation.
function receive(b,m,live,apply,total){
  const all=docsFor(b),docs=m.keys.map(k=>all.find(d=>d.key===k))
  const old=by(b.trips,m.to),source=by(b.trips,m.from),at=minute()
  const t=old||{id:++b.seq,start:at,sent:at,method:'orders',driver:m.driverName,vehicle:m.carName,
    crew:'',back:false,note:'故障接驳',costs:{labor:0,toll:0,other:0,fuel:0},changes:[],expenses:[],docs:[],stops:[],load:[]}
  const before=old&&structuredClone(t)
  const add=source?source.load.filter(l=>m.keys.includes(rowKey(l))).map(l=>({...l})):pack(docs,total)
  check(add.length&&add.every(l=>!t.load.some(x=>x.id===l.id)),'重复装车')
  const ids=add.filter(l=>by(b.orders,l.id).status==='paid').map(l=>l.id)
  if(ids.length){
    const move={op:'move',to:'packed',ids}
    guardGroup(b,move);apply(b,move)
    for(const id of ids)by(b.orders,id).delivery={at,note:tripNo(t)+' · '+t.vehicle+' · '+t.driver}
  }
  t.load.push(...add);t.docs.push(...m.keys)
  t.stops=uniq([...t.stops.filter(id=>!live.route.stops.includes(id)),...live.route.stops])
  const full=t.docs.map(key=>all.find(d=>d.key===key))
  const j=planRoute(b,full.map(d=>({...d,live:d.all.filter(o=>t.load.some(l=>l.id===o.id))})),{stops:t.stops,start:t.start,back:t.back,origin:m.home})
  Object.assign(t,{journey:j,road:!j.estimated,km:j.meters/1000,end:j.end,depot:by(b.network.warehouses,-m.home).name})
  if(!old)b.trips.unshift(t)
  m.to=t.id;m.state='done';m.completed=at;m.route=live.route
  const c=cargoOf(b,carried(b,t))
  const quote={...m.quote,toll:j.toll,amount:m.quote.transport+m.quote.labor+j.toll}
  saveJob(b,{vehicle:m.vehicle,driver:m.driver,load:{...c,ids:t.load.map(l=>l.id).sort((a,b)=>a-b)},quote},t,before)
  const job=by(b.schedule.jobs,t.id)
  job.label=m.from?'交接接收':'途中加单'
  if(!old)motorDepart(b,t,apply)
  else refreshCosts(b,apply)
  postCosts(b,t,apply)
  auditReservations(b)
}
export function relayChange(b,a,apply,total){
  const {moves}=getTransit(b)
  const facts=a[verifiedRelay]
  check(facts,'请从调度台或司机工作台操作')
  if(a.action==='offer'){
    const {p}=a
    check(Number.isSafeInteger(p.from)&&p.from>=0&&Number.isSafeInteger(p.amount)&&p.amount>=0,'请先获取调度建议')
    const result=assess(b,p,facts)
    const picked=result.options.find(x=>x.to===p.to&&x.vehicle===p.vehicle&&x.driver===p.driver)
    check(picked&&distance(p.point,picked.point)<100&&picked.quote.amount<=p.amount+100,'定位、费用或运力有变化，请重新推荐')
    check(!p.from||facts[p.from].owner!==(p.to?facts[p.to].owner:facts.owners[p.driver]),'交接必须由两位不同司机操作')
    moves.unshift({...picked,id:++b.seq,state:'pending',created:minute(),note:String(a.note||'').trim().slice(0,100)})
    return
  }
  const m=by(moves,a.id)
  check(m?.state==='pending','调度已处理，请刷新')
  if(a.action==='cancel'){
    if(m.released){
      check(typeof a.reason==='string'&&a.reason.trim().length>=4&&a.reason.length<=100,'请核对货物仍在原车并填写撤销原因')
      m.reason=a.reason.trim()
    }
    m.state='cancelled';m.cancelled=minute()
    return
  }
  check(facts.role&&facts.move===m.id,'仅限该任务司机')
  if(a.action==='retract'){
    check(facts.role==='send'&&m.released,'请核对交接状态')
    delete m.released;return
  }
  check(facts.position&&distance(facts.position,m.point)<=300,'请抵达交接点或取货仓 300 米内后确认')
  if(a.action==='release'){
    check(facts.role==='send'&&!m.released,'交出司机已确认或身份不符')
    m.released=minute();return
  }
  check(a.action==='receive'&&facts.role==='take'&&(!m.from||m.released),'请先让交出司机确认')
  m.state='checking'
  if(m.from){
    check(facts[m.from]&&advance(m.released,15)>=minute(),'交接确认超过 15 分钟，请交出司机撤回后重新确认')
    facts[m.from].fix=m.point
  }
  if(m.to){check(facts[m.to],'接手车辆已结束任务，请重新调度');facts[m.to].fix=facts.position}
  const live=assess(b,m,facts,m).options[0]
  check(live,'载重、班次或到店时间已变化，请联系调度重排')
  receive(b,m,live,apply,total)
}

