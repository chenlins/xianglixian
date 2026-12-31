import {incoming} from './public/purchases.js'
import {dateStr,shift} from './public/domain.js'
import {remainingLines,outbound} from './public/returns.js'
import {serviceRows} from './public/after.js'
import {balanceRows,plus} from './public/stock.js'
import {countable} from './public/packs.js'
const distance=(a,b)=>(Date.parse(b)-Date.parse(a))/86400000
const round=x=>Math.round(x*1000)/1000
const sum=(xs,f=x=>x)=>xs.reduce((n,x,i)=>n+f(x,i),0)
const avg=xs=>xs.length?sum(xs)/xs.length:0
const clip=(n,a,b)=>Math.max(a,Math.min(n,b))
const add=(m,key,v)=>m.set(key,plus(m.get(key)||0,v))
function bucket(map,key,init){
  if(!map.has(key))map.set(key,init())
  return map.get(key)
}
const median=a=>{
  const xs=a.slice().sort((x,y)=>x-y)
  return (xs[Math.floor(xs.length/2)]+xs[(xs.length-1)>>1])/2
}
// 按国务院办公厅年度通知展开连续放假区间和调休工作日，来源见 docs/经营与客户/AI销量预测.md。
const special=new Map()
for(const [year,ranges,work] of [
  [2026,[[101,103],[215,223],[404,406],[501,505],[619,621],[925,927],[1001,1007]],[104,214,228,509,920,1010]],
  [2027,[[101,103],[205,213],[403,405],[501,505],[609,609],[915,915],[1001,1007]],[131,214,508,926,1009]]
]){
  const date=n=>year+'-'+String(n).padStart(4,'0').replace(/(..)(..)/,'$1-$2')
  ranges.forEach(([a,b],i)=>{
    const name=['元旦','春节','清明','劳动节','端午','中秋','国庆'][i]
    for(let d=date(a);d<=date(b);d=shift(d,1))special.set(d,{type:'holiday',name})
  })
  for(const n of work)special.set(date(n),{type:'work',name:'调休上班'})
}
function calendar(overrides=[]){
  const custom=new Map(overrides.map(r=>[r.day,r]))
  const cache=new Map()
  return day=>bucket(cache,day,()=>{
    const weekday=new Date(day).getUTCDay()
    const rule=custom.get(day)||special.get(day)
    const type=rule?.type||([0,6].includes(weekday)?'weekend':'work')
    return {day,weekday,type,name:rule?.name||(type==='weekend'?'周末':'工作日'),custom:custom.has(day),known:/^202[67]-/.test(day)||custom.has(day)}
  })
}
const record=()=>({events:[],byDay:new Map(),orders:new Map(),service:new Map(),unscheduled:0})
function indexSales(db,day){
  const index=new Map(db.products.map(p=>[p.id,record()]))
  const areas=new Map(db.customers.map(c=>[c.id,c.community.trim()||'未登记小区']))
  const end=shift(day,30),start=shift(day,-160)
  for(const o of db.orders){
    if(o.date<start||o.date>end||!['paid','packed','done','unpaid'].includes(o.status))continue
    const paid=o.status!=='unpaid'
    if(!paid&&o.date<=day)continue
    for(const l of remainingLines(o)){
      const f=index.get(l.kind)
      if(!f||l.qty<=0)continue
      const e={day:o.date,qty:l.qty,store:o.store,area:areas.get(o.customerId)||'未登记小区',customer:o.customerId}
      if(o.date>day){
        const b=bucket(f.orders,o.date,()=>({paid:0,unpaid:0,covered:0,events:[]}))
        const k=paid?'paid':'unpaid'
        b[k]=plus(b[k],l.qty)
        if(paid&&(l.lot||o.status!=='paid'))b.covered=plus(b.covered,l.qty)
        b.events.push({...e,paid})
      }else if(paid){
        if(o.date===day&&o.status==='paid'&&!l.lot)f.today=plus(f.today||0,l.qty)
        f.events.push(e);add(f.byDay,o.date,l.qty)
      }
    }
  }
  const first=shift(day,1)
  for(const {o,c} of db.serviceHistory||serviceRows(db.orders)){
    if(c.state!=='pending')continue
    const lines=c.targets?outbound(o,c):[c.target||{kind:o.lines[c.index].kind,qty:c.qty}]
    for(const l of lines){
      const f=index.get(l.kind)
      if(!f)continue
      if(!c.due)f.unscheduled=plus(f.unscheduled,l.qty)
      else add(f.service,c.due<first?first:c.due,l.qty)
    }
  }
  return index
}
// 同一购买日多单合并。用该商品最近六段购买间隔和购买量估计补货节奏。
function cycles(people,cutoff){
  const out=[]
  for(const row of people.values()){
    const keys=[...row.days.keys()].sort().slice(-7)
    if(keys.length<2)continue
    const gaps=keys.slice(1).map((d,i)=>distance(keys[i],d)),gap=median(gaps)
    const age=distance(keys.at(-1),cutoff)
    if(age>gap*2+7)continue
    const jitter=median(gaps.map(n=>Math.abs(gap-n)))
    const confidence=clip(gaps.length/3,.25,1)/(1+jitter/gap)
    const size=median(keys.map(k=>row.days.get(k)))
    out.push({gap,age,size,confidence,store:row.store,area:row.area})
  }
  return out
}
function learn(series,origin,cal,enabled=true){
  const start=shift(origin,-112),buyers=new Map(),groups={store:new Map(),area:new Map()}
  let first=origin
  for(const e of series.events){
    if(e.day>=origin||e.day<start)continue
    if(e.day<first)first=e.day
    const c=bucket(buyers,e.customer,()=>({days:new Map(),last:''}))
    add(c.days,e.day,e.qty)
    if(c.last<e.day)Object.assign(c,{store:e.store,area:e.area,last:e.day})
    for(const k of ['store','area']){
      const g=bucket(groups[k],e[k],()=>({total:0,recent:0,types:{work:0,weekend:0,holiday:0}}))
      g.total+=e.qty;g.types[cal(e.day).type]+=e.qty
      if(distance(e.day,origin)<=14)g.recent+=e.qty
    }
  }
  const samples=distance(first,origin),dates=[]
  for(let d=first;d<origin;d=shift(d,1))dates.push({...cal(d),qty:series.byDay.get(d)||0})
  const salesDays=dates.filter(x=>x.qty>0).length
  const ready=enabled&&samples>=14&&salesDays>=4&&dates.slice(-14).some(x=>x.qty>0)
  const people=cycles(buyers,origin)
  const stats={samples,salesDays,repeat:people.length,ready}
  if(!ready)return {stats,groups,run:()=>null}
  const values=dates.map(x=>x.qty)
  const mean=avg(values),recent=avg(values.slice(-14)),base=.55*recent+.45*mean
  const types={}
  for(const k of ['work','weekend','holiday']){
    const matches=dates.filter(x=>x.type===k)
    const prior=k==='holiday'?types.weekend.mean:base
    types[k]={n:matches.length,mean:(sum(matches,x=>x.qty)+prior*4)/(matches.length+4)}
  }
  const byWeek=Array.from({length:7},(_,i)=>dates.filter(d=>d.weekday===i&&d.type===([0,6].includes(i)?'weekend':'work')))
  const predictions=new Map()
  function run(day){
    return bucket(predictions,day,()=>{
      const d=cal(day),lead=distance(origin,day)
      const type=types[d.type]
      const normalType=[0,6].includes(d.weekday)?'weekend':'work'
      const week=d.type===normalType?byWeek[d.weekday]:[]
      const seasonal=(sum(week,x=>x.qty)+type.mean*3)/(week.length+3)
      const level=clip(1+(recent/mean-1)*.45*Math.exp(-lead/30),.65,1.45)
      const dayModel=seasonal*level
      const weights={store:new Map(),area:new Map()}
      const trend=[]
      for(const k of ['store','area']){
        let overall=0
        for(const [id,g] of groups[k]){
          const rate=g.total/samples
          const local=clip((g.recent/14+base*.12)/(rate+base*.12),.4,1.75)
          const byType=(g.types[d.type]+rate*6)/(type.n+6)
          const estimate=(.5*rate+.5*byType)*(1+(local-1)*.55*Math.exp(-lead/35))
          weights[k].set(id,estimate);overall+=estimate
        }
        trend.push(overall)
      }
      let pulse=0,normal=0
      for(const p of people){
        const t=p.age+lead,cycle=Math.max(1,Math.round(t/p.gap))
        const sigma=Math.max(.8,p.gap*(.14+.035*cycle))
        const expected=p.size*p.confidence/p.gap
        const likelihood=Math.exp(-.5*((t-cycle*p.gap)/sigma)**2)/(2.5066*sigma)
        const amount=p.size*p.confidence*likelihood
        pulse+=amount;normal+=expected
        for(const k of ['store','area'])add(weights[k],p[k],amount*.4)
      }
      const boost=clip((pulse-normal)*.55,-base*.32,base*.55)
      const local=.6*dayModel+.4*avg(trend)
      const models=[base,dayModel,Math.max(0,local+boost)].map(round)
      return {models,weights,pulse:round(pulse),holidays:types.holiday.n}
    })
  }
  return {stats,groups,run}
}
const prior=[.25,.40,.35]
const combine=(values,w)=>sum(values,(v,i)=>v*w[i])
function score(rows){
  const pairs=rows.filter(x=>x.actual!=null&&x.predicted!=null)
  const actual=sum(pairs,x=>x.actual),predicted=sum(pairs,x=>x.predicted)
  const error=sum(pairs,x=>Math.abs(x.predicted-x.actual))
  return {n:pairs.length,actual:round(actual),predicted:round(predicted),bias:round(predicted-actual),
    mae:pairs.length?round(error/pairs.length):null,wape:actual>0?round(error/actual*100):null}
}
// 每个目标日在同一提前量分组只贡献一份误差，避免较早上线的日期被重复放大。
function fit(history,backtest){
  const byDay=new Map()
  for(const r of history)bucket(byDay,r.day,()=>[]).push(r)
  const items=Array.from(byDay.values()).map(rs=>({
    losses:prior.map((_,i)=>avg(rs.map(r=>Math.abs(r.models[i]-r.actual)))),actual:rs[0].actual
  }))
  const n=items.length,source=n>=3?'实测':backtest.length>=3?'回测':'初始'
  if(source==='初始')return {weights:prior,source,n:0}
  const samples=n>=3?items:backtest.map(r=>({losses:r.models.map(x=>Math.abs(x-r.actual)),actual:r.actual}))
  const mae=prior.map((_,i)=>avg(samples.map(x=>x.losses[i])))
  const scale=Math.max(.001,avg(samples.map(x=>x.actual))*.15)
  const strength=Math.min(.85,samples.length/(samples.length+5))
  const raw=mae.map(x=>1/(scale+x))
  const weights=prior.map((w,i)=>w*(1-strength)+strength*raw[i]/sum(raw))
  return {weights,source,n:samples.length,mae:mae.map(round)}
}
function historical(series,day,cal,whole){
  const rows=[]
  if(series.byDay.size<4)return rows
  for(let i=-30;i<0;i++){
    const target=shift(day,i),origin=shift(target,-1)
    const run=learn(series,origin,cal).run(target)
    if(!run)continue
    const weights=fit([],rows).weights
    const forecast=combine(run.models,weights)
    rows.push({day:target,models:run.models,predicted:whole?Math.round(forecast):round(forecast),actual:series.byDay.get(target)||0})
  }
  return rows
}
// 按最大余数分摊需求，保证每种分组独立加总后与全店的每日销量一致。
function splitDemand(keys,weights,extra,orders,whole,day,groups){
  for(const k of ['store','area']){
    const scores=weights?.[k]||new Map()
    const total=sum([...scores.values()])
    const factor=whole?1:1000
    const byGroup=new Map()
    for(const e of orders){
      const g=bucket(byGroup,e[k],()=>({paid:0,unpaid:0,qty:0}))
      if(e.paid){g.paid=plus(g.paid,e.qty);g.qty=g.paid}
      else g.unpaid=plus(g.unpaid,e.qty)
    }
    if(extra>0&&total){
      const parts=[...scores].map(([id,v])=>{
        const n=extra*factor*v/total
        return {id,n:Math.floor(n),remainder:n%1}
      }).sort((a,b)=>b.remainder-a.remainder)
      let left=Math.round(extra*factor)-sum(parts,x=>x.n)
      for(const p of parts){
        const qty=(p.n+(left-- > 0?1:0))/factor
        if(!qty)continue
        const g=bucket(byGroup,p.id,()=>({paid:0,unpaid:0,qty:0}))
        g.qty=plus(g.qty,qty)
      }
    }
    for(const [id,v] of byGroup){
      const group=bucket(groups[k],id,()=>({name:k==='store'?keys.get(id)||'未登记门店':id,days:[]}))
      group.days.push({day,...v})
    }
  }
}
// 先为已确认的业务留货，再用尚未占用的库存抵扣增量；批次到期日当天可用。
function stockPlan(days,lots){
  const batches=lots.map(l=>({...l})).sort((a,b)=>(a.expiry||'9999').localeCompare(b.expiry||'9999')||(b.date||'').localeCompare(a.date||''))
  function draw(d,need){
    const day=d.day
    for(const lot of batches){
      if(need<=0)break
      if(lot.qty<=0||lot.date>day||lot.expiry&&lot.expiry<day)continue
      const take=Math.min(lot.qty,need)
      if(lot.inbound)d.transitUsed=plus(d.transitUsed||0,take)
      need=plus(need,-take);lot.qty=plus(lot.qty,-take)
    }
    return need
  }
  for(const d of days){
    d.firm=draw(d,plus(d.paid-d.covered,d.service))
  }
  for(const d of days){
    d.expired=0
    for(const lot of batches)if(lot.qty>0&&lot.expiry&&lot.expiry<d.day){
      d.expired=plus(d.expired,lot.qty);lot.qty=0
    }
    d.optional=draw(d,d.extra)
    d.free=round(sum(batches,l=>l.inbound?0:l.qty))
  }
}
function project(db,day,cal,seriesById,feedback=new Map()){
  const suppliers=new Set(db.suppliers.filter(s=>s.enabled).map(s=>s.id))
  const onWay=incoming(db)
  const lots=balanceRows(db).filter(l=>l.qty>0&&l.date<=day)
  const stores=new Map(db.stores.map(s=>[s.id,s.name]))
  const dates=Array.from({length:30},(_,i)=>cal(shift(day,i+1)))
  const items=[]
  for(const p of db.products){
    const series=seriesById.get(p.id),whole=countable(p.unit)
    const model=learn(series,day,cal,p.enabled)
    const history=feedback.get(p.id)||[]
    const backtest=historical(series,day,cal,whole)
    const short=fit(history.filter(x=>x.lead<=7),backtest)
    const long=fit(history.filter(x=>x.lead>7),[])
    const groups={area:new Map(),store:new Map()}
    let carry=0
    const days=dates.map(({day:target},i)=>{
      const {paid=0,unpaid=0,covered=0,events=[]}=series.orders.get(target)||{}
      const service=series.service.get(target)||0
      const f=model.run(target)
      const models=f?.models.map(v=>Math.max(v,paid))||null
      const amount=models?Math.max(0,combine(models,i<7?short.weights:long.weights)-paid):0
      // 逐日保留取整余数，避免低频商品连续三十天被向上取整。
      const extra=whole?Math.max(0,Math.round(amount+carry)):round(amount)
      carry=whole?amount+carry-extra:0
      const predicted=plus(paid,extra)
      splitDemand(stores,f?.weights,extra,events,whole,target,groups)
      return {day:target,paid,unpaid,covered,service,predicted,extra,models,repeat:f?.pulse??null}
    })
    const supply=lots.filter(l=>l.kind===p.id)
    const usable=supply.filter(l=>!l.stopped&&suppliers.has(l.supplier)&&(!l.expiry||l.expiry>=dates[0].day))
    const inbound=onWay.get(p.id)||[]
    const transit=round(sum(inbound,x=>x.qty)),late=round(sum(inbound.filter(x=>x.date<day),x=>x.qty))
    // 当日仍欠配货的按单采购商品优先扣减，未到批次只能覆盖预计到货日及以后的需求。
    const today={day,paid:series.today||0,covered:0,service:0,extra:0}
    const sameDay=supply.filter(l=>!l.stopped&&l.expiry===day&&suppliers.has(l.supplier))
    stockPlan([today,...days],[...usable,...inbound,...sameDay])
    days[0].expired=0
    const available=round(sum(usable,l=>l.qty))
    items.push({id:p.id,name:p.name,unit:p.unit,enabled:p.enabled,tracked:p.tracked,available,stocked:p.tracked||supply.length>0,transit,late,todayFirm:today.firm,todayTransit:today.transitUsed||0,inbound,
      excluded:round(sum(supply,l=>l.qty)-available),unscheduled:series.unscheduled,stats:model.stats,
      short,long,days,stores:[...groups.store.values()],areas:[...groups.area.values()],
      backtest,validation:score(backtest),
      measured:[1,7,30].map(lead=>({lead,...score(history.filter(x=>x.lead===lead))}))})
  }
  return {day,dates,items}
}
export {calendar,indexSales,project,learn,score,fit,stockPlan,historical}

