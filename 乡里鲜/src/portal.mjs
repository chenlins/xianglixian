import {area} from './site-area.mjs'
import {enroll,manage,publicFamily,prep,issueOne,nextDue} from './public/family.js'
import {savePeriod} from './public/domain.js'
import {randomUUID} from 'node:crypto'
import {applyOffer,dealLabel,claimTicket,createLink,walletView,ongoing,bundleInfo,brief} from './public/deals.js'
import {channelOpen} from './public/channels.js'
import {pickupView,pickupAction,registerArrival,stopPickup,remind,pickupRows} from './public/pickup.js'
import {publicTrace,requireClear} from './public/quality.js'
import {publicGroups,reportLoss,lossHold,lossOptions,orderLosses,externalLoss,lossChange,verifiedLoss} from './public/loss.js'
import {partsOf,signBatch,reserved,occupied} from './public/batches.js'
import {docsFor,tripOf,tripNo,tripFor} from './public/delivery.js'
import {scaleInfo,blockedWeight} from './public/weight.js'
import {webDeadline,campaign,checkJoin,progress,counts,phase,phases,groupStatus,winning,manifests,minute,reservations,auditReservations,pendingRefund} from './public/campaigns.js'
import {performance} from './public/storestats.js'
import {storeStatement} from './public/storefees.js'
import {randomInt,randomBytes,createHash} from 'node:crypto'
import {change,cloneTrade,dateStr,shift,lookup,total,valid,mobileKey} from './public/domain.js'
import {bookedSupply,balanceRows,lineValue,quote,plus} from './public/stock.js'
import {saleQty,saleUnit,countable,stockQty,capacity,unitBreakdown} from './public/packs.js'
import {remainingLines,originalLines} from './public/returns.js'
import {caseLabel,kinds,serviceRows} from './public/after.js'
import {ranked,candidates,etaFor,mapActive} from './public/routing.js'
import {route,dispatchText,areaName,auditNetwork} from './public/network.js'
import {goodsFree} from './public/bins.js'
import {planSupplies,supplyValues,usageRows} from './public/materials.js'

