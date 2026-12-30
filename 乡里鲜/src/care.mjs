import {dateStr,shift,total} from './public/domain.js'
import {profiles} from './public/customers.js'
import {remainingLines} from './public/returns.js'
import {serviceRows,kinds} from './public/after.js'
import {balanceRows,plus} from './public/stock.js'
const elapsed=(a,b)=>(Date.parse(b)-Date.parse(a))/86400000
const median=values=>{
  const xs=values.slice().sort((a,b)=>a-b)
  return xs.length?(xs[xs.length>>1]+xs[(xs.length-1)>>1])/2:null
}
const dayOf=t=>dateStr(new Date(t))
const group=(map,k,x)=>{
  if(!map.has(k))map.set(k,[])
  map.get(k).push(x)
}
function collect(day,events){
  const carts=new Map(),support={requests:0,open:0,pending:0,closed:0,last:'',kind:'',order:0}
  let waiting=0,unfilled=0
  function add(o,t){
    if(o.status==='unpaid'&&o.date>=day)waiting++
    if(o.status==='paid'||o.status==='packed')unfilled++
    if(o.date<=day&&['paid','packed','done'].includes(o.status)){
      const cart=carts.get(o.date)||{qty:new Map(),net:0}
      cart.net+=t.net
      for(const l of remainingLines(o))cart.qty.set(l.kind,plus(cart.qty.get(l.kind)||0,l.qty))
      carts.set(o.date,cart)
    }
    for(const r of events.get(o.id)||[])issue(o.id,r)
  }
  function issue(oid,r){
      if(dayOf(r.created)>day)return
      support.requests++
      const state=(r.events||[]).filter(e=>dayOf(e.created)<=day).at(-1)?.state||r.state
      if(['open','working','handled'].includes(state)){
        support.open++;support.order=oid
      }else if(state==='done'&&r.updated&&dayOf(r.updated)<=day&&dayOf(r.updated)>support.last)support.last=dayOf(r.updated)
  }
  return {add,issue,read:()=>({carts,support,waiting,unfilled})}
}
function evidence(c,day,events,training){
  const scores=new Map(),source=c.collected||collect(day,events)
  if(!c.collected)for(const o of c.orders)source.add(o,total(o))
  const {carts,support,waiting,unfilled}=source.read()
  for(const {o,c:item} of c.servicesForCare||serviceRows(c.orders)){
    if(item.date>day)continue
    if(item.state==='pending'||item.closed>day){
      support.pending++;support.order=o.id
      support.kind=kinds[item.kind]||'售后'
    }else if(item.state==='done'){
      support.closed++
      const d=item.closed||item.date
      if(d>support.last)support.last=d
    }
  }
  const dates=[...carts.keys()].sort()
  for(const d of dates)for(const [id,qty] of carts.get(d).qty){
    const item=scores.get(id)||{id,days:0,qty:0,score:0}
    item.days++;item.qty=plus(item.qty,qty);item.last=d;item.lastQty=qty
    item.score+=Math.pow(.5,elapsed(d,day)/45)
    scores.set(id,item)
  }
  const ranked=[...scores.values()].sort((a,b)=>b.score-a.score||b.last.localeCompare(a.last))
  const features=(id,d)=>{
    const b=carts.get(d)
    return [Math.log1p(b.qty.get(id)),Math.log1p(Math.max(0,b.net)/100),Math.log1p(b.qty.size)]
  }
  // 每人每种商品仅提供最近一个复购间隔。特征取自间隔起点的购物篮。
  if(dates.length>=2){
    const d=dates.at(-2)
    for(const id of carts.get(d).qty.keys())group(training,id,{x:features(id,d),y:elapsed(d,dates.at(-1)),owner:c.id})
  }
  const gaps=dates.slice(1).map((d,i)=>elapsed(dates[i],d)).slice(-6)
  const keep=new Set(ranked.map(x=>x.last))
  for(const d of dates)if(!keep.has(d))carts.delete(d)
  return {c,support,gaps,waiting,unfilled,ranked,features}
}
function predict({c,ranked,features,gaps},training){
  const personal=median(gaps)
  if(gaps.length>=2)return {cycle:Math.round(personal),basis:'本人最近 '+gaps.length+' 次购买间隔的中位数'}
  const top=ranked[0]
  if(top){
    const x=features(top.id,top.last)
    const peers=(training.get(top.id)||[]).filter(t=>t.owner!==c.id).map(t=>({y:t.y,
      dist:t.x.reduce((sum,v,i)=>sum+(v-x[i])**2,0)})).sort((a,b)=>a.dist-b.dist).slice(0,7)
    if(peers.length>=3){
      const peer=median(peers.map(p=>p.y))
      return {cycle:Math.round(personal?(peer+personal)/2:peer),
        basis:(personal?'本人一次间隔和':'')+peers.length+' 位同品相似买家的间隔参考'}
    }
  }
  return personal?{cycle:personal,basis:'仅有一次购买间隔，供参考'}:{cycle:null,basis:'样本不足，暂不预测周期'}
}
function advise(info,training,goods,day){
  const {c,support:s,waiting,unfilled,ranked}=info
  const {cycle,basis}=predict(info,training)
  const last=c.visits.find(v=>v.date<=day)
  const done=last?.date===day
  const cooldown=last?.outcome==='later'?30:last?.outcome==='silent'?14:7
  const pause=last&&elapsed(last.date,day)<cooldown
  const due=c.next&&c.next<=day,scheduled=c.next&&c.next>day
  const open=s.open||s.pending
  const closed=s.last&&elapsed(s.last,day)<=7&&(!last||last.date<s.last)
  const reserved=unfilled||waiting||c.booked
  const threshold=Math.max(c.days<2?30:21,(cycle||15)*2)
  const risk=Boolean(!c.quiet&&c.count&&c.gap>=threshold&&!reserved&&!open&&!closed)
  const preferences=ranked.map(x=>{
    const p=goods.get(x.id)
    return {name:p?.name||c.items[x.id]?.name||'历史商品',unit:p?.unit||'',days:x.days,qty:x.qty,lastQty:x.lastQty,last:x.last,off:!p?.available}
  })
  const favorite=preferences[0]?.name
  const good=preferences.find(p=>!p.off)
  const usual=good?good.name+'（最近一次 '+good.lastQty+' '+good.unit+'）':''
  const mention=favorite?'之前买的'+favorite:'之前买的农产品'
  let reason='',advice='',draft='',type='wait',priority=10
  const set=(task,n,why,tip,text)=>{
    type=task;priority=n;reason=why;advice=tip;draft=text?'您好，我是乡里鲜的。'+text:''
  }
  if(c.quiet)set('quiet',12,'客户已设置不打扰','暂停主动联系。如有未完售后，请在售后管理中核对进度。')
  else if(done)set('done',11,'今天已经登记跟进',scheduled?'已安排 '+c.next+' 再联系。':'今天无需重复联系。')
  else if(scheduled)set('later',9,'已安排 '+c.next+' 回访',open?'按约定日期联系，待处理售后仍需及时核对。':'按计划回访，暂不提前提醒。')
  else if(open&&(!last||elapsed(last.date,day)>=2||due))set('service',0,
    [s.open&&s.open+' 条申请待办',s.pending&&s.pending+' 项售后待处理'].filter(Boolean).join('，'),
    '先核对原单和'+(s.kind||'处理')+'进度，确认还有什么问题。暂不推荐复购。',
    '想跟您核对一下这次订单的售后情况。还有哪些地方需要我帮您处理？我核实进度后再回复您。')
  else if(open)set('wait',9,'近期已跟进，仍有售后待处理','先核实处理进展，避免重复询问。')
  else if(closed&&s.last===day&&!due)set('wait',9,'今天有售后处理记录','先核对处理结果，明天再回访体验。')
  else if(closed)set('service',1,s.last+' 有售后办结记录','确认客户是否认可处理结果，本次先不促销。',
    '想回访一下，之前反馈的问题现在解决了吗？如果还有不合适的地方，请告诉我，我再跟进。')
  else if(reserved)set(due?'appointment':'booked',due?2:9,waiting&&!unfilled&&!c.booked?'有待收款预订':'有预订或未完成交付',
    '先确认提货安排，避免重复推荐。'+(due?'原回访计划已到期。':''),due?'想跟您核对一下这次预订的安排。提货时间和地点您这边方便吗？有需要调整的地方可以告诉我。':'')
  else if(due)set('appointment',2,'计划 '+c.next+' 回访'+(risk?'，已达流失提醒线':''),good?'先回访'+usual+'的体验，按客户需要确认分量和自提日期。':'先按约定了解需求，核实货源再回复。',
    '今天来回访一下，'+(favorite?mention+'吃得还合口吗？':'您最近有想了解的农产品吗？')+'如果方便，可以告诉我这次有什么需要。')
  else if(pause)set('wait',9,last.date+' 已跟进','暂缓主动联系，到 '+shift(last.date,cooldown)+' 再评估。')
  else if(!c.count)set('wait',9,'暂无有效购买记录','先了解需求，有成交后再分析商品偏好。')
  else if(risk)set('risk',3,'已 '+c.gap+' 天未购，达到 '+threshold+' 天提醒线','先了解'+(favorite||'上次购买')+'的品质和分量是否合适，询问提货是否方便。暂不承诺优惠。',
    '有一阵没联系了，想问问'+mention+'吃着怎么样？如果口味、分量或提货时间不太合适，也欢迎您跟我说说。')
  else if(c.days===1&&c.gap>=2&&c.gap<=7&&(!last||last.date<c.last))set('first',4,'首次购买后第 '+c.gap+' 天','先问品质和分量，记录反馈后再安排下次联系。',
    '想问问'+mention+'吃着怎么样，分量合适吗？您有什么建议都可以跟我说。')
  else if(c.gap>=Math.max(5,cycle||14)&&(c.days>1||c.gap>=14))set('repeat',5,
    '距上次 '+c.gap+' 天'+(cycle?'，参考周期 '+cycle+' 天':'，首次购买已满两周'),
    good?'优先询问'+usual+'，确认分量和自提日期后再核对货源。':'常购商品暂不可推荐，先询问近期需要，核实库存再答复。',
    good?'之前您买过'+good.name+'，这两天家里还有吗？如果需要补一点，可以告诉我想要的分量，我先帮您问一下到货时间。':'想问问'+mention+'吃着还合适吗？最近如果有需要的农产品，我可以先帮您核实货源。')
  else set('wait',9,'暂未到回访时间',cycle?'预计 '+shift(c.last,Math.max(c.days===1?14:5,cycle))+' 再评估复购需求。':'先积累更多购买记录，不必频繁询问。')
  if(['appointment','repeat','risk'].includes(type)&&!reserved&&last?.outcome==='interest'&&(!c.last||last.date>=c.last)&&good){
    advice='上次有复购意向。可先核对'+usual+'，确认需要后再开单。'
    draft='您好，我是乡里鲜的。上次聊到您有再订的打算，想确认一下这次还需要'+good.name+'吗？您方便时告诉我分量和提货时间就好。'
  }
  if(!draft&&!c.quiet&&!done&&!open&&!scheduled&&!pause&&!closed&&!reserved&&c.count){
    draft='您好，我是乡里鲜的。想问问'+mention+'吃着还合口吗？有需要改进的地方欢迎告诉我。'
  }
  return {id:c.id,count:c.count,days:c.days,net:c.net,gap:c.gap,last:c.last,preferences,cycle,basis,support:s,
    risk,threshold,type,priority,reason,advice,draft,task:priority<9,done}
}
function analyzeCare(db,day=dateStr()){
  const events=new Map(),training=new Map()
  for(const r of db.requests||[])group(events,r.orderId,r)
  const suppliers=new Set(db.suppliers.filter(s=>s.enabled).map(s=>s.id))
  const available=new Set()
  for(const lot of balanceRows(db)){
    if(!lot.stopped&&lot.date<=day&&lot.qty>0&&suppliers.has(lot.supplier)&&(!lot.expiry||lot.expiry>=day))available.add(lot.kind)
  }
  const goods=new Map(db.products.map(p=>[p.id,{name:p.name,unit:p.unit,available:p.enabled&&(!p.tracked||available.has(p.id))}]))
  const customers=Array.from(db.eachProfile?db.eachProfile(day,()=>collect(day,events)):profiles(db,day),c=>{
    const result=evidence(c,day,events,training)
    if(db.eachProfile){delete c.orders;delete c.servicesForCare;delete c.collected}
    return result
  })
  return customers.map(x=>advise(x,training,goods,day)).sort((a,b)=>a.priority-b.priority||Number(b.risk)-Number(a.risk)||(b.gap||0)-(a.gap||0)||a.id-b.id)
}
function carePlans(sql,view,now=()=>new Date()){
  sql.exec(`CREATE TABLE IF NOT EXISTS care_plans(
    book TEXT PRIMARY KEY REFERENCES books(id), day TEXT NOT NULL, rev INTEGER NOT NULL,
    generated TEXT NOT NULL, body TEXT NOT NULL)`)
  const read=sql.prepare('SELECT * FROM care_plans WHERE book=?')
  const state=sql.prepare('SELECT day,rev FROM care_plans WHERE book=?')
  const save=sql.prepare(`INSERT INTO care_plans(book,day,rev,generated,body) VALUES(?,?,?,?,?)
    ON CONFLICT(book) DO UPDATE SET day=excluded.day,rev=excluded.rev,generated=excluded.generated,body=excluded.body`)
  const clear=sql.prepare('DELETE FROM care_plans WHERE book=?')
  function update(book){
    if(!/^(demo|live)\d*$/.test(book))throw Error('无效账本')
    const dt=now(),day=dateStr(dt),prev=state.get(book)
    const {db,rev}=view(book)
    if(prev?.day===day&&prev.rev===rev)return
    save.run(book,day,rev,dt.toISOString(),JSON.stringify(analyzeCare(db,day)))
  }
  function get(book,ready=false){
    if(!ready)update(book)
    const {body,...meta}=read.get(book)
    return {book,...meta,rows:JSON.parse(body)}
  }
  return {get,update,save,state,tick:()=>sql.prepare('SELECT id FROM books').all().forEach(r=>update(r.id)),reset:book=>clear.run(book)}
}
export {analyzeCare,carePlans}

