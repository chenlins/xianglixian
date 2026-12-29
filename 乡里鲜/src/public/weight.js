// 库存基本单位与计价重量分离。金额用分，重量用千分单位，按订单行四舍五入。
const check=(ok,m)=>{if(!ok)throw Error(m)}
const milli=n=>Math.round(n*1000)
const valid=n=>Number.isFinite(n)&&n>=0.001&&n<=99999&&milli(n)/1000===n
const value=(n,q)=>Math.round(n*milli(q)/1000)
const date=()=>new Date().toISOString()
const stamp=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s
export const units=['斤','公斤','千克','克','kg','g']
const bulk=l=>l.unit===l.scale.unit
export function rule(unit,s){
  if(!s)return {}
  check(units.includes(s.unit)&&valid(s.each),'请选择称重单位，每份预估重量须大于 0，最多三位小数')
  check(!units.includes(unit)||unit===s.unit&&s.each===1,'按重量进货的商品请用相同称重单位，每单位预估重量填 1')
  return {scale:{unit:s.unit,each:s.each}}
}
export function snapshotScale(line,s,restore){
  if(!s||line.pack)return
  Object.assign(line,rule(line.unit,s))
  check(bulk(line)||Number.isSafeInteger(line.qty),'按件称重请填写整数件数')
  if(restore&&(s.base!==undefined||s.actual!==undefined)){
    check(valid(s.base)&&valid(s.actual)&&(bulk(line)?line.qty===s.actual:line.qty===s.base),'原始数量与称重记录不符')
    Object.assign(line.scale,{base:s.base,actual:s.actual})
  }
}
export const reservedQty=l=>l.scale?.base??l.pack?.count??l.qty
export const hasWeight=o=>o.lines.some(l=>l.scale)
export const blockedWeight=o=>hasWeight(o)&&o.weigh?.state!=='settled'
export const weightBack=o=>o.weigh?.state==='settled'?Math.max(0,-o.weigh.delta):0
export function scaleRow(line,index,actual=line.scale.actual){
  const {unit,each}=line.scale,base=reservedQty(line)
  const estimate=milli(each)*milli(base)/1e6
  const before=value(line.price,base)-(line.cut||0)
  const after=actual==null?null:line.cut?Math.round(before*milli(actual)/(milli(each)*base)):Math.round(line.price*milli(actual)/milli(each))
  if(actual!=null)check(valid(actual)&&Number.isSafeInteger(after)&&after>0&&after<=1e11,'实重须大于 0、最多三位小数，结算金额至少 0.01 元且不超过上限')
  return {index,name:line.name,unit,base,baseUnit:line.unit,each,price:line.price,estimate,before,actual:actual??null,after}
}
export const weighRows=o=>o.lines.flatMap((l,i)=>l.scale?[scaleRow(l,i)]:[])
export function scaleInfo(o){
  const rows=weighRows(o)
  if(!rows.length)return null
  const w=o.weigh
  const state=w?.state||'new',delta=w?.delta||0
  const label=['cancel','refund'].includes(o.status)?'已关闭':o.status==='unpaid'?'按预估付款':({new:'待称重',due:'待补款',back:'待退差价',settled:delta>0?'已补款':delta<0?'已退差价':'称重完成'})[state]
  return {state,delta,label,at:w?.at,settledAt:w?.settledAt,rows}
}
// 退货可退基数为实称净价。净退差时仍保留原收款和一笔独立退款。
export function goodsValue(o,l){
  if(l.scale&&o.weigh?.state==='settled')return scaleRow(l,0).after
  return value(l.price,reservedQty(l))-(l.cut||0)
}
export function grossValue(o,l){
  const n=goodsValue(o,l),back=weightBack(o)
  if(!back||!l.scale)return n
  const rows=weighRows(o),loss=x=>Math.max(0,x.before-x.after)
  const all=rows.reduce((a,r)=>a+loss(r),0)
  let sum=0
  for(const row of rows){
    const next=sum+loss(row)
    if(o.lines[row.index]===l)return n+Math.round(back*(next/all))-Math.round(back*(sum/all))
    sum=next
  }
  return n
}
export function weighPreview(o,items){
  const rows=weighRows(o)
  check(rows.length&&Array.isArray(items)&&items.length===rows.length,'请逐行录入全部称重商品的实际总重')
  const data=rows.map(({index})=>{
    const x=items.find(r=>r?.index===index)
    check(x&&valid(x.actual),'实重必须大于零且最多三位小数，请核对每一行')
    return scaleRow(o.lines[index],index,x.actual)
  })
  const delta=data.reduce((a,r)=>a+r.after-r.before,0)
  check(Number.isSafeInteger(delta)&&Math.abs(delta)<=1e8,'补退差价超过可处理范围')
  return {rows:data,delta}
}
export function changeWeight(db,o,a){
  check(o.status==='paid'&&hasWeight(o)&&!o.returns&&!o.returned&&!o.services?.length,'仅限已收款、未分货且无售后的称重订单')
  if(a.op==='weigh'){
    check(!o.weigh,'本单已称重，请刷新后核对')
    if(o.campaign)check(db.campaigns?.find(g=>g.id===o.campaign)?.result==='won'&&o.lines.every(l=>l.lot),'请在成团并完成入库配货后称重')
    const {rows,delta}=weighPreview(o,a.items)
    check(delta===a.delta,'差价已变化，请重新核对')
    check(typeof (a.note??'')==='string'&&(a.note??'').length<=100,'称重备注最多 100 个字')
    for(const r of rows){
      const l=o.lines[r.index]
      l.scale={...l.scale,base:r.base,actual:r.actual}
      if(bulk(l))l.qty=r.actual
    }
    const at=date()
    o.weigh={delta,at,note:(a.note||'').trim(),state:delta>0?'due':delta<0?'back':'settled',...(!delta?{settledAt:at}:{})}
    return
  }
  const w=o.weigh
  check(w&&['due','back'].includes(w.state)&&w.delta===a.delta&&w.at===a.at,'差价已处理或称重结果已变化，请刷新')
  if(a.op==='unweigh'){
    for(const l of o.lines)if(l.scale){
      l.qty=l.scale.base
      l.scale=rule(l.unit,l.scale).scale
    }
    delete o.weigh
  }else{
    if(w.delta<0)o.returned-=w.delta
    o.weigh={...w,state:'settled',settledAt:date()}
  }
}
export function readWeight(o,raw){
  const rows=weighRows(o)
  if(!raw){
    check(rows.every(r=>r.actual===null)&&(!rows.length||!['packed','done'].includes(o.status)),'缺少实称结算记录')
    return
  }
  const {delta,at,state,settledAt,note}=raw
  check(['paid','packed','done','refund'].includes(o.status)&&stamp(at)&&typeof note==='string'&&note.length<=100,'称重记录有误')
  check(weighPreview(o,rows).delta===delta,'称重差额不符')
  const done=state==='settled'
  check(done?stamp(settledAt)&&settledAt>=at&&o.returned>=Math.max(0,-delta):
    o.status==='paid'&&!o.returned&&!o.returns&&!o.services?.length&&delta!==0&&state===(delta>0?'due':'back')&&!settledAt,'称重结算状态错误')
  o.weigh={delta,at,state,note,...(done?{settledAt}:{})}
}
