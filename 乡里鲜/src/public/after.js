import {weightBack} from './weight.js'
import {countable,sameSize,saleQty,checkedPack} from './packs.js'
import {planDamage,returnState,swapOptions,multiOptions,outbound,checkMix} from './returns.js'
import {planSupplies,restoreShared,restoreUses,issuedUses,useCost} from './materials.js'
import {balanceRows,lineValue} from './stock.js'

const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const day=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
const date=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
const message=(s='')=>{
  check(typeof s==='string'&&s.trim().length<=200,'备注最多 200 字')
  return s.trim()
}
const active=o=>['paid','packed','done'].includes(o.status)
export const kinds={mixed:'混合售后',damage:'破损退款',resend:'补发',exchange:'换货',return:'退货退款',credit:'退差价',full:'整单退款'}
export const pendingFor=o=>(o.services||[]).filter(x=>x.state==='pending')
export const caseLabel=x=>x.state==='cancel'?'已取消':x.state==='pending'?x.kind==='mixed'?'待处理':'待'+kinds[x.kind]:'已完成'
export function serviceRows(orders){
  const rows=[]
  for(const o of orders){
    for(const c of o.services||[])rows.push({o,c})
    for(const e of o.returns||[])if(e.kind!=='swap')rows.push({o,c:{...e,state:'done'}})
    const prior=(o.returns?o.priorCredit:o.returned)-weightBack(o)
    if(prior)rows.push({o,c:{date:o.date,kind:!o.returns&&o.status==='refund'?'full':'credit',state:'done',amount:prior,note:'原单历史退款，按交付日展示'}})
  }
  return rows.sort((a,b)=>Number(b.c.state==='pending')-Number(a.c.state==='pending')||
    (a.c.state==='pending'?(a.c.due||'9999').localeCompare(b.c.due||'9999'):0)||b.c.date.localeCompare(a.c.date)||b.o.id-a.o.id)
}
export function caseCosts(o,c){
  if(!c.ship)return {goods:0,packing:0,recovered:0,net:0}
  if(c.targets){
    const shipped=outbound(o,c)
    const goods=c.ship.lines.reduce((sum,l,i)=>sum+lineValue(l.cost,shipped[i].qty),0)
    const packing=issuedUses(c).reduce((sum,u)=>sum+useCost(u),0),recovered=c.ship.goodsBack+c.ship.packBack
    return {goods,packing,recovered,net:goods+packing-recovered}
  }
  const goods=lineValue(c.ship.cost,c.target?.qty??c.qty),recovered=c.target?c.ship.goodsBack+c.ship.packBack:c.ship.restock?lineValue(o.lines[c.index].cost,c.qty):0
  const packing=c.ship.uses.reduce((s,u)=>s+useCost(u),0)
  return {goods,packing,recovered,net:goods+packing-recovered}
}
function checkLine(o,c){
  const l=o.lines[c.index]
  check(Number.isInteger(c.index)&&l&&Number.isFinite(c.qty)&&c.qty>0&&c.qty<=l.qty&&Math.round(c.qty*1000)/1000===c.qty,'请核对商品和售后数量')
  check(!countable(l.unit)||Number.isInteger(c.qty),'按'+l.unit+'计量的售后数量应为整数')
  return l
}
function makeCase(o,a){
  check(['resend','exchange'].includes(a.kind),'请选择补发或换货')
  const x={id:(o.services?.length||0)+1,kind:a.kind,state:'pending',index:a.index,qty:a.qty,date:day(),due:a.due??'',note:message(a.note)}
  checkLine(o,x)
  check(x.due===''||date(x.due)&&x.due>=x.date,'预计处理日期不能早于今天')
  check(x.qty<=returnState(o).rows[x.index].eligible,'超过该商品可售后数量，请核对已处理或待办记录')
  return x
}
export function eligibleLots(db,l){
  const suppliers=new Set(db.suppliers.filter(s=>s.enabled).map(s=>s.id))
  return balanceRows(db).filter(r=>!r.stopped&&r.kind===l.kind&&r.qty>0&&r.date<=day()&&(!r.expiry||r.expiry>=day())&&suppliers.has(r.supplier))
    .sort((a,b)=>(a.expiry||'9999').localeCompare(b.expiry||'9999')||a.id-b.id)
}
// 按本次实际发出方式建议用料。补几枚时只套用散卖配置，不重复领用原单整盒耗材。
export function serviceSupplies(db,l,qty,overrides=[],packed=false,wh){
  const product=db.products.find(p=>p.id===l.kind)
  const spec=product.packs.find(s=>sameSize(s,l.pack))
  const count=spec?Math.round(qty*1000)/Math.round(spec.size*1000):0
  const asPack=!!spec&&count>0&&Number.isInteger(count)
  const line={kind:l.kind,qty}
  if(asPack&&packed)line.pack={label:spec.label,size:spec.size,count}
  return {...planSupplies(db,[line],null,overrides,wh),asPack}
}
export function targetQuote(db,input,restore=false){
  const p=db.products.find(x=>x.id===input?.kind)
  check(p&&(restore||p.enabled),'请选择在售的换入商品')
  const qty=input.qty
  check(Number.isFinite(qty)&&qty>0&&qty<=99999&&Math.round(qty*1000)/1000===qty,'换入数量须大于零且不超过 99999，最多三位小数')
  check(!countable(p.unit)||Number.isInteger(qty),'换入商品按'+p.unit+'计量，数量须为整数')
  const spec=input.pack?p.packs.find(s=>sameSize(s,input.pack)):null
  check(!input.pack||restore||spec,'换入规格已停用或发生变化，请重新选择')
  const price=restore?input.price:(spec||p).price
  const target={kind:p.id,name:restore?message(input.name):p.name,unit:p.unit,service:restore?input.service:p.service,qty,price}
  check(typeof target.service==='boolean'&&target.name&&target.name.length<=40&&(!restore||input.unit===p.unit),'换入商品单位或名称不符')
  if(input.pack)target.pack=checkedPack(p,input,null,restore)
  check(Number.isSafeInteger(price)&&price>0&&price<=1000000&&lineValue(price,saleQty(target))>0,'换入商品金额不足一分或价格无效')
  return target
}
function quoteSwap(db,o,c,a){
  const target=c.target||targetQuote(db,a.target)
  const {credit}=swapOptions(o,c.index,c.qty,false,[],a.caseId)
  const delta=lineValue(target.price,saleQty(target))-credit
  return {...c,target,credit,delta}
}
function finishSwap(o,updated,c,raw){
  const ship=c.ship
  const back=(raw.back||[]).map(({key,qty})=>({key,qty}))
  const {goodsBack,packBack}=swapOptions(o,c.index,c.qty,ship.restock,back,c.id)
  Object.assign(ship,{to:o.lines.length,back,goodsBack,packBack})
  const {lot,supplier,cost,batch}=ship
  updated.lines=[...o.lines,{...c.target,lot,supplier,cost,batch}]
  updated.priorCredit=o.priorCredit??o.returned
  updated.returns=[...o.returns||[],{kind:'swap',caseId:c.id,date:c.closed,note:''}]
  updated.returned=o.returned+Math.max(0,-c.delta)
}
function validateSwap(o,c,s){
  const t=c.target,l=o.lines[s.to]
  check(Number.isInteger(s.to)&&s.to>c.index&&l&&!l.uses&&s.packed===!!t.pack,'换入商品行无效')
  check(['kind','name','price','unit','qty','service'].every(k=>l[k]===t[k])&&
    (t.pack?sameSize(t.pack,l.pack)&&l.pack.count===t.pack.count:!l.pack)&&
    ['lot','supplier','batch','cost'].every(k=>l[k]===s[k]),'换入商品、数量、批次或价格有误')
  check(Array.isArray(s.back)&&o.returns?.[s.at]?.caseId===c.id&&o.returns[s.at].kind==='swap','换货出库缺少对应记录')
  Object.assign(c.ship,{to:s.to,goodsBack:s.goodsBack,packBack:s.packBack,back:s.back.map(({key,qty})=>({key,qty}))})
}
function pickFor(db,l,qty,p,reserved=new Map()){
  const product=db.products.find(x=>x.id===l.kind)
  check(product?.enabled,'请先启用要发出的商品')
  let lot=0,supplier,cost,batch
  if(product.tracked||p.lot&&db.purchases?.some(o=>o.receipts.some(r=>r.items.some(x=>x.lot===p.lot)))){
    const row=eligibleLots(db,l).find(r=>r.id===p.lot)
    check(row,'请选择未过期且可用的商品批次')
    const required=(reserved.get(row.id)||0)+Math.round(qty*1000)
    check(Math.round(row.qty*1000)>=required,l.name+' 库存不足，当前批次仅余 '+row.qty+l.unit+'，合计需要 '+required/1000+l.unit)
    reserved.set(row.id,required)
    lot=row.id;supplier=row.supplier;cost=row.cost;batch=row.batch
  }else{
    check(!db.quality?.gate,'新入库先待检已开启，请先完成采购验收和批次放行再发货')
    check(db.suppliers.some(s=>s.id===p.supplier&&s.enabled),'请选择有效的供应商')
    check(Number.isSafeInteger(p.cost)&&p.cost>=0&&p.cost<=1e6,'请核对实际进价')
    supplier=p.supplier;cost=p.cost;batch=message(p.batch)
    check(batch.length<=40,'批次号最多 40 字')
  }
  return {lot,supplier,cost,batch}
}
function outgoing(db,o,c,p){
  const l=c.target||o.lines[c.index],qty=c.target?.qty??c.qty
  const {lot,supplier,cost,batch}=pickFor(db,l,qty,p)
  const restock=p.restock===true
  check(!restock||c.kind==='exchange','补发不退回旧商品')
  const packed=c.target?!!l.pack:!!p.packed
  const plan=serviceSupplies(db,l,qty,p.overrides,packed,o.wh??1)
  check(!packed||plan.asPack,'当前商品和数量不符合原包装规格')
  check(!plan.errors.length,plan.errors.join('，'))
  const uses=plan.usage.filter(u=>u.qty).map(({material,name,unit,qty,picks})=>({material,name,unit,qty,picks,manual:true}))
  return {lot,supplier,batch,cost,packed,restock,uses,at:o.returns?.length||0,note:message(p.note)}
}
function checkTargetCount(targets){
  check(Array.isArray(targets)&&targets.length>0&&targets.length<=20,'请选择 1 至 20 行换入商品')
}
const newValue=targets=>targets.reduce((v,t)=>v+lineValue(t.price,saleQty(t)),0)
function checkFlags(restock,count){
  check(Array.isArray(restock)&&restock.length===count&&restock.every(x=>typeof x==='boolean'),'请逐行核对旧货回库选项')
}
function multiPlan(db,o,a,existing){
  const services=[...o.services||[]]
  let c=existing
  if(c){
    check(c.state==='pending'&&c.targets&&['cancel','send'].includes(a.action),'该换货已处理或不存在')
    check(!a.targets&&!a.sources&&!a.target,'待办商品已锁定，需要更改请取消后重建')
  }else{
    check(a.caseId===undefined&&['mixed','exchange'].includes(a.kind)&&!a.target&&['send','register'].includes(a.action),'请选择立即换货或登记待办')
    if(a.kind==='mixed')checkMix(a.sources,a.targets)
    else checkTargetCount(a.targets)
    const targets=a.targets.map(t=>targetQuote(db,t))
    const due=a.due??''
    check(due===''||date(due)&&due>=day(),'预计处理日期不能早于今天')
    c={id:services.length+1,kind:a.kind,state:'pending',date:day(),due,note:message(a.note),sources:a.sources,targets}
  }
  const updated={...o,services}
  if(a.action==='cancel'){
    c={...c,state:'cancel',closed:day(),cancelNote:message(a.note)}
  }else{
    const send=a.action==='send',raw=a.ship||{}
    const mixed=c.kind==='mixed'
    if(mixed)checkMix(c.sources,c.targets)
    if(send){
      check(Array.isArray(c.sources)&&Array.isArray(raw.lines)&&raw.lines.length===c.targets.length+(mixed?c.sources.filter(x=>x.method==='resend').length:0),'请逐行核对发出批次或供应商')
      checkFlags(raw.restock,c.sources.length)
    }
    const back=send?(raw.back||[]).map(({key,qty})=>({key,qty})):[]
    const sale=multiOptions(o,c.sources,send?raw.restock:[],back,a.caseId,mixed)
    const delta=newValue(c.targets)-sale.credit
    c={...c,sources:sale.items,credit:sale.credit,delta}
    if(send){
      const lots=new Map()
      const shipped=outbound(o,c)
      check(shipped.length||!raw.overrides?.length,'无发出商品时不应领用耗材')
      const picks=shipped.map((t,i)=>{
        targetQuote(db,t)
        return pickFor(db,t,t.qty,raw.lines[i],lots)
      })
      const plan=planSupplies(db,shipped,null,raw.overrides||[],o.wh??1)
      check(!plan.errors.length,plan.errors.join('，'))
      const lines=picks.map((p,i)=>plan.lines[i].uses?{...p,uses:plan.lines[i].uses}:p)
      const ship={to:o.lines.length,at:o.returns?.length||0,restock:raw.restock.slice(),back,goodsBack:sale.goodsBack,
        packBack:sale.packBack,lines,sharedUses:plan.sharedUses,note:message(raw.note)}
      c={...c,state:'done',closed:day(),ship}
      updated.lines=[...o.lines,...c.targets.map((t,i)=>({...t,...picks[i]}))]
      updated.priorCredit=o.priorCredit??o.returned
      updated.returns=[...o.returns||[],{kind:'swap',caseId:c.id,date:c.closed,note:''}]
      updated.returned=o.returned+Math.max(0,-delta)
    }
  }
  services[c.id-1]=c
  const final=returnState(updated)
  if(c.ship&&c.kind==='mixed'&&final.rows.every(r=>!r.base))updated.status='refund'
  if(c.ship)check((updated.status==='refund')===!final.rows.some(r=>r.net>0),'剩余实收不足，请把零金额商品一起处理')
  return {updated,record:c}
}
function readMulti(db,o,x,i){
  const mixed=x.kind==='mixed'
  check((mixed||x.kind==='exchange')&&!x.target&&x.id===i+1&&['pending','done','cancel'].includes(x.state),'多商品换货单号或状态有误')
  check(date(x.date)&&x.date<=day()&&(x.due===''||date(x.due)&&x.due>=x.date),'换货日期有误')
  if(mixed)checkMix(x.sources,x.targets)
  else checkTargetCount(x.targets)
  const targets=x.targets.map(t=>targetQuote(db,t,true)),seen=new Set()
  check(Array.isArray(x.sources)&&x.sources.length>0&&x.sources.length<=20,'换出明细缺失')
  const sources=x.sources.map(({index,qty,credit,method,packed})=>{
    const l=checkLine(o,{index,qty}),key=index+'/'+(mixed?method:'exchange')
    const free=mixed&&method==='resend'
    check(!seen.has(key)&&Number.isSafeInteger(credit)&&(free?credit===0:credit>0),'售后行重复或抵扣有误')
    if(free)check(typeof packed==='boolean'&&(!packed||l.pack&&Math.round(qty*1000)%Math.round(l.pack.size*1000)===0),'补发规格有误')
    seen.add(key)
    return {index,qty,credit,...(mixed?{method}:{}),...(free?{packed}:{})}
  })
  const credit=sources.reduce((v,s)=>v+s.credit,0),delta=newValue(targets)-credit
  check(credit===x.credit&&delta===x.delta,'换货结算不一致')
  const c={id:x.id,kind:x.kind,state:x.state,date:x.date,due:x.due,note:message(x.note),sources,targets,credit,delta}
  if(x.state!=='pending'){
    check(date(x.closed)&&x.closed>=c.date&&x.closed<=day(),'换货处理日期有误')
    c.closed=x.closed
  }else check(active(o),'已全退订单不能保留待办')
  if(x.state==='cancel')c.cancelNote=message(x.cancelNote)
  if(x.state!=='done'){
    check(!x.ship,'未发出换货不能包含出库明细')
    return c
  }
  const s=x.ship
  check(s&&Number.isInteger(s.to)&&s.to>=1&&Number.isInteger(s.at)&&s.at>=0&&o.returns?.[s.at]?.kind==='swap'&&o.returns[s.at].caseId===c.id,
    '缺少换货对应记录')
  checkFlags(s.restock,sources.length)
  const shipped=outbound(o,c)
  check(Array.isArray(s.lines)&&s.lines.length===shipped.length&&Array.isArray(s.back)&&Array.isArray(s.sharedUses),'换货出库明细缺失')
  const lines=s.lines.map((raw,k)=>{
    const l=o.lines[s.to+k],t=shipped[k]
    if(k>=targets.length){
      check(t.source<s.to&&Number.isInteger(raw.cost)&&raw.cost>=0&&raw.cost<=1e6&&db.suppliers.some(v=>v.id===raw.supplier),'补发来源、供应商或进价有误')
      check(Number.isSafeInteger(raw.lot)&&raw.lot>=0&&typeof raw.batch==='string'&&raw.batch.length<=40,'补发批次有误')
      if(raw.lot){
        const b=db.lots.find(x=>x.id===raw.lot)
        check(b&&b.kind===t.kind&&b.cost===raw.cost&&b.supplier===raw.supplier&&b.batch===raw.batch,'补发商品与库存批次不匹配')
      }
    }else check(l&&!l.uses&&['kind','name','unit','service','qty','price'].every(key=>l[key]===t[key])&&
      (t.pack?sameSize(t.pack,l.pack)&&l.pack.count===t.pack.count:!l.pack)&&
      ['lot','cost','supplier','batch'].every(key=>l[key]===raw[key]),'换入行与实际批次或成交价不一致')
    if(raw.lot){
      const batch=db.lots.find(b=>b.id===raw.lot)
      check(batch&&batch.date<=c.closed&&(!batch.expiry||batch.expiry>=c.closed),'换入商品批次日期有误')
    }
    const line={...t}
    restoreUses(db,raw,line,{status:'paid',sharedUses:s.sharedUses})
    const {lot,supplier,cost,batch}=raw
    return {lot,supplier,cost,batch,...(line.uses?{uses:line.uses}:{})}
  })
  const shared={lines:lines.map((l,i)=>({...shipped[i],...l})),status:'paid'}
  restoreShared(db,s,shared)
  c.ship={to:s.to,at:s.at,restock:s.restock.slice(),back:s.back.map(({key,qty})=>({key,qty})),
    goodsBack:s.goodsBack,packBack:s.packBack,lines,sharedUses:shared.sharedUses||[],note:message(s.note)}
  return c
}
export function servicePlan(db,o,a){
  check(active(o),'仅可处理已收款且未全退的原单')
  const existing=o.services?.find(x=>x.id===a.caseId)
  if(a.targets||a.sources||existing?.targets)return multiPlan(db,o,a,existing)
  if(a.kind==='damage'&&!a.caseId){
    checkLine(o,a)
    const plan=planDamage(o,a.index,a.qty,message(a.note))
    return {...plan,record:plan.event}
  }
  const services=[...o.services||[]]
  let c
  if(a.caseId!==undefined){
    c=services.find(x=>x.id===a.caseId)
    check(c?.state==='pending','找不到待处理售后，或该记录已处理')
    check(a.action==='send'||a.action==='cancel','请选择完成或取消')
  }else{
    check(a.action==='send'||a.action==='register','请选择立即处理或登记待办')
    c=makeCase(o,a)
  }
  if(a.target)check(!a.caseId&&c.kind==='exchange','仅新登记换货可选择换入商品')
  if((c.target||a.target)&&a.action!=='cancel')c=quoteSwap(db,o,c,a)
  let record=c
  if(a.action==='cancel')record={...c,state:'cancel',closed:day(),cancelNote:message(a.note)}
  if(a.action==='send')record={...c,state:'done',closed:day(),ship:outgoing(db,o,c,a.ship||{})}
  services[c.id-1]=record
  const updated={...o,services}
  if(record.target&&record.ship)finishSwap(o,updated,record,a.ship||{})
  returnState(updated)
  return {updated,record}
}
export function readServices(db,raw,o){
  if(raw===undefined)return
  check(Array.isArray(raw)&&raw.length&&(active(o)||o.status==='refund'),'售后记录或订单状态无效')
  o.services=raw.map((x,i)=>{
    if(x.targets||x.sources)return readMulti(db,o,x,i)
    const l=checkLine(o,x)
    check(x.id===i+1&&['resend','exchange'].includes(x.kind)&&['pending','done','cancel'].includes(x.state),'售后单号、类型或状态有误')
    check(date(x.date)&&x.date<=day()&&(x.due===''||date(x.due)&&x.due>=x.date),'售后日期有误')
    const c={id:x.id,kind:x.kind,state:x.state,index:x.index,qty:x.qty,date:x.date,due:x.due,note:message(x.note)}
    if(x.target){
      check(c.kind==='exchange','无效的换入商品')
      c.target=targetQuote(db,x.target,true)
      c.credit=x.credit;c.delta=x.delta
      check(Number.isSafeInteger(c.credit)&&c.credit>0&&c.delta===lineValue(c.target.price,saleQty(c.target))-c.credit,'换货差价不符')
    }
    if(x.state!=='pending'){
      check(date(x.closed)&&x.closed>=x.date&&x.closed<=day(),'售后完成日期无效')
      c.closed=x.closed
    }else check(active(o),'已全退订单不能保留待处理售后')
    if(x.state==='cancel')c.cancelNote=message(x.cancelNote)
    if(x.state==='done'){
      const s=x.ship
      check(s&&typeof s.restock==='boolean'&&(!s.restock||x.kind==='exchange')&&typeof s.packed==='boolean','售后发货信息有误')
      check(Number.isInteger(s.at)&&s.at>=0&&s.at<=(o.returns?.length||0),'售后出库次序无效')
      check(Number.isInteger(s.cost)&&s.cost>=0&&s.cost<=1e6&&db.suppliers.some(p=>p.id===s.supplier),'售后进价或供应商无效')
      check(typeof s.batch==='string'&&s.batch.length<=40&&Number.isSafeInteger(s.lot)&&s.lot>=0,'售后批次有误')
      if(s.lot){
        const lot=db.lots.find(q=>q.id===s.lot)
        check(lot&&lot.kind===(c.target||l).kind&&lot.cost===s.cost&&lot.batch===s.batch&&lot.supplier===s.supplier&&lot.date<=x.closed&&(!lot.expiry||lot.expiry>=x.closed),'售后发货批次及进价不符')
      }
      check(Array.isArray(s.uses)&&s.uses.every(u=>u.manual===true&&u.qty>0),'售后耗材清单无效')
      const target={lines:[],status:'paid'}
      restoreShared(db,{sharedUses:s.uses},target)
      c.ship={lot:s.lot,supplier:s.supplier,batch:s.batch,cost:s.cost,packed:s.packed,restock:s.restock,uses:target.sharedUses||[],at:s.at,note:message(s.note)}
      if(c.target)validateSwap(o,c,s)
    }else check(!x.ship,'未出库的售后不能包含批次')
    return c
  })
  if(o.services.some(x=>x.state!=='cancel')){
    check(active(o)||o.returns,'售后记录与全退状态不符')
    returnState(o)
  }
}
