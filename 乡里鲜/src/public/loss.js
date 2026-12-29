import {returnState,planDamage,planReturn} from './returns.js'
import {countable} from './packs.js'
import {lineValue} from './stock.js'
import {onBoard,rowKey,passed,dispatchRows,partsOf,occupied} from './batches.js'
import {minute} from './campaigns.js'
import {offsetClaim} from './purchases.js'
import {payers,sharesOf,paidBy,owedBy,apportion} from './liability.js'
import {charges} from './motor.js'
export const reasons={damage:'运输破损',lost:'丢失',short:'少货',wrong:'错货',quality:'质量问题'}
export const parties={driver:'司机',store:'门店',warehouse:'仓库',supplier:'供应商',carrier:'承运方',company:'公司承担'}
export const stages={open:'待核实',review:'待处理',sent:'补送中',delivered:'待补送签收',closed:'已办结',rejected:'未认定'}
export const remedies={refund:'货损退款',back:'退货回库退款',resend:'补送',accept:'已协商处理'}
export const verifiedLoss=Symbol('verified-loss')
const check=(ok,text)=>{if(!ok)throw Error(text)}
const by=(xs,id)=>xs?.find(x=>x.id===id)
const ms=n=>Math.round(n*1000)
// 计重商品按同批次的累计进价差额计损，分成多项上报与后台二次拆分都不多记尾差。
const lossCost=(cost,prior,qty)=>lineValue(cost,(prior+qty)/1000)-lineValue(cost,prior/1000)
const integer=(n,min=0,max=1e10)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const clean=(s,n=160)=>{check(typeof s==='string'&&s.trim()&&s.trim().length<=n,'请填写 1 到 '+n+' 字的说明');return s.trim()}
const day=()=>minute().slice(0,10)
const events=(x,label)=>x.events.push({at:minute(),label})
export const unsettled=x=>!['closed','rejected'].includes(x.state)
export const lossHold=(b,id)=>b.losses?.some(x=>x.order===id&&unsettled(x))
export const recovered=x=>x.payments.reduce((s,v)=>s+v.amount,0)
export const outstanding=x=>(x.due||0)-recovered(x)
export const orderLosses=(b,id)=>(b.losses||[]).filter(x=>x.order===id)
export const lossText=x=>'HD'+x.id+' · '+reasons[x.reason]+' · '+x.product+' × '+x.qty+x.unit+' · '+stages[x.state]+(x.remedy?' · '+(x.scrap?wishes[x.remedy==='refund'?'scrap':'discard']:remedies[x.remedy]):'')+(x.refund?' ¥'+(x.refund/100).toFixed(2):'')
export function externalLoss(x,role){
  return {id:x.id,batchId:x.batchId||0,text:lossText(x),state:x.state,at:x.events.at(-1).at,reply:x.reply||'',canReceive:role==='store'&&x.state==='delivered'}
}
export function lossOptions(b,o,tripId=0){
  if(!o||!['packed','done'].includes(o.status)||lossHold(b,o.id))return []
  const list=orderLosses(b,o.id).filter(x=>x.state!=='rejected')
  const trips=(b.trips||[]).filter(t=>t.sent&&!t.cancelled&&t.load.some(l=>l.id===o.id&&!passed(b,t,rowKey(l))))
  if(tripId&&!trips.some(t=>t.id===tripId))return []
  const out=[],state=returnState(o),parts=partsOf(b,o)
  for(const t of trips.length?trips:[null]){
    if(tripId&&t?.id!==tripId||t&&occupied(b,t.id))continue
    const l=t?.load.find(l=>l.id===o.id),key=l?rowKey(l):''
    if(tripId&&!onBoard(b,t,l))continue
    const part=parts.find(p=>p.key===key),indices=part?dispatchRows(o).map(v=>v.index):[]
    for(const [i,line] of o.lines.entries()){
      const r=state.rows[i]
      if(!r)continue
      const used=list.filter(x=>x.line===i&&x.key===key).reduce((n,x)=>n+ms(x.qty),0)
      const cap=part?part.cuts[indices.indexOf(i)]||0:ms(line.qty)
      const max=Math.min(cap-used,ms(r.eligible))/1000
      if(max>0)out.push({trip:t?.id||0,key,line:i,max,unit:line.unit,whole:countable(line.unit),
        pack:line.pack?.size||0,packName:line.pack?.label||'',label:(key?key+' · ':'')+line.name+(line.pack?'（'+line.pack.size+line.unit+'/'+line.pack.label+'）':'')+' · 可报 '+max+line.unit})
    }
  }
  return out
}
export const wishes={resend:'补送',refund:'退款不回库',scrap:'退货报损并退款',back:'验收回库退款',discard:'协商退货报损（不退款）'}
export const groupOf=x=>x.batchId||x.id
export const groupRows=(b,id)=>(b.losses||[]).filter(x=>groupOf(x)===id)
export function lossTotals(rows){
  const sum=f=>rows.reduce((s,x)=>s+f(x),0)
  return {count:rows.length,estimate:sum(x=>x.state==='rejected'?0:x.amount),
    damage:sum(x=>x.written?x.amount:0),due:sum(x=>x.due||0),received:sum(recovered),balance:sum(outstanding),
    refund:sum(x=>x.refund||0),freight:sum(x=>x.fee||0),resend:rows.filter(x=>x.remedy==='resend').length,
    pending:rows.filter(unsettled).length,closed:rows.filter(x=>!unsettled(x)).length}
}
export function publicGroups(rows){
  const groups=new Map()
  for(const x of rows)if(x.batchId){
    if(!groups.has(x.batchId))groups.set(x.batchId,[])
    groups.get(x.batchId).push(x)
  }
  return [...groups].map(([id,xs])=>{
    const t=lossTotals(xs)
    return {id,order:xs[0].order,text:'联合单 HD'+id+' · 已处理 '+t.closed+'/'+t.count+' 项 · 补送 '+t.resend+' 项 · 退款 ¥'+(t.refund/100).toFixed(2)}
  })
}
const validClaim=(x,party,amount)=>integer(amount,0,x.amount)&&(!amount||party!=='company'&&(party!=='driver'||!!x.driver))
export function reportLoss(b,o,a,source){
  check(['driver','customer','store','admin'].includes(source),'上报来源错误')
  const rows=a.items===undefined?[a]:a.items
  check(Array.isArray(rows)&&rows.length&&rows.length<=20,'每单请选择 1 至 20 项异常')
  const options=lossOptions(b,o,source==='driver'?a.trip:0),seen=new Set(),used=new Map(),byBatch=new Map()
  const state=options.length?returnState(o):null
  const first=b.seq+1
  const entries=rows.map((p,i)=>{
    check(p&&Object.hasOwn(reasons,p.reason),'请选择异常类型')
    const trip=source==='driver'?a.trip:p.trip
    const opt=options.find(x=>x.line===p.line&&x.trip===trip&&(!p.key||p.key===x.key))
    check(opt&&(!a.items||(!p.order||p.order===o.id)&&p.trip===trip&&p.key===opt.key),'请核对订单、车次、批次和当前状态，不可跨单上报')
    const k=opt.key+'/'+p.line
    const signature=JSON.stringify([k,p.reason,p.wish||'',p.qty,clean(p.note)])
    check(!seen.has(signature),'同一批次存在完全相同的异常，请合并数量')
    seen.add(signature)
    const qty=ms(p.qty)
    byBatch.set(k,(byBatch.get(k)||0)+qty)
    check(byBatch.get(k)<=ms(opt.max),'同一批次商品的异常总数超过可报数量')
    used.set(p.line,(used.get(p.line)||0)+qty)
    check(Number.isFinite(p.qty)&&qty>0&&qty/1000===p.qty&&p.qty<=opt.max&&(!opt.whole||Number.isInteger(p.qty))&&used.get(p.line)<=ms(state.rows[p.line].eligible),'请核对异常数量与单位')
    if(p.wish)check(Object.hasOwn(wishes,p.wish),'请核对期望处理方式')
    const l=o.lines[p.line],t=by(b.trips,opt.trip),driver=by(b.motor?.runs,opt.trip)?.driver||0
    const row={id:first+i,order:o.id,source,store:o.store,trip:opt.trip,key:opt.key,driver,vehicle:t?.vehicle||'',
      product:l.name,line:p.line,unit:l.unit,qty:p.qty,cost:l.cost,amount:lineValue(l.cost,p.qty),lot:l.lot||0,
      state:'open',reason:p.reason,note:clean(p.note),photo:!!p.image,events:[],payments:[]}
    if(byBatch.get(k)>qty){
      row.prior=byBatch.get(k)-qty
      row.amount=lossCost(row.cost,row.prior,qty)
    }
    if(rows.length>1)Object.assign(row,{batchId:first,batchSize:rows.length})
    if(p.wish)row.wish=p.wish
    events(row,'提交异常')
    return row
  })
  b.seq+=entries.length
  ;(b.losses??=[]).unshift(...entries)
  return entries[0]
}

