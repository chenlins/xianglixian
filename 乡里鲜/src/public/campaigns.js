// 团购按北京时间（分钟）运行。数量是销售份数，库存及采购按基本单位。
import {holdsStock} from './bins.js'
import {pendingPickup} from './pickup.js'
import {saleQty,stockQty} from './packs.js'
import {product,balanceRows,plus} from './stock.js'
import {usageRows,supplyValues} from './materials.js'
import {originalLines,remainingLines} from './returns.js'
import {purchaseStats,purchaseChange,allocateDirect} from './purchases.js'

import {reservedQty} from './weight.js'
const check=(x,m)=>{if(!x)throw Error(m)}
const by=(xs,id)=>xs?.find(x=>x.id===id)
const sum=(xs,f)=>xs.reduce((v,x)=>v+f(x),0)
const valid=(n,max=99999)=>Number.isSafeInteger(n)&&n>0&&n<=max
const name=(v,n=40)=>{check(typeof v==='string'&&v.trim()&&v.trim().length<=n,'请核对团购名称或备注长度');return v.trim()}
export const minute=(ms=Date.now())=>new Date(ms+28800000).toISOString().slice(0,16)
const time=t=>typeof t==='string'&&/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(t)&&Number.isFinite(Date.parse(t+'Z'))&&new Date(t+'Z').toISOString().slice(0,16)===t
export const webDeadline=created=>minute(Date.parse(created)+15*60*1000)
export const campaign=(db,id)=>by(db.campaigns,id)
export const phase=(g,at=minute())=>g.result||(at<g.start?'soon':at<g.end?'open':'closing')
export const phases={soon:'待开团',open:'拼团中',closing:'正在截单',won:'已成团',failed:'未成团',void:'已取消'}
export const members=(db,g)=>db.orders.filter(o=>o.campaign===g.id)
export const parts=o=>sum(originalLines(o),reservedQty)
export const sku=(l,x)=>x.kind===l.kind&&x.size===(l.pack?.size||0)&&x.label===(l.pack?.label||l.unit)
export const winning=(db,o)=>!o.campaign||campaign(db,o.campaign)?.result==='won'
export const pendingRefund=(db,o)=>pendingPickup(db,o)||(o.campaign&&campaign(db,o.campaign)?.refunds?.find(r=>r.id===o.id&&!r.at))
export const groupStatus=(db,o)=>{
  if(o.status==='refund'&&pendingRefund(db,o))return '待退款'
  const g=campaign(db,o.campaign)
  if(!g)return ''
  if(o.status==='cancel')return '已取消'
  if(o.status==='refund')return '已退款'
  return !g.result&&o.status==='paid'?'待成团':g.result==='won'&&o.status==='packed'&&!o.arrived?'配送中':''
}
export function progress(db,g){
  const orders=members(db,g),live=orders.filter(o=>!['cancel','refund'].includes(o.status))
  const paid=g.joined?orders.filter(o=>g.joined.includes(o.id)):live.filter(o=>o.status!=='unpaid')
  return {paid:sum(paid,parts),held:sum(live.filter(o=>o.status==='unpaid'),parts),live,orders}
}
export function counts(g,orders){
  return g.items.map(x=>sum(orders,o=>sum(originalLines(o).filter(l=>sku(l,x)),reservedQty)))
}
export function reservations(db){
  const lots=new Map(),supplies=new Map()
  for(const o of db.orders)if(holdsStock(o)){
    for(const l of o.lines)if(l.lot)lots.set(l.lot,plus(lots.get(l.lot)||0,l.qty))
    for(const r of usageRows(o))supplies.set(r.material,(supplies.get(r.material)||0)+r.qty)
  }
  return {lots,supplies}
}
export function auditReservations(db){
  const {lots,supplies}=reservations(db)
  if(lots.size)for(const l of balanceRows(db))check(l.qty>=(lots.get(l.id)||0),'库存不足，部分商品已被订单预占')
  if(supplies.size)for(const m of supplyValues(db))check(m.qty>=(supplies.get(m.id)||0),m.name+' 库存不足，部分包装已被订单预占')
}
function definition(db,p,restore=false){
  const {start,end,pickup,min,limit,stores,items}=p
  check([start,end,pickup].every(time)&&start<end&&end<pickup,'请按开团、截单、提货顺序填写北京时间')
  check(restore||end>minute(),'截单时间应晚于现在')
  check(Array.isArray(stores)&&stores.length&&new Set(stores).size===stores.length&&stores.every(id=>restore?by(db.stores,id):by(db.stores,id)?.enabled),'请选择参与门店')
  check(valid(min)&&valid(limit)&&valid(p.hold,1440),'成团数量、每人限购及预占分钟数应为正整数，预占最长 1440 分钟')
  check(Array.isArray(items)&&items.length&&items.length<=20,'请选 1 至 20 种团购规格')
  const list=[]
  for(const {kind,size,label,price,cap,preorder} of items){
    const pr=product(db,kind)
    check(pr&&(restore||pr.enabled)&&(size===0?label===pr.unit:pr.packs.some(s=>s.size===size&&s.label===label)||restore&&typeof label==='string'&&label.length<=10&&size>0&&size<=99999),'请核对团购商品规格')
    check(!list.some(x=>x.kind===kind&&x.label===label&&x.size===size),'同一规格只能选一次')
    check(valid(price,1e6)&&valid(cap)&&stockQty(size||1,cap)<=99999,'请核对团价和限量，每规格折合不超过 99999 基本单位')
    list.push({kind,size,label,price,cap,...(preorder===true?{preorder:true}:{})})
  }
  check(min<=sum(list,x=>x.cap),'最低成团数不能高于总限量')
  return {title:name(p.title),start,end,pickup,min,limit,stores:[...stores],items:list,hold:p.hold}
}
export function checkJoin(db,g,a,phone,owner){
  check(g&&phase(g)==='open','当前未开团或已截单')
  check(g.stores.includes(a.store)&&g.pickup.slice(0,10)===a.date,'请核对本团提货门店和日期')
  const {live}=progress(db,g),used=counts(g,live)
  let n=sum(live.filter(o=>o.phone===phone||o.web.owner===owner),parts)
  check(Array.isArray(a.items)&&a.items.length>0&&a.items.length<=g.items.length,'请选择团购商品')
  for(const x of a.items){
    const i=g.items.findIndex(s=>x.kind===s.kind&&x.label===s.label&&x.size===s.size)
    check(i>=0&&g.items[i].price===x.price&&valid(x.count),'请核对团购规格、价格和整份数量')
    used[i]+=x.count;n+=x.count
    check(used[i]<=g.items[i].cap,'超出团购剩余限量，请刷新')
  }
  check(n<=g.limit,'每人本团合计限购 '+g.limit+' 份')
}
export function guardGroup(db,a){
  if(a.op==='move'||a.k==='orders'){
    const edits=new Set(a.op==='move'?a.ids:[a.id])
    for(const o of db.orders)if(!o.campaign&&o.holdUntil&&edits.has(o.id)){
      check(a.op==='move','线上预订请保留原单，需修改时请先取消')
      if(holdsStock(o))check(a.to==='cancel'||minute()<o.holdUntil,'预占已过期，请重新下单')
    }
  }
  if(!db.campaigns?.length)return
  if(a.op==='product'||a.k==='stores'&&(a.op==='delete'||a.p?.enabled===false)){
    for(const g of db.campaigns){
      const busy=!g.result||members(db,g).some(o=>['paid','packed'].includes(o.status))
      if(a.op==='product'&&g.items.some(x=>x.kind===a.id)){
        check(a.p.unit===product(db,a.id).unit,'团购商品不能更改基本单位')
        if(busy){
          check(a.p.tracked===product(db,a.id).tracked&&a.p.enabled!==false,'团购进行中，请先完成交付')
          for(const x of g.items)if(x.kind===a.id&&x.size)check((a.p.packs||product(db,a.id).packs).some(s=>s.size===x.size&&s.label===x.label),'请保留团购中的规格')
        }
      }else if(a.k==='stores'&&g.stores.includes(a.id))check(!busy&&a.op!=='delete','请保留团购关联的门店')
    }
  }
  if(a.k==='expenses'&&a.id&&db.campaigns.some(g=>g.expenses.includes(a.id)))check(a.op!=='delete'&&a.p.category==='运输冷藏','请在团购中修改配送记录')
  const ops=['move','service','refund','returnItems']
  if(!ops.includes(a.op)&&a.k!=='orders')return
  for(const id of a.op==='move'?a.ids:[a.id]){
    const o=by(db.orders,id)
    if(!o?.campaign)continue
    const g=campaign(db,o.campaign)
    check(ops.includes(a.op),'团购单锁定价格和份数，请保留原始记录')
    if(a.op==='move'){
      if(o.status==='unpaid')check(a.to==='cancel'||phase(g)==='open'&&minute()<o.holdUntil,'团购已截单或预占已到期')
      else{
        check(g.result==='won','请等待截单成团')
        if(a.to==='packed')check(o.lines.every(l=>l.lot),'请先通过采购管理验收入库并匹配本团商品')
        if(a.to==='done')check(o.arrived&&minute()>=g.pickup,'请先确认到店，并在提货时间到达后核销')
      }
    }else if(!g.result||o.status==='paid'&&o.lines.some(l=>!l.lot)){
      check(a.op==='refund'&&a.amount===sum(o.lines,l=>l.price*saleQty(l))&&!a.lost&&!a.materialsLost,'成团前或采购配货前只支持整单退款并回库')
    }
  }
}
// 到时任务与人工提前截单共用同一结算入口。保留截单成员，售后只调整履约清单。
export function due(db,at=minute()){
  return !!db.campaigns?.some(g=>!g.result&&g.end<=at)||db.orders.some(o=>holdsStock(o)&&o.holdUntil<=at)
}
export function groupChange(db,a,apply,total,at=minute()){
  db.campaigns??=[]
  const close=(g,voided=false)=>{
    const orders=members(db,g)
    const unpaid=orders.filter(o=>o.status==='unpaid').map(o=>o.id)
    if(unpaid.length)apply(db,{op:'move',ids:unpaid,to:'cancel'})
    const paid=orders.filter(o=>o.status==='paid')
    g.joined=paid.map(o=>o.id)
    g.result=voided?'void':sum(paid,parts)>=g.min?'won':'failed'
    g.closed=at
    if(g.result==='won'){
      allocateDirect(db,paid)
    }else for(const o of paid){
      const amount=total(o).net
      apply(db,{op:'refund',id:o.id,amount,lost:false,materialsLost:false})
      g.refunds.push({id:o.id,amount})
    }
  }
  if(a.action==='tick'){
    for(const g of db.campaigns)if(!g.result&&g.end<=at)close(g)
    const expired=db.orders.filter(o=>holdsStock(o)&&o.holdUntil<=at).map(o=>o.id)
    if(expired.length)apply(db,{op:'move',ids:expired,to:'cancel'})
    return
  }
  if(a.action==='create'){
    const p=definition(db,a.p)
    db.campaigns.unshift({id:++db.seq,...p,expenses:[],purchases:[],refunds:[]})
    return
  }
  const g=campaign(db,a.id)
  check(g,'没有此团购')
  if(a.action==='edit'){
    check(!g.result&&!members(db,g).length,'已有订单或已截单，请新建团购')
    Object.assign(g,definition(db,a.p))
  }else if(['close','void'].includes(a.action)){
    check(!g.result&&(a.action==='void'||at>=g.start),'团购已结束或尚未开团')
    close(g,a.action==='void')
  }else if(a.action==='confirm'){
    const r=by(g.refunds,a.order)
    check(r&&!r.at&&a.amount===r.amount,'请核对待退款记录，不能重复登记')
    r.note=name(a.note,100);r.at=at
  }else if(a.action==='buy'){
    check(g.result==='won','请先成团')
    const plan=buyList(db,g)
    check(Array.isArray(a.lines)&&a.lines.length,'请填写采购数量')
    for(const l of a.lines){
      const p=by(plan,l.kind)
      check(p&&l.qty>0&&l.qty<=p.need,'采购量超过本团缺口，请刷新清单')
      p.need=plus(p.need,-l.qty)
    }
    check(a.eta<=g.pickup.slice(0,10),'预计到货不能晚于提货日')
    const seq=db.seq
    purchaseChange(db,{action:'create',wh:a.wh??members(db,g).find(o=>o.status==='paid')?.wh,lines:a.lines,eta:a.eta,note:'团购 #'+g.id+' · '+g.title})
    campaign(db,a.id).purchases.push(...db.purchases.filter(o=>o.id>seq).map(o=>o.id))
  }else throw Error('未知团购操作')
}
export function buyList(db,g){
  const rows=[]
  for(const o of members(db,g))if(['paid','packed','done'].includes(o.status)){
    for(const l of remainingLines(o)){
      let r=by(rows,l.kind)
      if(!r){r={id:l.kind,name:l.name,unit:l.unit,qty:0,filled:0,open:0,waiting:0,supplier:l.supplier,cost:l.cost};rows.push(r)}
      r.qty=plus(r.qty,l.qty)
      if(l.lot)r.filled=plus(r.filled,l.qty)
      else if(o.status==='paid'){r.supplier=l.supplier;r.cost=l.cost}
    }
  }
  const lots=new Map(balanceRows(db).map(l=>[l.id,l]))
  for(const po of purchaseStats(db))if(g.purchases.includes(po.id)){
    for(const l of po.lines){
      const r=by(rows,l.kind)
      if(r)r.open=plus(r.open,l.open)
    }
    for(const receipt of po.receipts)for(const item of receipt.items){
      const r=by(rows,item.kind),l=lots.get(item.lot)
      if(r&&l&&!l.stopped&&(!l.expiry||l.expiry>=g.pickup.slice(0,10)))r.waiting=plus(r.waiting,l.qty)
    }
  }
  for(const r of rows)r.need=Math.max(0,plus(plus(r.qty,-r.filled),-plus(r.waiting,r.open)))
  return rows
}
export function manifestLines(orders){
  const lines=[]
  for(const o of orders)for(const l of remainingLines(o)){
    const label=l.name+' · '+(l.pack?l.pack.size+l.unit+'/'+l.pack.label:l.unit)+(l.scale?(l.scale.actual?'（实称 '+l.scale.actual+l.scale.unit+'）':'（待称）'):'')
    let r=lines.find(x=>x.label===label)
    if(!r){r={label,count:0};lines.push(r)}
    r.count=plus(r.count,saleQty(l))
  }
  return lines
}
export function manifests(db,g){
  return g.stores.map(id=>{
    const orders=members(db,g).filter(o=>o.store===id&&['paid','packed','done'].includes(o.status))
    const lines=manifestLines(orders)
    return {id,orders,lines,paid:orders.filter(o=>o.status==='paid').length,road:orders.filter(o=>o.status==='packed'&&!o.arrived).length,ready:orders.filter(o=>o.status==='packed'&&o.arrived).length,done:orders.filter(o=>o.status==='done').length}
  })
}
export function readCampaigns(input,db,ids){
  const list=input.campaigns??[]
  check(Array.isArray(list),'团购备份有误')
  const linked=new Set()
  const link=(xs,table)=>{check(Array.isArray(xs),'团购关联记录缺失');return xs.map(id=>{
    check(by(table,id)&&!linked.has(id),'团购关联重复或丢失');linked.add(id);return id
  })}
  db.campaigns=list.map(p=>{
    check(valid(p.id,db.seq)&&!ids.has(p.id),'团购编号无效');ids.add(p.id)
    const g={id:p.id,...definition(db,p,true),expenses:link(p.expenses,db.expenses),purchases:link(p.purchases,db.purchases),refunds:[]}
    check(g.expenses.every(id=>by(db.expenses,id).category==='运输冷藏'),'配送费用有误')
    if(p.result){
      check(['won','failed','void'].includes(p.result)&&time(p.closed)&&Array.isArray(p.joined)&&new Set(p.joined).size===p.joined.length,'截单记录有误')
      Object.assign(g,{result:p.result,closed:p.closed,joined:[...p.joined]})
    }
    check(g.result==='won'||!g.purchases.length&&!g.expenses.length,'未成团不能采购或配送')
    check(Array.isArray(p.refunds),'缺少团购退款记录')
    for(const r of p.refunds){
      check(!by(g.refunds,r.id)&&(!r.at||time(r.at)),'团购退款记录有误')
      g.refunds.push({id:r.id,amount:r.amount,...(r.at?{at:r.at,note:name(r.note,100)}:{})})
    }
    return g
  })
  for(const [i,o] of db.orders.entries()){
    const raw=input.orders[i]
    if(raw.campaign===undefined){
      if(raw.holdUntil!==undefined){
        check(o.web&&time(raw.holdUntil)&&raw.holdUntil===webDeadline(o.web.created),'线上订单预占期限异常')
        o.holdUntil=raw.holdUntil
      }
      if(raw.delivery){
        check(time(raw.delivery.at)&&/^CC\d{6}-\d+ · /.test(raw.delivery.note),'普通订单配送记录无效')
        o.delivery={at:raw.delivery.at,note:name(raw.delivery.note,120)}
      }
      continue
    }
    const g=campaign(db,raw.campaign)
    check(g&&g.stores.includes(o.store)&&o.date===g.pickup.slice(0,10)&&o.web&&time(raw.holdUntil)&&raw.holdUntil<=g.end,'团购订单关联错误')
    o.campaign=g.id;o.holdUntil=raw.holdUntil
    if(raw.delivery){check(g.result==='won'&&time(raw.delivery.at),'配送记录有误');o.delivery={at:raw.delivery.at,note:name(raw.delivery.note,120)}}
    check(originalLines(o).every(l=>valid(reservedQty(l))&&g.items.some(x=>sku(l,x)&&(x.price===l.price||raw.family&&x.price+1===l.price))),'团购订单规格或价格不符')
    if(['packed','done'].includes(o.status))check(originalLines(o).every(l=>l.lot),'团购发货缺少入库批次')
    if(['unpaid','paid'].includes(o.status))check(originalLines(o).every(l=>l.lot||!product(db,l.kind).tracked||g.items.some(x=>sku(l,x)&&x.preorder)),'缺少团购预售授权')
    check(!g.result?['unpaid','paid','cancel','refund'].includes(o.status):o.status!=='unpaid'&&(!['paid','packed','done'].includes(o.status)||g.result==='won'&&g.joined.includes(o.id)),'团购状态有误')
  }
  for(const g of db.campaigns){
    const {orders,paid,live}=progress(db,g)
    const rows=g.result?g.joined.map(id=>by(orders,id)):live
    check(rows.every(o=>o&&(!g.result||!['cancel','unpaid'].includes(o.status))),'截单成员有误')
    for(const key of [o=>o.phone,o=>o.web.owner]){
      const used=new Map()
      for(const row of rows){
        const next=(used.get(key(row))||0)+parts(row)
        check(next<=g.limit,'团购超过个人限购')
        used.set(key(row),next)
      }
    }
    check(counts(g,rows).every((n,i)=>n<=g.items[i].cap),'团购超出限量')
    if(g.result&&g.result!=='void')check((paid>=g.min)===(g.result==='won'),'截单份数有误')
    const failed=['failed','void'].includes(g.result)
    check(g.refunds.length===(failed?rows.length:0)&&g.refunds.every(r=>by(rows,r.id)?.status==='refund'&&by(rows,r.id).returned===r.amount),'未成团退款记录有误')
  }
  auditReservations(db)
}
