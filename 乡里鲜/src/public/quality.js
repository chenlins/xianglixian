import {returnState,hasShipments} from './returns.js'

// 只记录业务方填报的事实。未登记与已放行分开，隔离不改实物数量及采购金额。
const check=(value,msg)=>{if(!value)throw Error(msg)}
const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
const validDate=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
const clean=(v='',n=80,required=false)=>{
  check(typeof v==='string'&&v.trim().length<=n&&(!required||v.trim()),'请核对质检人员、资料或说明的长度')
  return v.trim()
}
export const labels={none:'未登记',pending:'待检',pass:'已放行',hold:'已隔离',recall:'召回中'}
export const outcomes={attempt:'未联系上',reached:'已联系',closed:'已处理'}
export const freshQuality=()=>({gate:false,events:[]})
export const events=db=>db.quality?.events||[]
export const lastReview=(db,id)=>events(db).findLast(x=>x.lot===id&&x.type==='review')
export const stateOf=(db,id)=>lastReview(db,id)?.state||'none'
export const stopped=(db,id)=>['pending','hold','recall'].includes(stateOf(db,id))
export const latestContact=(db,event,id)=>events(db).findLast(x=>x.type==='contact'&&x.event===event&&x.order===id)
export const unfinished=(db,r)=>r?.state==='recall'?r.orders.filter(id=>latestContact(db,r.id,id)?.result!=='closed'):[]

// 流向清单保留退货以前的出库历史。交付只校验当前实物，已整批换出的原货不再阻止新货。
export function lotsOf(o,history=false){
  if(!history&&(o.returns||hasShipments(o))){
    return new Set(returnState(o).rows.flatMap(r=>r.buckets.filter(b=>b.available>0).map(b=>b.lot)).filter(Boolean))
  }
  return new Set([...o.lines,...(o.services||[]).flatMap(s=>s.ship?s.ship.lines||[s.ship]:[])].map(l=>l.lot).filter(Boolean))
}
export const affected=(db,id)=>db.orders.filter(o=>!['cancel','unpaid'].includes(o.status)&&lotsOf(o,true).has(id))
export function problem(db,o,day=today()){
  if(!o||!['paid','packed','unpaid'].includes(o.status))return ''
  if(db.quality?.gate&&['paid','packed'].includes(o.status)&&o.lines.some(l=>!l.lot))return '尚未匹配入库批次，暂停交付'
  for(const id of lotsOf(o)){
    const l=db.lots.find(v=>v.id===id)
    if(!l)continue
    if(stopped(db,id))return '批次'+labels[stateOf(db,id)]+'，暂停交付'
    if(l.expiry&&(l.expiry<day||l.expiry<o.date))return '批次已过期或提货日超过有效期，暂停交付'
  }
  return ''
}
export function requireClear(db,o){
  const msg=problem(db,o)
  check(!msg,msg)
}
export function publicTrace(db,o){
  if(o.status==='cancel')return {}
  const lines=[],history=lotsOf(o,true),warning=problem(db,o)
  let recalled=false
  for(const id of history){
    const l=db.lots.find(r=>r.id===id)
    if(!l)continue
    const r=lastReview(db,id),p=db.products.find(p=>p.id===l.kind)
    const name=p?.name||'商品'
    if(r?.state==='recall')recalled=true
    // 仅展示本单涉及的商品、公开产地与批次信息。凭证、内部备注、进价和人员留在后台。
    lines.push([name+' · 批次 '+l.batch,r?.origin&&'产地 '+r.origin,r?.made&&'生产日 '+r.made,l.expiry&&'到期日 '+l.expiry,r&&'商家登记 '+labels[r.state]].filter(Boolean).join(' · '))
  }
  const notice=recalled?'本单涉及召回批次，请联系商家核对处理。':warning
  return {...(lines.length?{trace:lines}:{}),...(notice?{qualityNotice:notice}:{}),...(warning?{blocked:true}:{})}
}
function append(db,raw,restore=false){
  const q=db.quality||freshQuality(),at=restore?raw.at:new Date().toISOString(),id=q.events.length+1
  check(!restore||raw.id===id&&typeof at==='string'&&Number.isFinite(Date.parse(at))&&new Date(at).toISOString()===at,'质检记录顺序或日期无效')
  const {type,lot,state}=raw
  const item={type,id,at}
  if(type==='gate'){
    check(typeof raw.enabled==='boolean'&&raw.enabled!==q.gate,'新批次待检设置未变化')
    Object.assign(item,{enabled:raw.enabled,actor:clean(raw.actor,30,true)})
  }else{
    const l=db.lots.find(l=>l.id===lot)
    check(l,'库存批次不存在')
    item.lot=lot
    const prior=lastReview(db,lot)
    if(type==='review'&&state==='pending'){
      check(!prior&&q.gate,'待检批次重复或规则未开启')
      item.state=state
    }else{
      item.actor=clean(raw.actor,30,true)
      item.note=clean(raw.note,240,true)
      if(type==='review'){
        check(['hold','pass','recall'].includes(state),'请核对质检结论')
        check(!unfinished(db,prior).length,'请先逐单完成本次召回跟进')
        check(!(prior?.state==='recall'&&state==='recall'),'该批次正在召回')
        const made=clean(raw.made,10),temp=clean(raw.temp,12)
        check(!made||validDate(made)&&made<=l.date,'生产日期应为有效日期且不能晚于入库日')
        check(!temp||/^-?\d{1,3}(\.\d{1,2})?$/.test(temp),'请填写有效的实测温度')
        if(state==='pass'){
          check(!l.expiry||l.expiry>=(restore?new Date(Date.parse(at)+28800000).toISOString().slice(0,10):today()),'已过期批次不能放行')
          if(['hold','recall'].includes(prior?.state))check(raw.recheck===true,'请确认已复核该批次并填写放行依据')
        }
        Object.assign(item,{state,origin:clean(raw.origin,60),made,temp,source:clean(raw.source,60),proof:clean(raw.proof,100),recheck:raw.recheck===true})
        if(state==='recall'){
          const orders=restore?raw.orders:affected(db,lot).map(o=>o.id)
          check(Array.isArray(orders)&&orders.length===new Set(orders).size&&orders.every(k=>db.orders.some(o=>o.id===k&&lotsOf(o,true).has(lot))),'召回订单关联有误')
          item.orders=[...orders]
        }
      }else{
        check(type==='contact'&&prior?.state==='recall'&&prior.id===raw.event&&prior.orders.includes(raw.order),'召回批次或跟进订单已变化')
        check(Object.hasOwn(outcomes,raw.result),'请核对召回处理结果')
        Object.assign(item,{event:raw.event,order:raw.order,result:raw.result})
      }
    }
  }
  q.events.push(item)
  if(type==='gate')q.gate=item.enabled
  db.quality=q
}
export function onReceipt(db,id){
  if(db.quality?.gate)append(db,{type:'review',state:'pending',lot:id})
}
export function recordQuality(db,p){
  check(p&&['gate','review','contact'].includes(p.type)&&p.state!=='pending','未知质检操作')
  append(db,p)
}
export function readQuality(raw,db){
  if(raw===undefined)return
  check(Array.isArray(raw?.events)&&typeof raw.gate==='boolean','缺少质检历史')
  db.quality=freshQuality()
  for(const event of raw.events)append(db,event,true)
  check(db.quality.gate===raw.gate,'待检规则与操作记录不一致')
  for(const l of db.lots){
    const r=lastReview(db,l.id)
    if(r?.state==='recall')check(affected(db,l.id).every(o=>r.orders.includes(o.id)),'召回记录缺少关联订单')
  }
}
