// 金额均为分。所有视角只汇总同一组订单商品分录。支出引用只作追溯，绝不再记一遍账。
import {grossValue} from './weight.js'
import {total,shift,valid} from './domain.js'
import {lineValue,lossExpenses,productSales} from './stock.js'
import {hasShipments,returnState,isSwap} from './returns.js'
import {saleQty} from './packs.js'
import {caseCosts} from './after.js'
import {partsOf,passed,dispatchRows,rowKey} from './batches.js'
import {shares,tripNo,methods} from './delivery.js'

export const dimensions={store:'门店',product:'商品',campaign:'团购',trip:'车次',route:'线路'}
export const fields={damage:'配送货损（成本内）',recovery:'已收赔偿及抵扣',gross:'销售原额',refund:'退款',net:'净销售额',purchase:'采购成本',packaging:'包装耗材',delivery:'配送费用',commission:'门店佣金',pickup:'提货费',writeOff:'独立报损',other:'其他支出',profit:'净利润',retained:'成本内损失',loss:'报损及损失合计',shared:'其中公摊费用',direct:'分摊前利润',sharedDelivery:'其中公摊配送',tripDelivery:'其中车次配送'}
const zeros=()=>Object.fromEntries(Object.keys(fields).map(k=>[k,0]))
const sum=(xs,fn)=>xs.reduce((v,x)=>v+fn(x),0)
const index=xs=>new Map((xs||[]).map(x=>[x.id,x]))
const push=(map,k,x)=>{if(!map.has(k))map.set(k,[]);map.get(k).push(x)}
const idSort=(a,b)=>(a.order?.id||0)-(b.order?.id||0)||a.product.localeCompare(b.product)
const verify=(ok,reason)=>{if(!ok)throw Error('利润核对失败，'+reason)}
export function previousRange(from,to){
  if(!valid(from)||!valid(to)||from>to)throw Error('请检查日期')
  const start=shift(from,-1-(Date.parse(to)-Date.parse(from))/86400000)
  return valid(start)?[start,shift(from,-1)]:null
}
// 最大余数分配。先按业务键排序，保证切换视角、筛选、导出以及重载不会改变尾差。
export function distribute(amount,weights){
  verify(Number.isSafeInteger(amount)&&amount>=0&&weights.length&&weights.every(n=>Number.isSafeInteger(n)&&n>=0),'分摊金额或权重错误')
  let base=weights.reduce((n,v)=>n+BigInt(v),0n)
  if(!base){base=BigInt(weights.length);weights=weights.map(()=>1)}
  let rest=amount
  const rank=[],values=weights.map((v,i)=>{
    const n=BigInt(amount)*BigInt(v),a=Number(n/base)
    rank.push({i,r:n%base})
    rest-=a
    return a
  })
  rank.sort((a,b)=>a.r===b.r?a.i-b.i:a.r>b.r?-1:1)
  for(let i=0;i<rest;i++)values[rank[i].i]++
  return values
}
export const routeKey=t=>JSON.stringify([t.depot||'出发点',t.stops,!!t.back])
function baseLine(date,order,trip,product,campaign=order?.campaign){
  return {...zeros(),date,order,product,trip:trip?.id||0,route:trip?routeKey(trip):'',campaign:campaign||0,
    store:order?.store||0,qty:0,pending:['paid','packed'].includes(order?.status),included:false,entries:[]}
}
function allocate(rows,amount,write,weight=x=>x.weight){
  if(!amount)return
  const parts=distribute(amount,rows.map(weight))
  rows.forEach((x,i)=>{if(parts[i])write(x,parts[i])})
}
// 换入行已按实际成交价入账。先冲抵旧行转作新货价款的额度，只有付回顾客的部分是退款。
function orderParts(o,trip,includeOpen){
  const t=total(o)
  const byKind=new Map()
  for(const l of o.lines)if(!byKind.has(l.kind))byKind.set(l.kind,baseLine(o.date,o,trip,l.kind))
  const rows=[...byKind.values()].sort(idSort)
  for(const p of productSales([o])){
    const x=byKind.get(p.kind)
    x.net=p.net;x.qty=p.qty;x.purchase=p.cost-p.packaging;x.packaging=p.packaging
  }
  const state=o.returns||hasShipments(o)?returnState(o).rows:null
  for(const [i,l] of o.lines.entries()){
    const x=byKind.get(l.kind),r=state?.[i]
    x.gross+=grossValue(o,l)
    if(l.service!==false)x.pieces=(x.pieces||0)+Math.round((r?r.remaining:saleQty(l))*1000)
    if(r)for(const b of r.buckets)x.retained+=lineValue(b.cost,b.charged)-lineValue(b.cost,b.available)
  }
  for(const c of o.services||[])if(c.ship&&isSwap(c)){
    const sources=c.sources||[{index:c.index,credit:c.credit}]
    let cash=Math.max(0,-c.delta)
    for(const isReturn of [true,false]){
      const xs=sources.filter(s=>(s.method==='return')===isReturn&&s.credit>0)
      if(!xs.length)continue
      const back=Math.min(cash,sum(xs,s=>s.credit))
      cash-=back
      const amounts=distribute(back,xs.map(s=>s.credit))
      xs.forEach((s,i)=>{byKind.get(o.lines[s.index].kind).gross-=s.credit-amounts[i]})
    }
    verify(!cash,'换货差额与订单不一致')
  }
  const fee=t.active?Math.round(t.net*o.rate/10000):0
  allocate(rows,fee,(x,n)=>{x.commission=n},x=>x.net)
  allocate(rows,t.fee-fee,(x,n)=>{x.pickup=n},x=>x.pieces||0)
  for(const x of rows){
    x.refund=x.gross-x.net
    if(o.status==='refund')x.retained=x.purchase+x.packaging
    x.weight=x.gross
    x.included=includeOpen||!x.pending
    verify(x.refund>=0&&x.retained<=x.purchase+x.packaging,'订单商品金额异常 #'+o.id)
  }
  for(const k of ['gross','net','purchase','packaging'])verify(sum(rows,x=>x[k])===t[k],'订单 #'+o.id+' 的'+fields[k]+'不符')
  for(const x of rows)if(!x.included){Object.assign(x,zeros());x.qty=0}
  return rows
}
const expenseField=e=>e.category==='运输冷藏'?'delivery':e.category==='包装物料'?'packaging':
  e.automatic||e.category==='损耗补差'?'writeOff':'other'
