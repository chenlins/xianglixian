// 价格与门槛均为分。使用次数由原订单状态计算，重试和退款不会重复增减计数。
import {dateStr,valid,shift,total,mobileKey} from './domain.js'
import {channelOpen} from './channels.js'
import {reservedQty} from './weight.js'
import {originalLines} from './returns.js'
export const dealTypes={cut:'满减券',rate:'折扣券',new:'新人券',bundle:'组合套餐',invite:'老带新'}
export const emptyDeals=()=>({plans:[],tickets:[],links:[]})
const need=(v,m)=>{if(!v)throw Error(m)}
const int=(v,min=1,max=1e8)=>Number.isSafeInteger(v)&&v>=min&&v<=max
const find=(xs,id)=>xs?.find(x=>x.id===id)
const sum=(xs,f)=>xs.reduce((a,x)=>a+f(x),0)
const hash=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
const token=v=>typeof v==='string'&&/^I[0-9a-f]{16}$/.test(v)
const sku=x=>JSON.stringify([x.kind,x.label,x.size])
const skuLine=l=>sku({kind:l.kind,label:l.pack?.label||l.unit,size:l.pack?.size||0})
const yen=v=>'¥'+(v/100).toFixed(2)
const todayIn=(p,d)=>!!p&&p.start<=d&&p.end>=d
export const ongoing=(p,d=dateStr())=>!!p?.active&&todayIn(p,d)
export const brief=p=>p.kind==='invite'?'首单实付满 '+yen(p.min)+'，老客得 '+yen(p.oldGift)+'、新客得 '+yen(p.newGift):
  p.kind==='bundle'?'套餐价 '+yen(p.price):
  (p.min?'满 '+yen(p.min):'无门槛')+(p.kind==='rate'?' 享 '+(p.rate/10)+' 折'+(p.cap?'，最多减 '+yen(p.cap):''):' 减 '+yen(p.off))
