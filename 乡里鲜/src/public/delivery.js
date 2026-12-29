import {readBatches,plannedEnd,partsOf,splitFor,expand,passed,onBoard,rowKey,sliceLines,reserved,guardBatch,pending} from './batches.js'
import {mapActive,planRoute,restoreJourney} from './routing.js'
import {problem} from './quality.js'
// 配送单由成团批次和自提门店唯一确定。发车时冻结装车订单和分摊基数。
import {blockedWeight} from './weight.js'
import {campaign,guardGroup,minute,manifestLines} from './campaigns.js'
import {remainingLines} from './returns.js'
import {saleQty,unitBreakdown} from './packs.js'

const check=(v,m)=>{if(!v)throw Error(m)}
const by=(xs,id)=>xs?.find(x=>x.id===id)
const sum=(xs,f)=>xs.reduce((a,x,i)=>a+f(x,i),0)
const uniq=xs=>[...new Set(xs)]
const text=(v,max=40,req=true)=>{
  check(typeof v==='string'&&v.trim().length<=max&&(!req||v.trim()),'请填写有效的车辆、人员、站点或备注')
  return v.trim()
}
const time=t=>typeof t==='string'&&/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(t)&&Number.isFinite(Date.parse(t+'Z'))&&new Date(t+'Z').toISOString().slice(0,16)===t
const valid=(n,max=1e8)=>Number.isSafeInteger(n)&&n>=0&&n<=max
export const keys={fuel:'油费',toll:'过路费',labor:'人工费',other:'其他配送费'}
export const methods={orders:'按订单数',sales:'按净销售额',parts:'按销售份数',stores:'按门店均摊'}
export const tripNo=t=>'CC'+t.start.slice(2,10).replaceAll('-','')+'-'+t.id
export const docNo=(g,s)=>'PS'+g+'-'+s
export const tripTotal=t=>sum(Object.keys(keys),k=>t.costs[k])
const zero=()=>({fuel:0,toll:0,labor:0,other:0})
export const stopName=(db,id)=>id?by(db.stores,id)?.name||'门店':db.routeBook?.depot||'出发点'
export const tripFor=(db,key)=>db.trips?.find(t=>!t.cancelled&&t.docs.includes(key)&&!passed(db,t,key))
export const tripOf=(db,o)=>{
  const parts=partsOf(db,o)
  if(!parts.length)return tripFor(db,docNo(o.campaign||-o.id,o.store))
  return [...parts].sort((a,b)=>Number(!!a.at)-Number(!!b.at)).map(p=>tripFor(db,p.key)).find(Boolean)
}
export const shipped=(db,id)=>db.trips?.find(t=>t.load?.some(l=>l.id===id))
const received=o=>o.status==='done'||!!o.arrived
export const tripState=(db,t,blocked=new Set())=>{
  if(t.cancelled)return '已取消'
  if(!t.sent)return '待发车'
  if(t.load.some(l=>blocked.has(l.id)||db.losses?.some(x=>x.trip===t.id&&x.order===l.id&&!['closed','rejected'].includes(x.state))&&onBoard(db,t,l)))return '有异常'
  const live=t.load.filter(l=>!passed(db,t,rowKey(l))&&by(db.orders,l.id)?.status!=='refund')
  if(!live.length)return '已终止'
  const left=live.filter(l=>onBoard(db,t,l)).length
  return !left?'已签收':left<live.length?'部分签收':'配送中'
}
export function docsFor(db,restoring=false){
  const rows=[],orders=new Map(db.orders.map(o=>[o.id,o]))
  for(const g of db.campaigns||[])if(g.result==='won'){
    const shops=new Map()
    for(const id of g.joined){
      const o=orders.get(id)
      if(!o)continue
      if(!shops.has(o.store))shops.set(o.store,[])
      shops.get(o.store).push(o)
    }
    for(const [store,all] of shops){
      const key=docNo(g.id,store),trip=tripFor(db,key),live=all.filter(o=>o.status!=='refund')
      const ready=live.every(o=>!blockedWeight(o)&&!problem(db,o)&&o.status==='paid'&&o.lines.every(l=>l.lot))
      const goods=manifestLines(live).map(l=>l.label+' × '+l.count).join('，')
      const waiting=live.filter(o=>o.status==='packed'&&!o.arrived)
      rows.push({key,store,g,day:g.pickup.slice(0,10),all,live,goods,trip,ready,waiting,received:live.filter(received).length,
        available:!trip&&!!live.length&&live.every(o=>o.status==='paid')})
    }
  }
  // 普通订单一单一配送单，负号区分虚拟配送批次和真实团购，不新建团购或复扣库存。
  const used=new Set(db.trips?.flatMap(t=>t.docs))
  for(const o of db.orders){
    if(o.campaign)continue
    const key=docNo(-o.id,o.store)
    if(!restoring&&!used.has(key)&&!splitFor(db,key)&&(!mapActive(db)||o.status!=='paid'))continue
    const trip=tripFor(db,key),live=o.status==='refund'?[]:[o]
    const g={id:-o.id,title:'普通订单 #'+o.id,pickup:o.date+'T'+(db.routing?.rules.deadline||'18:00')}
    rows.push({key,store:o.store,g,day:o.date,all:[o],live,trip,ready:!blockedWeight(o)&&!problem(db,o)&&o.status==='paid',
      goods:manifestLines(live).map(l=>l.label+' × '+l.count).join('，'),waiting:o.status==='packed'&&!o.arrived?[o]:[],
      received:Number(received(o)),available:!trip&&o.status==='paid'})
  }
  if(!db.transit)return rows
  return rows.flatMap(d=>{
    const s=splitFor(db,d.key)
    const list=expand(d,s,k=>tripFor(db,k))
    for(const r of list)if(reserved(db,r.key)){r.available=false;r.reserved=true}
    return restoring&&s?[d,...list]:list
  })
}
// 录入的两点道路里程优先。其余用同一坐标系的球面距离，缺数据不猜路线。
export function roadBook(db,p){
  const point=id=>id===0||!!by(db.stores,id)
  const depot=text(p.depot)
  const seen=new Set()
  const points=p.points.map(({id,lat,lng})=>{
    check(point(id)&&!seen.has(id)&&Number.isFinite(lat)&&Math.abs(lat)<=90&&Number.isFinite(lng)&&Math.abs(lng)<=180,'站点或经纬度错误')
    seen.add(id)
    return {id,lat,lng}
  })
  const pairs=new Set()
  const roads=p.roads.map(({a,b,km})=>{
    const pair=[a,b].sort().join(',')
    check(point(a)&&point(b)&&a!==b&&Number.isFinite(km)&&km>=0&&km<=10000&&!pairs.has(pair),'请检查路段起终点、重复路段和公里数')
    pairs.add(pair)
    return {a,b,km}
  })
  return {depot,points,roads}
}
function distance(book,a,b){
  const km=book?.roads.find(r=>a===r.a&&b===r.b||a===r.b&&b===r.a)?.km
  if(km!==undefined)return {km,road:true}
  const p=by(book?.points,a),q=by(book?.points,b)
  if(!p||!q)return {km:null,road:false}
  const rad=Math.PI/180
  const h=Math.sin((p.lat-q.lat)*rad/2)**2+Math.cos(p.lat*rad)*Math.cos(q.lat*rad)*Math.sin((p.lng-q.lng)*rad/2)**2
  return {km:Math.round(12742*Math.asin(Math.min(1,Math.sqrt(h)))*1000)/1000,road:false}
}
export function measure(book,stops,back=false){
  const path=[0,...stops,...(back?[0]:[])]
  const legs=path.slice(1).map((id,i)=>distance(book,path[i],id))
  return {km:legs.some(x=>x.km===null)?null:Math.round(sum(legs,x=>x.km)*1000)/1000,road:legs.every(l=>l.road)}
}
export function optimize(book,stops,back=false){
  const ids=[0,...stops],n=stops.length
  check(n>0&&uniq(ids).length===ids.length,'请选择配送门店')
  const matrix=ids.map(a=>ids.map(b=>a===b?0:distance(book,a,b).km))
  check(!matrix.some(row=>row.includes(null)),'缺少路段里程或经纬度。请补录站点资料，也可以手动排列站点')
  const indices=stops.map((_,i)=>i+1)
  const length=path=>sum(path,(id,i)=>matrix[i?path[i-1]:0][id])+(back?matrix[path.at(-1)][0]:0)
  let best=indices
  if(n<=12){
    // 以访问集合和最后站点为状态搜索最短路径，可选返回出发点。
    const memo=new Map()
    function solve(i,mask){
      if(!mask)return {cost:back?matrix[i][0]:0,path:[]}
      const key=mask*16+i
      if(memo.has(key))return memo.get(key)
      let result={cost:Infinity}
      for(const j of indices)if(mask&(1<<j)){
        const tail=solve(j,mask^(1<<j)),cost=matrix[i][j]+tail.cost
        if(cost<result.cost)result={cost,path:[j,...tail.path]}
      }
      memo.set(key,result)
      return result
    }
    best=solve(0,(1<<(n+1))-2).path
  }else{
    let pending=[...indices],path=[]
    while(pending.length){
      const last=path.at(-1)||0
      pending.sort((a,b)=>matrix[last][a]-matrix[last][b])
      path.push(pending.shift())
    }
    if(length(path)<length(best))best=path
    for(let round=0;round<n;round++){
      let changed=false
      for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
        const a=i?best[i-1]:0,b=best[i],c=best[j],d=best[j+1]||0
        const gain=matrix[a][b]-matrix[a][c]+(d||back?matrix[c][d]-matrix[b][d]:0)
        if(gain>.000001){best.splice(i,j-i+1,...best.slice(i,j+1).reverse());changed=true}
      }
      if(!changed)break
    }
  }
  return (length(best)<length(indices)?best:indices).map(i=>ids[i])
}
function costInput(raw){
  const costs=zero()
  for(const key of Object.keys(keys)){
    check(valid(raw[key]),'请核对配送费用，金额须为非负整数分')
    costs[key]=raw[key]
  }
  check(tripTotal({costs})<=1e8,'单趟费用不能超过 100 万元')
  return costs
}
// 整数分按最大余数法分尽。尾差按订单号稳定分配，改费用不改变发车时的分摊依据。
function split(amount,rows,weight){
  const den=BigInt(sum(rows,weight))
  check(den>0n,'分摊基数不能为空')
  let rest=amount
  const values=rows.map(row=>{
    const value=BigInt(weight(row))*BigInt(amount),cost=Number(value/den)
    rest-=cost
    return {row,cost,tail:value%den}
  }).sort((a,b)=>a.tail===b.tail?a.row.id-b.row.id:a.tail>b.tail?-1:1)
  return values.map(({row,cost},i)=>({...row,cost:cost+(i<rest?1:0)}))
}
export function shares(t){
  const amount=tripTotal(t)
  if(t.method==='stores'){
    const shops=uniq(t.load.map(l=>l.store)).map(id=>({id}))
    return split(amount,shops,()=>1).flatMap(x=>split(x.cost,t.load.filter(l=>l.store===x.id),()=>1))
  }
  return split(amount,t.load,l=>t.method==='sales'?l.sales:t.method==='parts'?l.parts:1)
}
export function pack(rows,total){
  return rows.flatMap(d=>d.live.map(o=>{
    const lines=d.batch?sliceLines(o,d.batch.cuts):remainingLines(o)
    const ratio=d.batch?sum(lines,saleQty)/sum(remainingLines(o),saleQty):1
    return {id:o.id,store:d.store,group:d.g.id,...(d.batch?{batch:d.key}:{}),sales:Math.max(1,Math.round(total(o).net*ratio)),parts:Math.max(1,Math.round(sum(lines,saleQty)*1000)),
      goods:lines.map(l=>l.name+' × '+unitBreakdown(l)).join('，')}
  }))
}
export const costsByDoc=t=>{
  const costs=new Map()
  for(const l of shares(t)){
    const key=docNo(l.group,l.store)
    costs.set(key,(costs.get(key)||0)+l.cost)
  }
  return costs
}
export function expenseShares(db){
  const rows=new Map()
  for(const t of db.trips||[])if(t.sent)for(const e of t.expenses)rows.set(e.id,{...e,trip:t})
  return rows
}
export function guardTrip(db,a){
  guardBatch(db,a)
  if(a.k==='expenses'&&a.id&&expenseShares(db).has(a.id))throw Error('此费用由车次分摊，请在配送管理中修正')
  if(a.op==='delete'&&a.k==='stores')check(!db.routing?.points.some(p=>p.id===a.id),'请先在地图与路线中清除门店坐标')
  if(a.op==='save'&&a.k==='orders'&&a.id){
    const o=by(db.orders,a.id)
    if(o&&!o.campaign&&(reserved(db,docNo(-o.id,o.store))||db.trips?.some(t=>t.docs.includes(docNo(-o.id,o.store)))))
      check(!reserved(db,docNo(-o.id,o.store))&&!tripOf(db,o)&&o.store===a.p.store&&o.date===a.p.date,'订单已有排车记录，请保留原门店与日期，已排车时须先取消车次')
  }
  if(a.op==='delete'&&a.k==='stores')check(!db.routeBook?.points.some(p=>p.id===a.id)&&!db.routeBook?.roads.some(p=>p.a===a.id||p.b===a.id),'请先移除站点坐标和里程')
  if(a.op==='move')for(const id of a.ids||[]){
    const o=by(db.orders,id)
    if(o&&!o.campaign){
      const t=tripOf(db,o)
      check(!(t&&o.status==='paid'&&a.to==='packed'),'已排车订单请在配送管理发车')
      check(!(a.to==='paid'&&t?.sent),'配送单已发车，请使用售后流程')
      check(!(a.to==='done'&&t?.sent&&!o.arrived),'请先由门店签收')
    }
    if(!o?.campaign)continue
    check(!(o.status==='paid'&&a.to==='packed'&&campaign(db,o.campaign)?.result==='won'),'团购单请从配送管理安排车次并发车')
    check(!(a.to==='paid'&&shipped(db,o.id)),'配送单已发车，请使用异常或售后处理')
  }
}
function validatePlan(db,p,rows){
  const {start,end,method,docs,stops}=p
  check(rows.length&&rows.every(Boolean)&&uniq(docs).length===docs.length,'配送单重复或不存在')
  const shops=uniq(rows.map(d=>d.store))
  check(shops.length<=60&&stops.length===shops.length&&uniq(stops).length===shops.length&&shops.every(s=>stops.includes(s)),'请按门店去重后安排完整路线，单趟最多 60 站')
  check(time(start)&&time(end)&&end>start&&rows.every(d=>d.day===start.slice(0,10)),'请合并同一提货日的配送单，并核对出发与预计结束时间')
  check(Object.hasOwn(methods,method),'分摊方式错误')
  const driver=text(p.driver,32),crew=text(p.crew??'',60,false),vehicle=text(p.vehicle,32)
  check(typeof p.back==='boolean','返程选项无效')
  return {vehicle,driver,crew,start,end,method,docs:[...docs],stops:[...stops],back:p.back,costs:costInput(p.costs),note:text(p.note??'',120,false)}
}
function busy(db,t,depart=false){
  const norm=x=>x.replace(/\s+/g,'').toUpperCase()
  const people=x=>[x.driver,...x.crew.split(/[,、，]/)].map(norm).filter(Boolean)
  for(const q of db.trips){
    if(q.id===t.id||q.cancelled||q.sent&&['已签收','已终止'].includes(tripState(db,q)))continue
    if(!(depart&&q.sent)&&!(q.start<t.end&&plannedEnd(db,q)>t.start))continue
    check(norm(q.vehicle)!==norm(t.vehicle),'车辆已安排其他车次，请核对时间或签收情况')
    check(!people(q).some(v=>people(t).includes(v)),'配送人员已安排其他车次，请核对时间或签收情况')
  }
}
function expenseNote(t,g,store){
  return tripNo(t)+(g<0?' · 订单 #'+(-g):' · 团购 #'+g)+' · 门店 #'+store+' · 配送分摊'
}
export function postCosts(db,t,apply){
  const old=new Set(t.expenses.map(e=>e.id))
  db.expenses=db.expenses.filter(e=>!old.has(e.id))
  for(const g of db.campaigns)g.expenses=g.expenses.filter(id=>!old.has(id))
  const previous=t.expenses
  t.expenses=[]
  const amounts=costsByDoc(t)
  for(const [key,amount] of amounts){
    if(!amount)continue
    const {store,group}=t.load.find(l=>docNo(l.group,l.store)===key)
    const p={amount,category:'运输冷藏',date:t.start.slice(0,10),note:expenseNote(t,group,store)}
    const prior=previous.find(e=>e.group===group&&e.store===store)
    if(prior)db.expenses.unshift({...p,id:prior.id})
    else apply(db,{op:'save',k:'expenses',p})
    const id=db.expenses[0].id
    if(group>0)campaign(db,group).expenses.push(id)
    t.expenses.push({id,group,store})
  }
}
export function tripChange(db,a,apply,total){
  db.trips??=[]
  if(a.action==='routeBook'){
    db.routeBook=roadBook(db,a.p)
    return
  }
  const all=docsFor(db)
  const lookup=key=>all.find(d=>d.key===key)
  let t=by(db.trips,a.id)
  if(a.action==='plan'){
    check(!a.id||t&&!t.sent&&!t.cancelled,'车次已变更，无法编辑')
    const rows=a.p.docs.map(lookup)
    const plan=validatePlan(db,a.p,rows)
    check(uniq(rows.flatMap(d=>d.live.map(o=>o.id))).length===sum(rows,d=>d.live.length),'同一订单的不同批次请分车运送')
    const norm=x=>x.replace(/\s+/g,'').toUpperCase()
    check(!pending(db).some(m=>norm(m.carName)===norm(plan.vehicle)||[plan.driver,...plan.crew.split(/[,，、]/)].some(n=>norm(n)===norm(m.driverName))),'车辆或司机正在执行救援')
    check(rows.every(d=>(d.available||t&&d.trip===t)&&d.live.length&&d.live.every(o=>o.status==='paid'||d.batch&&o.status==='packed')),'配送单已排车、已发车或无待送订单')
    const item={id:t?.id||db.seq+1,...plan,depot:stopName(db,0),...measure(db.routeBook,plan.stops,plan.back)}
    if(a.p.smart){
      const journey=planRoute(db,rows,{...plan,origin:a.p.origin})
      check(journey.end===plan.end&&journey.amount===a.p.forecast&&journey.meters===a.p.meters,'道路信息发生变化，请重新规划')
      item.depot=by(db.network.warehouses,-journey.warehouses[0]).name
      Object.assign(item,{journey,km:journey.meters/1000,road:!journey.estimated})
    }else check(!mapActive(db)||db.routing.rules.mode!=='strict','严格道路模式必须使用智能路线')
    busy(db,item)
    if(t){delete t.journey;Object.assign(t,item)}
    else {db.seq=item.id;db.trips.unshift(item)}
    return
  }
  check(t&&!t.cancelled,'车次不存在或已取消')
  if(a.action==='cancel'){
    check(!t.sent,'已发车不能取消，请按实际交付办理售后')
    t.cancelled=minute()
    return
  }
  if(a.action==='cost'){
    check(t.sent,'未发车请修改排车计划')
    const costs=costInput(a.costs)
    check(Object.keys(keys).some(k=>costs[k]!==t.costs[k]),'费用没有变化')
    t.changes.push({at:minute(),costs:t.costs,reason:text(a.reason,100)})
    t.costs=costs
    postCosts(db,t,apply)
    return
  }
  check(a.action==='depart'&&!t.sent,'车次已发车或操作不可用')
  const rows=t.docs.map(lookup)
  check(rows.every(d=>d?.trip===t&&d.live.length&&d.live.every(o=>o.status==='paid'||d.batch&&o.status==='packed')),'配送单已变更，请调整计划或取消车次')
  busy(db,t,true)
  check(rows.every(d=>d.live.every(o=>!blockedWeight(o))),'请先完成称重和差价结算再发车')
  const load=pack(rows,total)
  const move={op:'move',to:'packed',ids:load.filter(l=>by(db.orders,l.id).status==='paid').map(l=>l.id)}
  if(move.ids.length){guardGroup(db,move);apply(db,move)}
  t.sent=minute();t.load=load;t.expenses=[];t.changes=[]
  for(const l of load)if(move.ids.includes(l.id))by(db.orders,l.id).delivery={at:t.sent,note:tripNo(t)+' · '+t.vehicle+' · '+t.driver}
  postCosts(db,t,apply)
}
// 兼容旧版本单店发车请求，仍进入统一账本，已排车的单据不可再次发车。
export function quickTrip(db,a,apply,total){
  const d=docsFor(db).find(r=>r.g.id===a.id&&r.store===a.store)
  check(d?.available,'本店没有待配送订单，或已安排车次')
  const title=text(a.note,80)
  const start=d.day+'T00:00',end=d.day+'T23:59'
  const p={docs:[d.key],vehicle:'临时车 '+(db.seq+1),driver:'单店配送 '+(db.seq+1),stops:[d.store],method:'orders',start,end,back:false,note:title,costs:{...zero(),other:a.amount}}
  tripChange(db,{action:'plan',p},apply,total)
  tripChange(db,{action:'depart',id:db.trips[0].id},apply,total)
}
export function restoreTrips(input,db,ids){
  if(input.routeBook)db.routeBook=roadBook(db,input.routeBook)
  const trips=input.trips??[]
  check(Array.isArray(trips),'缺少车次列表')
  db.trips=[]
  if(input.transit)readBatches(input,db,docsFor(db,true),ids)
  const docs=docsFor(db,true),used=new Set(),linked=new Set()
  for(const raw of trips){
    const {id,sent,cancelled}=raw
    check(valid(id,db.seq)&&id&&!ids.has(id),'车次编号错误')
    ids.add(id)
    const rows=raw.docs.map(key=>docs.find(d=>d.key===key))
    const plan=validatePlan(db,raw,rows)
    check((raw.km===null||Number.isFinite(raw.km)&&raw.km>=0)&&typeof raw.road==='boolean','里程错误')
    const t={id,...plan,depot:text(raw.depot),road:raw.road,km:raw.km}
    restoreJourney(t,raw,rows)
    if(cancelled){check(!sent&&time(cancelled),'已发车不可取消');t.cancelled=cancelled}
    else for(const k of t.docs){if(passed(db,t,k))continue;check(!splitFor(db,k)&&!used.has(k),'配送单重复排车');used.add(k)}
    if(!sent){
      check(!raw.expenses&&!raw.load&&!raw.changes,'未发车不能记成本')
      if(!cancelled)check(rows.every(d=>d.live.every(o=>o.status==='paid'||d.batch&&o.status==='packed')),'待发车订单状态错误')
    }else{
      check(time(sent)&&raw.load.length&&Array.isArray(raw.expenses),'发车信息错误')
      t.sent=sent
      const orders=new Set()
      t.load=raw.load.map(({id,group,store,parts,sales,goods,batch})=>{
        const row=rows.find(d=>d.g.id===group&&d.store===store&&(d.batch?d.key===batch:batch===undefined))
        const o=by(row?.all,id)
        check(o&&!orders.has(id)&&['packed','done','refund'].includes(o.status)&&o.delivery&&(batch||db.transit?.moves.some(m=>m.state==='done'&&m.to===t.id&&m.keys.includes(row.key))||o.delivery.at===sent&&o.delivery.note.startsWith(tripNo(t)+' · ')),'装车订单错误')
        orders.add(id)
        check(Number.isSafeInteger(parts)&&parts>0&&Number.isSafeInteger(sales)&&sales>0,'分摊基数错误')
        if(batch)check(row.goods===goods,'装车批次匹配失败')
        return {id,group,store,parts,sales,goods:text(goods,12000),...(batch?{batch}:{})}
      })
      check(rows.every(d=>d.all.some(o=>orders.has(o.id))&&d.live.every(o=>orders.has(o.id))),'装车订单缺失')
      const amounts=costsByDoc(t)
      t.expenses=raw.expenses.map(({id,store,group})=>{
        const e=by(db.expenses,id),key=docNo(group,store)
        check(e&&!linked.has(id)&&(group<0?!db.campaigns.some(g=>g.expenses.includes(id)):campaign(db,group)?.expenses.includes(id))&&e.date===plan.start.slice(0,10)&&e.amount===amounts.get(key)&&e.note===expenseNote(t,group,store),'配送费用与分摊不一致')
        linked.add(id);amounts.delete(key)
        return {id,group,store}
      })
      check(![...amounts.values()].some(Boolean),'配送费用缺失')
      t.changes=raw.changes.map(r=>{check(time(r.at),'费用更正时间无效');return {at:r.at,costs:costInput(r.costs),reason:text(r.reason,100)}})
    }
    db.trips.push(t)
  }
  for(const m of db.transit?.moves||[]){
    const src=by(db.trips,m.from),dest=by(db.trips,m.to)
    check(!m.from||src?.sent&&m.keys.every(k=>src.docs.includes(k)),'调度缺少来源车次')
    check(!m.to||dest?.sent&&dest.driver===m.driverName&&dest.vehicle===m.carName,'接收车次信息错误')
    check(m.keys.every(k=>docs.some(d=>d.key===k)),'调度单据不存在')
    if(m.state==='done')check(m.keys.every(k=>dest?.docs.includes(k)&&(!m.from||src.load.filter(l=>rowKey(l)===k).every(l=>dest.load.some(x=>x.id===l.id&&rowKey(x)===k&&x.goods===l.goods)))),'交接货物不一致')
  }
  for(const s of db.transit?.splits||[])for(const p of s.parts)if(p.at)check(tripFor(db,p.key)?.sent,'签收批次缺少发货记录')
  for(const o of db.orders)if(/^CC\d{6}-\d+ · /.test(o.delivery?.note||''))check(shipped(db,o.id),'订单缺少关联车次')
}