function charge(x,e,amount,reason,shared){
  const key=expenseField(e)
  x[key]+=amount
  if(shared)x.shared+=amount
  if(shared&&key==='delivery')x.sharedDelivery+=amount
  if(!shared&&x.trip&&key==='delivery')x.tripDelivery+=amount
  x.entries.push({e,amount,reason,shared,key})
}
export function buildLedger(db,includeOpen=false,sink){
  const costs=[...db.expenses,...lossExpenses(db)],lossMap=new Map()
  if(sink)for(const c of db.losses||[])push(lossMap,c.order,c)
  const rows=[],byDay=new Map(),byGroup=new Map()
  const origins=new Map((db.customers||[]).map(c=>[c.id,c.origin||0]))
  const trips=new Map(),freight=new Map(),posted=new Set(),campaignFees=new Map()
  const expenses=index(db.expenses)
  const lots=index(db.lots),damaged=new Map(db.movements.filter(m=>m.type==='loss').map(m=>[m.id,lots.get(m.lot).kind]))
  for(const g of db.campaigns||[])for(const id of g.expenses)campaignFees.set(id,g.id)
  for(const t of db.trips||[])if(t.sent&&!t.cancelled){
    const linked=new Map(t.expenses.map(v=>[v.group+'/'+v.store,v.id]))
    for(const e of t.expenses)posted.add(e.id)
    for(const item of shares(t)){
      if(!passed(db,t,rowKey(item))){
        const list=trips.get(item.id)||[]
        verify(!list.length||item.batch&&list.every(v=>v.batch&&v.batch!==item.batch),'同一订单重复装车')
        list.push({t,batch:item.batch,parts:item.parts})
        trips.set(item.id,list)
      }
      if(item.cost)push(freight,item.id,{t,cost:item.cost,e:expenses.get(linked.get(item.group+'/'+item.store))})
    }
  }
  if(sink)sink.start(costs.filter(e=>!posted.has(e.id)).map(e=>({e,g:campaignFees.get(e.id),kind:damaged.get(e.id)})))
  for(const o of db.orders){
    if(!['done','refund','paid','packed'].includes(o.status))continue
    const legs=trips.get(o.id)||[],items=orderParts(o,legs[0]?.t,includeOpen)
    if(legs.length>1){
      const batches=partsOf(db,o),loaded=dispatchRows(o)
      for(const x of [...items]){
        const units=legs.map(l=>batches.find(p=>p.key===l.batch)?.cuts.reduce((n,q,i)=>n+(loaded[i]?.line.kind===x.product?q:0),0)||0)
        const weights=units.some(Boolean)?units:legs.map(l=>l.parts)
        const rows=legs.map(({t})=>({...x,trip:t.id,route:routeKey(t),entries:[]}))
        // 先把能追溯到具体承运批次的货损、补送成本和退款放回原车次，再分摊余额。
        const losses=(db.losses||[]).filter(c=>c.order===o.id&&o.lines[c.line]?.kind===x.product)
        const fixed=legs.map(({batch})=>{
          const z={refund:0,retained:0,purchase:0,packaging:0,removed:0,back:0}
          for(const c of losses.filter(v=>v.key===batch)){
            z.refund+=c.refund||0
            if(c.refund)z.removed+=Math.round(c.qty*1000)
            if(c.remedy==='back')z.back+=Math.round(c.qty*1000)
            if(['refund','resend'].includes(c.remedy))z.retained+=c.amount
            if(c.remedy==='resend'){
              const cost=caseCosts(o,o.services.find(s=>s.id===c.service))
              z.purchase+=cost.goods
              z.packaging+=cost.packing
            }
          }
          return z
        })
        const netWeights=weights.map((w,i)=>Math.max(0,w-fixed[i].removed))
        const costs=weights.map((w,i)=>Math.max(0,w-fixed[i].back))
        for(const k of ['gross','refund','purchase','packaging','commission','pickup','weight','retained','pieces','qty']){
          const factor=k==='qty'||k==='pieces'?1000:1
          const amount=Math.round((x[k]||0)*factor)
          const own=fixed.map(v=>v[k]||0),direct=sum(own,v=>v)
          const basis=['commission','pickup','pieces','qty','refund'].includes(k)?netWeights:k==='purchase'?costs:weights
          const rest=distribute(Math.max(0,amount-direct),basis.some(Boolean)?basis:weights)
          const values=direct>amount?distribute(amount,own):rest.map((n,i)=>n+own[i])
          rows.forEach((r,i)=>{r[k]=values[i]/factor})
        }
        for(const r of rows)r.net=r.gross-r.refund
        items.splice(items.indexOf(x),1,...rows.filter((r,i)=>weights[i]))
      }
    }
    for(const part of freight.get(o.id)||[]){
      const t=part.t
      verify(part.e&&part.e.date===o.date,'车次分摊凭证缺失或日期不符')
      const target=items.filter(x=>x.trip===t.id)
      if(!target.length){
        for(const kind of new Set(items.map(x=>x.product))){
          const x={...baseLine(o.date,o,t,kind),weight:0,included:items[0].included}
          target.push(x);items.push(x)
        }
      }
      allocate(target,part.cost,(x,n)=>charge(x,part.e,n,tripNo(t)+' · '+methods[t.method],false))
    }
    if(sink){
      applyLosses(items,lossMap.get(o.id)||[])
      items.sort(idSort)
    }
    for(const x of items){
      x.channel=origins.get(o.customerId)||0
      if(sink){sink.add(x);continue}
      rows.push(x);push(byDay,x.date,x)
      if(x.campaign)push(byGroup,x.campaign,x)
    }
  }
  if(sink)return sink.finish(costs)
  for(const xs of [...byDay.values(),...byGroup.values()])xs.sort(idSort)
  for(const e of costs){
    if(posted.has(e.id))continue
    const g=campaignFees.get(e.id),kind=damaged.get(e.id)
    // 旧版团购支出仅分给该团。独立商品报损仅分给当天同类商品。无销售日保留原费用。
    let pool=(g?byGroup.get(g):byDay.get(e.date))||[]
    // 推广费用仅归所属渠道，未指定渠道的支出留在未归因，不摊给无关客户。
    const promotion=!g&&e.category==='营销推广'
    if(promotion)pool=pool.filter(x=>x.channel===(e.channel||0))
    if(kind)pool=pool.filter(x=>x.product===kind)
    if(!pool.length){
      const x=baseLine(e.date,null,null,kind||'',g)
      x.channel=e.channel||0
      charge(x,e,e.amount,promotion?'渠道推广费':'无可分摊订单',!g)
      rows.push(x)
    }else{
      const weights=pool.map(x=>x.weight),parts=distribute(e.amount,weights)
      const reason=(g?'团内':promotion?'同日同渠道':kind?'同日同商品':'同日')+(weights.some(Boolean)?'按销售原额':'按商品行均摊')
      pool.forEach((x,i)=>{
        if(!parts[i])return
        // 兼容支出日早于或晚于交付日的旧团费用，不能挪动入账日。
        let target=x
        if(x.date!==e.date){
          target={...baseLine(e.date,null,null,x.product,g),store:x.store,trip:x.trip,route:x.route,channel:x.channel}
          rows.push(target)
        }
        charge(target,e,parts[i],reason,!g)
      })
    }
  }
  applyLosses(rows,db.losses||[])
  const assigned=new Map()
  for(const x of rows){
    finalize(x)
    for(const a of x.entries)assigned.set(a.e.id,(assigned.get(a.e.id)||0)+a.amount)
  }
  for(const e of costs)verify((assigned.get(e.id)||0)===e.amount,'支出 #'+e.id+' 未完整分摊')
  return rows
}
function applyLosses(rows,losses){
  for(const c of losses){
    if(!c.written&&!c.fee&&!c.payments.length)continue
    const matches=rows.filter(x=>x.order?.id===c.order&&x.product===x.order.lines[c.line]?.kind)
    const x=matches.find(x=>x.trip===c.trip)||matches[0]
    if(!x)continue
    if(c.written)x.damage+=c.amount
    x.recovery+=c.payments.reduce((n,p)=>n+p.amount,0)
    x.delivery+=c.fee||0
  }
}
export function finalize(x){
    x.loss=Math.max(x.retained,x.damage)+x.writeOff
    x.profit=x.net+x.recovery-x.purchase-x.packaging-x.commission-x.pickup-x.delivery-x.writeOff-x.other
    x.direct=x.profit+x.shared
    return x
}
export {charge,baseLine}
export function summarize(rows){
  const s={...zeros(),qty:0}
  const orders=new Set(),pending=new Set(),trips=new Set(),stores=new Set()
  for(const x of rows){
    for(const k in fields)s[k]+=x[k]
    s.qty+=Math.round(x.qty*1000)
    if(x.pending)pending.add(x.order.id)
    if(x.included)orders.add(x.order.id)
    if(x.trip)trips.add(x.trip)
    if(x.store)stores.add(x.store)
  }
  s.qty/=1000
  return {...s,orders:orders.size,pending:pending.size,trips:trips.size,stores:stores.size,
    margin:s.net?s.profit/s.net:null,perOrder:orders.size?Math.round(s.profit/orders.size):null,
    perTrip:trips.size?Math.round(s.profit/trips.size):null}
}
export function groupRows(rows,dim){
  const groups=new Map()
  for(const x of rows)push(groups,x[dim],x)
  return new Map(Array.from(groups,([id,lines])=>[id,{id,lines,...summarize(lines)}]))
}
export function compareRows(rows,dim,current,previous,filter){
  const partition=period=>{
    const lines=period?rows.filter(x=>x.date>=period[0]&&x.date<=period[1]&&(!filter||x[filter.dim]===filter.id)):[]
    return {...summarize(lines),groups:groupRows(lines,dim),lines}
  }
  const now=partition(current),before=partition(previous)
  const keys=new Set([...now.groups.keys(),...before.groups.keys()])
  const list=Array.from(keys,id=>{
    const a=now.groups.get(id),b=before.groups.get(id)
    return {id,a,b,delta:(a?.profit||0)-(b?.profit||0)}
  })
  return {now,before,list}
}
