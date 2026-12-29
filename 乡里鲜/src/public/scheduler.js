import {divide,expand,sliceLines,getTransit,pending,plannedEnd} from './batches.js'
import {blockedWeight} from './weight.js'
import {docsFor,tripChange,tripState} from './delivery.js'
import {matched} from './motor.js'
import {planRoute,graph,pickupNodes,mapActive} from './routing.js'
import {route} from './network.js'
import {remainingLines} from './returns.js'
import {minute} from './campaigns.js'
import {problem} from './quality.js'

const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const int=(n,min=0,max=1e9)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const row=(xs,id)=>xs?.find(x=>x.id===id)
const uniq=xs=>[...new Set(xs)]
const distinct=xs=>Array.isArray(xs)&&uniq(xs).length===xs.length
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const norm=s=>s.replace(/\s+/g,'').toUpperCase()
const clock=t=>typeof t==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t)
const plus=(at,n)=>new Date(Date.parse(at+'Z')+60000*n).toISOString().slice(0,16)
const dayOK=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
const week=day=>new Date(day+'T00:00:00Z').getUTCDay()||7
const sum=(xs,f)=>xs.reduce((v,x)=>v+f(x),0)
const snapshotJob=(b,id)=>row(b.schedule?.jobs,id)
export const emptySchedule=()=>({version:1,vehicles:[],drivers:[],products:[],jobs:[]})
export const gramsPerUnit=u=>({公斤:1000,千克:1000,斤:500,克:1,kg:1000,g:1})[u]||0
function profile(b,k,p){
  const {id}=p
  if(k==='products'){
    const product=row(b.products,id)
    check(product&&product.unit===p.unit&&int(p.ml,1)&&int(p.grams,gramsPerUnit(p.unit)||product.scale?0:1),'请核对商品单位、单件重量和体积')
    return {id,unit:p.unit,grams:p.grams,ml:p.ml}
  }
  check(row(b.motor?.[k],id),'请先创建车辆或司机档案')
  if(k==='vehicles'){
    const {capacity,volume,base,perKm}=p
    check(int(capacity,1)&&int(volume,1)&&int(base,0,1e8)&&int(perKm,0,1e7),'请设置车辆载重、容积与非负费用')
    return {id,capacity,volume,base,perKm}
  }
  const {from,to,days,areas}=p
  check(clock(from)&&clock(to)&&from<to,'请填写有效的同日上下班时间')
  check(distinct(days)&&days.length&&days.every(n=>int(n,1,7)),'请勾选工作日')
  check(distinct(areas)&&areas.every(n=>n===0||row(b.network?.areas,n)),'请核对配送区域')
  return {id,from,to,days:[...days].sort(),areas:[...areas].sort((a,b)=>a-b)}
}
export function cargoOf(b,docs){
  let grams=0,ml=0
  const ids=[],missing=new Set(),areas=new Set()
  for(const d of docs)for(const o of d.live){
    ids.push(o.id)
    areas.add(route(b,o.store,o.community).area)
    for(const l of d.batch?sliceLines(o,d.batch.cuts):remainingLines(o)){
      const p=row(b.schedule?.products,l.kind)
      const weight=l.scale?.actual?l.scale.actual*gramsPerUnit(l.scale.unit)*(l.unit===l.scale.unit?1:l.qty/l.scale.base):
        l.qty*(gramsPerUnit(l.unit)||p?.grams||0)
      if(!p||p.unit!==l.unit||!(weight>0)){missing.add(l.name+'（'+l.unit+'）');continue}
      grams+=Math.ceil(weight-1e-7);ml+=Math.ceil(l.qty*p.ml-1e-7)
    }
  }
  return {grams,ml,ids:ids.sort((a,b)=>a-b),areas:[...areas].sort((a,b)=>a-b),missing:[...missing]}
}
function ready(b,d,day){
  if(!d?.live.length)return '无待送订单'
  const hold=d.live.map(o=>problem(b,o,day)).find(Boolean)
  if(hold)return hold
  if(!d.ready||d.live.some(blockedWeight))return '请核对收款、批次分配、称重或补款'
  return ''
}
export function needs(b,day){
  return docsFor(b).filter(d=>d.day===day&&d.available).map(d=>{
    const load=cargoOf(b,[d])
    return {...d,load,reason:ready(b,d,day)||(load.missing.length?'缺商品参数 · '+load.missing.join('、'):'')}
  })
}
function compatible(c,v,s){
  if(c.grams>v.capacity)return '超过车辆载重'
  if(c.ml>v.volume)return '超过车辆容积'
  if(s.areas.length&&c.areas.some(n=>!s.areas.includes(n)))return '超出司机配送区域'
  return ''
}
function cost(v,d,j,count){
  const transport=v.base+(v.perKm?Math.round(v.perKm*j.meters/1000):j.costs.fuel+j.costs.other)
  const labor=d.mode==='trip'?d.rate:d.mode==='km'?Math.round(d.rate*j.meters/1000):d.mode==='order'?d.rate*count:0
  return {transport,labor,toll:j.toll,amount:transport+labor+j.toll}
}
const active=(b,t)=>!t.cancelled&&(!t.sent||!['已终止','已签收'].includes(tripState(b,t)))
const busy=(t,d,v)=>norm(t.vehicle)===norm(v.name)||[t.driver,...(t.crew||'').split(/[,，、]/)].some(x=>norm(x)===norm(d.name))
function crew(b,p){
  const vehicles=(b.schedule?.vehicles||[]).map(v=>({...v,...row(b.motor.vehicles,v.id)})).filter(v=>v.active&&(!p.vehicle||v.id===p.vehicle))
  const drivers=(b.schedule?.drivers||[]).map(d=>({...d,...row(b.motor.drivers,d.id)})).filter(d=>d.active&&(!p.driver||p.driver===d.id)&&d.days.includes(week(p.day)))
  const busy=pending(b)
  return {vehicles:vehicles.filter(v=>!busy.some(m=>m.vehicle===v.id)),drivers:drivers.filter(d=>!busy.some(m=>m.driver===d.id))}
}
function merge(items){
  const ids=items.flatMap(d=>d.load.ids).sort((a,b)=>a-b)
  return {grams:sum(items,d=>d.load.grams),ml:sum(items,d=>d.load.ml),ids,areas:uniq(items.flatMap(d=>d.load.areas)).sort((a,b)=>a-b)}
}
// Try every insertion of the next stop. Reuse the same directed road graph for all candidates.
function routes(b,items,previous,start,back,read){
  const stops=previous?.j.stops||[]
  const target=items.at(-1).store
  const paths=stops.includes(target)?[stops]:Array.from({length:stops.length+1},(_,i)=>[...stops.slice(0,i),target,...stops.slice(i)])
  const origins=pickupNodes(items)
  const list=[]
  for(const origin of origins)for(const path of paths){
    if(path.length>60)continue
    try{
      const j=planRoute(b,items,{origin,stops:path,start,back},false,read)
      if(!j.late)list.push(j)
    }catch(e){if(!/路段|坐标|路网|集货仓/.test(e.message))throw e}
  }
  return list
}
const sameCrew=(r,d,v)=>r.d.id===d.id||r.v.id===v.id
const earlier=(a,b)=>a<b?a:b
const later=(a,b)=>a>b?a:b
function findFit(ctx,items,prev,fixed=false){
  const {b,p,locked,assigned,read,vehicles,drivers}=ctx
  const load=merge(items),reasons=new Set()
  if(load.ids.length!==uniq(load.ids).length)return {reason:'同一订单分批装车'}
  let winner
  const pairs=prev?[[prev.v,prev.d]]:vehicles.flatMap(v=>drivers.map(d=>[v,d]))
  const cache=new Map()
  for(const [v,d] of pairs){
    const why=compatible(load,v,d)
    if(why){reasons.add(why);continue}
    let start=prev?.start||later(p.day+'T'+p.start,p.day+'T'+d.from)
    const limit=p.day+'T'+d.to
    const planned=assigned.filter(x=>x!==prev&&sameCrew(x,d,v))
    const booked=locked.filter(t=>busy(t,d,v))
    if(booked.some(t=>t.sent&&t.start.slice(0,10)===p.day&&t.end<=minute())){
      reasons.add('有超时未签收车次');continue
    }
    if(!prev&&planned.length){
      if(!p.back||planned.some(x=>x.v.id!==v.id||x.d.id!==d.id)){reasons.add('车辆或司机已有排班');continue}
      for(const x of planned)start=later(start,plus(x.j.end,p.buffer))
    }
    if(start>=limit){reasons.add('班次已结束');continue}
    // Each new route starts at the earliest free time after any conflicting bookings.
    for(let n=0;n<=booked.length;n++){
      if(!cache.has(start))cache.set(start,routes(b,items,prev,start,p.back,read))
      const ways=cache.get(start)
      if(!ways.length){reasons.add('无法准时到店或缺少可用路段');break}
      let retry=''
      for(const j of ways){
        if(j.end>limit){reasons.add('超出司机工作时间');continue}
        const conflict=booked.find(t=>start<t.end&&j.end>t.start)
        if(conflict){
          reasons.add('已有车次时间冲突')
          if(!prev&&!fixed)retry=retry?earlier(retry,conflict.end):conflict.end
          continue
        }
        if(planned.some(x=>x.j.warehouses[0]!==j.warehouses[0]||
          start<plus(x.j.end,p.buffer)&&plus(j.end,p.buffer)>x.start)){
          reasons.add('返仓衔接时间或起点冲突');continue
        }
        const quote=cost(v,d,j,load.ids.length)
        if(!int(quote.amount,0,1e8)){reasons.add('预计费用超限');continue}
        const finish=(Date.parse(j.end+'Z')-Date.parse(p.day+'T'+p.start+'Z'))/60000
        const delta=quote.amount-(prev?.quote.amount||0)
        const penalty=p.priority==='cost'?0:p.priority==='speed'?500:35
        const score=delta+penalty*finish+(prev?0:1)+j.meters/1e8
        if(!winner||score<winner.score)winner={v,d,load,items,j,start,quote,score}
      }
      if(!retry||retry<=start||retry>=limit)break
      start=retry
    }
  }
  return {winner,reason:[...reasons].join('、')||'无可用车辆或司机'}
}
function validateRequest(p){
  check(dayOK(p.day)&&clock(p.start)&&typeof p.back==='boolean'&&int(p.buffer,0,240)&&['cost','speed','balance'].includes(p.priority),'请检查配送日期、出发时间与策略')
  check(distinct(p.keys)&&p.keys.every(x=>typeof x==='string')&&int(p.id)&&int(p.driver)&&int(p.vehicle),'请核对车次、司机与车辆')
}
export function previewSchedule(b,p){
  validateRequest(p)
  check(mapActive(b),'请先启用「地图与路线」并补齐站点坐标')
  const {vehicles,drivers}=crew(b,p)
  check(vehicles.length,'没有符合条件的车辆，请设置载重与容积')
  check(drivers.length,'当天没有可用司机，请检查工作日、班次及启用状态')
  const all=docsFor(b),old=row(b.trips,p.id),assigned=[],skipped=[]
  if(p.id){
    check(old&&!old.sent&&!old.cancelled&&old.start.slice(0,10)===p.day,'仅可改派同日待发车车次')
    check(p.vehicle&&p.driver,'请指定接手的司机和车辆')
  }
  const original=old?.docs||[]
  const keys=[...original,...p.keys]
  check(keys.length&&distinct(keys),'请选择待配送的单据，不能重复')
  const rows=new Map(all.map(d=>[d.key,d]))
  const items=[],splits=[]
  for(const key of keys){
    const d=rows.get(key)
    check(d?.day===p.day&&(d.available||old&&d.trip===old),'配送单已被排车或日期发生变化，请刷新')
    const load=cargoOf(b,[d])
    const reason=ready(b,d,p.day)||(load.missing.length?'缺商品参数 · '+load.missing.join('、'):'')
    if(reason){skipped.push({key,reason});continue}
    if(!old&&!d.batch&&!vehicles.some(v=>v.capacity>=load.grams&&v.volume>=load.ml)){
      const split=divide(d,(o,cuts)=>{
        const c=cargoOf(b,[{live:[o],batch:{cuts}}])
        return vehicles.some(v=>v.capacity>=c.grams&&v.volume>=c.ml)
      })
      if(split){
        splits.push(split)
        for(const x of expand(d,split,()=>null)){
          const c=cargoOf(b,[x])
          items.push({...x,load:c,options:drivers.filter(s=>!s.areas.length||c.areas.every(a=>s.areas.includes(a))).length})
        }
        continue
      }
    }
    const options=drivers.filter(s=>!s.areas.length||load.areas.every(a=>s.areas.includes(a))).length
    items.push({...d,load,options})
  }
  const locked=(b.trips||[]).filter(t=>t.id!==p.id&&active(b,t)).map(t=>({...t,end:plannedEnd(b,t)}))
  const ctx={b,p,vehicles,drivers,assigned,locked,read:graph(b)}
  items.sort((a,b)=>a.options-b.options||a.g.pickup.localeCompare(b.g.pickup)||b.load.grams-a.load.grams||a.key.localeCompare(b.key))
  for(const item of items){
    let best,replace=-1,why=''
    if(!old||!assigned.length){
      const test=findFit(ctx,[item],null,!!old)
      best=test.winner;why=test.reason
    }
    for(const [i,r] of assigned.entries()){
      const test=findFit(ctx,[...r.items,item],r,!!old)
      if(test.winner&&(!best||test.winner.score<best.score)){best=test.winner;replace=i}
      if(!why)why=test.reason
    }
    if(!best)skipped.push({key:item.key,reason:why})
    else if(replace>=0)assigned[replace]=best
    else assigned.push(best)
  }
  if(old&&skipped.length)assigned.length=0
  const plans=assigned.map(({v,d,j,start,items,quote,load})=>({
    id:p.id,driver:d.id,vehicle:v.id,start,end:j.end,back:p.back,origin:j.warehouses[0],docs:items.map(x=>x.key),
    stops:j.stops,meters:j.meters,forecast:j.amount,estimated:j.estimated,quote,load,
    arrivals:j.arrivals.filter(a=>a.id>0).map(a=>({id:a.id,at:a.at,due:a.due})),warehouses:j.warehouses
  }))
  const selected=new Set(plans.flatMap(x=>x.docs))
  return {plans,skipped,splits:splits.filter(s=>s.parts.some(p=>selected.has(p.key)))}
}
export function saveJob(b,x,t,old){
  const s=b.schedule,previous=snapshotJob(b,t.id),v=row(s.vehicles,x.vehicle),d=row(s.drivers,x.driver)
  const history=previous?.history||[]
  if(old)history.push({vehicle:old.vehicle,driver:old.driver,start:old.start,count:old.docs.length,at:minute()})
  const label=!old?'新派车':[old.driver!==t.driver?'换司机':'',old.vehicle!==t.vehicle?'换车':'',t.docs.length>old.docs.length?'临时加单':''].filter(Boolean).join(' · ')||'调整路线'
  const job={id:t.id,vehicle:v.id,driver:d.id,capacity:v.capacity,volume:v.volume,from:d.from,to:d.to,
    grams:x.load.grams,ml:x.load.ml,ids:x.load.ids,at:minute(),history,label,quote:x.quote}
  s.jobs=s.jobs.filter(r=>r.id!==t.id)
  s.jobs.push(job)
}
export function scheduleChange(b,a,apply,total){
  const s=b.schedule??=emptySchedule()
  if(['products','vehicles','drivers'].includes(a.action)){
    const rows=s[a.action],v=profile(b,a.action,a.p),old=row(rows,v.id)
    if(old)Object.assign(old,v)
    else rows.push(v)
    return
  }
  check(a.action==='publish','未知排车操作')
  const {p}=a
  check(p.day>=minute().slice(0,10),'不能发布过去日期的排车')
  const result=previewSchedule(b,p)
  check(result.plans.length&&same(a.expected,result),'派车预览已变化，请重新试算')
  if(result.splits.length)getTransit(b).splits.push(...result.splits)
  for(const x of result.plans){
    const d=row(b.motor.drivers,x.driver),v=row(b.motor.vehicles,x.vehicle)
    const old=x.id?structuredClone(row(b.trips,x.id)):null
    const plan={vehicle:v.name,driver:d.name,crew:old?.crew||'',docs:x.docs,stops:x.stops,method:old?.method||'orders',
      start:x.start,end:x.end,back:x.back,smart:true,origin:x.origin,meters:x.meters,forecast:x.forecast,
      costs:{fuel:0,labor:x.quote.labor,other:old?.costs.other||0,toll:old?.costs.toll||0},note:old?.note||'智能调度'}
    tripChange(b,{op:'trip',action:'plan',id:x.id,p:plan},apply,total)
    const t=x.id?row(b.trips,x.id):b.trips[0]
    t.costs.fuel=t.journey.costs.fuel
    saveJob(b,x,t,old)
  }
}
export function enforceSchedule(b,t,depart=false,now=minute()){
  const s=b.schedule
  if(!s)return
  const {driver,vehicle}=matched(b,t)
  const job=snapshotJob(b,t.id),d=row(s.drivers,driver?.id),v=row(s.vehicles,vehicle?.id)
  if(job)check(d&&v&&job.driver===d.id&&job.vehicle===v.id,'调度档案变更，请重新改派')
  if(!v&&!d)return
  check(vehicle?.active!==false&&driver?.active!==false,'车辆或司机已停用')
  const lookup=new Map(docsFor(b).map(r=>[r.key,r]))
  const docs=t.docs.map(k=>lookup.get(k)),day=t.start.slice(0,10)
  const c=cargoOf(b,docs)
  if(v){
    check(!c.missing.length,'请补充装载参数 · '+c.missing.join('、'))
    check(c.grams<=v.capacity&&c.ml<=v.volume,'装载超过车辆载重或容积，请改派')
  }
  if(d){
    check(d.days.includes(week(day))&&t.start>=day+'T'+d.from&&t.end<=day+'T'+d.to,'车次不在司机工作时间内')
    check(!d.areas.length||c.areas.every(n=>d.areas.includes(n)),'门店超出司机配送区域')
    if(depart){
      const duration=(Date.parse(t.end+'Z')-Date.parse(t.start+'Z'))/60000
      check(now>=day+'T'+d.from&&plus(now,duration)<=day+'T'+d.to,'实际发车将超出司机工作时间，请调整排班')
      const conflict=b.trips.some(x=>x.id!==t.id&&active(b,x)&&busy(x,{name:t.driver},{name:t.vehicle})&&now<plannedEnd(b,x)&&plus(now,duration)>x.start)
      check(!conflict,'实际出发与后续排班冲突，请调整车次')
    }
  }
  if(job){
    check(same(job.ids,c.ids)&&job.grams===c.grams&&job.ml===c.ml,'装车数量或商品参数变化，请重新试算')
    for(const x of docs){
      const why=ready(b,x,day)
      check(!why,why)
    }
  }
}
export function readSchedule(input,b){
  if(input.schedule===undefined)return
  const raw=input.schedule,s=emptySchedule()
  check(raw?.version===1,'缺少调度资料')
  for(const k of ['vehicles','drivers','products','jobs']){
    check(Array.isArray(raw[k])&&distinct(raw[k].map(x=>x.id)),'调度配置重复或格式错误')
    if(k!=='jobs')s[k]=raw[k].map(p=>profile(b,k,p))
  }
  for(const x of raw.jobs){
    const {id,driver,vehicle,capacity,volume,from,to,grams,ml,ids,at,label,quote}=x
    const t=row(b.trips,id)
    check(t?.journey&&row(s.drivers,driver)&&row(s.vehicles,vehicle)&&t.driver===row(b.motor.drivers,driver).name&&t.vehicle===row(b.motor.vehicles,vehicle).name,'调度车次与档案不符')
    check(int(grams,1)&&int(ml,1)&&int(capacity,grams)&&int(volume,ml)&&clock(from)&&clock(to)&&from<to,'装载或班次数据不符')
    const stamp=v=>typeof v==='string'&&v.length===16&&dayOK(v.slice(0,10))&&v[10]==='T'&&clock(v.slice(11))
    const text=v=>typeof v==='string'&&v.length<=40
    check(stamp(at)&&text(label)&&distinct(ids)&&ids.length&&ids.every(n=>int(n,1)&&n<=b.seq),'调度摘要错误')
    if(t.sent)check(same(ids,t.load.map(l=>l.id).sort((a,b)=>a-b)),'装车订单与原计划不符')
    const {transport,labor,toll,amount}=quote
    check([transport,labor,toll,amount].every(v=>int(v))&&transport+labor+toll===amount&&toll===t.journey.toll,'车次报价无效')
    const history=x.history.map(({vehicle,driver,start,count,at})=>{
      check(text(vehicle)&&text(driver)&&stamp(start)&&stamp(at)&&int(count,1),'改派历史无效')
      return {vehicle,driver,start,count,at}
    })
    s.jobs.push({id,driver,vehicle,capacity,volume,from,to,grams,ml,ids:[...ids],at,label,quote:{transport,labor,toll,amount},history})
  }
  b.schedule=s
}
