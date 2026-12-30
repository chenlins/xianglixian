import {stats,total,dateStr,shift} from './public/domain.js'
import {remainingLines,outbound} from './public/returns.js'
import {balanceRows,lossExpenses} from './public/stock.js'
import {countable} from './public/packs.js'
import {serviceRows} from './public/after.js'
const count=(list,test)=>list.filter(test).length
const dayOf=iso=>dateStr(new Date(iso))
const round=n=>Math.round(n*1000)/1000
const mean=xs=>xs.reduce((n,x)=>n+x,0)/xs.length
const rmb=n=>'¥'+(n/100).toFixed(2)
const sum=(list,get)=>list.reduce((n,x)=>n+get(x),0)
const empty=()=>({value:null,samples:0,method:'不足',error:null})
// 用目标日前第二天及以前的数据拟合，避免把未结束的当天当成完整销量。
// 逐日向前回测。每个回测点只用该点当时可以看到的数据。
function forecast(values,whole=true){
  if(values.length<14||count(values,n=>n>0)<4||!values.slice(-7).some(n=>n>0))return empty()
  const fit=xs=>{
    const n=xs.length
    const features=i=>[mean(xs.slice(i-4,i-1)),mean(xs.slice(i-8,i-1)),xs[i-7]]
    const target=features(n+1),scale=Math.max(0.001,mean(xs))
    const candidates=[]
    for(let i=8;i<n;i++){
      const days=n+1-i,delta=days%7
      const distance=features(i).reduce((s,x,k)=>s+((x-target[k])/scale)**2,0)+
        (delta?1.4:0)+(days/28)**2
      candidates.push({value:xs[i],weight:1/(0.3+distance)})
    }
    const near=candidates.sort((a,b)=>b.weight-a.weight).slice(0,5)
    return [sum(near,x=>x.value*x.weight)/sum(near,x=>x.weight),target[1]]
  }
  const errors=[[],[]]
  for(let i=Math.max(12,values.length-10);i<values.length;i++){
    const guesses=fit(values.slice(0,i-1))
    guesses.forEach((g,k)=>errors[k].push(Math.abs(g-values[i])))
  }
  const idx=errors[0].length>=4&&mean(errors[1])<mean(errors[0])?1:0
  const value=fit(values)[idx]
  return {value:whole?Math.ceil(value-1e-9):Math.ceil(value*1000-1e-9)/1000,samples:values.length,
    method:idx?'近七日均值':'相似日模型',error:round(mean(errors[idx])),checks:errors[idx].length}
}
function aftercare(db,date,next){
  const reserve=new Map()
  const summary={customers:0,stores:0,resolved:0,waiting:0,held:0,pending:0,due:0,unscheduled:0,processed:0,damage:0,resend:0,exchange:0,mixed:0}
  for(const {c,o} of db.serviceHistory||serviceRows(db.orders)){
    if(c.date>date)continue
    if(!c.closed?c.state==='pending':c.closed>date){
      summary.pending++
      if(!c.due)summary.unscheduled++
      if(c.due&&c.due<=next){
        summary.due++
        const lines=c.targets?outbound(o,c):[c.target||{kind:o.lines[c.index].kind,qty:c.qty}]
        for(const l of lines)reserve.set(l.kind,round((reserve.get(l.kind)||0)+l.qty))
      }
    }
    if(c.state==='done'&&(c.closed||c.date)===date){
      summary.processed++
      if(['damage','resend','exchange','mixed'].includes(c.kind))summary[c.kind]++
    }
  }
  for(const r of db.requests||[]){
    const d=dayOf(r.created)
    if(d>date)continue
    if(d===date)summary[r.source==='customer'?'customers':'stores']++
    if(r.state==='done'&&dayOf(r.updated)===date)summary.resolved++
    if(['open','working','handled'].includes(r.events.findLast(e=>dayOf(e.created)<=date)?.state))
      summary[r.source==='customer'?'waiting':'held']++
  }
  return {reserve,summary}
}
function preparation(db,date,next,reserve){
  const lots=balanceRows({...db,movements:db.movements.filter(m=>m.date<=date)})
  const suppliers=new Set(db.suppliers.filter(x=>x.enabled).map(x=>x.id))
  const sales=new Map(),start=shift(date,-42)
  const quantities=new Map()
  for(const o of db.orders){
    if(o.date<start||o.date>next||['cancel','refund'].includes(o.status))continue
    if(o.date!==next&&o.status==='unpaid')continue
    for(const l of remainingLines(o)){
      const key=l.kind
      if(o.date===next){
        const q=quantities.get(key)||{paid:0,unpaid:0,covered:0}
        if(o.status==='unpaid')q.unpaid=round(q.unpaid+l.qty)
        else{
          q.paid=round(q.paid+l.qty)
          if(l.lot||o.status!=='paid')q.covered=round(q.covered+l.qty)
        }
        quantities.set(key,q)
      }else{
        const s=sales.get(key)||new Map()
        s.set(o.date,round((s.get(o.date)||0)+l.qty))
        sales.set(key,s)
      }
    }
  }
  const plan=[]
  for(const p of db.products){
    const {paid,unpaid,covered}=quantities.get(p.id)||{paid:0,unpaid:0,covered:0}
    const service=reserve.get(p.id)||0
    const supply=lots.filter(l=>l.kind===p.id&&l.qty>0&&l.date<=date)
    const usable=supply.filter(l=>!l.stopped&&suppliers.has(l.supplier)&&(!l.expiry||l.expiry>=next))
    const available=round(sum(usable,l=>l.qty))
    const expired=round(sum(supply.filter(l=>l.expiry&&l.expiry<next),l=>l.qty))
    const soon=round(sum(usable.filter(l=>l.expiry&&l.expiry<=shift(next,2)),l=>l.qty))
    if(!p.enabled&&!paid&&!service&&!unpaid&&!supply.length)continue
    const sold=sales.get(p.id)||new Map(),values=[]
    for(let i=-42;i<0;i++){
      const d=shift(date,i)
      if(values.length||sold.has(d))values.push(sold.get(d)||0)
    }
    const estimate=p.enabled?forecast(values,countable(p.unit)):empty()
    const extra=Math.max(0,round((estimate.value||0)-paid))
    const free=p.tracked?available:0
    const need=round(paid-covered+service)
    const firm=Math.max(0,round(need-free))
    const optional=Math.max(0,round(need+extra-free-firm))
    plan.push({id:p.id,name:p.name,unit:p.unit,tracked:p.tracked,enabled:p.enabled,
      sold:sold.get(date)||0,estimate,available,expired,soon,paid,unpaid,covered,service,
      low:p.tracked&&p.enabled&&available<=p.threshold,threshold:p.threshold,firm,optional})
  }
  const materialQty=new Map()
  for(const m of db.supplyMoves)if(m.date<=date)materialQty.set(m.material,(materialQty.get(m.material)||0)+m.qty)
  const materials=db.materials.map(m=>({name:m.name,unit:m.unit,threshold:m.threshold,qty:materialQty.get(m.id)||0})).filter(m=>m.qty<=m.threshold)
  plan.sort((a,b)=>Number(b.firm>0)-Number(a.firm>0)||Number(b.low)-Number(a.low)||Number(b.optional>0)-Number(a.optional>0))
  return {plan,materials}
}
function guidance(r){
  const {sales:s,plan,clients:c,care:a,tomorrow:t}=r,tips=[]
  const add=(title,text,page)=>tips.push({title,text,page})
  const names=(rows,k)=>rows.slice(0,3).map(p=>p.name+' '+p[k]+p.unit).join('、')+(rows.length>3?'等 '+rows.length+' 种':'')
  const firm=plan.filter(p=>p.firm>0),optional=plan.filter(p=>p.optional>0)
  const exp=plan.filter(p=>p.expired),soon=plan.filter(p=>p.soon)
  if(a.held)add('先处理交付异常',a.held+' 单暂缓交付。先向门店核对实数，处理后再安排核销。','requests')
  if(firm.length)add('确认明日货源',names(firm,'firm')+' 需要落实。先核对在途货和已向供应商预订的数量，再确定采购量。','dispatch')
  if(t.unpaid)add('核实未收款预订','明日有 '+t.unpaid+' 单尚未收款，涉及 '+rmb(t.pending)+'。确认付款后再复核备货量。','orders')
  if(a.due||a.unscheduled)add('核对售后发货',a.due+' 项明日前到期或已逾期，已纳入备货。另有 '+a.unscheduled+' 项未约定日期，请确认随哪次订单交付。','after')
  if(a.waiting)add('回复顾客申请','仍有 '+a.waiting+' 条售后申请未办结。核对处理数量，回复顾客进度。','requests')
  if(exp.length)add('隔离到期商品',names(exp,'expired')+' 到明天已过期，已从可用量排除。请核对批次并登记实际损耗。','inventory')
  if(soon.length)add('优先核对临期批次',names(soon,'soon')+' 将在明日起三天内到期，先清点再安排出库。','inventory')
  if(r.materials.length)add('补齐包装耗材',names(r.materials,'qty')+' 已达预警线，请按包装规格核对余量。','materials')
  const low=plan.filter(p=>p.low)
  if(low.length)add('检查低库存商品',names(low,'available')+' 为明日可用量，已在预警线或以下。先确认供应商可供数量和最晚订货时间。','inventory')
  if(s.returned>0)add('核对退款影响','当日交付订单累计退回 '+rmb(s.returned)+'。复查退款原因和回库情况，避免将已回库商品再次采购。','finance')
  if(s.profit<0){
    const largest=[['商品成本',s.purchase],['包装耗材',s.packaging],['门店费用',s.fee],['其他支出与损耗',s.extra]].sort((a,b)=>b[1]-a[1])[0]
    add('复核亏损原因','当日亏损 '+rmb(-s.profit)+'，最大支出为'+largest[0]+' '+rmb(largest[1])+'。核对进价、退款和费用归属。','finance')
  }
  if(optional.length)add('先询量，再加货',names(optional,'optional')+' 为预测余量。先在群内确认意向，易损商品按实际订单补齐。','inventory')
  if(c.buyers>=3&&!c.repeat)add('跟进首次购买体验','当天 '+c.newBuyers+' 位买家均为首次购买。提货后询问商品品质，按客户意愿记录下次回访。','care')
  if(c.due)add('安排客户回访','截至明天有 '+c.due+' 位客户到了回访时间，已排除不打扰客户。优先核对上次交付体验。','care')
  if(!s.count&&!t.paid&&!t.unpaid)add('先收集明日预订','当日暂无有效订单，明日也没有预订。先确认自提日期和意向，不按历史均值直接采购。','orders')
  if(!tips.length)add('复核明日安排',t.paid?'明日有 '+t.paid+' 单已收款，请按门店确认到货时间并核对分货单。':'明日暂无已收款订单，先收集预订，再确定采购安排。','dispatch')
  return tips
}
function analyze(db,date,latest){
  const next=shift(date,1),orders=db.forDay?db.forDay(date):db.orders.filter(o=>o.date===date)
  const costs=[...db.expenses,...lossExpenses(db)]
  const trend=Array.from({length:7},(_,i)=>{
    const d=shift(date,i-6)
    const {net,profit,count}=stats(db.forDay?db.forDay(d):db.orders.filter(o=>o.date===d),costs.filter(e=>e.date===d))
    return {date:d,net,profit,count}
  })
  const sales=stats(orders,costs.filter(e=>e.date===date))
  const active=o=>['paid','packed','done'].includes(o.status)
  const buyers=new Set(orders.filter(active).map(o=>o.customerId))
  const prior=db.priorBuyers?db.priorBuyers(buyers):new Set(db.orders.filter(o=>o.date<date&&active(o)).map(o=>o.customerId))
  const repeat=count([...buyers],id=>prior.has(id))
  const lastSale=sales.count?null:db.lastSale?db.lastSale():db.orders.reduce((d,o)=>o.date<date&&active(o)&&o.date>d?o.date:d,'')||null
  const clients={buyers:buyers.size,repeat,newBuyers:buyers.size-repeat,due:count(db.customers,c=>!c.quiet&&c.next&&c.next<=next)}
  const future=db.forDay?db.forDay(next):db.orders.filter(o=>o.date===next)
  const tomorrow={paid:count(future,active),unpaid:count(future,o=>o.status==='unpaid'),pending:sum(future.filter(o=>o.status==='unpaid'),o=>total(o).sum)}
  const {summary:care,reserve}=aftercare(db,date,next)
  const {plan,materials}=preparation(db,date,next,reserve)
  const report={date,next,lastSale,sales,trend,clients,care,plan,materials,tomorrow,
    orders:{all:orders.length??orders.reduce(n=>n+1,0),...Object.fromEntries(['unpaid','paid','packed','done','refund','cancel'].map(k=>[k,count(orders,o=>o.status===k)]))}}
  if(latest?.day===date){
    const models=new Map(latest.items.map(item=>[item.id,item]))
    for(const p of plan){
      const model=models.get(p.id)
      if(!model)continue
      const d=model.days[0]
      p.estimate={value:model.stats.ready?d.predicted:null,method:'多因素预测',samples:model.stats.samples,
        checks:model.validation.n,error:model.validation.mae}
      p.firm=d.firm;p.optional=d.optional;p.transit=model.transit;p.transitUsed=d.transitUsed||0;p.available=model.available
    }
    report.multiFactor=true
    plan.sort((a,b)=>Number(b.firm>0)-Number(a.firm>0)||Number(b.low)-Number(a.low)||Number(b.optional>0)-Number(a.optional>0))
  }
  const baseline=trend.slice(0,-1)
  const reference=mean(baseline.map(t=>t.net))
  const prev=trend.at(-2)
  const delta=sales.profit-prev.profit
  const change=sales.net-prev.net
  const costDelta=change-delta
  const summary=[]
  if(!sales.count)summary.push(sales.gross?'当日收款订单已全退。':'当日没有有效交付订单。')
  else{
    summary.push('有效订单 '+sales.count+' 单，客单价 '+rmb(Math.round(sales.net/sales.count))+'。')
    if(reference>0)summary.push('销售额比前六天日均'+(sales.net>=reference?'高 ':'低 ')+Math.abs(sales.net/reference*100-100).toFixed(1)+'%。')
  }
  if(delta)summary.push('利润较前日'+(delta>0?'增加 ':'减少 ')+rmb(Math.abs(delta))+'，'+
    (Math.abs(change)>=Math.abs(costDelta)?'实收'+(change>=0?'增加 ':'减少 ')+rmb(Math.abs(change)):'总成本'+(costDelta>=0?'增加 ':'减少 ')+rmb(Math.abs(costDelta)))+'。')
  if(!sales.count&&!sales.net&&reference>0)summary.push('前六天日均销售额 '+rmb(Math.round(reference))+'，请核对是否为休息日或尚未录单。')
  report.summary=summary.join('')
  report.tips=guidance(report)
  return report
}
export {analyze,forecast}