function definition(db,p,id,restore=false){
  const {kind,start,end,active,min}=p
  need(typeof kind==='string','无效的活动类型')
  need(Object.hasOwn(dealTypes,kind)&&typeof p.name==='string'&&p.name.trim()&&p.name.trim().length<=36,'请填写活动类型和名称')
  need(valid(start)&&valid(end)&&end>=start&&typeof active==='boolean','请核对有效期和启用状态')
  const def={id,name:p.name.trim(),kind,start,end,active}
  if(kind==='bundle'){
    need(int(p.price)&&int(p.limit,1,999)&&Array.isArray(p.items)&&p.items.length>=2&&p.items.length<=20,'请设置套餐价、每人限购份数和至少两种商品规格')
    const seen=new Set()
    const items=p.items.map(({kind,label,size,count})=>{
      const product=find(db.products,kind),key=sku({kind,label,size})
      need(product&&typeof label==='string'&&label.length<=30&&Number.isFinite(size)&&size>=0&&int(count,1,999)&&!seen.has(key),'套餐含重复或无效规格，数量请用正整数')
      seen.add(key)
      return {kind,label,size,count}
    })
    const row={...def,items,limit:p.limit,price:p.price}
    if(!restore)need(bundleInfo(db,row),'请选择在售规格，套餐价须低于商品原价合计')
    return row
  }
  need(int(min,0),'请检查使用门槛')
  if(kind==='invite'){
    const {channel,oldGift,newGift,giftMin,days,limit}=p
    const c=find(db.channels,channel)
    need(c?.kind==='老客户介绍'&&(restore||channelOpen(db,c)),'请关联有效的老客户介绍渠道')
    need(int(oldGift)&&int(newGift)&&int(giftMin,0)&&int(days,1,365)&&int(limit,1,999),'请检查双方奖励、有效天数和邀请上限')
    return {...def,min,channel,oldGift,newGift,giftMin,days,limit}
  }
  const {stock,claims,uses}=p
  need(int(stock,1,100000)&&int(claims,1,100)&&int(uses,1,100)&&(kind!=='new'||claims===1&&uses===1),'请核对发券数量和领取、使用次数。新人券限领限用一次')
  const out={...def,min,stock,claims,uses}
  if(kind==='rate'){
    need(int(p.rate,1,99)&&int(p.cap,0),'折扣填 0.1 至 9.9 折，可设减免上限')
    return {...out,rate:p.rate,cap:p.cap}
  }
  need(int(p.off),'请填写减免金额')
  return {...out,off:p.off}
}
export function saveDeal(db,a){
  const m=db.deals||emptyDeals()
  if(a.id){
    const p=find(m.plans,a.id)
    need(p&&typeof a.active==='boolean','活动不存在')
    p.active=a.active
    return
  }
  const next=definition(db,a.p,db.seq+1)
  need(!m.plans.some(x=>x.active&&next.active&&x.name===next.name),'已有同名活动，请换一个名称')
  m.plans.unshift(next);db.deals=m;db.seq=next.id
}
export function bundleInfo(db,p){
  let original=0
  const items=[]
  for(const x of p.items){
    const product=find(db.products,x.kind)
    if(!product?.enabled)return
    const spec=x.size?product.packs.find(y=>y.label===x.label&&y.size===x.size):product.unit===x.label&&product
    if(!spec)return
    original+=spec.price*x.count
    items.push({...x,price:spec.price,name:product.name,unit:product.unit,scaleKey:!x.size&&product.scale?product.scale.unit+'/'+product.scale.each:''})
  }
  if(original<=p.price)return
  return {id:p.id,name:p.name,price:p.price,end:p.end,original,items,limit:p.limit,text:items.map(x=>x.name+' × '+x.count+x.label).join('、')}
}
const held=o=>o.status!=='cancel'
const same=(o,owner,phone)=>o.web?.owner===owner||o.web?.phone===phone
const prior=(db,who)=>db.orders.some(o=>held(o)&&(same(o,who.owner,who.phone)||mobileKey(o.phone)===who.mobile||who.customerId&&o.customerId===who.customerId))
const issued=(m,id)=>m.tickets.filter(t=>t.plan===id)
const linked=(db,link)=>db.orders.filter(o=>o.deal?.link===link.id&&held(o))
const complete=(o,min=1)=>o?.status==='done'&&total(o).net>=Math.max(1,min)
const paidBy=(db,owner)=>db.orders.find(o=>o.web?.owner===owner&&complete(o))
function validSponsor(db,link){
  const o=find(db.orders,link?.order)
  return complete(o)&&o.web?.owner===link.owner&&o.web.phone===link.phone
}
export function invitation(db,code,owner){
  if(!token(code))return
  const m=db.deals,l=m?.links.find(x=>x.code===code),p=find(m?.plans,l?.plan)
  if(!l||!ongoing(p)||!channelOpen(db,find(db.channels,p.channel))||!validSponsor(db,l)||l.owner===owner||linked(db,l).length>=p.limit)return
  return {link:l,plan:p}
}
export function createLink(db,owner,id,code){
  const m=db.deals,p=find(m?.plans,id),o=paidBy(db,owner)
  need(p?.kind==='invite'&&ongoing(p)&&channelOpen(db,find(db.channels,p.channel)),'邀请活动未开放')
  need(o,'请先完成一笔本人线上订单并提货')
  const prior=m.links.find(x=>x.plan===id&&(x.owner===owner||x.phone===o.web.phone))
  if(prior){need(prior.owner===owner&&validSponsor(db,prior),'该身份已绑定邀请资格，请使用原账号');return false}
  need(token(code)&&!m.links.some(x=>x.code===code),'请重新生成邀请')
  m.links.push({id:++db.seq,plan:id,owner,phone:o.web.phone,order:o.id,code})
  return true
}
export function claimTicket(db,who,id,nonce){
  const m=db.deals,p=find(m?.plans,id)
  need(p?.stock&&ongoing(p),'当前无法领取该优惠券')
  need(hash(who.owner)&&hash(who.phone)&&who.mobile&&typeof nonce==='string'&&/^[a-f0-9-]{36}$/.test(nonce),'请填写下单手机号并刷新后重试')
  if(m.tickets.some(x=>x.owner===who.owner&&x.nonce===nonce))return false
  const rows=issued(m,id)
  need(rows.length<p.stock,'该券已领完')
  need(rows.filter(t=>t.owner===who.owner||t.phone===who.phone).length<p.claims,'已达本券领取上限，请勿重复领取')
  need(p.kind!=='new'||!prior(db,who),'新人券仅限未下过单的新客户')
  m.tickets.unshift({id:++db.seq,plan:id,owner:who.owner,phone:who.phone,nonce,day:dateStr()})
  return true
}
function ticketRule(db,t){
  const p=find(db.deals.plans,t.plan)
  const rule=t.order?{name:p.name+' · '+(t.side==='old'?'邀请奖励':'新客奖励'),kind:'cut',off:t.side==='old'?p.oldGift:p.newGift,
    min:p.giftMin,uses:1,start:t.day,end:shift(t.day,p.days-1),active:true}:p
  return rule
}
export function ticketInfo(db,t,d=dateStr()){
  const rule=ticketRule(db,t)
  const orders=db.orders.filter(o=>o.deal?.ticket===t.id&&held(o)&&(o.status!=='refund'||rule.kind==='new'||t.order))
  const left=rule.uses-orders.length,waiting=orders.some(o=>o.status==='unpaid')
  const ineligible=rule.kind==='new'&&left>0&&db.orders.some(o=>held(o)&&same(o,t.owner,t.phone))
  const state=ineligible?'已非新客':t.revoked?(orders.length?'已撤回 · 使用待核':'已撤回'):!left?(waiting?'已锁定':'已用完'):!rule.active?'已暂停':rule.end<d?'已过期':rule.start>d?'未开始':'可使用'
  return {id:t.id,name:rule.name,min:rule.min,kind:rule.kind,off:rule.off,rate:rule.rate,cap:rule.cap,uses:rule.uses,left,state,end:rule.end,text:brief(rule)}
}
export function walletView(db,owner,invite){
  const m=db.deals
  if(!m)return
  const offers=[],bundles=[],programs=[]
  for(const p of m.plans){
    if(!ongoing(p))continue
    if(p.kind==='bundle'){
      const info=bundleInfo(db,p)
      if(info)bundles.push(info)
    }else if(p.kind==='invite'){
      if(!channelOpen(db,find(db.channels,p.channel)))continue
      const l=m.links.find(x=>x.owner===owner&&x.plan===p.id)
      programs.push({id:p.id,name:p.name,text:brief(p),end:p.end,days:p.days,giftMin:p.giftMin,limit:p.limit,eligible:!!paidBy(db,owner),
        code:l&&validSponsor(db,l)?l.code:'',count:l?linked(db,l).filter(o=>complete(o,p.min)).length:0})
    }else{
      const rows=issued(m,p.id),claimed=rows.filter(x=>x.owner===owner).length
      const left=Math.min(p.stock-rows.length,p.claims-claimed)
      offers.push({id:p.id,kind:p.kind,name:p.name,end:p.end,text:brief(p),left,claimed,uses:p.uses,claims:p.claims})
    }
  }
  const link=invitation(db,invite,owner)
  const invited=link&&!db.orders.some(o=>held(o)&&o.web?.owner===owner)?{code:invite,name:link.plan.name,text:brief(link.plan)}:null
  return {offers,bundles,programs,invited,tickets:m.tickets.filter(t=>t.owner===owner).map(t=>ticketInfo(db,t))}
}
function matching(p,items,n){
  const counts=new Map()
  for(const l of items)counts.set(skuLine(l),(counts.get(skuLine(l))||0)+Math.round(reservedQty(l)*1000))
  return counts.size===p.items.length&&p.items.every(x=>counts.get(sku(x))===x.count*n*1000)
}
const amount=l=>Math.round(l.price*Math.round(reservedQty(l)*1000)/1000)
export function savings(p,base){
  if(!p||base<p.min)return 0
  const off=p.kind==='rate'?Math.min(base-Math.round(base*p.rate/100),p.cap||base):p.off
  return Math.min(base-1,off)
}
// 以原价为权重，逐行分摊整数分并保留至少一分供部分售后使用。
function split(lines,cut){
  let room=sum(lines,x=>amount(x)-1),left=cut
  need(int(cut,0,room),'折后金额过低，请减少优惠或分单')
  return lines.map(l=>{
    const n=amount(l)-1
    const value=room?Number((BigInt(left)*BigInt(n)+BigInt(Math.floor(room/2)))/BigInt(room)):0
    room-=n;left-=value
    return value
  })
}
export function applyOffer(db,o,a,who){
  if(!a.ticketId&&!a.bundleId&&!a.invite)return
  need(!o.campaign&&!a.campaign,'团购特价不可叠加其他活动')
  const m=db.deals,base=sum(o.lines,amount)
  const sale={base,bundle:0,units:0,packageCut:0,ticket:0,couponCut:0,link:0}
  if(a.bundleId){
    const p=find(m?.plans,a.bundleId)
    need(p?.kind==='bundle'&&ongoing(p)&&int(a.units,1,p.limit)&&matching(p,o.lines,a.units),'请重新核对套餐内容、有效期和份数')
    const n=sum(db.orders.filter(v=>held(v)&&same(v,who.owner,who.phone)&&v.deal?.bundle===p.id),v=>v.deal.units)
    need(n+a.units<=p.limit,'套餐已达每人限购数量')
    sale.bundle=p.id;sale.units=a.units;sale.packageCut=base-p.price*a.units
    need(sale.packageCut>0,'套餐价格已变化，请刷新')
  }
  const subtotal=base-sale.packageCut
  if(a.ticketId){
    const t=find(m?.tickets,a.ticketId)
    need(t&&t.owner===who.owner&&t.phone===who.phone,'请使用本人领取优惠券时的手机号')
    const info=ticketInfo(db,t)
    need(info.state==='可使用','优惠券已使用、锁定、撤回或过期')
    need(info.kind!=='new'||!prior(db,who),'新人券仅限首单使用')
    sale.ticket=t.id;sale.couponCut=savings(info,subtotal)
    need(sale.couponCut>0,'未达到用券门槛或优惠不足一分')
  }
  const payable=subtotal-sale.couponCut
  need(payable===a.payable,'优惠或应付金额变化，请刷新后确认')
  if(a.invite){
    const ref=invitation(db,a.invite,who.owner)
    need(ref&&ref.link.phone!==who.phone&&!prior(db,who),'仅限新客户首次预订，不能自邀或重复参与，请取消邀请后下单')
    need(payable>=ref.plan.min,'实付未达邀请门槛，请调整商品或取消邀请')
    sale.link=ref.link.id
  }
  o.deal=sale
  split(o.lines,base-payable).forEach((n,i)=>{if(n)o.lines[i].cut=n})
}
export function dealLabel(db,o){
  const d=o.deal,m=db.deals
  if(!d)return ''
  const parts=[]
  if(d.bundle)parts.push(find(m.plans,d.bundle).name+' × '+d.units+' 省 '+yen(d.packageCut))
  if(d.ticket){
    const t=find(m.tickets,d.ticket)
    parts.push(ticketRule(db,t).name+' 抵 '+yen(d.couponCut))
    if(t.revoked&&o.status==='unpaid')parts.push('奖励已撤回，请取消后重订')
  }
  if(d.link){
    const issued=m.tickets.find(t=>t.order===o.id)
    parts.push(issued?issued.revoked?'邀请奖励已撤回':'双方奖励已发放':o.status==='cancel'||o.status==='refund'?'邀请已关闭':'实付达标并提货后双方获券')
  }
  return parts.join(' · ')
}
export function syncRewards(db){
  const m=db.deals
  if(!m?.links.length)return
  for(const o of db.orders){
    if(!o.deal?.link)continue
    const l=find(m.links,o.deal.link),p=find(m.plans,l.plan)
    const source=find(db.orders,l.order)
    const ok=validSponsor(db,l)&&complete(o,p.min)&&source.customerId!==o.customerId&&l.owner!==o.web.owner&&l.phone!==o.web.phone
    const pair=m.tickets.filter(x=>x.order===o.id)
    if(pair.length){
      for(const t of pair)t.revoked=!ok
    }else if(ok){
      for(const side of ['old','new']){
        const {owner,phone}=side==='old'?l:o.web
        m.tickets.unshift({id:++db.seq,order:o.id,side,plan:p.id,day:dateStr(),owner,phone,revoked:false})
      }
    }
  }
}

