import {buildLedger,summarize} from './profit.js'
import {dateStr,total} from './domain.js'

// 访客按首访日组成一组，允许跨日下单。订单金额另按交付日归集，两者不可相加。
export function channelStats(db,hits,from,to,includeOpen=false){
  const within=date=>!!date&&date>=from&&date<=to
  const rows=[...(db.channels||[]),{id:0,name:'未归因',kind:'其他',note:'直接访问、历史客户及未指定渠道的支出'}].map(x=>({
    ...x,visitors:0,converted:0,newPeople:0,firstPaid:0,repeat:0,buyers:0,spend:0,
    people:[],expenses:[],lines:[]
  }))
  const byId=new Map(rows.map(x=>[x.id,x]))
  const paidByClient=new Map(),created=new Map(),ordered=new Set()
  for(const o of db.orders){
    const id=o.customerId,day=o.web?dateStr(new Date(o.web.created)):o.date
    if(!created.has(id)||created.get(id)>day)created.set(id,day)
    if(o.web?.promo&&!['cancel','refund'].includes(o.status))ordered.add(o.web.owner+':'+o.web.promo)
    if(!total(o).active)continue
    const dates=paidByClient.get(id)||new Set()
    dates.add(o.date)
    paidByClient.set(id,dates)
  }
  for(const hit of hits){
    const r=byId.get(hit.channel)
    if(!r||!within(hit.day))continue
    r.visitors++
    if(ordered.has(hit.owner+':'+hit.channel))r.converted++
  }
  for(const c of db.customers){
    const r=byId.get(c.origin||0),joined=c.joined||created.get(c.id)
    const dates=[...(paidByClient.get(c.id)||[])].sort()
    const first=dates[0],repeat=dates[1],period=dates.filter(within)
    if(within(joined))r.newPeople++
    if(within(first))r.firstPaid++
    if(period.length){
      r.buyers++
      if(repeat&&repeat<=to)r.repeat++
    }
    if(within(joined)||period.length)r.people.push({id:c.id,name:c.name,joined,first,repeat:!!repeat&&repeat<=to})
  }
  const groups=new Set((db.campaigns||[]).flatMap(x=>x.expenses))
  for(const e of db.expenses)if(e.category==='营销推广'&&within(e.date)&&!groups.has(e.id)){
    const r=byId.get(e.channel||0)
    r.spend+=e.amount;r.expenses.push(e)
  }
  for(const line of buildLedger(db,includeOpen))if(within(line.date))byId.get(line.channel||0).lines.push(line)
  for(const r of rows){
    Object.assign(r,summarize(r.lines))
    r.orderRows=[...new Set(r.lines.map(x=>x.order).filter(Boolean))]
    r.savings=r.orderRows.filter(o=>o.deal&&(o.status==='done'||includeOpen&&o.status!=='refund')).reduce((s,o)=>s+o.deal.packageCut+o.deal.couponCut,0)
    r.conversion=r.visitors?r.converted/r.visitors:null
    r.cac=r.firstPaid?Math.round(r.spend/r.firstPaid):null
    r.repeatRate=r.buyers?r.repeat/r.buyers:null
    r.roi=r.spend?r.profit/r.spend:null
  }
  return rows
}
