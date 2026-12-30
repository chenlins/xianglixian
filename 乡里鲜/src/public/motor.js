import {occupied} from './batches.js'
import {postCosts,tripNo,tripState,tripTotal} from './delivery.js'

export const modes={trip:'按趟',km:'按公里',order:'按订单',salary:'固定月薪'}
export const vehicleKinds={own:'自有',hire:'外包'}
export const fees=['加油','保养','维修','保险','外包车费','其他']
export const motorInternal=Symbol('verified-driver')
export const emptyMotor=()=>({version:1,vehicles:[],drivers:[],runs:[],months:[],outlays:[],bills:[]})
const check=(ok,text)=>{if(!ok)throw Error(text)}
const by=(xs,id)=>xs?.find(x=>x.id===id)
const norm=s=>s.replace(/\s+/g,'').toUpperCase()
const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
const int=(n,min=0,max=1e8)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const word=(s='',n=80,req=false)=>{
  check(typeof s==='string'&&s.trim().length<=n&&(!req||s.trim()),'请核对名称、凭证或备注')
  return s.trim()
}
const date=d=>{
  check(typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d&&d<=today(),'请填写不晚于今天的有效日期')
  return d
}
const validMonth=month=>date(month+'-01')
const sum=xs=>xs.reduce((a,n)=>a+n,0)
const unique=xs=>new Set(xs).size===xs.length
const same=(x,y)=>JSON.stringify(x)===JSON.stringify(y)
const get=(xs,id)=>{const v=by(xs,id);check(v,'档案或车次不存在');return v}
export const motorRun=(db,id)=>by(db.motor?.runs,id)
export function matched(db,t){
  const find=(xs,s)=>xs?.find(x=>norm(x.name)===norm(s))
  return {driver:find(db.motor?.drivers,t.driver),vehicle:find(db.motor?.vehicles,t.vehicle)}
}
function profile(p,vehicle){
  const name=word(p.name,32,true)
  check(typeof p.active==='boolean','请核对启用状态')
  const common={name,active:p.active,note:word(p.note,120)}
  if(vehicle){
    check(Object.hasOwn(vehicleKinds,p.kind),'车辆类型无效')
    return {...common,kind:p.kind,model:word(p.model,40),provider:word(p.provider,60,p.kind==='hire')}
  }
  check(Object.hasOwn(modes,p.mode)&&int(p.rate,1),'请核对司机计费方式与单价')
  return {...common,mode:p.mode,rate:p.rate,phone:word(p.phone,32)}
}
// Split an integer number of cents in trip order. Kilometre splits retain the original measured weights.
export function spread(amount,ids,weights=ids.map(()=>1)){
  if(!ids.length)return []
  const den=BigInt(sum(weights))
  let rest=amount
  const parts=ids.map((trip,i)=>{
    const v=BigInt(weights[i])*BigInt(amount),n=Number(v/den)
    rest-=n
    return {trip,n,tail:v%den}
  }).sort((a,b)=>a.tail===b.tail?a.trip-b.trip:a.tail>b.tail?-1:1)
  return parts.map((x,i)=>({trip:x.trip,amount:x.n+Number(i<rest)})).sort((a,b)=>a.trip-b.trip)
}
function monthRuns(m,x){
  return m.runs.filter(r=>r.mode==='salary'&&r.driver===x.driver&&r.day.slice(0,7)===x.month)
}
function wages(r,t){
  if(!r.driver||r.mode==='salary')return 0
  return r.mode==='km'?Math.round(r.rate*r.meters/1000):r.rate*(r.mode==='order'?t.load.length:1)
}
export function charges(db){
  const m=db.motor
  if(!m)return []
  const trips=new Map(db.trips?.map(t=>[t.id,t]))
  const lines=m.runs.filter(r=>r.driver&&r.mode!=='salary').map(r=>{
    const t=trips.get(r.id)
    return {key:'r'+r.id,driver:r.driver,date:r.day,title:tripNo(t),vehicle:t.vehicle,mode:r.mode,rate:r.rate,
      count:t.load.length,meters:r.meters,amount:wages(r,t),ready:r.done&&(r.mode!=='km'||r.meters>0&&!r.review),paid:0}
  })
  for(const x of m.months){
    const runs=monthRuns(m,x)
    lines.push({key:'m'+x.id,driver:x.driver,date:x.date,title:x.month+' 工资',mode:'salary',rate:x.amount,amount:x.amount,count:runs.length,ready:true,paid:0})
  }
  for(const x of db.losses||[])if(x.courier&&x.fee){
    lines.push({key:'h'+x.id,driver:x.courier,date:x.sent,title:'货损补送 HD'+x.id,vehicle:'补送',mode:'trip',rate:x.fee,
      count:1,meters:0,amount:x.fee,ready:!!x.signed,paid:0})
  }
  const map=new Map(lines.map(x=>[x.key,x]))
  for(const bill of m.bills)for(const l of bill.lines){
    const x=map.get(l.key)
    check(x&&x.driver===bill.driver&&x.ready&&int(l.amount,1)&&x.paid+l.amount<=x.amount,'司机结算超付或明细不匹配')
    x.paid+=l.amount
  }
  for(const loss of db.losses||[])for(const p of loss.payments)if(p.mode==='offset')for(const l of p.lines){
    const x=map.get(l.key)
    check(x?.ready&&x.driver===loss.driver&&x.date<=p.date&&int(l.amount,1)&&x.paid+l.amount<=x.amount,'司机赔偿抵扣超过可结金额或明细不符')
    x.paid+=l.amount;x.offset=(x.offset||0)+l.amount
  }
  return lines.map(x=>({...x,due:x.amount-x.paid})).sort((a,b)=>a.date.localeCompare(b.date)||a.key.localeCompare(b.key))
}
export function vehicleParts(m){
  const parts=new Map(m.runs.map(r=>[r.id,{fuel:0,other:0}]))
  for(const x of m.outlays)for(const v of x.parts)parts.get(v.trip)[x.kind==='加油'?'fuel':'other']+=v.amount
  return parts
}
function costMap(db){
  const m=db.motor,parts=vehicleParts(m)
  const trips=new Map(db.trips.map(t=>[t.id,t]))
  for(const r of m.runs)if(r.driver&&(!db.dispatchWindow||trips.has(r.id)))parts.get(r.id).labor=wages(r,trips.get(r.id)||get(db.trips,r.id))
  for(const x of m.months)for(const l of spread(x.amount,monthRuns(m,x).map(r=>r.id)))parts.get(l.trip).labor=l.amount
  return parts
}
export function motorGuard(db,a){
  const m=db.motor
  if(!m)return
  if(a.k==='expenses'&&a.id)check(![...m.months,...m.outlays].some(x=>x.expense===a.id),'费用已关联车辆或工资，请保留原始单据')
  if(a.op==='trip'&&a.action==='cost'){
    const r=by(m.runs,a.id),t=by(db.trips,a.id)
    if(r?.driver)check(a.costs.labor===t.costs.labor,'人工费由司机结算自动计算')
    if(r?.vehicle){
      check(a.costs.fuel===t.costs.fuel,'已建档车辆请在车辆费用登记加油')
      check(a.costs.other>=vehicleParts(m).get(r.id).other,'其他费用不能低于已分摊的车辆费用')
    }
  }
}
function loose(db,x,apply){
  const note=x.month?'月薪 · '+get(db.motor.drivers,x.driver).name+' · '+x.month:
    '车辆 · '+get(db.motor.vehicles,x.vehicle).name+' · '+x.kind+' · '+x.ref
  const p={date:x.date,amount:x.amount,category:'运输冷藏',note}
  if(apply){apply(db,{op:'save',k:'expenses',p});x.expense=db.seq}
  else{
    const e=get(db.expenses,x.expense)
    check(!e.channel&&Object.keys(p).every(k=>p[k]===e[k]),'车辆或工资费用不一致')
  }
}
export function refreshCosts(db,apply,extra=new Map()){
  const m=db.motor,values=costMap(db)
  const trips=new Map(db.trips.map(t=>[t.id,t]))
  for(const r of m.runs){
    if(db.dispatchWindow&&!trips.has(r.id))continue
    const t=trips.get(r.id)||get(db.trips,r.id),v=values.get(r.id),next={...t.costs}
    if(r.driver)next.labor=v.labor
    if(r.vehicle)next.fuel=v.fuel
    next.other+=extra.get(t.id)||0
    check(int(tripTotal({costs:next})),'车次费用超过上限')
    if(same(next,t.costs))continue
    t.changes.push({at:new Date(Date.now()+28800000).toISOString().slice(0,16),costs:t.costs,reason:'车辆费用或司机应付自动分摊'})
    t.costs=next
    postCosts(db,t,apply)
  }
}
function addMonth(db,d,month,apply){
  const m=db.motor
  validMonth(month)
  check(d.active&&d.mode==='salary'&&!m.months.some(x=>x.driver===d.id&&x.month===month),'已计月薪或司机未启用月薪')
  const x={id:++db.seq,driver:d.id,month,date:month+'-01',amount:d.rate,expense:0}
  m.months.push(x)
  if(!monthRuns(m,x).length)loose(db,x,apply)
  return x
}
export function motorDepart(db,t,apply){
  const {driver:d,vehicle:v}=matched(db,t)
  if(!d&&!v)return
  check(d?.active!==false&&v?.active!==false,'司机或车辆已停用，请重新排车')
  const m=db.motor,day=t.sent.slice(0,10),month=day.slice(0,7)
  const r={id:t.id,driver:d?.id||0,vehicle:v?.id||0,mode:d?.mode||'',rate:d?.rate||0,day,
    done:false,meters:0,review:false,source:'',note:'',plannedFuel:t.costs.fuel,plannedLabor:t.costs.labor}
  m.runs.push(r)
  if(d?.mode==='salary'){
    const x=m.months.find(z=>z.driver===d.id&&z.month===month)||addMonth(db,d,month,apply)
    r.rate=x.amount
    if(x.expense){db.expenses=db.expenses.filter(e=>e.id!==x.expense);x.expense=0}
  }
  refreshCosts(db,apply)
}
export function completion(db,lookup){
  const list=[]
  for(const r of db.motor?.runs||[])if(!r.done){
    const t=get(db.trips,r.id),x=lookup(t.id)
    if(occupied(db,t.id))continue
    if(!x.finished&&!['已签收','已终止'].includes(tripState(db,t)))continue
    const meters=x.distance||0
    const review=!meters||!!x.gaps||t.back||db.transit?.moves.some(m=>m.idle&&m.to===t.id)||x.partial||t.km>0&&(meters<t.km*500||meters>t.km*2000)
    list.push({id:t.id,meters,review:!!review})
  }
  return list
}
function voucher(p,m){
  const ref=word(p.ref,60,true)
  check(![...m.bills,...m.outlays].some(x=>norm(x.ref)===norm(ref)),'该付款凭证已登记')
  check(int(p.amount,1),'请填写正确的金额')
  return {date:date(p.date),amount:p.amount,ref,note:word(p.note,120)}
}
function outlay(p,m){
  const vehicle=get(m.vehicles,p.vehicle).id
  check(fees.includes(p.kind)&&int(p.ml,0,1e7)&&int(p.odometer,0,1e10)&&(!p.ml||p.kind==='加油'),'车辆费用类别、加油量或里程表不正确')
  const ids=p.trips
  check(Array.isArray(ids)&&unique(ids)&&ids.every(id=>get(m.runs,id).vehicle===vehicle),'请核对关联车次与车辆')
  check(['equal','km'].includes(p.split),'请选择分摊依据')
  const weights=ids.map(id=>p.split==='equal'?1:get(m.runs,id).meters)
  check(weights.every(n=>n>0)&&(p.split==='equal'||ids.every(id=>!get(m.runs,id).review)),'按公里分摊需先核定各趟里程')
  return {vehicle,kind:p.kind,ml:p.ml,odometer:p.odometer,split:p.split,trips:ids,parts:spread(p.amount,ids,weights)}
}
function pay(db,p){
  const m=db.motor,v=voucher(p,m)
  const chosen=p.keys
  check(Array.isArray(chosen)&&chosen.length&&unique(chosen),'请选择未结清的费用')
  const rows=charges(db).filter(x=>chosen.includes(x.key))
  check(rows.length===chosen.length&&rows.every(x=>x.driver===p.driver&&x.ready&&x.due>0&&x.date<=p.date),'请核对司机、里程、付款日期及待结明细')
  let left=p.amount
  const lines=[]
  for(const x of rows){
    const amount=Math.min(left,x.due)
    if(amount)lines.push({key:x.key,amount})
    left-=amount
  }
  check(!left,'付款不能超过所选待结金额')
  m.bills.push({id:++db.seq,...v,driver:p.driver,lines})
}
export function motorChange(db,a,apply){
  const m=db.motor??=emptyMotor(),p=a.p||{}
  if(['vehicle','driver'].includes(a.action)){
    const list=a.action==='vehicle'?m.vehicles:m.drivers
    const v=profile(p,a.action==='vehicle')
    check(!list.some(x=>x.id!==a.id&&norm(x.name)===norm(v.name)),'车牌或司机标识重复，请给同名司机加编号')
    if(a.id){
      const old=get(list,a.id)
      check(old.name===v.name,'车牌和司机标识不可更换，可停用再新建')
      Object.assign(old,v)
    }else list.push({id:++db.seq,...v})
    return
  }
  if(a.action==='pay')return pay(db,p)
  if(a.action==='batch'){
    const ref=word(p.ref,40,true)
    check(!m.bills.some(x=>x.batch&&norm(x.batch)===norm(ref)),'该批次已登记')
    check(Array.isArray(p.keys)&&p.keys.length&&unique(p.keys),'请选择待付账单')
    const chosen=new Set(p.keys),all=charges(db).filter(x=>chosen.has(x.key))
    check(all.length===chosen.size&&all.every(x=>x.ready&&x.due>0)&&p.amount===sum(all.map(x=>x.due)),'批次金额或结算状态已变化')
    const people=[...new Set(all.map(x=>x.driver))]
    check(people.length>=2,'请至少选择两名司机，单人请使用批量结算')
    for(const driver of people){
      const rows=all.filter(x=>x.driver===driver)
      pay(db,{...p,driver,amount:sum(rows.map(x=>x.due)),keys:rows.map(x=>x.key),ref:ref+'-'+driver})
      m.bills.at(-1).batch=ref
    }
    return
  }
  if(a.action==='receipt'){
    const x=get(m.bills,a.id)
    check(a[motorInternal]===x.driver&&!x.receipt,'付款单已回复或司机不符')
    check(['ok','issue'].includes(p.status),'请核对回复')
    x.receipt={status:p.status,note:word(p.note,120,p.status==='issue'),date:today()}
    return
  }
  if(a.action==='resolve'){
    const x=get(m.bills,a.id)
    check(x.receipt?.status==='issue'&&!x.resolution,'没有待处理的异议')
    x.resolution=word(p.note,120,true)
    return
  }
  if(a.action==='salary')return addMonth(db,get(m.drivers,a.id),p.month,apply)
  if(a.action==='outlay'){
    const v=voucher(p,m)
    const x={id:++db.seq,...v,...outlay(p,m),expense:0}
    m.outlays.push(x)
    if(!x.parts.length)loose(db,x,apply)
    else refreshCosts(db,apply,new Map(x.kind==='加油'?[]:x.parts.map(s=>[s.trip,s.amount])))
    return
  }
  if(a.action==='distance'){
    const r=get(m.runs,a.id)
    check(r.done&&int(p.meters,1,1e7),'请在配送结束后填写实际里程')
    check(r.mode!=='km'||!charges(db).find(l=>l.key==='r'+r.id)?.paid,'已结算车次不可更改里程')
    check(!m.outlays.some(x=>x.split==='km'&&x.trips.includes(r.id)&&r.meters!==p.meters),'已有按公里分摊的凭证，里程锁定')
    Object.assign(r,{source:'manual',review:false,meters:p.meters,note:word(p.note,120,true)})
  }else if(a.action==='complete'&&a[motorInternal]){
    for(const x of a[motorInternal]){
      const r=get(m.runs,x.id)
      check(!r.done&&int(x.meters),'轨迹里程有误或已完结')
      Object.assign(r,{done:true,meters:x.meters,review:x.review,source:x.meters?'gps':'missing'})
    }
  }else throw Error('未知车辆业务')
  refreshCosts(db,apply)
}
export function motorCash(db,t,parts){
  const r=motorRun(db,t.id)
  return tripTotal(t)-(r?.driver?t.costs.labor:0)-(r?.vehicle?t.costs.fuel+parts.get(t.id).other:0)
}
// Recalculate all amounts before accepting a company backup. No phone binding is exported.
export function readMotor(input,db,ids){
  if(input.motor===undefined)return
  const raw=input.motor,m=emptyMotor()
  check(raw?.version===1&&['vehicles','drivers','outlays','runs','months','bills'].every(k=>Array.isArray(raw[k])),'车辆管理备份不完整')
  const register=id=>{check(int(id,1,db.seq)&&!ids.has(id),'车辆或结算编号重复');ids.add(id);return id}
  for(const k of ['drivers','vehicles'])for(const x of raw[k]){
    const y=profile(x,k==='vehicles')
    check(!m[k].some(v=>norm(v.name)===norm(y.name)),'司机或车辆重复')
    m[k].push({id:register(x.id),...y})
  }
  db.motor=m
  for(const x of raw.runs){
    const {id,driver,vehicle,rate,day,mode,done,review,meters,source,plannedFuel,plannedLabor}=x
    const t=get(db.trips,id)
    check(t.sent&&!by(m.runs,id)&&day===t.sent.slice(0,10)&&(driver||vehicle)&&int(driver)&&int(vehicle),'车次结算档案无效')
    check(driver?norm(get(m.drivers,driver).name)===norm(t.driver)&&Object.hasOwn(modes,mode)&&int(rate,1):rate===0&&mode==='','车次司机或计费错误')
    check(!vehicle||norm(get(m.vehicles,vehicle).name)===norm(t.vehicle),'车牌不匹配')
    check(typeof done==='boolean'&&typeof review==='boolean'&&int(meters)&&int(plannedFuel)&&int(plannedLabor),'里程或估算有误')
    check(done?(meters?['gps','manual'].includes(source):source==='missing'&&review):!meters&&!source&&!review,'里程凭据不匹配')
    m.runs.push({id,driver,vehicle,mode,rate,day,done,meters,review,source,note:word(x.note,120,source==='manual'),plannedFuel,plannedLabor})
  }
  const linked=new Set([...(db.trips||[]).flatMap(t=>t.expenses?.map(e=>e.id)||[]),...(db.campaigns||[]).flatMap(g=>g.expenses)])
  const auditExpense=(x,separate)=>{
    if(!separate){check(x.expense===0,'车次费用重复');return}
    check(!linked.has(x.expense),'车辆或月薪费用重复')
    linked.add(x.expense);loose(db,x)
  }
  for(const x of raw.months){
    const {driver,month,amount,expense}=x
    check(get(m.drivers,driver)&&int(amount,1)&&x.date===validMonth(month)&&!m.months.some(y=>y.driver===driver&&y.month===month),'月薪重复或日期错误')
    const y={id:register(x.id),driver,month,amount,expense,date:x.date}
    m.months.push(y);auditExpense(y,!monthRuns(m,y).length)
  }
  for(const r of m.runs)if(r.mode==='salary')check(m.months.some(x=>x.driver===r.driver&&x.amount===r.rate&&x.month===r.day.slice(0,7)),'缺少车次月薪')
  for(const x of raw.outlays){
    const v=voucher(x,m),o=outlay(x,m)
    check(same(o.parts,x.parts),'车辆费用分摊不符')
    const y={id:register(x.id),...v,...o,expense:x.expense}
    m.outlays.push(y);auditExpense(y,!o.parts.length)
  }
  const costs=costMap(db)
  for(const r of m.runs){
    const c=get(db.trips,r.id).costs,v=costs.get(r.id)
    check((!r.driver||c.labor===v.labor)&&(!r.vehicle||c.fuel===v.fuel&&c.other>=v.other),'司机与车辆成本和车次不符')
  }
  for(const x of raw.bills){
    const v=voucher(x,m)
    check(Array.isArray(x.lines)&&x.lines.length&&unique(x.lines.map(l=>l.key))&&sum(x.lines.map(l=>l.amount))===v.amount,'司机付款明细不符')
    const y={id:register(x.id),...v,driver:get(m.drivers,x.driver).id,lines:x.lines.map(({key,amount})=>({key,amount}))}
    if(x.batch){
      y.batch=word(x.batch,40,true)
      check(y.ref===y.batch+'-'+y.driver,'批次凭证不一致')
    }
    if(x.receipt){
      const {status,note}=x.receipt
      check(['ok','issue'].includes(status)&&x.receipt.date>=v.date,'司机回执错误')
      y.receipt={status,note:word(note,120,status==='issue'),date:date(x.receipt.date)}
      if(x.resolution){check(status==='issue','没有异议');y.resolution=word(x.resolution,120,true)}
    }
    m.bills.push(y)
  }
  const rows=charges(db)
  for(const b of m.bills)for(const l of b.lines)check(rows.find(x=>x.key===l.key).date<=b.date,'司机付款过早')
}