export function restoreOffer(o,p){
  if(p.deal===undefined){need(!p.lines.some(l=>l.cut!==undefined),'缺少优惠记录');return}
  need(o.web&&!o.campaign,'优惠单必须关联线上预订')
  const d=p.deal
  o.deal={}
  for(const key of ['base','bundle','units','packageCut','ticket','couponCut','link']){
    need(int(d[key],0,2e12),'订单优惠记录格式错误')
    o.deal[key]=d[key]
  }
  p.lines.forEach((l,i)=>{
    if(l.cut!==undefined){
      need(int(l.cut,1,amount(o.lines[i])-1),'优惠分摊金额无效')
      o.lines[i].cut=l.cut
    }
  })
}
export function restoreDeals(input,db,ids){
  const raw=input.deals
  if(raw===undefined){need(!db.orders.some(o=>o.deal),'缺少营销活动数据');return}
  need(['plans','tickets','links'].every(k=>Array.isArray(raw[k])),'营销记录格式有误')
  const m=db.deals=emptyDeals()
  const add=x=>{
    need(int(x.id,1,db.seq)&&!ids.has(x.id),'营销记录编号重复或超出范围')
    ids.add(x.id)
  }
  for(const p of raw.plans){add(p);m.plans.push(definition(db,p,p.id,true))}
  for(const l of raw.links){
    add(l)
    const {id,code,owner,phone,plan,order}=l
    const source=find(db.orders,order)
    need(hash(owner)&&hash(phone)&&source?.web?.owner===owner&&source.web.phone===phone&&token(code)&&find(m.plans,plan)?.kind==='invite','邀请凭据有误')
    need(!m.links.some(x=>x.code===code||x.plan===plan&&(x.owner===owner||x.phone===phone)),'重复邀请记录')
    m.links.push({id,code,owner,phone,plan,order})
  }
  for(const t of raw.tickets){
    add(t)
    const {id,plan,day,owner,phone,order,side,revoked,nonce}=t
    const p=find(m.plans,plan)
    need(hash(owner)&&hash(phone)&&valid(day)&&p,'券归属错误')
    if(order){
      const o=find(db.orders,order),l=find(m.links,o?.deal?.link),who=side==='old'?l:o?.web
      need(l&&l.plan===plan&&['old','new'].includes(side)&&who?.owner===owner&&who.phone===phone&&typeof revoked==='boolean'&&
        !m.tickets.some(x=>x.order===order&&x.side===side),'奖励归属错误或重复')
      m.tickets.push({id,plan,day,owner,phone,order,side,revoked})
    }else{
      const rows=issued(m,plan)
      need(p.stock&&todayIn(p,day)&&typeof nonce==='string'&&/^[a-f0-9-]{36}$/.test(nonce)&&!m.tickets.some(x=>x.owner===owner&&x.nonce===nonce)&&
        rows.length<p.stock&&rows.filter(x=>x.owner===owner).length<p.claims&&rows.filter(x=>x.phone===phone).length<p.claims,'领取次数或有效期异常')
      m.tickets.push({id,plan,day,owner,phone,nonce})
    }
  }
  for(const o of db.orders){
    const d=o.deal
    if(!d)continue
    const lines=originalLines(o),day=dateStr(new Date(o.web.created))
    need((d.bundle||d.ticket||d.link)&&sum(lines,amount)===d.base&&!o.lines.slice(lines.length).some(x=>x.cut),'原价或优惠明细有误')
    const cuts=split(lines,d.packageCut+d.couponCut)
    need(lines.every((l,i)=>(l.cut||0)===cuts[i]),'优惠分摊与订单不符')
    if(d.bundle){
      const p=find(m.plans,d.bundle)
      need(p?.kind==='bundle'&&todayIn(p,day)&&int(d.units,1,p.limit)&&matching(p,lines,d.units)&&d.packageCut===d.base-p.price*d.units&&d.packageCut>0,'套餐金额不符')
    }else need(!d.packageCut&&!d.units,'缺少套餐')
    if(d.ticket){
      const t=find(m.tickets,d.ticket)
      need(t&&t.owner===o.web.owner&&t.phone===o.web.phone&&t.day<=day&&(!t.order||t.order<o.id),'用券身份错误')
      const info=ticketInfo(db,t)
      need(info.left>=0&&day<=info.end&&d.couponCut>0&&savings(info,d.base-d.packageCut)===d.couponCut,'用券金额或次数错误')
    }else need(!d.couponCut,'缺少优惠券')
    if(d.link){
      const l=find(m.links,d.link),p=find(m.plans,l?.plan)
      need(p&&l.order<o.id&&l.owner!==o.web.owner&&l.phone!==o.web.phone&&todayIn(p,day)&&linked(db,l).length<=p.limit&&d.base-d.packageCut-d.couponCut>=p.min,'邀请记录有误')
      const count=m.tickets.filter(t=>t.order===o.id).length
      need(!count||count===2,'双方奖励记录不完整')
    }
  }
  const prev=JSON.stringify(m.tickets)
  syncRewards(db)
  need(prev===JSON.stringify(m.tickets),'奖励状态与订单不一致')
}
