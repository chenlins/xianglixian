import {onBoard,latestRoute} from './public/batches.js'
import {minute} from './public/campaigns.js'
import {etaFor,baseRules} from './public/routing.js'

export const hour=3600000
export const timeOf=t=>Date.parse(t+':00+08:00')
export function meters(a,b){
  const r=Math.PI/180
  const h=Math.sin((a.lat-b.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((a.lng-b.lng)*r/2)**2
  return 12742000*Math.asin(Math.sqrt(Math.min(1,h)))
}
export function sample(p,start,now){
  if(!Number.isFinite(p?.lat)||!Number.isFinite(p.lng)||Math.abs(p.lat)>90||Math.abs(p.lng)>180||!p.lat&&!p.lng||
    !Number.isSafeInteger(p.at)||p.at<Math.max(start,now-2*hour)||p.at>now+10000||
    !Number.isFinite(p.accuracy)||p.accuracy<=0||p.accuracy>100)return null
  return {lat:+p.lat.toFixed(6),lng:+p.lng.toFixed(6),at:p.at,accuracy:Math.ceil(p.accuracy)}
}
// A stationary fix refreshes availability but does not move the mileage anchor.
export function advance(last,p){
  if(!last)return {...p,distance:0,breaks:0,cut:1,x:p.lng,y:p.lat}
  const seconds=(p.at-last.at)/1000
  if(seconds<4)return null
  const d=meters({lat:last.y,lng:last.x},p)
  if(d>seconds*48+Math.max(40,p.accuracy+last.accuracy))return null
  const cut=Number(seconds>180),moving=cut||d>=Math.max(12,(p.accuracy+last.accuracy)*.8)
  return {...p,cut,x:moving?p.lng:last.x,y:moving?p.lat:last.y,breaks:last.breaks+cut,
    distance:last.distance+(moving&&!cut?Math.round(d):0)}
}
export function site(db,t,id){
  const pt=t.journey?.points.find(x=>x.id===id)||db.routing?.points.find(x=>x.id===id)||db.routeBook?.points.find(x=>x.id===id)
  if(pt)return {lng:pt.lng,lat:pt.lat}
}
export function rates(db,t){
  const {fuel100,price,ratio,speed,wait}=t.journey?.rules||db.routing?.rules||baseRules
  return {fuel100,price,ratio,speed,wait}
}
export function estimates(db,t,last,events,now,finished){
  const {speed,ratio,wait}=rates(db,t),result={}
  const orders=new Map(db.orders.map(o=>[o.id,o]))
  const fresh=last&&!finished&&now-last.at<120000
  let cursor=fresh?last:null,at=now
  for(const id of t.stops){
    const list=(t.load||[]).filter(l=>l.store===id).map(l=>orders.get(l.id)).filter(o=>o.status!=='refund')
    const signed=t.sent&&(!list.length||(db.transit?!t.load.some(l=>l.store===id&&onBoard(db,t,l)):list.every(o=>o.arrived||o.status==='done')))
    const hit=events.find(e=>e.store===id&&e.kind==='check')
    const proof=events.find(e=>e.store===id&&e.kind==='proof')
    const dest=site(db,t,id)
    if(signed){result[id]='';continue}
    if(proof||hit){
      result[id]=(proof?'已交货，待门店签收 ':'司机已到店 ')+minute((proof||hit).at).slice(11)
      if(!proof)at+=Math.max(0,hit.at+wait*60000-now)
      continue
    }
    const leg=cursor&&t.journey?.legs.find(l=>l.a===cursor.id&&l.b===id)
    if(cursor&&(dest||leg)){
      // Follow the planned legs after the next delivery. Scale the first remaining leg by road speed.
      const plan=t.journey?.legs.find(l=>l.b===id)
      const velocity=plan?.seconds?Math.max(6,Math.min(90,plan.meters*3.6/plan.seconds)):speed
      const duration=leg?leg.seconds:meters(cursor,dest)*ratio*3.6/velocity
      at+=Math.max(1,Math.ceil(duration/60))*60000
      result[id]='动态预计到店 '+minute(at).replace('T',' ')
      at+=wait*60000
      cursor=dest?{...dest,id}:null
    }else{
      cursor=null
      const dynamic=latestRoute(db,t.id)?.arrivals.find(x=>x.id===id)
      const eta=(dynamic?'调度预计到店 '+dynamic.at.replace('T',' '):etaFor(t,id))||'计划结束 '+t.end.replace('T',' ')
      result[id]=eta+(last?'（按计划）':'')
    }
  }
  return result
}
