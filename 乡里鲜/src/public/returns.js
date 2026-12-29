import {saleQty,stockQty,countable} from './packs.js'

// 原始成交行和领用批次始终不变。数量使用千分位整数，金额使用分。
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const milli=n=>Math.round(n*1000)
const add=(a,b)=>(milli(a)+milli(b))/1000
const value=(price,qty)=>Math.round(price*milli(qty)/1000)
const day=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
const saleBase=(l,n)=>l.pack?stockQty(l.pack.size,n):n
const sumNet=s=>s.rows.reduce((a,r)=>a+r.net,0)
const booked=o=>['paid','packed','done'].includes(o.status)
export const wholeReturn=l=>!!l.pack||countable(l.unit)&&Number.isInteger(l.qty)
export const resized=(l,n)=>l.pack?{...l,qty:saleBase(l,n),pack:{...l.pack,count:n}}:{...l,qty:n}


export function hasShipments(o){return o?.services?.some(x=>x.state==='done')}
export function rowPurchase(r){return r.buckets.reduce((n,b)=>n+value(b.cost,b.charged),0)}
function removeUnits(r,base,restock){
  let left=base
  for(const batch of r.buckets){
    const qty=Math.min(left,batch.available)
    batch.available=add(batch.available,-qty)
    if(restock)batch.charged=add(batch.charged,-qty)
    left=add(left,-qty)
    if(!left)break
  }
  check(!left,'售后数量超过原单余量')
  r.charged=r.buckets[0].charged
}
export function checkServiceQty(r,qty){
  check(r&&Number.isFinite(qty)&&qty>0&&qty<=r.buckets[0].available&&milli(qty)/1000===qty,'数量超过可售后数量，或该部分已处理')
  check(!countable(r.line.unit)||Number.isInteger(qty),'计件商品请填写整数')
}
function shipmentsAt(s,o,at){
  for(const x of o.services||[])if(x.state==='done'&&!isSwap(x)&&x.ship.at===at){
    const r=s.rows[x.index]
    checkServiceQty(r,x.qty)
    removeUnits(r,x.qty,x.ship.restock)
    r.buckets.push({lot:x.ship.lot,cost:x.ship.cost,available:x.qty,charged:x.qty})
  }
}
function damage(s,index,qty){
  const r=s.rows[index]
  checkServiceQty(r,qty)
  const amount=qty===r.base?r.net:Math.round(r.net*(milli(qty)/milli(r.base)))
  check(amount>0&&(amount<sumNet(s)||s.rows.every(x=>x===r?x.base===qty:!x.base)),'退款不足一分或超出剩余实收，请合并处理')
  r.net-=amount
  r.base=add(r.base,-qty)
  r.remaining=r.line.pack?Math.ceil(milli(r.base)/milli(r.line.pack.size)):r.base
  removeUnits(r,qty,false)
  for(const m of s.supplies)m.open=Math.min(m.open,needed(m,s.rows))
  return amount
}
export function planDamage(o,index,qty,note=''){
  check(booked(o),'未收款或已全退的订单不可再退款')
  const s=replay(o),amount=damage(s,index,qty)
  const event={kind:'damage',index,qty,amount,note:note.trim(),date:day()}
  validateRecord(event)
  const updated={...o,priorCredit:o.priorCredit??o.returned,returns:[...o.returns||[],event],
    status:sumNet(s)?o.status:'refund',returned:o.returned+amount}
  replay(updated)
  return {event,updated}
}
// 换入商品随原单保存，只有重放到对应的换货记录时才加入可售后明细。
export const isSwap=c=>!!(c?.target||c?.targets)
export const swapSize=c=>c.ship?(c.targets?.length??(c.target?1:0)):0
export function originalLines(o){
  const added=(o.services||[]).reduce((n,c)=>n+swapSize(c),0)
  return added?o.lines.slice(0,o.lines.length-added):o.lines
}
export function swapCash(o){
  let extra=0,refund=0
  for(const c of o.services||[])if(isSwap(c)&&c.ship){
    extra+=Math.max(0,c.delta)
    refund+=Math.max(0,-c.delta)
  }
  return {extra,refund}
}
function newRow(l,index){
  return {line:l,index,remaining:saleQty(l),base:l.qty,charged:l.qty,buckets:[{lot:l.lot,cost:l.cost,available:l.qty,charged:l.qty}],net:value(l.price,saleQty(l))}
}
function swapOut(s,index,qty,restock){
  const r=s.rows[index]
  checkServiceQty(r,qty)
  const credit=qty===r.base?r.net:Math.round(r.net*milli(qty)/milli(r.base))
  check(credit>0&&(qty===r.base||credit<r.net),'旧货抵扣不足一分或超出余款，请调整换出数量')
  const prev=rowPurchase(r)
  r.net-=credit
  r.base=add(r.base,-qty)
  r.remaining=r.line.pack?Math.ceil(milli(r.base)/milli(r.line.pack.size)):r.base
  removeUnits(r,qty,restock)
  const options=[]
  for(const m of s.supplies)if(m.open&&m.links.some(x=>x.index===index)){
    const released=Math.max(0,m.open-needed(m,s.rows))
    if(released)options.push({m,released,max:released})
  }
  return {credit,options,goodsBack:prev-rowPurchase(r)}
}
const pickedValue=options=>options.reduce((n,{m})=>n+m.picks.reduce((sum,p)=>sum+p.qty*p.cost,0),0)
export function swapOptions(o,index,qty,restock=false,back=[],caseId){
  const s=replay(o)
  const own=o.services?.find(c=>c.id===caseId&&c.index===index&&c.state==='pending')
  const r=s.rows[index]
  check(r&&qty<=add(r.eligible,own?.qty||0),'数量超过可换数量，或已有待处理售后')
  const result=swapOut(s,index,qty,restock)
  const before=pickedValue(result.options)
  recover(result.options,back)
  return {...result,packBack:before-pickedValue(result.options)}
}
function pendingQty(c,index){
  if(!c||c.state!=='pending')return 0
  if(c.sources)return c.sources.reduce((n,x)=>x.index===index?add(n,x.qty):n,0)
  return c.index===index?c.qty:0
}
// 补发随换入货一起出库、一起计算耗材，但不产生新的销售行。
export function replacements(o,sources){
  return sources.filter(x=>x.method==='resend').map(x=>{
    const l=o.lines[x.index]
    const t={kind:l.kind,name:l.name,unit:l.unit,qty:x.qty,price:0,source:x.index}
    if(x.packed){
      check(l.pack&&milli(x.qty)%milli(l.pack.size)===0,'按包装补发时必须整包发出')
      t.pack={...l.pack,count:milli(x.qty)/milli(l.pack.size)}
    }
    return t
  })
}
export function outbound(o,c){
  return c.kind==='mixed'?[...c.targets,...replacements(o,c.sources)]:c.targets
}
export function mixAmounts(c){
  const refund=c.sources.filter(s=>s.method==='return').reduce((n,s)=>n+s.credit,0)
  const exchange=c.credit-refund
  return {refund,exchange,newGoods:c.credit+c.delta,exchangeDelta:c.delta+refund}
}
export function checkMix(sources,targets){
  check(Array.isArray(sources)&&sources.length&&sources.length<=20,'请选择 1 至 20 行售后商品')
  check(sources.every(s=>['return','resend','exchange'].includes(s.method)),'请为每行选择售后方式')
  check(Array.isArray(targets)&&targets.length<=20,'一次最多换入 20 行商品')
  const changing=sources.some(s=>s.method==='exchange')
  check(changing===!!targets.length,changing?'请选择要换入的商品':'只有换货才能添加换入商品')
}
// 同一行可拆分处理，但每份数量只允许用于一种售后。
function takeSources(s,sources,restock,back,availability,mixed=false){
  check(Array.isArray(sources)&&sources.length&&sources.length<=20,'请选择 1 至 20 行售后商品')
  const seen=new Set(),items=[],used=new Map(),actions=new Set()
  let credit=0,goodsBack=0
  for(const [i,src] of sources.entries()){
    const {index,qty}=src,r=s.rows[index],method=mixed?src.method:'exchange'
    const key=index+'/'+method
    check(Number.isInteger(index)&&r&&!actions.has(key),'原单商品行无效或同一种处理重复')
    check(mixed||src.method===undefined,'请使用混合售后处理退款或补发')
    actions.add(key)
    const total=add(used.get(index)||0,qty)
    used.set(index,total)
    if(availability)check(total<=add(r.eligible,pendingQty(availability.own,index)),r.line.name+' 超过可处理数量，或已有待办')
    checkServiceQty(r,qty)
    if(method==='resend'){
      check(!restock?.[i],'补发不收回原货，不能勾选回库')
      check(!src.packed||r.line.pack&&milli(qty)%milli(r.line.pack.size)===0,'请选择有效的补发规格')
      items.push({index,qty,method,credit:0,packed:!!src.packed})
      continue
    }
    seen.add(index)
    const actual=swapOut(s,index,qty,restock?.[i]===true)
    items.push({index,qty,credit:actual.credit,...(mixed?{method}:{})})
    credit+=actual.credit
    goodsBack+=actual.goodsBack
  }
  const options=[]
  for(const m of s.supplies)if(m.open&&m.links.some(x=>seen.has(x.index))){
    const released=Math.max(0,m.open-needed(m,s.rows))
    if(released)options.push({m,released,max:released})
  }
  const prev=pickedValue(options)
  recover(options,back)
  return {items,credit,goodsBack,options,packBack:prev-pickedValue(options)}
}
export function multiOptions(o,sources,restock=[],back=[],caseId,mixed=false){
  const own=caseId?o.services?.find(c=>c.id===caseId):null
  return takeSources(replay(o),sources,restock,back,{own},mixed)
}
function applyMulti(s,o,c){
  const ship=c.ship, mixed=c.kind==='mixed'
  const result=takeSources(s,c.sources,ship.restock,ship.back,null,mixed)
  const rows=c.targets.map((_,i)=>newRow(o.lines[ship.to+i],ship.to+i))
  check(result.items.every((item,i)=>item.credit===c.sources[i].credit)&&result.credit===c.credit&&
    rows.reduce((n,r)=>n+r.net,0)-result.credit===c.delta&&result.goodsBack===ship.goodsBack&&result.packBack===ship.packBack,
    '售后抵扣、补退差价或回库成本不一致')
  const free=mixed?replacements(o,c.sources):[]
  free.forEach((t,i)=>{
    const row=s.rows[t.source],p=ship.lines[c.targets.length+i]
    checkServiceQty(row,t.qty)
    removeUnits(row,t.qty,false)
    row.buckets.push({lot:p.lot,cost:p.cost,available:t.qty,charged:t.qty})
  })
  s.rows.push(...rows)
  const packed=rows.map((r,i)=>({...r,line:{...r.line,uses:ship.lines[i].uses}}))
  // 补发的耗材已使用。与补发共用的包装也不能因单独退了换入商品而自动入库。
  const shared=free.length?ship.sharedUses.filter(u=>{
    const linked=l=>l.uses?.some(r=>r.material===u.material&&(u.manual||r.mode==='order'))
    return ship.lines.slice(0,rows.length).some(linked)&&!ship.lines.slice(rows.length).some(linked)
  }):ship.sharedUses
  collectSupplies(s.supplies,packed,shared,'M'+c.id+'-')
}
function applySwap(s,o,e,at){
  const c=o.services?.find(c=>c.id===e.caseId)
  const ship=c?.ship
  check(isSwap(c)&&ship&&ship.at===at&&ship.to===s.rows.length&&e.date===c.closed,'换货记录、发出顺序或日期不符')
  if(c.targets)return applyMulti(s,o,c)
  const {credit,options,goodsBack}=swapOut(s,c.index,c.qty,ship.restock)
  const before=pickedValue(options)
  recover(options,ship.back)
  const row=newRow(o.lines[ship.to],ship.to)
  check(credit===c.credit&&row.net-credit===c.delta&&goodsBack===ship.goodsBack&&before-pickedValue(options)===ship.packBack,'换货补退金额或回库成本与原单不符')
  s.rows.push(row)
  for(const u of ship.uses){
    s.supplies.push({key:'X'+c.id+'-'+u.material,material:u.material,name:u.name,unit:u.unit,original:u.qty,open:u.qty,
      returned:0,shared:false,manual:true,links:[{index:ship.to,per:1}],picks:u.picks.map(x=>({...x})),source:u})
  }
}
import {goodsValue,grossValue,weightBack} from './weight.js'
function start(o){
  const rows=originalLines(o).map((l,i)=>({...newRow(l,i),net:goodsValue(o,l)}))
  const supplies=[]
  collectSupplies(supplies,rows,o.sharedUses,'')
  return {rows,supplies}
}
function collectSupplies(supplies,rows,sharedUses,prefix){
  const create=(key,u,links,shared)=>{
    const original=u.picks.reduce((n,p)=>n+p.qty,0)
    if(!original)return
    supplies.push({key:prefix+key,material:u.material,name:u.name,unit:u.unit,original,open:original,
      returned:0,shared,manual:!!u.manual,links,picks:u.picks.map(x=>({...x})),source:u})
  }
  for(const r of rows)for(const u of r.line.uses||[])create('L'+r.index+'-'+u.material,u,[{index:r.index,per:u.per}],false)
  for(const u of sharedUses||[]){
    const links=[]
    for(const r of rows){
      const rule=r.line.uses?.find(t=>t.material===u.material)
      if(rule&&(u.manual||rule.mode==='order'))links.push({index:r.index,per:rule.per,perOrder:rule.mode==='order'})
    }
    if(!links.length)for(const r of rows)links.push({index:r.index,per:1,perOrder:true})
    create('S'+u.material,u,links,true)
  }
}

