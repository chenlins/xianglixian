// price 是所选销售单位的单价（分），qty 与 cost 始终以基础单位计量。
// 打包行另外保存成交时的名称、换算倍数和包装数。旧单不依赖当前商品配置。
const check=(ok,info)=>{if(!ok)throw Error(info)}
const asMills=n=>Math.round(n*1000)
const discrete=new Set(['枚','只','个','颗','件','支','瓶','罐','袋','盒','包','箱','盘'])
export const countable=unit=>discrete.has(unit)
export const saleQty=l=>l.pack?l.pack.count:l.qty
export const saleUnit=l=>l.pack?l.pack.label:l.unit
export const sameSize=(a,b)=>!!a&&!!b&&a.label===b.label&&a.size===b.size
export const stockQty=(size,count)=>asMills(size)*count/1000
export const capacity=(qty,size)=>Math.floor(Math.max(0,asMills(qty))/asMills(size))
export const packLabel=(s,unit)=>s.label+'（'+s.size+unit+'）'
export const unitBreakdown=l=>l.pack&&stockQty(l.pack.size,l.pack.count)!==l.qty?l.pack.label+'装（每'+l.pack.label+l.pack.size+l.unit+'，余 '+l.qty+' '+l.unit+'）':l.pack?l.pack.count+' '+l.pack.label+'（每'+l.pack.label+l.pack.size+l.unit+'，共'+l.qty+l.unit+'）':l.qty+' '+l.unit+(l.scale?.actual&&l.unit!==l.scale.unit?(l.qty!==l.scale.base?'（原行实称 ':'（实称 ')+l.scale.actual+l.scale.unit+'）':'')
function spec(p,unit){
  check(p&&typeof p.label==='string'&&p.label.trim().length>0&&p.label.trim().length<=10,'请填写包装名称，最多 10 个字')
  const label=p.label.trim(),size=p.size
  check(label!==unit,'包装名称不能与基础单位相同')
  check(Number.isFinite(size)&&size>=.001&&size<=99999&&asMills(size)/1000===size,'每包装含量应大于零且不超过 99999，最多三位小数')
  check(!countable(unit)||Number.isInteger(size),'按'+unit+'计量时，每包装含量须为正整数')
  return {label,size}
}
export function validatePacks(list,unit){
  check(Array.isArray(list)&&list.length<=30,'一种商品最多设置 30 个包装规格')
  const result=[]
  for(const p of list){
    const row=spec(p,unit)
    check(!result.some(x=>sameSize(row,x)),'包装名称和含量重复，请合并或区分规格')
    check(Number.isSafeInteger(p.price)&&p.price>0&&p.price<=1000000,'包装售价应为 0.01 至 10000 元')
    result.push({...row,price:p.price})
  }
  return result
}
export function checkedPack(p,line,prev,restore){
  const pack=spec(line.pack,p.unit)
  const count=line.pack.count
  check(Number.isSafeInteger(count)&&count>=1&&count<=99999,'整包装销售数量必须为正整数')
  check(stockQty(pack.size,count)===line.qty,'销售数量与包装含量不一致，请重新选择规格')
  if(!restore){
    const allowed=p.packs.some(x=>sameSize(x,pack))
    const original=prev?.lines.some(l=>l.kind===p.id&&sameSize(l.pack,pack))
    check(allowed||original,'该包装规格未配置或已变更，请重新选择')
  }
  return {...pack,count}
}
export function withDemoPacks(db){
  for(const p of db.products){
    if(p.unit!=='枚'||p.packs?.length)continue
    if(p.id==='egg')p.packs=[{label:'盒',size:10,price:1680},{label:'盘',size:30,price:4500}]
    if(p.id==='duckegg')p.packs=[{label:'盒',size:10,price:2180},{label:'盘',size:30,price:6200}]
  }
  return db
}