const check=(ok,message,status=400)=>{if(!ok)throw Object.assign(Error(message),{status})}
const now=()=>new Date().toISOString()
export const digest=s=>createHash('sha256').update(s).digest('hex')
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x)
const locationOf=(b,id)=>{
  const p=b.routing?.points.find(x=>x.id===id)
  return p?{location:{lat:p.lat,lng:p.lng}}:{}
}
const regionHint=(db,id,address,name)=>process.env.XLX_REGION==='1'?{zone:area(locationOf(db,id).location,address,name)}:{}
const stores=db=>db.stores.filter(s=>s.enabled).map(({id,name,address,hours})=>({id,name,...locationOf(db,id),...regionHint(db,id,address,name),address:address+(route(db,id).area?' · '+areaName(db,route(db,id).area):''),...(hours?{hours}:{})}))
const number=o=>'XL'+o.date.replaceAll('-','').slice(2)+String(o.id).padStart(4,'0')
const status=o=>o.status!=='packed'?o.status:o.arrived?'ready':'packed'
const lines=o=>(o.status==='refund'?originalLines(o):remainingLines(o)).map(l=>({
  kind:l.kind,name:l.name,description:unitBreakdown(l),qty:l.qty,unit:l.unit,
  count:saleQty(l),label:saleUnit(l),size:l.pack?.size||0
}))
function lots(db,date,wh){
  const free=wh&&goodsFree(db)
  const suppliers=new Set(db.suppliers.filter(s=>s.enabled).map(x=>x.id))
  const {lots:held}=reservations(db)
  return balanceRows(db).map(l=>({...l,qty:free?free(wh,l.id):plus(l.qty,-(held.get(l.id)||0))})).filter(l=>!l.stopped&&suppliers.has(l.supplier)&&l.qty>0&&l.date<=date&&(!l.expiry||l.expiry>=date))
    .sort((a,b)=>(a.expiry||'9999').localeCompare(b.expiry||'9999')||a.date.localeCompare(b.date)||a.id-b.id)
}
function farm(db,p){
  const enabled=db.suppliers.filter(s=>s.enabled)
  return lookup(enabled,p.preferred)||enabled.find(s=>s.quotes[p.id]!=null)||enabled[0]
}
function scaleQuote(p,size,price){
  if(size||!p.scale)return {}
  const {unit,each}=p.scale
  const rate=price/100/each
  const prefix=p.unit===unit?'按实重结算':'每'+p.unit+'约 '+each+unit
  return {scale:p.scale,scaleKey:unit+'/'+each,scaleTip:prefix+' · '+(Number.isInteger(rate*100)?'':'约')+'¥'+rate.toFixed(2)+'/'+unit+'，多退少补'}
}
function catalog(db,date,store){
  const stock=db.network?candidates(db,store,route(db,store).priority).filter(x=>x.leg||!store||!mapActive(db)||db.routing.rules.mode!=='strict').map(x=>lots(db,date,x.id)):[lots(db,date)]
  if(!stock.length)stock.push([])
  return db.products.filter(p=>p.enabled).map(p=>{
    const byWarehouse=stock.map(rows=>rows.filter(l=>l.kind===p.id))
    const capacityAt=size=>Math.max(...byWarehouse.map(rows=>rows.reduce((n,l)=>plus(n,size?capacity(l.qty,size):l.qty),0)))
    const specs=[{label:p.unit,size:0,price:p.price},...p.packs].map(({label,size,price})=>{
      const available=p.tracked?capacityAt(size):farm(db,p)?99999:0
      return {label,size,price,...scaleQuote(p,size,price),max:Math.min(available,99999),whole:!!size||countable(p.unit)}
    })
    return {id:p.id,name:p.name,category:p.category,unit:p.unit,specs,tracked:p.tracked,
      available:p.tracked?capacityAt(0):null}
  })
}
// 先分整包装，按有效期和入库顺序分配。一个整盒不能跨批次拆成两条销售记录。
function allocate(db,a,g){
  if(!db.network)return allocateAt(db,a,g)
  let error,presale
  for(const wh of ranked(db,a.store,route(db,a.store,a.community).priority)){
    try{
      const lines=allocateAt(db,a,g,wh)
      check(!planSupplies(db,lines,null,[],wh).errors.length,'发货仓包装暂时不足，请换个规格或联系商家')
      if(!lines.some(l=>l[bookedSupply]))return lines
      presale??=lines
    }catch(e){error??=e}
  }
  if(presale)return presale
  throw error||Error('没有可用仓库')
}
function allocateAt(db,a,g,wh){
  check(Array.isArray(a.items)&&a.items.length>=1&&a.items.length<=20,'每单请选择 1 至 20 种商品规格')
  const stock=lots(db,a.date,wh),items=[],seen=new Set()
  const requests=a.items.map(x=>{
    const p=lookup(db.products,x.kind)
    check(p?.enabled,'商品已下架，请重新选择')
    const spec=x.size===0?p:p.packs.find(s=>s.label===x.label&&s.size===x.size)
    const s=spec&&g?{...spec,price:x.price}:spec
    check(s&&(x.size!==0||x.label===p.unit)&&s.price===x.price,'商品规格或价格有变化，请刷新购物袋')
    const currentScale=x.size||!p.scale?'':p.scale.unit+'/'+p.scale.each
    check(x.scaleKey===undefined||x.scaleKey===currentScale,'称重规则已变更，请重新选购')
    const key=JSON.stringify([p.id,x.label,x.size])
    check(!seen.has(key),'同一规格请合并数量')
    seen.add(key)
    const n=x.count
    check(Number.isFinite(n)&&n>=.001&&n<=99999&&Math.round(n*1000)/1000===n&&(!(x.size||countable(p.unit))||Number.isInteger(n)),'请检查商品数量')
    check(lineValue(s.price,n)>=1&&(!x.size||stockQty(x.size,n)<=99999),'请检查数量和小计')
    return {p,s,x}
  }).sort((a,b)=>b.x.size-a.x.size)
  let expected=0
  for(const {p,s,x} of requests){
    let left=x.count
    expected+=lineValue(s.price,left)
    const add=(n,source)=>{
      const qty=x.size?stockQty(x.size,n):n
      const l={kind:p.id,qty,price:s.price,...source}
      if(x.size)l.pack={count:n,label:s.label,size:s.size}
      items.push(l)
      left=plus(left,-n)
      return qty
    }
    if(!p.tracked){
      const v=farm(db,p)
      check(v,p.name+' 暂不能预订')
      add(left,{supplier:v.id,cost:quote(p,v)})
    }else{
      for(const l of stock){
        if(l.kind!==p.id||!left)continue
        const n=Math.min(left,x.size?capacity(l.qty,x.size):countable(p.unit)?Math.floor(l.qty):l.qty)
        if(!n)continue
        const used=add(n,{lot:l.id,batch:l.batch,supplier:l.supplier,cost:l.cost})
        l.qty=plus(l.qty,-used)
      }
      if(left&&g?.items.some(v=>v.kind===x.kind&&v.label===x.label&&v.size===x.size&&v.preorder)){
        const supplier=farm(db,p)
        check(supplier,p.name+' 暂无可用供应商')
        add(left,{[bookedSupply]:true,supplier:supplier.id,cost:quote(p,supplier)})
      }
      check(!left,p.name+' 可用库存或整包装不足，请减少数量或更换日期')
    }
  }
  check(items.length<=20,'本单商品分属较多批次，请分单提交')
  check(expected===a.sum&&expected===items.reduce((n,x)=>n+lineValue(x.price,saleQty(x)),0),'订单金额已变化，请重新核对数量或分单')
  return items
}
function offers(db){
  const catalogs=new Map()
  const {supplies}=reservations(db)
  const left=new Map(supplyValues(db).map(m=>[m.id,m.qty-(supplies.get(m.id)||0)]))
  return (db.campaigns||[]).filter(g=>!g.result).map(g=>{
    const {paid,live}=progress(db,g),used=counts(g,live),date=g.pickup.slice(0,10)
    if(!catalogs.has(date))catalogs.set(date,catalog(db,date))
    const items=g.items.map(({kind,label,size,price,cap,preorder},i)=>{
      const p=lookup(catalogs.get(date),kind),s=p?.specs.find(x=>x.label===label&&x.size===size)
      const presale=!!s&&(!p.tracked||!!preorder&&!!farm(db,lookup(db.products,kind)))
      let max=presale?cap-used[i]:Math.min(cap-used[i],Math.floor(s?.max||0))
      const pr=lookup(db.products,kind),spec=size?pr?.packs.find(x=>x.label===label&&x.size===size):pr
      for(const u of spec?.recipe||[]){
        const stock=left.get(u.material)||0
        max=Math.min(max,u.mode==='order'?(stock>=u.per?max:0):Math.floor(stock/u.per))
      }
      return {kind,label,size,price,presale,...(pr?scaleQuote(pr,size,price):{}),name:p?.name||'已下架',unit:p?.unit||'',max}
    })
    const {id,title,start,end,pickup,min,limit,hold,stores}=g
    return {id,title,start,end,pickup,min,limit,hold,stores,items,paid,open:phase(g)==='open'}
  })
}
function caption(db,o){
  const g=campaign(db,o.campaign)
  if(!g)return o.holdUntil&&o.status==='unpaid'?{groupText:'库存已预占至 '+o.holdUntil.replace('T',' ')+'，超时自动取消'}:{}
  const pending=pendingRefund(db,o)
  const text=[g.title,o.family?'家庭套餐':phases[phase(g)],(o.family?g.pickup.slice(0,10):g.pickup.replace('T',' '))+' 提货']
  const trip=tripOf(db,o)
  if(trip&&!['cancel','refund'].includes(o.status))text.push(tripNo(trip)+(o.arrived||o.status==='done'?' 门店已签收':trip.sent?' 已发车':' 已排车'))
  if(o.status==='unpaid')text.push('预占至 '+o.holdUntil.replace('T',' '))
  if(pending)text.push('待退 ¥'+(pending.amount/100).toFixed(2)+'，商家线下处理')
  if(o.status==='packed'&&o.arrived&&minute()<g.pickup)text.push('提货时间到后可核销')
  return {groupId:g.id,groupText:text.join(' · '),groupState:groupStatus(db,o),pending:pending?.amount||0}
}
function shopGroups(db,id){
  const recurring=new Set(db.orders.filter(o=>o.family).map(o=>o.campaign))
  return (db.campaigns||[]).filter(g=>g.stores.includes(id)&&!recurring.has(g.id)).map(g=>{
    const m=manifests(db,g).find(x=>x.id===id)
    const lines=m.lines.map(x=>x.label+' × '+x.count).join('，')
    const state=g.result==='won'?'待发 '+m.paid+' · 配送中 '+m.road+' · 待提 '+m.ready+' · 已提 '+m.done:''
    return {id:g.id,title:g.title,status:phases[phase(g)],pickup:g.pickup.replace('T',' '),state,lines,
      detail:g.result?lines:'本店已收款 '+m.orders.length+' 单 · '+g.end.replace('T',' ')+' 截单'}
  })
}
function codeFor(db,usedElsewhere){
  const used=new Set(db.orders.filter(o=>o.web&&!['done','refund','cancel'].includes(o.status)).map(o=>o.web.code))
  let code
  do{code=String(randomInt(100000,1000000))}while(used.has(code)||usedElsewhere?.(code))
  return code
}
function summary(o){
  const weight=scaleInfo(o)
  if(weight){
    const amt=n=>'¥'+(n/100).toFixed(2)
    weight.difference=amt(Math.abs(weight.delta))
    weight.heading=weight.label+(weight.delta?' '+weight.difference:'')
    weight.details=weight.rows.map(r=>r.name+' · 预估 '+r.estimate+r.unit+' '+amt(r.before)+(r.actual?' → 实称 '+r.actual+r.unit+' '+amt(r.after):'，按实际重量多退少补'))
  }
  return {id:o.id,no:number(o),...(weight?{weight}:{}),date:o.date,status:status(o),arrived:o.arrived,picked:o.picked,lines:lines(o)}
}
const newTicket=()=>randomBytes(24).toString('base64url')
const ticket=(book,o)=>o.web?.ticket?'XLX1:'+(book.startsWith('demo')?'D':'L')+':'+o.web.ticket:null
export function generatePeriods(db,day=dateStr(),usedElsewhere){
  // 每期独立预演。某个门店缺耗材时，保留其原定期次，其他门店继续出单。
  for(let n=0;n<30;n++){
    const task=nextDue(db,day)
    if(!task)break
    const draft=structuredClone(db)
    try{
      issueOne(draft,task,{allocate,save:savePeriod,identity:(b,s)=>({owner:s.owner,phone:s.hash,created:now(),nonce:randomUUID(),ticket:newTicket(),code:codeFor(b,usedElsewhere)})},day)
      Object.assign(db,draft)
    }catch(e){
      const x=lookup(db.family.subs,task.sub).slots[task.no-1]
      x.error=String(e.message).slice(0,140)
      x.checked=day
    }
  }
}
function myOrder(db,o,miniBook){
  const point=lookup(db.stores,o.store)
  const t=total(o)
  return {...summary(o),...caption(db,o),name:o.customer,store:point.name,address:point.address,storeId:point.id,
    ...(miniBook&&winning(db,o)&&!blockedWeight(o)&&!['cancel','refund','done'].includes(o.status)?{ticket:ticket(miniBook,o)}:{}),
    created:o.web.created,code:status(o)==='ready'?o.web.code:undefined,
    sum:t.sum,paid:t.net,returned:o.returned,
    history:serviceRows([o]).map(({c})=>({date:c.closed||c.date,type:kinds[c.kind],status:caseLabel(c),
      amount:c.state!=='done'?0:c.delta??-(c.amount||0)}))}
}
export function ownerFor(token){
  check(uuid(token),'请重新打开用户端',401)
  return digest(token)
}
function customer(db,a,miniBook,support,book,rev,usedElsewhere){
  const owner=ownerFor(a.token)
  const mine=()=>db.orders.filter(o=>o.web?.owner===owner&&o.web.phone===digest(o.phone))
  const entry=db.channels?.find(c=>c.id===a.attribution&&channelOpen(db,c))
  const today=dateStr(),end=shift(today,7)
  const fits=d=>valid(d)&&d>=today&&d<=end
  const info=()=>{
    const date=fits(a.date)?a.date:today
    return {today,date,end,family:publicFamily(db,owner),...(db.deals?{benefits:walletView(db,owner,a.invite)}:{}),...(entry?{promotion:{kind:entry.kind,store:entry.store}}:{}),campaigns:offers(db),stores:stores(db),products:catalog(db,date,a.store||a.point),orders:mine().map(o=>myOrder(db,o,miniBook))}
  }
  if(a.op==='browse')return {data:info()}
  if(a.op==='lossReport'){
    check(a.rev===rev,'订单状态已更新，请刷新',409)
    const o=lookup(mine(),a.id)
    check(o&&winning(db,o),'订单不属于当前用户')
    reportLoss(db,o,a,'customer')
    return {data:info(),changed:true}
  }
  if(a.op==='subscribe'){
    check(uuid(a.nonce),'请刷新订购页面')
    const old=db.family?.subs.find(s=>s.owner===owner&&s.nonce===a.nonce)
    if(old)return {data:{...info(),subscribed:old.id}}
    check(a.rev===rev,'商品或订购信息已更新，请刷新',409)
    const phone=mobileKey(a.p?.phone)
    check(phone,'请填写有效手机号')
    const s=enroll(db,a.p,{owner,hash:digest(phone),nonce:a.nonce,origin:entry?.id})
    return {data:{...info(),subscribed:s.id},changed:true}
  }
  if(a.op==='subscription'){
    check(a.rev===rev,'订购已更新，请刷新后重试',409)
    manage(db,a,owner)
    return {data:info(),changed:true}
  }
  if(a.op==='claimTicket'||a.op==='createInvite'){
    const mobile=mobileKey(a.phone)
    const changed=a.op==='claimTicket'?claimTicket(db,{owner,mobile,phone:digest(mobile)},a.id,a.nonce):
      createLink(db,owner,a.id,'I'+randomBytes(8).toString('hex'))
    return {data:info(),changed}
  }
  if(a.op==='askTime'){
    check(a.rev===rev,'订单已更新，请刷新',409)
    check(lookup(mine(),a.id),'订单不属于当前用户')
    check(!support?.blocked(book).has(a.id),'请先处理门店异常')
    pickupAction(db,{action:'ask',id:a.id,until:a.until},'customer')
    return {data:info(),changed:true}
  }
  if(support&&['apply','withdraw'].includes(a.op)){
    const o=lookup(mine(),a.id)
    check(o,'订单不属于当前用户')
    check(winning(db,o),'等待成团期间请联系商家处理')
    if(a.op==='apply')check(!lossHold(db,o.id),'货损正在处理中，请勿重复申请')
    if(a.op==='apply')support.create(book,o,'customer',a)
    else support.action(book,{...a,state:'withdrawn'},'customer',o)
    return {data:info(),changed:true}
  }
  if(a.op==='cancel'){
    const o=lookup(mine(),a.id)
    check(o?.status==='unpaid','只能取消自己的待收款订单，请刷新核对')
    change(db,{op:'move',ids:[o.id],to:'cancel'})
    return {data:info(),changed:true}
  }
  check(a.op==='submit','操作不可用',403)
  check(uuid(a.nonce),'订单标识错误')
  const prior=mine().find(o=>o.web.nonce===a.nonce)
  if(prior)return {data:{...info(),submitted:prior.id}}
  const g=a.campaign!==undefined?campaign(db,a.campaign):null
  check(a.campaign===undefined||g,'无此团购')
  check(g||fits(a.date),'请选择未来 7 天内或今天的自提日期')
  const phone=mobileKey(a.phone)
  check(phone&&typeof a.phone==='string','请输入 11 位手机号')
  check(lookup(stores(db),a.store),'请选择营业中的门店')
  if(g)checkJoin(db,g,a,phone,owner)
  const p={status:'unpaid',origin:entry?.id,customer:a.name,phone,community:a.community,store:a.store,date:a.date,
    note:((miniBook?'微信预订 · ':'用户端预订 · ')+(a.note||'')).trim(),lines:allocate(db,a,g)}
  const draft=g||a.ticketId||a.bundleId||a.invite?cloneTrade(db):db
  change(draft,{op:'save',k:'orders',p})
  const o=draft.orders[0]
  applyOffer(db,o,a,{owner,mobile:phone,phone:digest(phone),customerId:o.customerId})
  check(!planSupplies(db,o.lines,o).errors.length,'该组合的包装暂时不足，请换个规格或联系商家')
  if(g){
    o.campaign=g.id
    const expiry=minute(Date.now()+g.hold*60000)
    o.holdUntil=expiry<g.end?expiry:g.end
    auditReservations(draft)
    auditNetwork(draft)
  }
  if(draft!==db)Object.assign(db,draft)
  o.web={owner,...(entry?{promo:entry.id}:{}),phone:digest(phone),nonce:a.nonce,created:now(),code:codeFor(db,usedElsewhere),...(miniBook?{ticket:newTicket()}:{})}
  if(!g&&process.env.XLX_REGION==='1'&&process.env.XLX_MESH_NODE==='1'&&
      (o.lines.some(l=>l.lot)||usageRows(o).length)){
    o.holdUntil=webDeadline(o.web.created)
    auditReservations(db)
    auditNetwork(db)
  }
  return {data:{...info(),submitted:o.id},changed:true}
}
function forStore(o){
  const tail=mobileKey(o.phone).slice(-4)
  return {...summary(o),name:o.customer,tail,online:!!o.web,fee:o.status==='done'?total(o).fee:0}
}
const failures=new Map()
function checkAttempt(key,valid){
  let item=failures.get(key)
  if(!item||item.until<Date.now())item={hits:0,until:Date.now()+60000}
  check(item.hits<8,'尝试过多，请一分钟后再试',429)
  if(!valid){item.hits++;failures.set(key,item)}
  return valid
}
function shop(db,id,a,keyFor,rev,support,statement){
  const list=stores(db)
  if(a.op==='points')return {data:{stores:list}}
  const point=lookup(list,a.store)
  check(point,'门店已停用或不存在',403)
  const key=id+':'+point.id
  if(id.startsWith('live'))check(checkAttempt('login:'+key,a.access===keyFor(point.id)),'请核对本店访问码',401)
  if(a.op==='promoImage'){
    const x=db.channels?.find(c=>c.id===a.id&&c.store===point.id&&channelOpen(db,c))
    check(x,'本店无此推广入口',403)
    return {data:{code:x.code}}
  }
  if(a.op==='performance')return {data:{report:performance(db,point.id,a.days)}}
  if(a.op==='earnings')return {data:{statement:statement?statement():storeStatement(db,total,point.id),today:dateStr()}}
  const orders=db.orders.filter(o=>winning(db,o)&&o.store===a.store&&['paid','packed','done'].includes(o.status))
  const info=()=>({store:point,today:dateStr(),...(db.counterPage?{historyPage:db.counterPage}:{}),campaigns:shopGroups(db,a.store),orders:orders.map(o=>({...forStore(o),...caption(db,o)}))})
  if(a.op==='list')return {data:info()}
  const blocked=support?.blocked(id)||new Set()
  for(const x of db.losses||[])if(lossHold(db,x.order))blocked.add(x.order)
  const verify=()=>{
    const scanning=a.ticket!=null
    if(scanning)check(typeof a.ticket==='string'&&/^XLX1:[DL]:[\w-]{32}$/.test(a.ticket),'请扫描乡里鲜提货二维码')
    const o=orders.find(o=>status(o)==='ready'&&(scanning?ticket(id,o)===a.ticket:o.web?.code===a.code&&typeof a.code==='string'))
    check(checkAttempt('check:'+key,!!o),'提货码不匹配、尚未到货或已提货')
    check(!blockedWeight(o),'称重差价未结清，不能交付')
    requireClear(db,o)
    const pause=stopPickup(db,o)
    check(!pause,pause)
    check(!blocked.has(o.id),'该单有门店异常，请先处理')
    check(!o.campaign||minute()>=campaign(db,o.campaign).pickup,'尚未到本团提货时间')
    return o
  }
  if(a.op==='find'){
    const o=verify()
    return {data:{match:{...forStore(o),...(o.deal?{dealText:dealLabel(db,o)}:{})}}}
  }
  check(a.rev===rev,'订单有更新，请刷新并重新核对',409)
  if(a.op==='lossReport'||a.op==='lossSign'){
    const o=lookup(orders,a.id)
    check(o,'订单不属于本门店')
    if(a.op==='lossReport')reportLoss(db,o,a,'store')
    else {
      check(orderLosses(db,o.id).some(x=>x.id===a.lossId),'补送单与原单不符')
      lossChange(db,{action:'sign',id:a.lossId,[verifiedLoss]:{role:'store',store:o.store}})
    }
    return {data:info(),changed:true}
  }
  if(a.op==='lateWork'||a.op==='latePhone'){
    const o=lookup(orders,a.id)
    check(o&&pickupView(db,o,'store').pickup?.late,'仅可处理本门店已超时的订单')
    if(a.op==='latePhone')return {data:{phone:mobileKey(o.phone)||''}}
    check(['contact','schedule','returning'].includes(a.action),'门店只能联系、改约或登记退仓')
    if(a.action==='schedule')check(!blocked.has(o.id),'请先处理门店异常')
    pickupAction(db,a,'store')
    return {data:info(),changed:true}
  }
  if(support&&['report','withdraw'].includes(a.op)){
    const o=lookup(orders,a.id)
    check(o,'该门店没有此订单')
    if(a.op==='report')check(!lossHold(db,o.id),'该订单已有货损上报')
    if(a.op==='report')support.create(id,o,'store',a)
    else support.action(id,{...a,state:'withdrawn'},'store',o)
    return {data:info(),changed:true}
  }
  if(a.op==='arrive'){
    check(Array.isArray(a.ids)&&a.ids.length&&new Set(a.ids).size===a.ids.length,'请选择待到货订单')
    check(!a.ids.some(i=>blocked.has(i)),'清单包含未解决的门店异常')
    const rows=a.ids.map(i=>lookup(orders,i))
    check(rows.every(o=>o&&status(o)==='packed'),'请只选择本门店已分货、尚未到店的订单')
    for(const row of rows)requireClear(db,row)
    const time=now()
    for(const row of rows){
      const key=partsOf(db,row).length?a.batch:'PS'+(row.campaign||-row.id)+'-'+row.store
      check(!reserved(db,key)&&!occupied(db,tripFor(db,key)?.id),'交接期间暂不能签收')
      if(signBatch(db,row,key,time,tripFor(db,key))){row.arrived=time;registerArrival(db,row)}
    }
    remind(db)
  }else{
    check(a.op==='pickup','操作不可用',403)
    const o=lookup(orders,a.id)
    check(o&&status(o)==='ready','该订单不在本门店待提货清单中')
    check(!blockedWeight(o),'称重差价未结清，不能交付')
    requireClear(db,o)
    const pause=stopPickup(db,o)
    check(!pause,pause)
    check(!blocked.has(o.id),'该单有门店异常，请先处理')
    if(o.web)check(verify()===o,'提货码与订单不符')
    else check(a.confirm===true,'请先核对线下提货凭据')
    change(db,{op:'move',ids:[o.id],to:'done'})
    lookup(db.orders,o.id).picked=now()
  }
  return {data:{...info(),orders:orders.map(x=>{const o=lookup(db.orders,x.id);return {...forStore(o),...caption(db,o)}})},changed:true}
}
export function portal(db,role,id,a,keyFor,rev,mini=false,support,usedElsewhere,statement){
  if(support&&a.op==='apply')check(a.rev===rev,'订单有更新，请刷新并重新核对',409)
  const result=role==='customer'?customer(db,a,mini?id:null,support,id,rev,usedElsewhere):shop(db,id,a,keyFor,rev,support,statement)
  if(support&&result.data.orders){
    support.decorate(id,role,result.data)
    const orders=new Map(db.orders.map(o=>[o.id,o]))
    for(const x of result.data.orders){
      x.options=winning(db,orders.get(x.id))?support.options(orders.get(x.id),role):[]
      if(x.blocked&&role==='customer'){delete x.code;delete x.ticket}
    }
  }
  if(result.data.orders){
    const lookupOrders=new Map(db.orders.map(o=>[o.id,o]))
    for(const row of result.data.orders){
      const original=lookupOrders.get(row.id)
      const reports=orderLosses(db,row.id)
      row.losses=reports.map(x=>externalLoss(x,role))
      row.lossGroups=publicGroups(reports)
      row.lossOptions=lossOptions(db,original)
      if(lossHold(db,row.id)){row.blocked=true;row.options=[];delete row.code;delete row.ticket}
      const parts=partsOf(db,original)
      if(parts.length)row.batchText='分批配送 · 已到 '+parts.filter(p=>p.at).length+' / '+parts.length+' 批'
      if(role==='store'&&(parts.length||occupied(db,tripOf(db,original)?.id)||reserved(db,'PS'+(original.campaign||-original.id)+'-'+original.store)))row.byBatch=true
      if(db.network)row.dispatch=dispatchText(db,original)
      if(db.routing){
        Object.assign(row,locationOf(db,original.store))
        const trip=tripOf(db,original)
        if(!['cancel','refund','done'].includes(original.status)&&!original.arrived){
          const eta=etaFor(trip,original.store)
          if(eta)row.eta=eta
          else if(original.routeQuote)row.driveHint='仓到店约 '+Math.ceil(original.routeQuote.seconds/60)+' 分钟（单程估算，待排车）'
        }
      }
      if(original.deal)row.dealText=dealLabel(db,original)
      const entry=original.web?.promo&&db.channels?.find(c=>c.id===original.web.promo)
      if(entry&&(role==='customer'||entry.store===a.store))row.promoLabel=entry.kind
      Object.assign(row,publicTrace(db,original),pickupView(db,original,role))
      if(row.pickup?.moved)row.pickupDay=row.pickup.dueDay
      if(row.pickup?.cash&&role==='customer'){row.pending=row.pickup.cash;row.groupState='待退款'}
      if(row.blocked){delete row.code;delete row.ticket}
    }
  }
  if(role==='store'&&result.data.orders){
    const orders=new Map(result.data.orders.map(x=>[x.id,x]))
    if(db.family)result.data.periods=prep(db,a.store)
    if(db.deals)result.data.activities=db.deals.plans.filter(p=>ongoing(p)).flatMap(p=>{
      if(p.kind==='invite'){
        const c=lookup(db.channels,p.channel)
        if(!channelOpen(db,c)||c.store&&c.store!==a.store)return []
      }
      const b=p.kind==='bundle'?bundleInfo(db,p):null
      if(p.kind==='bundle'&&!b)return []
      return [{id:p.id,name:p.name,end:p.end,text:brief(p)+(b?' · '+b.text:'')}]
    })
    result.data.promos=(db.channels||[]).filter(c=>c.store===a.store&&channelOpen(db,c)).map(({id,code,name,kind})=>({id,code,name,kind}))
    const history=(db.losses||[]).filter(x=>x.store===a.store)
    const summaries=new Map(publicGroups(history).map(s=>[s.id,s.text]))
    result.data.lossHistory=history.slice(0,50).map(x=>({...externalLoss(x,'store'),order:x.order,summary:summaries.get(x.id)||''}))
    result.data.lateDone=pickupRows(db).filter(x=>x.o.store===a.store&&x.closed).slice(-10).reverse().map(x=>({no:number(x.o),mode:x.closed.kind==='stock'?'已退仓':'已报损',status:x.paid?'已退款':'待退款'}))
    result.data.deliveries=docsFor(db).filter(d=>d.store===a.store&&d.trip&&d.live.length).map(d=>{
      const t=d.trip,held=d.live.filter(o=>{const x=orders.get(o.id);return x?.blocked&&(!x.pickup?.late&&!x.pickup?.transfer||x.qualityNotice||x.requests?.some(r=>r.active&&r.source==='store'))})
      const frozen=d.reserved||occupied(db,t.id)
      return {key:d.key,batch:!!d.batch,no:tripNo(t),eta:etaFor(t,d.store),title:d.g.title+(d.batch?' · 第 '+d.index+' / '+d.count+' 批':''),goods:d.goods,time:(t.sent||t.start).replace('T',' '),
        state:frozen?'调度中':held.length?'有异常':!t.sent?'已排车':!d.waiting.length?'已签收':d.received?'部分签收':'配送中',
        pending:frozen?[]:d.waiting.filter(o=>!orders.get(o.id)?.blocked).map(o=>o.id),ids:d.live.map(o=>o.id),held:held.length,
        received:d.received,day:d.day}
    })
  }
  result.data.rev=rev+(result.changed?1:0)
  return result
}
// 分货撤回、商品变更时必须重新清点。撤销提货时换码，避免复用旧凭据。
export function reconcile(db,before,usedElsewhere){
  for(const o of db.orders){
    const prior=before.get(o.id)
    if(!prior)continue
    if(o.status!=='done')delete o.picked
    if(!['packed','done'].includes(o.status)||o.status==='packed'&&prior.contents!==JSON.stringify(lines(o)))delete o.arrived
    const changed=prior.contents!==JSON.stringify(lines(o))
    if(o.web?.ticket&&(changed||prior.status==='done'&&o.status==='packed'||prior.status==='packed'&&o.status==='paid'||prior.store!==o.store||prior.date!==o.date)){
      o.web={...o.web,ticket:newTicket()}
    }
    if(o.web&&o.status==='packed'&&(prior.status!==o.status||changed))o.web={...o.web,code:codeFor(db,usedElsewhere)}
  }
}
export function previous(db){
  return new Map(db.orders.filter(o=>o.web||o.arrived||o.picked).map(o=>[o.id,{status:o.status,store:o.store,date:o.date,contents:JSON.stringify(lines(o))}]))
}
export function accessKeys(sql){
  sql.exec('CREATE TABLE IF NOT EXISTS portal_keys (store INTEGER PRIMARY KEY, access TEXT NOT NULL)')
  const get=sql.prepare('SELECT access FROM portal_keys WHERE store=?')
  const insert=sql.prepare('INSERT INTO portal_keys(store,access) VALUES(?,?)')
  return (id,book='live')=>{
    if(book!=='live'){
      const saved=sql.prepare('SELECT access FROM company_keys WHERE book=? AND store=?').get(book,id)
      if(saved)return saved.access
      const access=randomBytes(12).toString('base64url')
      sql.prepare('INSERT INTO company_keys VALUES(?,?,?)').run(book,id,access)
      return access
    }
    const stored=get.get(id)
    if(stored)return stored.access
    const key=randomBytes(12).toString('base64url')
    insert.run(id,key)
    return key
  }
}