// 纯退差价只影响仍在订单中的商品。累计分摊使各行之和与净收款完全相等。
function discount(s,amount){
  const base=sumNet(s)
  check(Number.isSafeInteger(amount)&&amount>=0&&amount<base,'退差价金额超出剩余实收')
  let part=0,assigned=0
  for(const r of s.rows){
    part+=r.net
    const acc=part===base?amount:Math.round(amount*(part/base))
    r.net-=acc-assigned
    assigned=acc
  }
}
function needed(m,rows){
  if(!m.shared){
    const r=rows[m.links[0].index]
    return Math.ceil(m.original*milli(r.remaining)/milli(saleQty(r.line)))
  }
  if(!m.manual)return Math.max(0,...m.links.map(x=>rows[x.index].remaining?x.per:0))
  // 按数量手调的用量按原用量比例保留，临时项和按单用品留到最后一个关联商品退完。
  if(m.links.some(x=>x.perOrder))return m.links.some(x=>rows[x.index].remaining>0)?m.original:0
  const total=m.links.reduce((n,x)=>n+x.per*milli(saleQty(rows[x.index].line)),0)
  const left=m.links.reduce((n,x)=>n+x.per*milli(rows[x.index].remaining),0)
  return Math.ceil(m.original*left/total)
}
function selectItems(s,items){
  check(Array.isArray(items)&&items.length>0&&items.length<=s.rows.length,'请选择要退的商品')
  const seen=new Set(),before=sumNet(s)
  for(const {index,qty,restock} of items){
    const r=s.rows[index]
    check(Number.isInteger(index)&&r&&!seen.has(index),'退货商品行无效或重复')
    seen.add(index)
    check(typeof restock==='boolean','请选择商品是否回库')
    check(Number.isFinite(qty)&&qty>0&&qty<=r.remaining&&milli(qty)/1000===qty,'退货数量超出可退范围或精度')
    check(!wholeReturn(r.line)||Number.isInteger(qty),'整包装或计件商品须按整数退货')
    const left=add(r.remaining,-qty),base=Math.min(r.base,saleBase(r.line,qty))
    const net=r.base!==saleBase(r.line,r.remaining)?Math.round(r.net*milli(add(r.base,-base))/milli(r.base)):
      r.net===value(r.line.price,r.remaining)?value(r.line.price,left):Math.round(r.net*(milli(left)/milli(r.remaining)))
    r.net=net
    r.remaining=left
    r.base=add(r.base,-base)
    removeUnits(r,base,restock)
  }
  const amount=before-sumNet(s),full=s.rows.every(r=>r.remaining===0)
  check(amount>0&&(full||sumNet(s)>0),'按当前实收金额无法单独退款，请合并退货数量')
  const options=[]
  for(const m of s.supplies){
    if(!m.open||!m.links.some(x=>seen.has(x.index)))continue
    const released=Math.max(0,m.open-needed(m,s.rows))
    const max=m.shared&&m.links.some(x=>x.perOrder)?m.open:released
    if(max)options.push({m,released,max})
  }
  return {amount,full,options}
}
// 从该行最后领用的批次退起。未回库的耗材仍保留成本，后续不能重复退回。
function recover(options,materials){
  check(Array.isArray(materials),'请选择耗材回库数量')
  const back=new Map()
  for(const {key,qty} of materials){
    check(typeof key==='string'&&!back.has(key)&&Number.isSafeInteger(qty)&&qty>0,'耗材回库记录重复或数量错误')
    back.set(key,qty)
  }
  for(const {m,released,max} of options){
    const qty=back.get(m.key)||0
    back.delete(m.key)
    check(qty<=max,'耗材回库数量超过当前可退数量')
    let end=0
    for(const [i,p] of m.source.picks.entries()){
      const start=end
      end+=p.qty
      const restored=Math.max(0,Math.min(m.open,end)-Math.max(m.open-qty,start))
      m.picks[i].qty-=restored
      check(m.picks[i].qty>=0,'回库量超过原领用批次余量')
    }
    m.open-=Math.max(qty,released)
    m.returned+=qty
  }
  check(!back.size,'耗材不属于本次退货商品或已全部退回')
}
function validateRecord(event){
  const {date,note}=event
  check(typeof date==='string'&&/^20\d\d-\d\d-\d\d$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date&&date<=day(),'退货日期有误')
  check(typeof note==='string'&&note.length<=200,'退货备注最多 200 字')
}
function replay(o){
  const s=start(o)
  discount(s,(o.returns?o.priorCredit:o.returned)-weightBack(o))
  let at=0
  shipmentsAt(s,o,at)
  for(const e of o.returns||[]){
    validateRecord(e)
    if(e.kind==='swap'){
      applySwap(s,o,e,at)
    }else if(e.kind==='damage'){
      check(Number.isInteger(e.index)&&damage(s,e.index,e.qty)===e.amount,'破损退款数量或金额与原单不一致')
    }else if(e.kind==='credit'){
      check(e.amount>0,'退差价金额有误')
      discount(s,e.amount)
    }else{
      check(e.kind==='return','退货类型有误')
      if(Array.isArray(e.items))for(const x of e.items)if(x.base!==undefined){
        const r=s.rows[x.index]
        check(r&&x.base===Math.min(r.base,saleBase(r.line,x.qty)),'退货明细基础数量不一致')
      }
      const result=selectItems(s,e.items)
      check(result.amount===e.amount,'退货金额与原单不一致')
      recover(result.options,e.materials)
    }
    shipmentsAt(s,o,++at)
  }
  check(s.rows.length===o.lines.length,'换货明细缺失')
  for(const r of s.rows){
    const pending=(o.services||[]).reduce((n,x)=>add(n,pendingQty(x,r.index)),0)
    check(pending<=r.buckets[0].available,'有未处理的补发或换货，请先完成或取消对应售后')
    r.eligible=add(r.buckets[0].available,-pending)
  }
  return s
}
export function validateReturns(o){
  if(!o.returns)return
  check(Array.isArray(o.returns)&&o.returns.length&&['return','damage','swap'].includes(o.returns[0].kind),'退货记录缺失')
  check((booked(o)||o.status==='refund')&&!o.lost&&!o.materialsLost,'退货状态有误')
  const s=replay(o)
  const sum=originalLines(o).reduce((n,l)=>n+grossValue(o,l),0)+swapCash(o).extra
  check(sumNet(s)===sum-o.returned&&s.rows.every(r=>!r.remaining)===(o.status==='refund'),'退货明细与订单余额不一致')
}
export function returnState(o){
  const s=replay(o)
  const picks=new Map(s.supplies.map(m=>[m.source,m.picks.filter(p=>p.qty)]))
  const reduced=u=>({...u,picks:picks.get(u)??u.picks})
  const lines=s.rows.map(r=>{
    const l=resized(r.line,r.remaining)
    l.qty=r.base
    if(l.uses)l.uses=l.uses.map(reduced)
    return l
  })
  for(const c of o.services||[])if(c.target&&c.ship)lines[c.ship.to].swapUses=c.ship.uses.map(reduced)
  const costOrder={lines,sharedUses:o.sharedUses?.map(reduced),originalLines:originalLines(o)}
  for(const c of o.services||[])if(c.targets&&c.ship){
    const ship=c.ship
    const shipped=outbound(o,c)
    const indices=shipped.map((t,i)=>i<c.targets.length?ship.to+i:t.source)
    const packed=ship.lines.map((x,i)=>({...((i<c.targets.length)?lines[ship.to+i]:shipped[i]),uses:x.uses?.map(reduced)}))
    ;(costOrder.groups??=[]).push({indices,lines:packed,sharedUses:ship.sharedUses?.map(reduced),originalLines:shipped})
  }
  return {...s,costOrder}
}
export function remainingLines(o){
  if(!o.returns)return o.lines
  return returnState(o).costOrder.lines.filter(l=>l.qty>0)
}
export function returnOptions(o,items){
  check(booked(o),'该订单不可退货')
  return selectItems(replay(o),items)
}
export function planReturn(o,request){
  check(booked(o),'该订单不可退货')
  const s=replay(o)
  const bases=s.rows.map(r=>r.base)
  const {amount,full,options}=selectItems(s,request.items)
  const materials=request.materials??[]
  recover(options,materials)
  const event={kind:'return',date:day(),amount,note:(request.note??'').trim(),
    items:request.items.map(({index,qty,restock})=>({index,qty,restock,base:Math.min(bases[index],saleBase(o.lines[index],qty))})),
    materials:materials.map(({key,qty})=>({key,qty}))}
  validateRecord(event)
  const updated={...o,priorCredit:o.priorCredit??o.returned,returns:[...o.returns||[],event],
    status:full?'refund':o.status,returned:o.returned+amount}
  if(o.services?.length)replay(updated)
  return {updated,event,full}
}
// 已发生逐行退货后，原有的退差价和剩余全退也沿用同一套可退余额和库存约束。
export function refundRemainder(o,amount,lost,materialsLost){
  const state=returnState(o)
  if(amount<sumNet(state)){
    return {...o,returned:o.returned+amount,returns:[...o.returns,{kind:'credit',date:day(),amount,note:''}]}
  }
  const items=state.rows.filter(r=>r.remaining>0).map(r=>({index:r.index,qty:r.remaining,restock:!lost}))
  const materials=materialsLost?[]:state.supplies.filter(m=>m.open).map(m=>({key:m.key,qty:m.open}))
  return planReturn(o,{items,materials,note:'剩余商品全退'}).updated
}
