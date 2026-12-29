// 只读模型。金额以分、数量以基本单位计。沿用销量预测的逐日需求和利润表的同一份分摊。
import {dateStr,shift,valid} from './public/domain.js'
import {buildLedger,summarize} from './public/profit.js'
import {policy as storePolicy} from './public/partnership.js'
import {storeReport} from './public/storestats.js'
import {balanceRows,plus} from './public/stock.js'
import {supplyValues} from './public/materials.js'
import {countable,capacity} from './public/packs.js'
import {remainingLines} from './public/returns.js'
import {purchaseStats,receiptMap} from './public/purchases.js'
import {stateOf} from './public/quality.js'
import {buyList,minute,reservations} from './public/campaigns.js'
import {billFor,openSlots} from './public/family.js'
import {emptyStrategy,areaKey} from './public/strategy.js'
import {stockPlan} from './forecast.mjs'
const sum=(rows,f)=>rows.reduce((n,x)=>n+f(x),0)
const round=n=>Math.round(n*1000)/1000
const ratio=(n,d)=>d?round(n/d):null
const avg=(rows,f)=>rows.length?sum(rows,f)/rows.length:0
const diff=(from,to)=>(Date.parse(to)-Date.parse(from))/86400000
const clip=(n,lo,hi)=>Math.max(lo,Math.min(n,hi))
const median=xs=>{
  if(!xs.length)return null
  const a=xs.slice().sort((x,y)=>x-y)
  return Math.round((a[(a.length-1)>>1]+a[a.length>>1])/2)
}
const ensure=(ok,msg)=>{if(!ok)throw Error(msg)}
function purchasesFor(db,p,orders,day,config){
  const rows=[]
  const cutoff=shift(day,-89)
  for(const s of db.suppliers.filter(x=>x.enabled)){
    const cost=s.quotes?.[p.id]||0
    const term=config.terms.find(t=>t.supplier===s.id&&t.kind===p.id)
    const lots=db.lots.filter(l=>l.supplier===s.id&&l.kind===p.id)
    const risks=lots.filter(l=>['hold','recall'].includes(stateOf(db,l.id)))
    let delivered=0,good=0,rejected=0,returns=0,onTime=0,scheduled=0,pending=0
    const leadSamples=[]
    for(const o of orders){
      if(o.supplier!==s.id)continue
      const line=o.lines.find(l=>l.kind===p.id)
      if(!line)continue
      if(o.eta<day)scheduled+=line.open
      for(const r of o.receipts){
        if(r.date<cutoff)continue
        const x=r.items.find(x=>x.kind===p.id)
        if(!x)continue
        const n=x.qty+x.rejected
        delivered+=n;rejected+=x.rejected;scheduled+=n
        if(r.date<=o.eta)onTime+=n
        if(!x.qty)continue
        leadSamples.push(diff(o.created,r.date))
        const status=stateOf(db,x.lot)
        const back=-sum(db.movements.filter(m=>m.type==='sendback'&&m.lot===x.lot),m=>m.qty)
        returns+=back
        if(status==='pending')pending+=x.qty
        else if(!['hold','recall'].includes(status))good+=Math.max(0,x.qty-back)
      }
    }
    if(!cost&&!term&&!delivered&&!risks.length)continue
    const quality=ratio(round(good),round(delivered-pending)),timely=ratio(round(onTime),round(scheduled))
    const lead=term?.lead??median(leadSamples)??config.policy.lead
    const blocked=risks.length?'有隔离或召回批次':!cost?'无有效报价':term&&term.cost!==cost?'报价已变，重新确认条件':term&&term.until<day?'报价已过期':''
    rows.push({id:s.id,name:s.name,cost,quality,timely,delivered:round(delivered),pending:round(pending),rejected:round(rejected),returns:round(returns),risks:risks.length,
      lead,source:term?'已登记':leadSamples.length?'历史中位数':'默认',until:term?.until||'',minimum:term?.minimum||0,life:term?.life||0,blocked})
  }
  return rows
}
// 已交给团购的采购和批次不再抵扣普通补货。已付款未出单的订购仅填高需求下限。
function schedule(db,p,f,context){
  const {day,orders,linked,lots,depth,groups}=context
  const family=new Map(),tied=new Map()
  for(const s of db.family?.subs||[])if(!s.cancelled&&!s.paused){
    for(const x of openSlots(s))if(x.date>=day&&billFor(db,x.bill)?.status==='paid'){
      const n=sum(x.offer.items.filter(l=>l.kind===p.id),l=>l.count*(l.size||1))
      if(n)family.set(x.date,plus(family.get(x.date)||0,n))
    }
  }
  const special=[]
  for(const {g,needs} of groups){
    const r=needs.find(x=>x.id===p.id)
    if(!r)continue
    const date=g.pickup.slice(0,10)
    if(r.need&&date<=shift(day,depth))special.push({group:g.id,title:g.title,day:date,qty:r.need})
  }
  let today=0
  for(const o of db.orders)if(o.status==='paid'&&o.date>=day){
    const n=sum(remainingLines(o).filter(l=>l.kind===p.id&&!l.lot),l=>l.qty)
    if(!n)continue
    if(o.campaign)tied.set(o.date,plus(tied.get(o.date)||0,n))
    else if(o.date===day)today+=n
  }
  const current=plus(today,family.get(day)||0)
  const days=[{day,paid:current,covered:0,service:0,extra:0,predicted:current,subscription:family.get(day)||0},
    ...f.days.map(d=>{
      const subscription=family.get(d.day)||0
      const paid=plus(d.paid,subscription),predicted=Math.max(d.predicted,paid)
      return {day:d.day,paid,subscription,covered:Math.min(paid,plus(d.covered,tied.get(d.day)||0)),service:d.service,predicted,extra:plus(predicted,-paid)}
    })]
  const stock=lots.filter(l=>l.kind===p.id)
  const inbound=[]
  for(const o of orders)if(o.active&&!linked.has(o.id)){
    for(const l of o.lines)if(l.kind===p.id&&l.open)inbound.push({date:o.eta,qty:l.open,inbound:true})
  }
  stockPlan(days,[...stock,...inbound])
  const range=days.slice(0,depth+1)
  for(const d of days)d.gap=plus(d.firm,d.optional)
  const available=round(sum(stock,l=>l.qty)),near=stock.filter(l=>l.expiry&&l.expiry<=shift(day,6))
  const expires=near.map(l=>l.expiry).sort()[0]||''
  return {days,range,stock,available,expires,undated:round(sum(stock.filter(l=>!l.expiry),l=>l.qty)),near:round(sum(near,l=>l.qty)),risk:round(sum(days.slice(1,8),d=>d.expired)),
    special,transit:round(sum(inbound,x=>x.qty)),late:round(sum(inbound.filter(x=>x.date<day),x=>x.qty)),ready:f.stats.ready,
    forecast:round(sum(range.slice(1),d=>d.predicted)),subscriptions:round(sum(range,d=>d.subscription))}
}
function buyAdvice(p,plan,vendors,context,group=null){
  const {day,config}=context
  const gaps=group?[{day:group.day,gap:group.qty,firm:group.qty}]:plan.range.filter(d=>d.gap>0)
  const target=gaps[0]?.day||'',total=round(sum(gaps,d=>d.gap)),firm=round(sum(gaps,d=>d.firm))
  const candidates=vendors.map(v=>{
    const feasible=gaps.find(d=>d.day>=shift(day,v.lead))?.day||target
    const last=feasible?shift(feasible,-v.lead):day
    const place=last<day?day:last
    const eta=shift(place,v.lead)
    const duration=Math.min(config.policy.batch,v.life||1)
    const batch=gaps.filter(d=>d.day>=feasible&&d.day<=shift(feasible,duration-1))
    const through=batch.at(-1)?.day||day
    const qty=round(sum(batch,d=>d.gap))
    const urgent=round(sum(gaps.filter(d=>d.day<feasible),d=>d.gap))
    const blocked=v.blocked||(v.until&&place>v.until?'下单日前到期':qty&&qty<v.minimum?'低于起订量':feasible&&eta>feasible?'常规交期赶不上':'')
    return {...v,blocked,place,eta,through,qty,urgent}
  })
  const minCost=Math.min(...candidates.filter(v=>!v.blocked).map(v=>v.cost))
  for(const v of candidates){
    v.score=v.blocked?null:Math.round(45*minCost/v.cost+30*(v.quality??.75)+20*(v.timely??.75)+5*(1-Math.min(v.lead,10)/10))
  }
  candidates.sort((a,b)=>Number(!!a.blocked)-Number(!!b.blocked)||a.urgent-b.urgent||(b.score??-1)-(a.score??-1)||a.cost-b.cost||a.id-b.id)
  const best=candidates.find(v=>!v.blocked)
  const warning=!target?'暂无缺口':target<day?'已过交付日，请核查原单':!best?'需议价或协调加急':!group&&plan.late?'先核实逾期未到货':best.qty>99999?'请拆分采购':best.urgent?'分批补货':best.place===day?'今天下单':'按期下单'
  return {kind:p.id,name:p.name,unit:p.unit,group:group?.group||0,title:group?.title||'普通补货',target,total,firm,candidates,warning,
    available:plan.available,forecast:plan.forecast,subscriptions:plan.subscriptions,transit:plan.transit,late:plan.late,ready:plan.ready,
    canBuy:!!target&&target>=day&&!!best&&best.qty<=99999&&!!(group||!plan.late),
    days:group?gaps:plan.range.map(({day,paid,subscription,covered,predicted,service,firm,gap})=>({day,paid,subscription,covered,predicted,service,firm,gap}))}
}
function repeat(lines){
  const counts=new Map()
  for(const r of lines){
    const id=r.order?.customerId
    if(!id||r.order.status!=='done'||r.qty<=0)continue
    if(!counts.has(id))counts.set(id,new Set())
    counts.get(id).add(r.date)
  }
  const n=[...counts.values()].filter(days=>days.size>=2).length
  return {buyers:counts.size,repeat:ratio(n,counts.size)}
}
function marketInfo(config,p,day){
  const map=new Map(),since=shift(day,1-config.policy.marketDays)
  for(const m of config.markets)if(m.kind===p.id&&m.unit===p.unit&&m.date>=since&&m.date<=day){
    if(!map.has(m.source)||m.date>map.get(m.source).date)map.set(m.source,m)
  }
  const sources=[...map.values()]
  return {sources,market:median(sources.map(x=>x.price))}
}
function pricesFor(db,p,plan,vendors,context){
  const {lines,day,config,materials,stores}=context
  const rows=lines.filter(x=>x.product===p.id),s=summarize(rows),people=repeat(rows)
  const {market,sources}=marketInfo(config,p,day)
  const costStock=plan.available?sum(plan.stock,x=>x.qty*x.cost)/plan.available:0
  const replace=median(vendors.filter(x=>!x.blocked).map(x=>x.cost))
  const history=s.qty>0?s.purchase/s.qty:0
  const raw=Math.ceil(Math.max(costStock,history,replace||p.cost,p.cost))
  const extra=s.qty>0?Math.max(0,(s.delivery+s.other+s.writeOff)/s.qty):0
  const active=stores.filter(r=>r.enabled)
  const commission=s.net?Math.max(0,s.commission/s.net):avg(active,x=>x.currentPolicy.rate)/10000
  const pieces=sum(rows,r=>r.pieces||0)/1000
  const fee=p.service?(pieces?s.pickup/pieces:avg(active,x=>x.currentPolicy.piece)):0
  const days7=plan.days.slice(1,8),week=round(sum(days7,x=>x.predicted))
  const pressure=plan.risk>0||plan.available>Math.max(week*2,p.threshold)&&s.qty>0
  const tight=!!week&&sum(days7,d=>d.gap)>week/2&&p.tracked
  const recent=sum(rows.filter(r=>r.date>=shift(day,-13)),r=>r.qty)
  const prior=sum(rows.filter(r=>r.date>=shift(day,-27)&&r.date<shift(day,-13)),r=>r.qty)
  const trend=prior>0?round(recent/prior-1):null
  const busy=(db.campaigns||[]).some(g=>!g.result&&g.items.some(x=>x.kind===p.id))
  return [null,...p.packs].map((pack,i)=>{
    const spec=pack||p,size=pack?.size||1,label=pack?.label||p.unit,price=spec.price
    const recipe=spec.recipe||[]
    const packaging=Math.ceil(Math.max(sum(recipe,u=>u.per*(materials.get(u.material)?.price||0)),s.qty?s.packaging/s.qty*size:0))
    const fixed=Math.ceil((raw+extra)*size+packaging)+Math.ceil(fee)
    const floor=commission<1?Math.ceil(fixed/(1-commission)):null
    const goal=1-commission-config.policy.margin/100
    const target=goal>0?Math.ceil(fixed/goal):null
    const ref=market?Math.round(market*size):null
    const signal=pressure?-.04:tight ? .03:trend==null?0:clip(trend*.04,-.03,.03)
    const demand=signal+(people.buyers>=5&&people.repeat>.4 ? .01:0)
    const applied=config.applied.find(x=>x.kind===p.id&&x.unit===p.unit&&x.label===label&&x.size===size&&x.day===day&&x.price===price)
    const anchor=applied?.old??price
    const base=target?target*.45+anchor*(ref ? .25:.55)+(ref||0)*.30:anchor
    const candidate=Math.round(clip(base*(1+demand),anchor*.9,anchor*1.1))
    const blocked=!raw?'缺少进货成本':!target||target>1000000?'费用过高，请复核成本':!s.qty&&!market&&!plan.available?'缺少成交与行情样本':''
    const recommended=blocked?null:Math.min(1000000,Math.max(1,target,!s.qty&&!market?anchor:candidate))
    const promoPrice=floor?Math.max(floor,Math.floor(price*(plan.risk ? .90:.95))):null
    const limit=Math.min(99999,Math.floor(99999/size),capacity(plan.risk||Math.max(0,plan.available-week),size),
      ...recipe.map(u=>Math.floor((materials.get(u.material)?.available||0)/u.per)))
    const last=plan.risk?plan.expires:shift(day,2)
    const safeStores=active.filter(t=>{
      const terms=storePolicy(db,db.stores.find(x=>x.id===t.id),last)
      return promoPrice-Math.round(promoPrice*terms.rate/10000)-(p.service?terms.piece:0)>=fixed-Math.ceil(fee)
    }).map(t=>t.id)
    const promo=!blocked&&!busy&&pressure&&limit>0&&promoPrice>0&&promoPrice<price&&(!p.scale||pack)&&safeStores.length
      ?{price:promoPrice,cap:limit,last,stores:safeStores}:null
    const note=busy?'已在团购中，核查活动价':blocked||(!promo&&pressure?'先消化库存，复核费用与包装':plan.risk?'临期优先，限量自提':pressure?'库存偏高，小批试销':tight?'补货优先，暂缓促销':people.buyers>=5&&people.repeat>=.4?'复购稳定，优先定期订购':'维持常规销售')
    return {kind:p.id,index:i,name:p.name,unit:p.unit,label,size,price,anchor,market:ref,sources,raw,stockCost:Math.round(costStock),recentCost:Math.round(history),
      replace,extra:Math.ceil(extra*size),fee:Math.ceil(fee),packaging,fixed,commission:round(commission),floor,target,recommended,
      netAtPrice:Math.round(price*(1-commission))-fixed,netAtNew:recommended?Math.round(recommended*(1-commission))-fixed:null,
      profit:s.profit,qty:s.qty,week,trend,...people,available:plan.available,expires:plan.expires,near:plan.near,undated:plan.undated,risk:plan.risk,ready:plan.ready,promo,note}
  })
}
function siteAdvice(db,context){
  const {lines,stores,days,config}=context
  const areas=new Map(),customers=new Map()
  for(const c of db.customers){
    const area=areaKey(c.community)
    if(!area)continue
    customers.set(c.id,area)
    if(!areas.has(area))areas.set(area,{profiles:0,lines:[]})
    areas.get(area).profiles++
  }
  let missing=0
  for(const x of lines){
    if(!x.order||!x.included)continue
    const area=customers.get(x.order.customerId)
    if(!area){missing+=x.net;continue}
    areas.get(area).lines.push(x)
  }
  const result=[]
  for(const [area,r] of areas){
    const s=summarize(r.lines),people=repeat(r.lines)
    const entry=config.sites.find(x=>x.area===area)
    const existing=db.stores.find(t=>t.enabled&&(entry?.store?entry.store===t.id:areaKey(t.name+' '+t.address).includes(area)))
    const served=stores.map(t=>{
      const part=summarize(r.lines.filter(x=>x.store===t.id))
      return {id:t.id,name:t.name,orders:part.orders,profit:part.profit,delivery:part.delivery,grade:t.grade,storeProfit:t.now.profit,pickup:t.now.pickupRate}
    }).filter(t=>t.orders).sort((a,b)=>b.orders-a.orders)
    const share=(entry?.share??40)/100
    const monthly=Math.round(s.profit*30/days*share)
    const freight=Math.round(s.delivery*30/days*share)
    const added=entry?entry.fixed+entry.trip*entry.frequency:null
    const delta=entry?freight-added:null
    const trial=entry?monthly+delta:null
    const enough=s.orders>=config.policy.minOrders&&people.buyers>=config.policy.minBuyers
    const reason=existing?'已有覆盖':!enough?'继续观察':s.profit<=0?'先改善利润':!entry?'优先走访':trial<=0||delta<0?'重谈成本':'可试运营'
    const score=Math.round(25*Math.min(1,people.buyers/config.policy.minBuyers)+25*Math.min(1,s.orders/config.policy.minOrders)
      +15*(people.repeat||0)+25*clip((s.margin||0)/Math.max(.01,config.policy.margin/100),0,1)+10*clip(s.delivery/Math.max(1,s.net)*10,0,1))
    result.push({area,profiles:r.profiles,...people,orders:s.orders,net:s.net,profit:s.profit,delivery:s.delivery,per:s.perOrder,
      served,covered:existing?.name||'',reason,score,entry,freight,monthly,added,delta,trial})
  }
  const priority=['可试运营','优先走访','重谈成本','继续观察','先改善利润','已有覆盖']
  result.sort((a,b)=>priority.indexOf(a.reason)-priority.indexOf(b.reason)||b.score-a.score||b.profit-a.profit)
  return {sites:result,missing}
}
export function advise(db,plan,days=90,depth=7){
  ensure([30,90].includes(days)&&[7,30].includes(depth),'请选择历史和采购周期')
  const {day,rev,version}=plan,from=shift(day,1-days)
  const config=db.strategy||emptyStrategy()
  const lines=buildLedger(db).filter(x=>x.date>=from&&x.date<=day)
  const stores=storeReport(db,from,day).rows
  const orders=purchaseStats(db),attached=receiptMap(db),held=reservations(db)
  const linked=new Set((db.campaigns||[]).flatMap(g=>g.purchases))
  const groups=(db.campaigns||[]).filter(g=>g.result==='won'&&db.orders.some(o=>o.campaign===g.id&&o.status==='paid'))
    .map(g=>({g,needs:buyList(db,g)}))
  const enabled=new Set(db.suppliers.filter(s=>s.enabled).map(s=>s.id))
  const lots=balanceRows(db).filter(l=>!l.stopped&&l.date<=day&&(!l.expiry||l.expiry>=day)&&enabled.has(l.supplier)&&!linked.has(attached.get(l.id)?.id))
    .map(l=>({...l,qty:plus(l.qty,-(held.lots.get(l.id)||0))})).filter(l=>l.qty>0)
  const materials=new Map(supplyValues(db).map(m=>[m.id,{price:m.qty?m.value/m.qty:m.cost,available:Math.max(0,m.qty-(held.supplies.get(m.id)||0))}]))
  const context={config,day,from,days,depth,orders,linked,groups,lots,materials,stores,lines}
  const prices=[],buys=[]
  for(const p of db.products.filter(p=>p.enabled)){
    const f=plan.items.find(x=>x.id===p.id)
    const demand=schedule(db,p,f,context)
    const vendors=purchasesFor(db,p,orders,day,config)
    prices.push(...pricesFor(db,p,demand,vendors,context))
    buys.push(buyAdvice(p,demand,vendors,context))
    for(const g of demand.special)buys.push(buyAdvice(p,demand,vendors,context,g))
  }
  buys.sort((a,b)=>(a.target||'z').localeCompare(b.target||'z')||b.firm-a.firm)
  return {day,from,days,depth,rev,version,config,prices,buys,...siteAdvice(db,context)}
}
// 不接收客户端计算的建议和单价。提交时核对同一账本版本、日历版本和北京时间。
export function adopt(db,plan,a){
  ensure(a.day===plan.day&&a.rev===plan.rev&&a.version===plan.version&&a.day===dateStr(),'预测、日历或日期已更新，请刷新')
  const advice=advise(db,plan,a.days,a.depth)
  const p=db.products.find(x=>x.id===a.kind&&x.enabled)
  ensure(p,'商品不存在或已停用')
  if(a.action==='buy'){
    const row=advice.buys.find(x=>x.kind===p.id&&x.group===a.group)
    const v=row?.candidates.find(x=>x.id===a.supplier)
    ensure(row?.canBuy&&v&&!v.blocked&&v.qty>0,'采购建议已变化，请复核缺口或供货条件')
    ensure(a.cost===v.cost&&Number.isFinite(a.qty)&&a.qty>=Math.max(v.minimum,.001)&&a.qty<=v.qty&&(!countable(p.unit)||Number.isInteger(a.qty)),'报价或数量不符合本批建议')
    ensure(valid(a.eta)&&a.eta>=shift(plan.day,v.lead)&&a.eta<=v.eta&&(!v.life||shift(a.eta,v.life-1)>=v.through),'预计到货日期无法覆盖本批需求')
    const lines=[{kind:p.id,cost:v.cost,qty:a.qty,supplier:v.id}]
    return row.group?{op:'campaign',action:'buy',id:row.group,eta:a.eta,lines}:
      {op:'purchase',action:'create',eta:a.eta,lines,note:'智能采购 · '+plan.day+' · '+advice.depth+'天预测'}
  }
  const r=advice.prices.find(x=>x.kind===p.id&&x.index===a.index)
  ensure(r?.recommended&&r.price===a.old,'商品规格或售价已变，请刷新')
  if(a.action==='price'){
    ensure(a.price===r.recommended&&a.price!==r.price,'建议价已更新或没有变化')
    const next=structuredClone(p)
    if(a.index)next.packs[a.index-1].price=a.price
    else next.price=a.price
    return {op:'product',id:p.id,p:next,mark:{kind:p.id,day:plan.day,label:r.label,unit:p.unit,size:r.size,old:r.anchor,price:a.price}}
  }
  ensure(a.action==='promo'&&r.promo&&a.price===r.promo.price&&Number.isInteger(a.cap)&&a.cap>0&&a.cap<=r.promo.cap,'促销建议或限量已改变')
  const start=minute()
  ensure(typeof a.pickup==='string'&&a.pickup.slice(0,10)<=r.promo.last&&a.end>start,'请核对截单、提货和批次日期')
  const store=db.stores.find(x=>x.id===a.store&&x.enabled)
  ensure(store&&r.promo.stores.includes(a.store),'请核对参与门店和佣金政策')
  const policy=storePolicy(db,store,a.pickup.slice(0,10))
  ensure(a.price-Math.round(a.price*policy.rate/10000)-(p.service?policy.piece:0)>=r.fixed-r.fee,'提货日门店费用过高，请复核促销成本')
  const item={kind:p.id,label:r.label,size:a.index?r.size:0,price:r.promo.price,cap:a.cap}
  return {op:'campaign',action:'create',p:{title:(p.name+' · 限时自提').slice(0,40),start,end:a.end,pickup:a.pickup,
    min:1,limit:Math.min(3,a.cap),hold:15,stores:[a.store],items:[item]}}
}

