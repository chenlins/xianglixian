// 订购计划、履约期次和收款单分开。所有金额以分保存，按北京时间安排自提。
import {dateStr,shift,valid,mobileKey,total} from './domain.js'
import {saleQty,stockQty} from './packs.js'
import {originalLines,remainingLines} from './returns.js'
import {buyList,minute,auditReservations,pendingRefund} from './campaigns.js'
import {allocateDirect} from './purchases.js'
import {distribute} from './profit.js'
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const find=(list,id)=>list?.find(x=>x.id===id)
const sum=(list,f)=>list.reduce((a,t)=>a+f(t),0)
const int=(x,min=1,max=99999)=>Number.isSafeInteger(x)&&x>=min&&x<=max
const word=(x,n=40,required=true)=>{
  check(typeof x==='string'&&x.trim().length<=n&&(!required||x.trim()),'请核对称呼、小区、套餐名称或说明')
  return x.trim()
}
const monthNumber=d=>Number(d.slice(0,4))*12+Number(d.slice(5,7))
const monthGap=(a,b)=>monthNumber(b)-monthNumber(a)
const amount=x=>int(x,1,100000000)
const key=x=>JSON.stringify([x.kind,x.size,x.label])
const money=v=>'¥'+(v/100).toFixed(2)
export const emptyFamily=()=>({plans:[],subs:[],bills:[]})
export const cycleText=s=>'每'+(s.step===1?'':s.step)+(s.cycle==='week'?'周':'月')
export const goodsText=items=>items.map(x=>x.name+' × '+x.count+x.label+(x.size?'（每'+x.label+x.size+x.unit+'）':'')).join('，')
export const openSlots=s=>s.slots.filter(x=>!x.order&&!x.cancelled)
export const subStatus=s=>s.cancelled?'已取消':s.paused?'已暂停':openSlots(s).length?'订购中':'已全部出单'
export const billDue=b=>b.status==='paid'?b.released-b.back:0
export const eligible=(x,day)=>x.date<=shift(day,x.lead)
export const billFor=(db,id)=>find(db.family?.bills,id)
export const pendingBill=(db,b)=>b?.status==='unpaid'&&!find(db.family.subs,b.sub)?.paused
export function cycleDate(start,cycle,step,i){
  check(valid(start)&&['week','month'].includes(cycle)&&int(step,1,12)&&int(i,0,999),'请检查起订日期和配送周期')
  if(cycle==='week')return shift(start,step*i*7)
  const d=new Date(start),end=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+step*i+1,0))
  end.setUTCDate(Math.min(d.getUTCDate(),end.getUTCDate()))
  return end.toISOString().slice(0,10)
}
function following(s,date){
  const index=s.cycle==='week'?(Date.parse(date)-Date.parse(s.anchor))/(86400000*7*s.step):monthGap(s.anchor,date)/s.step
  return int(index,0,998)?cycleDate(s.anchor,s.cycle,s.step,index+1):cycleDate(date,s.cycle,s.step,1)
}
function spec(db,x){
  const p=find(db.products,x.kind),r=x.size?p?.packs.find(l=>l.size===x.size&&x.label===l.label):p
  check(p?.enabled&&r&&(x.size||x.size===0&&p.unit===x.label)&&(!p.scale||x.size),'商品规格已停用或需要实称，请选固定价规格')
  check(int(x.count,1,999)&&int(r.price,1,1000000)&&x.count*(x.size||1)<=99999,'请检查商品数量或售价')
  return {kind:p.id,name:p.name,unit:p.unit,size:x.size,label:x.label,price:r.price,count:x.count}
}
function itemsOf(db,items){
  check(Array.isArray(items)&&int(items.length,1,10)&&new Set(items.map(key)).size===items.length,'请选 1 至 10 种规格，同规格合并数量')
  return items.map(x=>spec(db,x))
}
function terms(p){
  const {cycle,step,count,lead}=p
  check(['week','month'].includes(cycle)&&int(step,1,12)&&int(count,1,52)&&int(lead,0,14),'周期为 1 至 12 周或月，订购 1 至 52 期，提前 0 至 14 天备货')
  return {cycle,step,count,lead}
}
function offer(db,p){
  const plan=find(db.family?.plans,p.plan),copies=p.copies
  check(int(copies,1,50)&&(p.plan===0||plan?.active),'套餐已暂停或份数有误')
  const items=itemsOf(db,plan?plan.items:p.items).map((x,i)=>{
    if(plan)x.price=plan.items[i].price
    x.count*=copies
    check(x.count*(x.size||1)<=99999,'总数量过大')
    return x
  })
  check(sum(items,x=>x.count)<=99999,'单期商品数量过大')
  const price=plan?plan.price*copies:sum(items,x=>x.count*x.price)
  check(price===p.price&&amount(price),'每期金额有变化，请刷新后重新确认')
  return {title:plan?.title||'自选家庭套餐',plan:p.plan,items,price,copies}
}
const baseAmount=items=>sum(items,x=>x.price*x.count)
function priceCheck(items,price){
  check(amount(price)&&price>=sum(items,x=>x.count)&&price<=baseAmount(items),'套餐价不能超过原价，每个销售单位至少保留一分')
}
function ranges(s,first,count,day){
  check(valid(first)&&first>=day&&first<=shift(day,730),'首期请选择今天起两年内的日期')
  return Array.from({length:count},(_,i)=>{
    const date=cycleDate(first,s.cycle,s.step,i)
    check(valid(date),'最后一期超过系统日期范围')
    return date
  })
}
function record(s,kind,day,detail=''){
  s.history.unshift({kind,day,detail})
}
function invoice(db,s,slots,day){
  const id=++db.seq,amount=sum(slots,x=>x.offer.price)
  check(int(amount,1,100000000),'单次应收超过系统上限，请减少份数或期数')
  const bill={id,sub:s.id,date:day,amount,phone:s.phone,web:{owner:s.owner,phone:s.hash,nonce:s.nonce,created:new Date().toISOString()},status:'unpaid',released:0,back:0}
  db.family.bills.unshift(bill)
  for(const x of slots)x.bill=id
  return bill
}
function release(db,slots){
  for(const x of slots){
    const b=billFor(db,x.bill)
    if(b){
      if(b.status==='paid')b.released+=x.offer.price
      else b.status='cancel'
      delete x.bill
    }
  }
}
function charge(db,s,slots,day){
  if(s.mode==='once')invoice(db,s,slots,day)
  else for(const x of slots)invoice(db,s,[x],day)
}
const validOwner=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const nonceOk=x=>typeof x==='string'&&/^[0-9a-f-]{36}$/.test(x)
export function enroll(db,p,who,day=dateStr()){
  const {owner,hash,nonce}=who
  check(validOwner(owner)&&validOwner(hash)&&nonceOk(nonce),'请刷新后重新提交')
  const data=db.family||emptyFamily()
  const existing=data.subs.find(s=>s.owner===owner&&s.nonce===nonce)
  if(existing)return existing
  const phone=mobileKey(p.phone),name=word(p.name,32),community=word(p.community||'',50,false)
  check(phone&&phone===p.phone&&find(db.stores,p.store)?.enabled,'请选择营业中的自提点并填写 11 位手机号')
  const c=db.customers.find(x=>mobileKey(x.phone)===phone)
  check(!c||c.name===name&&(!community||community===c.community),'此手机号已有档案，请核对称呼和小区')
  const pack=offer(db,p),schedule=terms({...p,lead:find(data.plans,p.plan)?.lead??3})
  check(['once','part'].includes(p.mode)&&int(pack.price*schedule.count,1,100000000),'付款方式或订购总金额有误')
  const parent=p.parent?find(data.subs,p.parent):null
  check(!p.parent||parent?.owner===owner,'请核对续订记录')
  if(parent&&!parent.cancelled)check(p.start>parent.slots.at(-1).date,'续订首期应晚于原订购最后一期')
  const days=ranges(schedule,p.start,schedule.count,day)
  check(!data.subs.some(s=>s.owner===owner&&!s.cancelled&&s.store===p.store&&s.slots.some(x=>x.date===p.start&&x.offer.plan===p.plan&&JSON.stringify(x.offer.items)===JSON.stringify(pack.items))),'同日已有相同订购，请勿重复提交')
  const s={id:++db.seq,store:p.store,owner,hash,nonce,name,phone,community,created:day,mode:p.mode,...schedule,
    anchor:p.start,parent:p.parent||0,origin:who.origin||0,paused:false,cancelled:false,history:[],
    slots:days.map((date,i)=>({no:i+1,date,lead:schedule.lead,offer:pack}))}
  db.family=data
  data.subs.unshift(s)
  charge(db,s,s.slots,day)
  record(s,s.parent?'续订':'开始订购',day,pack.title+' · '+s.count+' 期')
  return s
}
export function manage(db,a,actor='',day=dateStr()){
  const s=find(db.family?.subs,a.id),p=a.p||{}
  check(s&&(!actor||s.owner===actor),'无法操作该订购')
  const slots=openSlots(s),first=slots[0]
  check(!s.cancelled&&first,'已没有可变更的期次，已生成订单请单独处理售后')
  const action=a.action
  const reset=x=>{delete x.error;delete x.checked}
  if(action==='cancel'){
    release(db,slots)
    for(const x of slots){x.cancelled=true;reset(x)}
    s.cancelled=true;s.paused=false
    record(s,'取消未出单期次',day,slots.length+' 期')
  }else if(action==='pause'){
    check(!s.paused,'已暂停')
    s.paused=true;record(s,'暂停',day)
  }else if(action==='resume'){
    check(s.paused,'当前未暂停')
    const days=ranges(s,p.start,slots.length,day)
    check(!s.slots.some(x=>x.order&&x.date>=p.start),'恢复日期须晚于已生成订单')
    slots.forEach((x,i)=>{x.date=days[i];reset(x)})
    s.anchor=p.start;s.paused=false;record(s,'恢复',day,'下期 '+p.start)
  }else if(action==='skip'){
    const x=slots.find(x=>x.no===p.no)
    check(x,'该期已处理，无法跳过')
    const old=x.date
    check(!s.slots.some(y=>y.no>x.no&&y.order),'后续期次已出单，请联系商家处理')
    for(const v of slots.filter(v=>v.no>=x.no)){
      v.date=following(s,v.date)
      check(valid(v.date),'日期超出范围');reset(v)
    }
    record(s,'跳过并顺延',day,old+' → '+x.date)
  }else if(action==='edit'){
    const pack=offer(db,p)
    const rule=terms({...p,count:slots.length,lead:find(db.family.plans,p.plan)?.lead??3})
    const days=ranges(rule,p.start,slots.length,day)
    check(!s.slots.some(x=>x.order&&x.date>=p.start),'修改日期须晚于已出单期次')
    const reprice=slots.some(x=>x.offer.price!==pack.price)
    if(reprice){
      check(int(pack.price*slots.length,1,100000000),'订购金额过大')
      release(db,slots)
    }
    Object.assign(s,{anchor:p.start,cycle:rule.cycle,step:rule.step,lead:rule.lead})
    slots.forEach((x,i)=>{x.offer=pack;x.date=days[i];x.lead=rule.lead;reset(x)})
    if(reprice)charge(db,s,slots,day)
    record(s,'修改套餐',day,pack.title+' · '+money(pack.price)+'/期'+(reprice?' · 未履约款原单待退，新价另付':''))
  }else throw Error('不支持的订购操作')
}
export function changeFamily(db,a,day=dateStr()){
  const {action,id,p={}}=a
  const data=db.family||emptyFamily()
  if(action==='plan'){
    const items=itemsOf(db,p.items)
    priceCheck(items,p.price)
    const plan={id:db.seq+1,title:word(p.title,24),active:true,price:p.price,items,...terms(p)}
    data.plans.unshift(plan);db.family=data;db.seq++
  }else if(action==='toggle'){
    const plan=find(data.plans,id)
    check(plan&&typeof a.active==='boolean','套餐不存在')
    plan.active=a.active
  }else if(action==='collect'||action==='repay'){
    const bill=find(data.bills,id)
    check(bill,'订购收款单不存在')
    const s=find(data.subs,bill.sub)
    if(action==='collect'){
      check(pendingBill(db,bill)&&a.amount===bill.amount&&!s.cancelled,'金额已变化、订购已暂停或已经付款')
      const slots=s.slots.filter(x=>x.bill===id)
      check(slots.length&&slots.every(x=>x.date>=day),'该期已过，请先调整提货日')
      check(find(db.stores,s.store)?.enabled,'自提点已停用')
      bill.status='paid';bill.paid=day
    }else{
      check(amount(a.amount)&&a.amount<=billDue(bill),'请核对本次待退金额，不能重复退款')
      bill.back+=a.amount
    }
    record(s,action==='collect'?'订购收款':'退回未履约款',day,'#'+id+' · '+money(a.amount))
  }else if(action==='retry'){
    const s=find(data.subs,id),x=s&&openSlots(s).find(x=>x.no===a.no)
    check(x?.error,'无待重试期次');delete x.checked;delete x.error
  }else manage(db,a,'',day)
}
export function nextDue(db,day=dateStr()){
  for(const s of db.family?.subs||[])if(!s.paused&&!s.cancelled){
    for(const x of s.slots)if(!x.order&&!x.cancelled&&x.checked!==day&&eligible(x,day)&&billFor(db,x.bill)?.status==='paid')
      return {sub:s.id,no:x.no}
  }
}
export function guardFamily(db,a){
  if(!db.family)return
  if(a.k==='stores'&&a.op==='delete')check(!db.family.subs.some(s=>s.store===a.id),'存在历史订购，请保留门店')
  if(a.k==='stores'&&a.p?.enabled===false)
    check(!db.family.subs.some(s=>s.store===a.id&&openSlots(s).length),'该店仍有未履约的定期订购，请先处理')
  if(a.op==='product'&&a.id){
    const p=find(db.products,a.id)
    for(const s of db.family.subs)for(const x of openSlots(s))for(const l of x.offer.items)if(l.kind===a.id)
      check(a.p.enabled!==false&&a.p.unit===l.unit&&(l.size?(a.p.packs||p.packs).some(k=>k.label===l.label&&k.size===l.size):!a.p.scale),'请先处理定期订购中的商品规格')
  }
}
// 每个销售单位保留一分，再按原销售小计分摊，余分只分配给前几个单位。
function priceRows(pack){
  const {items,price}=pack
  const extra=distribute(price-sum(items,x=>x.count),items.map(x=>(x.price-1)*x.count))
  return items.map((x,i)=>({...x,price:1+Math.floor(extra[i]/x.count),remainder:extra[i]%x.count,cap:x.count,preorder:true}))
}
export function issueOne(db,task,tools,day=dateStr()){
  const s=find(db.family.subs,task.sub),x=s?.slots.find(x=>x.no===task.no)
  check(x&&!s.paused&&!s.cancelled&&!x.order&&eligible(x,day)&&billFor(db,x.bill)?.status==='paid','当前期次不可生成订单')
  check(x.date>=day,'已过提货日，请调整剩余期次日期')
  const pack=x.offer
  for(const l of pack.items)spec(db,{...l,count:1})
  const list=priceRows(pack)
  const bySpec=new Map(list.map(l=>[key(l),l]))
  const pickup=x.date+'T00:00',end=shift(x.date,-1)+'T23:59'
  const g={id:++db.seq,title:'定期订购 #'+s.id+' · 第'+x.no+'期',start:shift(x.date,-1)+'T23:58',end,pickup,min:1,
    limit:sum(list,l=>l.count),hold:1,stores:[s.store],expenses:[],purchases:[],refunds:[],result:'won',closed:minute(),joined:[],
    items:list.map(({kind,label,size,price,cap})=>({kind,label,size,price,cap,preorder:true}))}
  const base=tools.allocate(db,{items:list,store:s.store,community:s.community,sum:baseAmount(list),date:x.date},g)
  const lines=[]
  for(const l of base){
    const r=bySpec.get(key({kind:l.kind,size:l.pack?.size||0,label:l.pack?.label||find(db.products,l.kind).unit}))
    const qty=saleQty(l),n=Math.min(qty,r.remainder)
    const add=(count,extra)=>{if(count)lines.push({...l,qty:stockQty(l.pack?.size||1,count),price:l.price+extra,...(l.pack?{pack:{...l.pack,count}}:{})})}
    add(n,1);add(qty-n,0);r.remainder-=n
  }
  check(lines.length<=20,'可用批次过于零散，请整理库存后重试')
  const p={store:s.store,customer:s.name,phone:s.phone,community:s.community,note:g.title+' · '+pack.title,date:x.date,status:'paid',lines}
  if(s.origin&&find(db.channels,s.origin)?.active)p.origin=s.origin
  tools.save(db,p)
  const o=db.orders[0]
  check(total(o).sum===pack.price,'套餐分摊金额不符')
  g.joined.push(o.id)
  db.campaigns.unshift(g)
  o.campaign=g.id;o.holdUntil=g.end
  o.family={sub:s.id,no:x.no,bill:x.bill}
  o.web=tools.identity(db,s)
  x.order=o.id;delete x.error;delete x.checked
  allocateDirect(db,[o])
  auditReservations(db)
  record(s,'生成订单',day,'第 '+x.no+' 期 · #'+o.id)
}
export function slotStatus(db,s,x){
  const o=find(db.orders,x.order),b=billFor(db,x.bill)
  if(o&&pendingRefund(db,o))return '待退款'
  if(o)return {paid:'备货中',packed:o.arrived?'待提货':'配送中',done:'已完成',refund:'已退款'}[o.status]
  if(x.cancelled)return '已取消'
  if(s.paused)return '已暂停'
  if(x.date<dateStr())return '待改期'
  if(x.error)return '出单异常'
  return b?.status==='paid'?'已付待出单':'待付款'
}
function fulfillmentItems(o){
  const rows=new Map()
  for(const l of remainingLines(o)){
    const item={kind:l.kind,name:l.name,unit:l.unit,size:l.pack?.size||0,label:l.pack?.label||l.unit}
    const k=key(item)
    item.count=+((rows.get(k)?.count||0)+saleQty(l)).toFixed(3)
    rows.set(k,item)
  }
  return [...rows.values()]
}
export function prep(db,store=0){
  const rows=[]
  for(const s of db.family?.subs||[])if(!store||s.store===store)for(const x of s.slots){
    const o=find(db.orders,x.order),b=billFor(db,x.bill)
    if(db.counterPage&&x.order&&!o)continue
    if(x.cancelled||!o&&(s.paused||b?.status!=='paid')||o&&['done','refund'].includes(o.status))continue
    const g=find(db.campaigns,o?.campaign)
    const items=o?fulfillmentItems(o):x.offer.items
    const line={store:s.store,sub:s.id,no:x.no,date:x.date,title:x.offer.title,status:slotStatus(db,s,x),goods:goodsText(items)}
    if(store){rows.push(line);continue}
    rows.push({...line,error:x.error,group:g?.id,order:x.order,needs:g?buyList(db,g):[],items})
  }
  return rows.sort((a,b)=>a.date.localeCompare(b.date)||a.store-b.store||a.sub-b.sub)
}
export function publicFamily(db,owner){
  const data=db.family||emptyFamily()
  const plans=data.plans.filter(p=>p.active).flatMap(p=>{
    try{for(const l of p.items)spec(db,l)}catch{return []}
    return [{...p,goods:goodsText(p.items),base:baseAmount(p.items)}]
  })
  const subs=data.subs.filter(s=>s.owner===owner).map(s=>{
    const {id,store,name,phone,community,mode,cycle,step,count,paused,cancelled,parent}=s
    const bills=data.bills.filter(b=>b.sub===id&&b.status!=='cancel').sort((a,b)=>a.id-b.id).map(b=>({id:b.id,status:b.status,amount:b.amount,back:b.back,due:billDue(b)}))
    const slots=s.slots.map(x=>({no:x.no,date:x.date,order:x.order,bill:x.bill,offer:x.offer,goods:goodsText(x.offer.items),status:slotStatus(db,s,x),cancelled:x.cancelled}))
    return {id,store,name,phone,community,mode,cycle,step,count,paused,cancelled,parent,bills,slots,
      point:find(db.stores,store)?.name,status:subStatus(s),next:openSlots(s)[0]?.no||0,cycleText:cycleText(s),
      renewal:cancelled?dateStr():following(s,slots.at(-1).date),
      unused:sum(openSlots(s),x=>billFor(db,x.bill)?.status==='paid'?x.offer.price:0),due:sum(bills,b=>b.due),unpaid:sum(bills,b=>b.status==='unpaid'?b.amount:0)}
  })
  return {plans,subs}
}
// 备份同时校验合同、各期、收款单和原订单，不能用汇总数代替逐笔关联。
export function readFamily(input,db,ids){
  const data=input.family
  if(data===undefined){
    check(!input.orders.some(o=>o.family),'缺少定期订购记录')
    return
  }
  check(data&&['plans','bills','subs'].every(k=>Array.isArray(data[k])),'订购备份不完整')
  const copy=structuredClone(data)
  const validItems=p=>{
    check(Array.isArray(p.items)&&int(p.items.length,1,10)&&new Set(p.items.map(key)).size===p.items.length,'订购商品缺失')
    word(p.title,40)
    for(const x of p.items){
      word(x.name);word(x.label,16);word(x.unit,16)
      check(find(db.products,x.kind)&&Number.isFinite(x.size)&&x.size>=0&&int(x.count)&&x.count*(x.size||1)<=99999&&int(x.price,1,1000000),'订购规格有误')
    }
    priceCheck(p.items,p.price)
  }
  for(const x of [...copy.plans,...copy.subs,...copy.bills]){
    check(int(x.id,1,db.seq)&&!ids.has(x.id),'订购备份编号重复')
    ids.add(x.id)
  }
  for(const p of copy.plans){terms(p);validItems(p);check(typeof p.active==='boolean','套餐状态有误')}
  const assigned=new Map(),orders=new Set(),nonces=new Set()
  for(const s of copy.subs){
    terms(s);word(s.name,32);word(s.community,50,false)
    check(int(s.parent,0,db.seq)&&typeof s.phone==='string'&&mobileKey(s.phone)===s.phone,'订购联系方式或续订信息有误')
    check(find(db.stores,s.store)&&mobileKey(s.phone)&&validOwner(s.owner)&&validOwner(s.hash)&&nonceOk(s.nonce)&&valid(s.created)&&valid(s.anchor),'订购关联有误')
    check(!nonces.has(s.owner+s.nonce)&&(!s.parent||s.parent<s.id&&find(copy.subs,s.parent)?.owner===s.owner),'重复或错误的续订记录')
    nonces.add(s.owner+s.nonce)
    check(['part','once'].includes(s.mode)&&typeof s.cancelled==='boolean'&&typeof s.paused==='boolean'&&Array.isArray(s.slots)&&s.slots.length===s.count&&Array.isArray(s.history),'订购期次或状态错误')
    for(const h of s.history){check(valid(h.day),'订购历史日期错误');word(h.kind);word(h.detail,200,false)}
    let last=''
    for(const [i,x] of s.slots.entries()){
      validItems(x.offer)
      check(int(x.offer.copies,1,50)&&(x.cancelled===undefined||x.cancelled===true)&&int(x.offer.plan,0,db.seq),'订购份数或套餐关联有误')
      check(x.no===i+1&&valid(x.date)&&x.date>last&&int(x.lead,0,14)&&(!x.offer.plan||find(copy.plans,x.offer.plan)),'订购日期或规格有误')
      last=x.date
      if(x.cancelled){check(s.cancelled&&!x.bill&&!x.order,'取消记录关联有误');continue}
      const b=find(copy.bills,x.bill)
      check(b&&b.sub===s.id&&b.status!=='cancel'&&(!s.cancelled||x.order),'期次收款单丢失')
      assigned.set(b.id,(assigned.get(b.id)||0)+x.offer.price)
      if(x.order){
        const o=find(db.orders,x.order),raw=find(input.orders,x.order)?.family
        check(o&&o.campaign&&o.date===x.date&&o.store===s.store&&o.web?.owner===s.owner&&o.web.phone===s.hash&&o.phone===s.phone&&b.status==='paid'&&raw?.bill===b.id&&raw?.sub===s.id&&raw?.no===x.no&&!orders.has(o.id),'订购订单归属错误')
        check(originalLines(o).reduce((n,l)=>n+saleQty(l)*l.price,0)===x.offer.price,'订购订单金额不符')
        for(const r of priceRows(x.offer)){
          const lines=originalLines(o).filter(l=>key(r)===key({kind:l.kind,size:l.pack?.size||0,label:l.pack?.label||l.unit}))
          check(sum(lines,saleQty)===r.count&&sum(lines,l=>l.price*saleQty(l))===r.count*r.price+r.remainder,'订购原单规格或分摊错误')
        }
        orders.add(o.id);o.family={sub:s.id,no:x.no,bill:b.id}
      }
    }
  }
  check(input.orders.every(o=>!o.family||orders.has(o.id)),'订购订单关联丢失')
  for(const b of copy.bills){
    const s=find(copy.subs,b.sub)
    check(s&&b.web?.owner===s.owner&&b.web.phone===s.hash&&b.web.nonce===s.nonce&&b.phone===s.phone&&valid(b.date)&&Number.isFinite(Date.parse(b.web.created)),'收款人与订购记录不一致')
    check(amount(b.amount)&&['unpaid','paid','cancel'].includes(b.status)&&int(b.released,0,b.amount)&&int(b.back,0,b.released)&&(b.status==='paid'?valid(b.paid):!b.back&&!b.released),'订购收退款有误')
    check((assigned.get(b.id)||0)+b.released===(b.status==='cancel'?0:b.amount),'订购收款与期次金额不符')
  }
  db.family=copy
}

