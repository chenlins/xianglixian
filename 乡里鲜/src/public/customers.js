import {remainingLines} from './returns.js'
import {plus} from './stock.js'
import {total,dateStr} from './domain.js'

const daysBetween=(start,end)=>(Date.parse(end)-Date.parse(start))/86400000

// 客户指标始终取全账本，按交付日截至今天。未来的已付预订在详情中单列。
export function profiles(db,today=dateStr(),retain=true,consume){
  const rows=db.customers.map(c=>({...c,orders:[],count:0,net:0,booked:0,
    items:{},chickenTimes:0,chicken:0,duckTimes:0,duck:0,days:new Set(),
    due:Boolean(c.next&&c.next<=today&&!c.quiet)}))
  const byId=new Map(rows.map(x=>[x.id,x]))
  for(const o of db.orders){
    const r=byId.get(o.customerId)
    if(!r)throw Error('客户档案与订单不匹配')
    if(retain)r.orders.push(o)
    const t=total(o)
    consume?.(o,t)
    if(!t.active)continue
    if(o.date>today){r.booked++;continue}
    r.net+=t.net;r.count++
    r.days.add(o.date)
    const types=new Set()
    for(const l of remainingLines(o)){
      types.add(l.kind)
      const item=r.items[l.kind]??={name:l.name,unit:l.unit,qty:0,times:0}
      item.qty=plus(item.qty,l.qty)
    }
    for(const k of types){
      r.items[k].times++
      if(['chicken','duck'].includes(k)){r[k]=r.items[k].qty;r[k+'Times']++}
    }
  }
  for(const r of rows){
    r.orders.sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id)
    const dates=[...r.days].sort()
    r.days=dates.length
    r.first=dates[0]||''
    r.last=dates.at(-1)||''
    r.gap=r.last?daysBetween(r.last,today):null
    r.interval=r.days>1?+(daysBetween(r.first,r.last)/(r.days-1)).toFixed(1):null
    r.average=r.count?Math.round(r.net/r.count):0
    r.repeat=r.days>=2
    r.visits=[...r.visits].sort((a,b)=>b.date.localeCompare(a.date))
  }
  return rows
}
export function summary(rows){
  const s={items:{},people:rows.length,buyers:0,repeat:0,net:0,count:0,chicken:0,duck:0,due:0}
  for(const r of rows){
    for(const [k,x] of Object.entries(r.items)){
      const item=s.items[k]??={...x,qty:0,times:0}
      item.qty=plus(item.qty,x.qty);item.times+=x.times
    }
    if(r.count)s.buyers++
    if(r.repeat)s.repeat++
    if(r.due)s.due++
    for(const k of ['net','count','chicken','duck'])s[k]+=r[k]
  }
  s.rate=s.buyers?(s.repeat*100/s.buyers).toFixed(1)+'%':'—'
  return s
}
export function byCommunity(rows){
  const groups=new Map()
  for(const r of rows){
    if(!groups.has(r.community))groups.set(r.community,[])
    groups.get(r.community).push(r)
  }
  return Array.from(groups,([community,xs])=>({community,...summary(xs)})).sort((a,b)=>b.net-a.net||b.people-a.people)
}
export function findCustomers(rows,{keyword='',community=null,group='',sort='latest'}={}){
  const q=keyword.trim().toLowerCase()
  const choices={first:r=>r.days===1,repeat:r=>r.repeat,due:r=>r.due,
    inactive30:r=>r.gap>=30&&!r.booked,inactive60:r=>r.gap>=60&&!r.booked,
    new:r=>!r.count,quiet:r=>r.quiet,chicken:r=>!!r.chicken,duck:r=>!!r.duck}
  const sorters={latest:(a,b)=>b.last.localeCompare(a.last),
    gap:(a,b)=>(b.gap??-1)-(a.gap??-1),net:(a,b)=>b.net-a.net,count:(a,b)=>b.count-a.count,
    next:(a,b)=>(a.next||'9999').localeCompare(b.next||'9999')}
  return rows.filter(r=>(community===null||r.community===community)&&(!group||(group.startsWith('item:')?!!r.items[group.slice(5)]:choices[group](r)))&&
    (!q||[r.name,r.phone,r.community,r.note,'C'+r.id].join(' ').toLowerCase().includes(q)))
    .sort((a,b)=>sorters[sort](a,b)||b.id-a.id)
}
