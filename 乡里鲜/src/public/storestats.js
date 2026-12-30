import {dateStr,shift,valid,total} from './domain.js'
import {buildLedger,previousRange,groupRows,summarize} from './profit.js'
import {storeLedger} from './storefees.js'
import {weightBack} from './weight.js'
import {progress} from './pickup.js'
import {termLabel} from './purchases.js'
import {effective,standard,contractState,policy,grades} from './partnership.js'

export const percent=n=>n==null?'—':(n*100).toFixed(1)+'%'
const ratio=(v,n)=>n?v/n:null
const amt=n=>'¥'+(n/100).toFixed(2)
export const targetsText=t=>'提货率 ≥ '+t.pickup+'% · 售后率 ≤ '+t.after+'% · 复购率 ≥ '+t.repeat+'%'
export const policyText=p=>'佣金 '+p.rate/100+'% · 提货费 '+amt(p.piece)+'/单位 · '+termLabel(p.term)
const inRange=(d,range)=>range&&d>=range[0]&&d<=range[1]
const settled=o=>o.status==='done'||o.status==='refund'
function facts(db,end,day,clock,compact=false){
  const groups=new Set((db.campaigns||[]).filter(g=>g.result==='won').map(g=>g.id))
  const runs=new Map((db.pickup?.runs||[]).map(r=>[r.order,r]))
  const first=new Map(),visits=new Map(),events=[]
  function* stream(collect){
  for(const o of db.orders){
    if(o.date>end||o.campaign&&!groups.has(o.campaign)||!['paid','packed','refund','done'].includes(o.status))continue
    const done=o.status==='done',picked=done||o.status==='refund'&&!!o.earning?.length
    const r=runs.get(o.id),state=r&&(o.status==='refund'||r.arrival===o.arrived)?progress(r):null
    const due=state?state.due<clock:o.date<day
    // 仅到店且到期才计未提。已核销后退款保留提货事实，退仓或报损计未提。
    const eligible=picked||!!state?.closed||o.status==='packed'&&!!o.arrived&&due
    const after=o.status==='refund'||o.returned>weightBack(o)||!!o.returns?.length||!!o.services?.length
    if(!collect||!compact)yield {o,done,picked,eligible,after}
    if(!collect)continue
    if(done&&o.customerId&&o.date<=day){
      if(db.historyFor){
        const key=o.store+'/'+o.customerId
        if(!visits.has(key)){
          const item=db.historyFor(o);first.set(o.customerId,item.first);visits.set(key,item.days)
        }
        continue
      }
      const prev=first.get(o.customerId)
      if(!prev||o.date<prev.date||o.date===prev.date&&o.id<prev.id)first.set(o.customerId,o)
      const key=o.store+'/'+o.customerId
      if(!visits.has(key))visits.set(key,new Set())
      const set=visits.get(key)
      set.add(o.date)
      if(set.size>2)set.delete([...set].sort()[2])
    }
  }
  }
  for(const event of stream(true))events.push(event)
  return {events:compact?{[Symbol.iterator]:()=>stream(false)}:events,first,visits,compact}
}
function period(stores,range,lines,data,day){
  const groups=lines instanceof Map?lines:groupRows(lines.filter(l=>inRange(l.date,range)),'store')
  const rows=new Map(stores.map(s=>{
    const {lines:ignored,...amounts}=groups.get(s.id)||summarize([])
    return [s.id,{...amounts,orders:0,done:0,newPeople:0,repeat:0,eligible:0,picked:0,after:0,closed:0,people:new Set(),details:[]}]
  }))
  for(const {o,done,picked,eligible,after} of data.events){
    if(!inRange(o.date,range)||!rows.has(o.store))continue
    const row=rows.get(o.store)
    row.orders++
    if(settled(o))row.closed++
    if(eligible)row.eligible++
    if(picked)row.picked++
    if(after)row.after++
    if(done){
      row.done++
      if(o.customerId&&o.date<=day){
        row.people.add(o.customerId)
        if(data.first.get(o.customerId)?.id===o.id)row.newPeople++
      }
    }
    if(!data.compact||row.details.length<24)row.details.push({o,after,eligible,picked})
  }
  for(const [id,row] of rows){
    for(const customer of row.people){
      let count=0
      for(const d of data.visits.get(id+'/'+customer))if(d<=range[1])count++
      if(count>1)row.repeat++
    }
    row.buyers=row.people.size;delete row.people
    row.repeatRate=ratio(row.repeat,row.buyers)
    row.pickupRate=ratio(row.picked,row.eligible)
    row.afterRate=ratio(row.after,row.orders)
    row.avg=row.done?Math.round(row.net/row.done):null
    row.deliveryRate=ratio(row.delivery,row.net)
    row.feeRate=ratio(row.commission+row.pickup,row.net)
  }
  return {rows,unassigned:groups.get(0)?.profit||0}
}
export function assess(now,before,t,enabled=true){
  if(!enabled)return {grade:grades[4],reasons:['保留历史记录，核对未结费用与未完成订单。']}
  const reasons=[]
  if(now.profit<=0)reasons.push('净利润未转正，核对每单毛利、配送频次和佣金。')
  else if(now.margin<t.margin/100)reasons.push('净利率 '+percent(now.margin)+' 低于 '+t.margin+'%，复核线路分摊和商品成本。')
  if(now.pickupRate!=null&&now.pickupRate<t.pickup/100)reasons.push('提货率 '+percent(now.pickupRate)+' 低于 '+t.pickup+'%，检查到货通知和提货时段。')
  if(now.afterRate>t.after/100)reasons.push('售后率 '+percent(now.afterRate)+' 超过 '+t.after+'%，按批次核对破损、品质和交接。')
  if(now.repeatRate!=null&&now.repeatRate<t.repeat/100)reasons.push('复购率 '+percent(now.repeatRate)+' 低于 '+t.repeat+'%，回访老客并测试常购组合。')
  if(now.closed<t.sample||now.closed<now.orders/2){
    return {grade:grades[0],reasons:[now.closed<t.sample?'已完结 '+now.closed+' 单，至少需要 '+t.sample+' 单再判断。':'过半订单尚未完结，待核销后再评估。']}
  }
  if(now.profit<0&&before?.profit<0&&before.closed>=t.sample&&before.closed>=before.orders/2)
    return {grade:grades[3],reasons:['连续两个等长周期亏损。先复核运费、报损和一次性支出，再决定是否续约。',...reasons.slice(1)]}
  if(!now.buyers||!now.eligible)reasons.push('核对退款和履约情况，暂缺有效顾客或提货样本。')
  return reasons.length?{grade:grades[2],reasons}:{grade:grades[1],reasons:['净利润为正，净利率和服务指标达标。可优先续约，复核高峰期承接能力。']}
}
export function storeReport(db,from,to,only=0,at=new Date(),summary){
  if(!valid(from)||!valid(to)||from>to)throw Error('请核对经营日期')
  const day=dateStr(at),clock=new Date(+at+28800000).toISOString().slice(0,16)
  const prev=previousRange(from,to),stores=db.stores.filter(s=>!only||s.id===only)
  // 必须先对全账本统一分摊，之后才筛门店、周期及权限。
  const lines=summary?null:buildLedger(db),data=facts(db,to,day,clock,!!summary)
  const select=k=>summary?new Map(summary.rows.map(r=>[r.key,{id:r.key,...r[k]}])):lines
  const current=period(stores,[from,to],select('now'),data,day),prior=period(stores,prev,select('before'),data,day)
  const accounts=new Map((db.feeAccounts||storeLedger(db,total,only,day,!!summary)).map(a=>[a.id,a]))
  const rows=stores.map(s=>{
    const now=current.rows.get(s.id),before=prev?prior.rows.get(s.id):null
    const targets=effective(db,s.id,to>day?day:to)?.targets||standard
    const currentPolicy=policy(db,s,day)
    const contracts=(db.partners?.contracts||[]).filter(x=>x.store===s.id).sort((a,b)=>a.start.localeCompare(b.start)||a.id-b.id)
    const active=effective(db,s.id,day),future=contracts.find(c=>!c.closed&&c.start>day)
    const last=active||future||contracts.filter(c=>!c.closed).at(-1)||contracts.at(-1)
    const reviews=(db.partners?.reviews||[]).filter(x=>x.store===s.id)
    const tasks=reviews.filter(r=>r.next&&!r.completed).sort((a,b)=>a.next.localeCompare(b.next))
    const state=last?contractState(last,day):'未登记'
    return {id:s.id,name:s.name,enabled:s.enabled,now,before,targets,currentPolicy,contracts,active,future,last,state,reviews,tasks,
      account:accounts.get(s.id),...assess(now,before,targets,s.enabled)}
  })
  return {rows,prev,day,unassigned:current.unassigned}
}
// 只投影门店可见的文本，禁止扩展传递内部利润、考核意见、其他门店或订单对象。
export function performance(db,store,days=30){
  if(![7,30,90].includes(days))throw Error('请选择 7、30 或 90 天')
  const to=dateStr(),from=shift(to,1-days)
  const {rows:[r],prev}=storeReport(db,from,to,store)
  if(!r)throw Error('门店不可用')
  const item=(label,k,format=String)=>({label,value:format(r.now[k]),prior:format(r.before[k])})
  const metrics=[item('收款订单','orders'),item('净销售额','net',amt),item('新增客户','newPeople'),item('复购率','repeatRate',percent),item('提货率','pickupRate',percent),item('售后率','afterRate',percent),item('佣金','commission',amt),item('提货费','pickup',amt)]
  const info=c=>({ref:c.ref,start:c.start,end:c.end,state:contractState(c),terms:c.terms,policy:policyText(c),targets:targetsText(c.targets)})
  return {days,from,to,previous:prev.join(' 至 '),metrics,policy:policyText(r.currentPolicy),targets:targetsText(r.targets),due:amt(r.account.netDue),
    agreement:r.active?info(r.active):null,next:r.future?info(r.future):null,state:r.state,
    notices:r.reviews.filter(x=>x.message).slice(0,5).map(x=>({id:x.id,date:x.created,message:x.message}))}
}
