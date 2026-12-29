import {remainingLines,returnState} from './returns.js'
import {countable,unitBreakdown} from './packs.js'
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const uniq=xs=>[...new Set(xs)]
export const getTransit=b=>b.transit??={splits:[],moves:[]}
export const splitFor=(b,key)=>b.transit?.splits.find(s=>s.base===key)
export const partsOf=(b,o)=>splitFor(b,'PS'+(o.campaign||-o.id)+'-'+o.store)?.parts.filter(p=>p.id===o.id)||[]
export const pending=b=>(b.transit?.moves||[]).filter(m=>m.state==='pending')
export const reserved=(b,key)=>pending(b).some(m=>m.keys.includes(key))
export const passed=(b,t,key)=>b.transit?.moves.some(m=>m.state==='done'&&m.from===t.id&&m.keys.includes(key))
export const rowKey=l=>l.batch||'PS'+l.group+'-'+l.store
export const onBoard=(b,t,l)=>{
  if(passed(b,t,rowKey(l)))return false
  const o=b.orders.find(o=>o.id===l.id)
  return !!o&&o.status==='packed'&&!o.arrived&&(!l.batch||!partsOf(b,o).find(p=>p.key===l.batch)?.at)
}
export const latestRoute=(b,id)=>b.transit?.moves.find(m=>m.to===id&&m.state==='done')?.route
export const plannedEnd=(b,t)=>latestRoute(b,t.id)?.end||t.end
export const occupied=(b,id)=>pending(b).some(m=>m.from===id||m.to===id)
// 拆分时的行号与数量须保持不变。货损退款可能清空某一行，不能使后面的行向前错位。
export function dispatchRows(o){
  const first=o.returns?.findIndex(e=>/^配送货损 HD\d+ · /.test(e.note))
  const at=first>=0&&!o.returns.slice(first).some(e=>e.kind==='swap')?first:o.returns?.length
  const lines=at?returnState({...o,returns:o.returns.slice(0,at)}).costOrder.lines:o.lines
  return lines.map((line,index)=>({line,index})).filter(x=>x.line.qty>0)
}
export function sliceLines(o,cuts){
  return dispatchRows(o).map(({line:l},i)=>{
    const qty=cuts[i]/1000
    if(!qty)return null
    if(l.pack&&qty!==l.qty)return {...l,qty,pack:{...l.pack,count:Math.round(qty/l.pack.size)}}
    return {...l,qty}
  }).filter(Boolean)
}
// Each cut records thousandths of a stock unit. Only sealed sale units can be separated.
export function divide(d,fits){
  const parts=[]
  for(const o of d.live){
    const lines=remainingLines(o),empty=()=>lines.map(()=>0)
    let cuts=empty()
    function flush(){
      if(!cuts.some(Boolean))return
      check(parts.length<500,'本单拆分超过 500 批，请增大可用运力')
      const rows=sliceLines(o,cuts)
      parts.push({id:o.id,cuts,key:d.key+'~'+(parts.length+1),
        goods:rows.map(l=>l.name+' × '+unitBreakdown(l)).join('，')})
      cuts=empty()
    }
    for(const [i,l] of lines.entries()){
      let left=Math.round(l.qty*1000)
      const unit=l.scale?left:l.pack&&l.pack.count*l.pack.size===l.qty?Math.round(l.pack.size*1000):
        !l.pack&&countable(l.unit)?1000:left
      while(left>0){
        let low=0,high=Math.floor(left/unit)
        while(low<high){
          const mid=Math.ceil((low+high)/2)
          cuts[i]=mid*unit
          if(fits(o,cuts))low=mid
          else high=mid-1
        }
        cuts[i]=low*unit
        if(!low&&!cuts.some(Boolean)){
          if(d.live.length===1)return null
          cuts[i]=left
        }
        left-=cuts[i]
        if(left)flush()
      }
    }
    flush()
  }
  return parts.length>1?{base:d.key,parts}:null
}
export function expand(d,s,lookup){
  if(!s)return [d]
  return s.parts.map((p,i)=>{
    const o=d.all.find(x=>x.id===p.id)
    check(o,'拆单配送与订单不匹配')
    const trip=lookup(p.key),live=o.status==='refund'?[]:[o]
    const received=!!p.at
    const ok=!!live.length&&!received&&(o.status==='paid'||o.status==='packed')
    return {...d,key:p.key,batch:p,index:i+1,count:s.parts.length,all:[o],live,goods:p.goods,trip,
      received:Number(received),waiting:!received&&trip?.sent&&live.length?[o]:[],
      ready:ok&&(!o.campaign||o.lines.every(l=>l.lot)),available:ok&&!trip&&!p.at}
  })
}
export function signBatch(b,o,key,at,trip){
  const parts=partsOf(b,o)
  if(!parts.length)return true
  const p=parts.find(x=>x.key===key)
  check(p&&!p.at&&trip?.sent&&trip.load.some(l=>l.batch===key&&l.id===o.id),'请按当前配送批次签收，不能重复或提前签收')
  p.at=at
  return parts.every(p=>!!p.at)
}
export function guardBatch(b,a){
  if(!b.transit)return
  const ids=a.op==='move'?a.ids:[a.id]
  for(const id of ids||[]){
    const o=b.orders.find(o=>o.id===id)
    if(!o)continue
    const parts=partsOf(b,o)
    if(a.k==='orders'&&['save','delete'].includes(a.op)&&reserved(b,'PS'+(o.campaign||-o.id)+'-'+o.store))throw Error('请先取消途中调度')
    if(parts.length&&a.k==='orders'&&['save','delete'].includes(a.op))throw Error('拆单配送已固定商品与门店')
    if(parts.length&&a.op==='move'&&a.to==='paid')throw Error('发车后不可撤回分货')
    if(parts.length&&a.op==='move'&&a.to==='done')check(o.arrived&&parts.every(x=>x.at),'请等待每批货物签收')
    if(['refund','returnItems','service','weigh','unweigh','settleWeight'].includes(a.op)){
      const keys=parts.length?parts.map(p=>p.key):['PS'+(o.campaign||-o.id)+'-'+o.store]
      check(!keys.some(k=>reserved(b,k)),'请先处理在途调度')
      if(parts.length&&!o.arrived&&['paid','packed'].includes(o.status))check(a.op==='refund'||a.lossId&&['service','returnItems'].includes(a.op),'拆单配送中请先完成签收或办理整单退款')
    }
  }
}
export function readBatches(input,b,docs,ids){
  if(!input.transit)return
  const {splits,moves}=input.transit
  check(Array.isArray(splits)&&Array.isArray(moves)&&uniq(splits.map(s=>s.base)).length===splits.length,'拆单资料错误')
  const state=getTransit(b)
  const stateData=state
  const stamp=v=>typeof v==='string'&&/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(v)&&Number.isFinite(Date.parse(v+'Z'))
  const number=n=>Number.isSafeInteger(n)&&n>=0
  for(const raw of moves){
    const {from,to,keys,id,driver,vehicle,idle,home,carName,driverName,site,point,grams,ml,leftKg,leftL,quote,route,access,state,created,completed,cancelled,released,note}=raw
    check([id,driver,vehicle,from,to,grams,ml,access].every(number)&&id&&id<=b.seq&&(!from||from!==to)&&number(-home)&&typeof idle==='boolean','调度编号错误')
    check(!ids.has(id)&&['pending','done','cancelled'].includes(state)&&stamp(created)&&(!released||stamp(released))&&(state!=='done'||stamp(completed)&&to&&(!from||released))&&(state!=='cancelled'||stamp(cancelled)),'调度状态错误')
    ids.add(id)
    check(Array.isArray(keys)&&keys.length&&uniq(keys).length===keys.length&&keys.every(k=>typeof k==='string'&&/^PS-?\d+-\d+(~\d+)?$/.test(k)),'交接明细重复或非法')
    check([driverName,carName,site,note].every(s=>typeof s==='string'&&s.length<=120)&&[leftKg,leftL,point.lat,point.lng].every(Number.isFinite)&&Math.abs(point.lng)<=180&&Math.abs(point.lat)<=90,'调度地点错误')
    const {labor,transport,toll,amount}=quote
    check([labor,transport,toll,amount,route.meters,route.toll].every(number)&&labor+transport+toll===amount&&stamp(route.end),'调度费用或预计时间有误')
    check(Array.isArray(route.stops)&&route.stops.length&&route.stops.length===route.arrivals.length&&route.stops.every((s,i)=>b.stores.some(v=>v.id===s)&&route.arrivals[i].id===s&&stamp(route.arrivals[i].at)),'调度路线错误')
    if(raw.reason)check(state==='cancelled'&&typeof raw.reason==='string'&&raw.reason.length<=100,'撤销原因错误')
    stateData.moves.push({...(raw.reason?{reason:raw.reason}:{}),from,to,keys:[...keys],id,driver,vehicle,idle,home,carName,driverName,site,point:{lat:point.lat,lng:point.lng},grams,ml,leftKg,leftL,quote:{labor,transport,toll,amount},route:{stops:[...route.stops],arrivals:route.arrivals.map(({id,at})=>({id,at})),end:route.end,meters:route.meters,toll:route.toll},access,state,created,note,...(released?{released}:{}),...(completed?{completed}:{}),...(cancelled?{cancelled}:{})})
  }
  for(const {base,parts} of splits){
    const d=docs.find(x=>x.key===base)
    check(d&&Array.isArray(parts)&&parts.length>1&&parts.length<=500,'缺少拆分配送单')
    const rows=parts.map(({id,key,cuts,at,goods},i)=>{
      check(d.all.some(o=>o.id===id)&&key===base+'~'+(i+1)&&Array.isArray(cuts)&&cuts.length&&cuts.every(c=>Number.isSafeInteger(c)&&c>=0)&&cuts.some(Boolean),'配送批次明细错误')
      check(typeof goods==='string'&&goods.length&&goods.length<=12000&&(!at||typeof at==='string'&&Number.isFinite(Date.parse(at))),'签收或商品明细错误')
      return {id,key,cuts:[...cuts],goods,...(at?{at}:{})}
    })
    for(const o of d.live){
      const list=rows.filter(p=>p.id===o.id)
      check(list.length&&!!o.arrived===list.every(p=>!!p.at),'拆单到店进度不一致')
      if(o.arrived&&(o.services?.length||o.returns))continue
      const lines=dispatchRows(o).map(x=>x.line)
      for(const p of list)check(p.cuts.length===lines.length&&p.goods===sliceLines(o,p.cuts).map(l=>l.name+' × '+unitBreakdown(l)).join('，'),'配送批次与商品不匹配')
      lines.forEach((l,i)=>{
        const amounts=list.map(p=>p.cuts[i])
        check(amounts.reduce((a,n)=>a+n,0)===Math.round(l.qty*1000),'拆分数量不守恒')
        const unit=l.scale?l.qty:l.pack?.size||(countable(l.unit)?1:l.qty)
        check(amounts.every(n=>!n||n===Math.round(l.qty*1000)||n%Math.round(unit*1000)===0),'整件商品不可拆散')
      })
    }
    state.splits.push({base,parts:rows})
  }
}