// 保留第一项的原编号。拆出项引用原上报和照片，按累计数量取整，保证分拆前后成本分毫一致。
function expand(work,a){
  const rows=groupRows(work,a.batchId),lines=a.lines
  check(rows.length&&rows.every(x=>x.order===a.id&&x.state==='open'),'请刷新货损单，不能跨单或重复处理')
  check(Array.isArray(lines)&&lines.length>=rows.length&&lines.length<=20&&lines.every(v=>v&&by(rows,v.lossId)),'请逐项处理全部异常，最多 20 项')
  const decisions=[]
  for(const row of rows){
    const parts=lines.filter(v=>v.lossId===row.id),original=structuredClone(row)
    let used=0,amount=0
    check(parts.length,'请勿遗漏原上报项目')
    for(const [i,v] of parts.entries()){
      const qty=v.qty??(parts.length===1?original.qty:null)
      check(Number.isFinite(qty)&&qty>0&&ms(qty)/1000===qty&&(!countable(row.unit)||Number.isInteger(qty)),'请检查拆分数量和计量单位')
      used+=ms(qty)
      check(used<=ms(original.qty),'拆分数量超过上报数量')
      const x=i?structuredClone(original):row
      if(i){x.id=++work.seq;work.losses.splice(work.losses.indexOf(row)+i,0,x)}
      x.batchId=a.batchId;x.batchSize=lines.length
      if(parts.length>1){
        x.sourceId=original.id;x.sourceQty=original.qty;x.qty=qty
        const subtotal=lossCost(x.cost,x.prior||0,used)
        x.amount=subtotal-amount;amount=subtotal
        events(x,'原 HD'+original.id+' · '+original.qty+x.unit+' 中处理 '+qty+x.unit)
      }
      decisions.push({...v,lossId:x.id})
    }
    check(used===ms(original.qty),'每项拆分数量合计须等于原上报数量')
  }
  return decisions
}
// 联合单在同一份账本副本上依次执行原有售后命令。全部成功后只提交一次账本、一次资金差额。
export function processLossBatch(b,a,step,preview=false){
  const work=structuredClone(b),lines=expand(work,a)
  const identity={[verifiedLoss]:{role:'batch'}}
  // 先验证补送库存，避免用同一单待验收的回库货物补送。
  const arranged=[...lines].sort((l,r)=>Number(r.method==='resend')-Number(l.method==='resend')||l.lossId-r.lossId)
  for(const v of arranged){
    const x=by(work.losses,v.lossId),id=x.id
    try{
      const note=clean(v.note)
      if(v.method==='reject'){
        check(!v.due,'未认定不能登记赔偿')
        lossChange(work,{action:'reject',id,note,...identity})
        continue
      }
      check(Object.hasOwn(wishes,v.method),'请选择处理方式')
      check(v.method!=='back'||!v.due&&v.party!=='shared','合格回库不登记商品赔偿')
      lossChange(work,{action:'review',id,party:v.party,due:v.due,shares:v.shares,splitMode:v.splitMode,note,...identity})
      if(['scrap','discard'].includes(v.method)){
        check(v.checked===true,'请核实实物已收回并隔离报损')
        x.scrap=true;x.disposal=clean(v.disposal)
        events(x,'退回实物已隔离，不回可售库存')
        if(v.method==='discard'){
          check(v.agreed===true,'须与顾客协商确认不退款')
          x.written=true;x.state='closed';x.remedy='accept';x.reply='协商退货报损，不退款'
          events(x,x.reply);continue
        }
      }
      const action=lossAction(work,{lossId:id,method:v.method==='scrap'?'refund':v.method,lot:v.lot,
        courier:v.courier,fee:v.fee,packed:v.packed,checked:v.checked})
      step(work,{...action,...identity})
    }catch(e){throw Error(x.product+'（HD'+id+'）'+e.message)}
  }
  const results=groupRows(work,a.batchId),t=lossTotals(results)
  sync(work,by(work.orders,a.id))
  if(preview)return {rows:results,totals:t}
  check(a.amount===t.refund,'合计退款金额已变化，请重新核对')
  Object.assign(b,work)
}
export function guardLoss(b,a){
  if(!b.losses?.length)return
  if(a.k==='orders'&&['save','delete'].includes(a.op)&&a.id)check(!orderLosses(b,a.id).length,'该订单有货损记录，请保留原单')
  if(a.op==='move'&&['paid','done'].includes(a.to))check(!a.ids.some(id=>lossHold(b,id)),'请先处理配送货损，再核销或撤回')
  if(a.op==='relay'&&a.action==='offer')check(!b.losses.some(x=>unsettled(x)&&a.p.keys.includes(x.key)),'调度包含尚未处理的货损')
  if(['refund','returnItems','service','pickupManage','weigh','unweigh'].includes(a.op)&&lossHold(b,a.id)){
    check(['service','returnItems'].includes(a.op)&&a.lossId,'该订单有未办结的配送货损，请从货损管理处理')
  }
}
function sync(b,o){
  const rows=orderLosses(b,o.id)
  o.lossCredit=rows.reduce((s,x)=>s+recovered(x),0)
  o.lossFee=rows.reduce((s,x)=>s+(x.fee||0),0)
}
export function lossAction(b,p){
  const x=by(b.losses,p.lossId),o=by(b.orders,x?.order)
  check(o&&x.state==='review','请先确认责任，或刷新已处理的记录')
  const note='配送货损 HD'+x.id+' · '+reasons[x.reason]
  const base={id:o.id,lossId:x.id,note}
  const l=o.lines[x.line]
  if(p.method==='resend'){
    const ship={lot:p.lot||0,supplier:l.supplier,cost:l.cost,batch:l.batch||'',packed:!!p.packed,note}
    check(Number.isSafeInteger(p.courier)&&by(b.motor?.drivers,p.courier)?.active,'请选择已启用的补送司机')
    check(integer(p.fee,0,1e8),'补送费用无效')
    return {...base,op:'service',kind:'resend',action:'send',index:x.line,qty:x.qty,ship,courier:p.courier,fee:p.fee}
  }
  if(p.method==='back'){
    check(!x.written&&['wrong','short'].includes(x.reason)&&p.checked===true,'仅允许验收合格的找回货物或错货退回原批次')
    const count=l.pack?ms(x.qty)/ms(l.pack.size):x.qty
    const items=[{index:x.line,qty:count,restock:true}]
    const plan=planReturn(o,{items,note})
    check(plan.event.items[0].base===x.qty,'仅可完整退回对应销售规格')
    return {...base,op:'returnItems',items,amount:plan.event.amount,checked:true}
  }
  check(p.method==='refund','请核对处理类型')
  const plan=planDamage(o,x.line,x.qty,note)
  return {...base,op:'service',kind:'damage',index:x.line,qty:x.qty,amount:plan.event.amount}
}
export function checkAction(b,a){
  check(!by(b.losses,a.lossId)?.batchId||a[verifiedLoss]?.role==='batch','请整单处理多商品货损')
  const method=a.op==='returnItems'?'back':a.kind==='resend'?'resend':'refund'
  const expected=lossAction(b,{...a,method,lot:a.ship?.lot,packed:a.ship?.packed})
  for(const k of Object.keys(expected))check(JSON.stringify(a[k])===JSON.stringify(expected[k]),'请刷新货损处理数据')
  check(!a.caseId&&!a.target&&!a.targets&&!a.sources&&!a.materials?.length,'请单独处理该笔货损')
}
export function finishAction(b,a){
  const x=by(b.losses,a.lossId),o=by(b.orders,x.order)
  x.remedy=a.op==='returnItems'?'back':a.kind==='resend'?'resend':'refund'
  if(x.remedy==='resend'){
    x.courier=a.courier;x.fee=a.fee;x.service=o.services.at(-1).id;x.state='sent'
    x.sent=day()
  }else{
    x.refund=a.amount;x.returnNo=o.returns.length;x.state='closed'
    if(x.remedy==='back')x.due=0
  }
  if(x.remedy!=='back')x.written=true
  x.reply=(x.scrap?wishes.scrap:remedies[x.remedy])+'已登记'
  events(x,remedies[x.remedy]);sync(b,o)
}
export function lossChange(b,a){
  const actor=a[verifiedLoss]
  if(a.action==='report')return reportLoss(b,by(b.orders,a.id),a,actor?.role||'admin')
  const x=by(b.losses,a.id)
  check(x,'货损单不存在')
  if(x.batchId&&['review','reject','write','accept'].includes(a.action))check(actor?.role==='batch','请整单处理多商品货损')
  const o=by(b.orders,x.order)
  if(a.action==='review'){
    check(x.state==='open'&&(Object.hasOwn(parties,a.party)||a.party==='shared'&&actor?.role==='batch'),'请核对货损和责任方')
    check(validClaim(x,a.party,a.due),'赔偿不得超过进价损失，司机须关联原车次，公司自担不计赔偿')
    if(a.party==='shared'){
      x.splitMode=a.splitMode
      x.shares=apportion(a.due,a.splitMode,a.shares)
      for(const s of x.shares)check(validClaim(x,s.party,s.amount),'司机须关联原车次，分摊不得超过损失')
    }
    if(a.due&&(a.party==='supplier'||x.shares?.some(s=>s.party==='supplier')))check(by(b.suppliers,o.lines[x.line].supplier),'未关联原供应商')
    x.party=a.party;x.due=a.due;x.finding=clean(a.note);x.state='review'
    events(x,'认定 · '+sharesOf(x).map(s=>parties[s.party]).join('、'))
  }else if(a.action==='reject'){
    check(x.state==='open','该异常已经处理')
    x.state='rejected';x.reply=clean(a.note);events(x,'未认定')
  }else if(a.action==='write'){
    check(x.state==='review'&&!x.written,'请勿重复报损')
    x.written=true;x.disposal=clean(a.note);events(x,'报损登记')
  }else if(a.action==='accept'){
    check(x.state==='review'&&x.written&&o.arrived,'到店后请先登记报损并核实顾客处理结果')
    x.remedy='accept';x.state='closed';x.reply=clean(a.note);events(x,'已协商办结')
  }else if(a.action==='deliver'){
    check(x.state==='sent','补送单状态已变化')
    x.state='delivered';x.proof=clean(a.note);events(x,'补送已交货')
  }else if(a.action==='sign'){
    check(x.state==='delivered'&&actor?.role==='store'&&actor.store===o.store,'请由对应门店验收补送')
    x.state='closed';x.signed=day();x.reply='补送货物已由门店签收';events(x,'补送签收')
  }else if(a.action==='reply'){
    check(actor?.role==='driver'&&x.driver&&owedBy(x,'driver')>0&&!x.replyDriver&&['confirm','dispute'].includes(a.answer),'该笔赔偿不可确认')
    x.replyDriver=a.answer;x.driverNote=clean(a.note);events(x,a.answer==='confirm'?'司机确认赔偿':'司机提出异议')
  }else if(a.action==='amend'){
    check(x.due>0&&integer(a.due,recovered(x),x.amount)&&a.due<=x.due&&!x.payments.length,'仅可在未收款前核减赔偿')
    if(x.shares){
      const revised=!a.due?[]:a.shares?.length===1&&a.shares[0].amount===a.due?[{party:a.shares[0].party,amount:a.due}]:apportion(a.due,'amount',a.shares)
      check(revised.every(s=>s.amount<=owedBy(x,s.party)),'重新核定只可核减原有各方赔偿')
      if(revised.length>1){x.splitMode='amount';x.shares=revised}
      else{delete x.shares;delete x.splitMode;x.party=revised[0]?.party||'company'}
    }
    x.due=a.due;x.amend=clean(a.note)
    delete x.driverNote;delete x.replyDriver;events(x,'重新核定赔偿')
  }else if(a.action==='collect'){
    check(x.state==='closed'&&x.due>0&&integer(a.amount,1,outstanding(x)),'请核对已办结货损和剩余应赔金额')
    const ref=clean(a.ref,60)
    check(!b.losses.some(r=>r.payments.some(p=>p.ref===ref)),'赔偿凭证号已登记')
    const party=a.party??x.party
    check(payers.includes(party)&&a.amount<=owedBy(x,party),'该责任方剩余应赔不足')
    const p={id:++b.seq,ref,date:day(),amount:a.amount,mode:a.mode,party}
    if(a.mode==='supplierOffset'){
      check(party==='supplier'&&a.confirmed===true,'须确认供应商同意抵扣')
      offsetClaim(b,o.lines[x.line].supplier,x.id,p)
    }else if(a.mode==='offset'){
      check(party==='driver'&&x.replyDriver==='confirm','抵扣前须由司机本人确认赔偿')
      const rows=charges(b).filter(l=>l.driver===x.driver&&l.ready&&l.due&&l.date<=day())
      let left=p.amount
      p.lines=[]
      for(const r of rows){
        if(!left)break
        const amount=Math.min(left,r.due)
        p.lines.push({key:r.key,amount});left-=amount
      }
      check(!left,'司机可结费用不足，请减少抵扣金额')
    }else check(a.mode==='cash'&&integer(a.fundAccount,1),'请选择实际收到赔偿款的资金账户')
    x.payments.push(p)
    events(x,parties[party]+' · '+(p.mode==='cash'?'收到赔偿':'结算抵扣')+' ¥'+(p.amount/100).toFixed(2))
  }else throw Error('未知货损操作')
  sync(b,o)
}
export function readLosses(input,b,ids){
  if(input.losses===undefined){check(!b.purchases?.some(o=>o.payments.some(e=>e.kind==='claim')),'缺少供应商货损记录');return}
  check(Array.isArray(input.losses),'缺少货损记录')
  b.losses=[]
  const quantities=new Map(),refs=new Set(),claims=new Map()
  for(const o of b.purchases||[])for(const e of o.payments)if(e.kind==='claim')claims.set(e.id,{o,e})
  const register=id=>{check(integer(id,1,b.seq)&&!ids.has(id),'货损流水编号重复');ids.add(id)}
  const date=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&d<=day()
  for(const raw of input.losses){
    const x={}
    for(const key of ['id','batchId','batchSize','sourceId','sourceQty','prior','wish','scrap','order','store','source','trip','key','driver','vehicle','line','product','qty','cost','amount','unit','lot','state','reason','note','party','finding','due','written','disposal','remedy','reply','refund','returnNo','courier','fee','service','sent','proof','signed','replyDriver','driverNote','amend'])if(raw[key]!==undefined)x[key]=raw[key]
    x.photo=false
    register(x.id)
    const o=by(b.orders,x.order),l=o?.lines[x.line],t=by(b.trips,x.trip)
    check(o&&l&&o.store===x.store&&l.name===x.product&&l.unit===x.unit&&l.cost===x.cost&&(l.lot||0)===x.lot,'货损与原单不匹配')
    check(!x.trip||t?.sent&&t.load.some(r=>r.id===o.id&&rowKey(r)===x.key),'货损与车次不匹配')
    check((by(input.motor?.runs,x.trip)?.driver||0)===x.driver,'责任司机不符')
    check(['admin','driver','customer','store'].includes(x.source)&&Object.hasOwn(reasons,x.reason)&&Object.hasOwn(stages,x.state)&&x.qty>0&&ms(x.qty)/1000===x.qty&&x.qty<=l.qty&&(!countable(l.unit)||Number.isInteger(x.qty))&&(x.sourceId?integer(x.amount):x.amount===lossCost(x.cost,x.prior||0,ms(x.qty))),'货损金额或状态不符')
    if(x.state!=='rejected'){
      const k=x.order+'/'+x.line+'/'+x.key
      const part=partsOf(b,o).find(p=>p.key===x.key)
      const cap=part?part.cuts[dispatchRows(o).findIndex(p=>p.index===x.line)]:ms(l.qty)
      quantities.set(k,(quantities.get(k)||0)+ms(x.qty))
      check(quantities.get(k)<=cap&&(!x.trip?!x.key:!passed(b,t,x.key)||!unsettled(x)),'货损登记超过该批次装载量')
    }
    for(const key of ['note','reply','finding','disposal','driverNote','amend','proof'])if(x[key]!=null)x[key]=clean(x[key])
    if(x.party==='shared'){
      x.splitMode=raw.splitMode
      x.shares=apportion(x.due,raw.splitMode,raw.shares)
      check(x.batchId&&x.shares.every(s=>validClaim(x,s.party,s.amount)&&raw.shares.find(r=>r.party===s.party)?.amount===s.amount&&(s.party!=='supplier'||by(b.suppliers,l.supplier))),'多方赔偿明细不符')
    }else check(raw.shares===undefined&&raw.splitMode===undefined,'多余的赔偿明细')
    if(x.prior!==undefined)check(x.batchId&&integer(x.prior,1,ms(l.qty)),'同品分项数量不符')
    if(x.sourceId!==undefined||x.sourceQty!==undefined)check(x.batchId&&integer(x.sourceId,x.batchId,x.id)&&ms(x.sourceQty)/1000===x.sourceQty&&x.sourceQty<=l.qty&&x.sourceQty>x.qty&&x.state!=='open','拆分来源无效')
    check(!x.replyDriver||sharesOf(x).some(s=>s.party==='driver')&&['confirm','dispute'].includes(x.replyDriver),'司机确认无效')
    if(['open','rejected'].includes(x.state))check(!x.written&&!x.due&&!x.party,'待核实或未认定的异常不可记损或收款')
    if(x.remedy!=='refund'&&x.remedy!=='back')check(!x.refund&&!x.returnNo,'多余的退款金额')
    if(x.remedy!=='resend')check(!x.sent&&!x.signed&&!x.proof,'多余的补送记录')
    if(x.batchId!==undefined||x.batchSize!==undefined){
      check(integer(x.batchId,1,x.id)&&integer(x.batchSize,1,20)&&(x.sourceId||x.id<x.batchId+x.batchSize)&&x.state!=='review','联合单编号或数量有误')
    }
    if(x.wish)check(Object.hasOwn(wishes,x.wish),'异常处理意愿无效')
    if(x.scrap)check(x.batchId&&x.disposal&&x.state==='closed'&&x.written&&['refund','accept'].includes(x.remedy),'退回报损记录不完整')
    if(unsettled(x))check(!orderLosses(b,x.order).some(y=>unsettled(y)&&groupOf(y)!==groupOf(x)),'订单存在重复货损')
    if(!['open','rejected'].includes(x.state))check((Object.hasOwn(parties,x.party)||x.party==='shared')&&validClaim(x,x.party,x.due),'赔偿金额不符')
    if(x.remedy==='resend'){
      const c=by(o.services,x.service)
      check(x.written&&!!x.signed===(x.state==='closed')&&c?.kind==='resend'&&c.state==='done'&&c.index===x.line&&c.qty===x.qty&&c.note==='配送货损 HD'+x.id+' · '+reasons[x.reason]&&by(input.motor?.drivers,x.courier)&&integer(x.fee,0,1e8)&&date(x.sent)&&['sent','delivered','closed'].includes(x.state)&&(x.state!=='closed'||date(x.signed)),'补送费用或记录不符')
    }else{
      check(!x.fee&&!x.courier&&!x.service,'多余的补送费用')
      if(['refund','back'].includes(x.remedy)){
        const e=o.returns?.[x.returnNo-1]
        check((x.remedy==='back'?!x.written:x.written)&&x.state==='closed'&&e?.amount===x.refund&&e.note==='配送货损 HD'+x.id+' · '+reasons[x.reason]&&(x.remedy==='refund'?e.index===x.line&&e.qty===x.qty:e.items?.length===1&&e.items[0].restock&&e.items[0].base===x.qty&&e.items[0].index===x.line&&!x.due),'退款记录不符')
      }else check(x.state==='closed'?x.remedy==='accept'&&x.written:!x.remedy&&['open','rejected','review'].includes(x.state),'货损结案记录不符')
    }
    check(Array.isArray(raw.events)&&raw.events.length&&Array.isArray(raw.payments),'缺少货损历史')
    x.events=raw.events.map(e=>{check(typeof e.at==='string'&&e.at.length===16&&Number.isFinite(Date.parse(e.at)),'货损时间错误');return {label:clean(e.label),at:e.at}})
    x.payments=raw.payments.map(p=>{
      register(p.id)
      check(x.state==='closed'&&x.due>0&&integer(p.amount,1)&&date(p.date)&&!refs.has(p.ref)&&['cash','offset','supplierOffset'].includes(p.mode),'赔偿流水重复或无效')
      refs.add(p.ref)
      const y={id:p.id,amount:p.amount,ref:clean(p.ref,60),date:p.date,mode:p.mode}
      const party=p.party??x.party
      check(payers.includes(party)&&sharesOf(x).some(s=>s.party===party),'赔偿责任方不符')
      if(p.party!==undefined)y.party=party
      if(p.mode==='supplierOffset'){
        check(party==='supplier'&&p.supplier===l.supplier&&Array.isArray(p.lines),'原供应商不符')
        y.supplier=l.supplier
        y.lines=p.lines.map(({payment,po,amount})=>{
          const found=claims.get(payment)
          check(found&&found.o.id===po&&found.o.supplier===l.supplier&&found.e.claim===p.id&&found.e.amount===amount&&found.e.ref===y.ref&&found.e.date===p.date,'货损抵扣与采购结算不符')
          claims.delete(payment)
          return {payment,po,amount}
        })
        check(y.lines.reduce((n,v)=>n+v.amount,0)===p.amount,'货损抵扣合计错误')
      }else if(p.mode==='offset'){
        check(party==='driver'&&x.replyDriver==='confirm'&&p.lines.reduce((n,v)=>n+v.amount,0)===p.amount,'缺少司机抵扣确认或抵扣不符')
        y.lines=p.lines.map(({key,amount})=>({key,amount}))
      }
      return y
    })
    check(outstanding(x)>=0&&sharesOf(x).every(s=>paidBy(x,s.party)<=s.amount),'赔偿超额')
    b.losses.push(x)
  }
  for(const id of new Set(b.losses.filter(x=>x.batchId).map(x=>x.batchId))){
    const rows=groupRows(b,id),head=by(rows,id)
    const positions=new Map()
    for(const x of rows.filter(x=>!x.sourceId||x.sourceId===x.id).sort((a,b)=>a.id-b.id)){
      const k=x.key+'/'+x.line,prior=positions.get(k)||0
      check((x.prior||0)===prior,'同品分项起始数量不符')
      positions.set(k,prior+ms(x.sourceQty||x.qty))
    }
    for(const source of new Set(rows.filter(x=>x.sourceId).map(x=>x.sourceId))){
      const original=by(rows,source),children=rows.filter(x=>x.sourceId===source).sort((a,b)=>a.id-b.id)
      check(original&&children[0]===original&&children.length>1,'缺少拆分原项')
      let used=0,cost=0
      for(const x of children){
        used+=ms(x.qty);cost+=x.amount
        check(['key','trip','line','reason','note','sourceQty','prior'].every(k=>x[k]===original[k])&&cost===lossCost(x.cost,x.prior||0,used),'拆分来源或分摊成本不符')
      }
      check(used===ms(original.sourceQty),'拆分数量合计不符')
    }
    check(head&&rows.length===head.batchSize&&
      rows.every(x=>x.batchId===id&&x.order===head.order&&x.source===head.source&&x.batchSize===head.batchSize&&(x.state==='open')===(head.state==='open')),'联合单存在漏项、重复商品、跨单或未完成的处理')
  }
  check(!claims.size,'采购抵扣缺少货损来源')
  for(const o of b.orders)if(orderLosses(b,o.id).length)sync(b,o)
}

