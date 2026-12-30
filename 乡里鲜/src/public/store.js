import {pin,I,$,app,panel,book,h,money,day,time,state,badge,btn,iconButton,brand,blank,toast,show,close,warn,run,api,listen,ticket} from './portal.js'
import {lossForm,submitLoss,supportBox,issueForm,issueArgs,withdrawBox} from './portal.js'
const key='store-'+book
let creds,points,d,date,filter='',query='',match,arrivalIds,arrivalBatch
try{creds=JSON.parse(sessionStorage[key])}catch{}
const offline=()=>{sessionStorage.removeItem(key);creds=null;d=null;date=null;query=filter='';close()}
const call=(op,args={})=>api(op,{...creds,...args})
const selectPoint=()=>`<label>选择门店<select name="store" required>${points.map(p=>`<option value="${p.id}">${h(p.name)}</option>`).join('')}</select></label>`
function login(){
  app.innerHTML=brand('自提门店')+`<section class="login"><div class="land"></div><div class="loginBody">
  <h1>进入门店工作台</h1><p>核对到货，凭码交付，查看本店自提记录。</p>
  ${points.length?`<form data-form="login">${selectPoint()}<div id="storeAuth"></div><button class="solid wide">进入门店 ${I('ArrowRight')}</button></form>`:blank('Store','暂无可用门店','请先在管理后台添加并启用门店。',btn('reload','刷新','outline'))}</div></section>`
  const pick=$('select[name=store]')
  if(!pick)return
  function inputs(){
    const point=points.find(s=>s.id===+pick.value)
    const area=$('#storeAuth')
    const personal=()=>{area.innerHTML='<label>员工账号<input name="login" maxlength="32" autocomplete="username" required></label><label>员工密码<input type="password" name="password" maxlength="128" autocomplete="current-password" required></label><p>第一次使用请先在管理后台更换临时密码。</p>'}
    if(point?.personal)return personal()
    area.innerHTML=(book.startsWith('live')?'<label>门店访问码<input name="access" type="password" required placeholder="请向店主领取" autocomplete="current-password"></label>':'<p>演示门店可直接进入，订单仅保存在演示账本。</p>')+'<button id="staffEntry" type="button" class="subtle">改用员工账号</button>'
    $('#staffEntry').onclick=personal
  }
  pick.onchange=inputs;inputs()
}
async function init(){
  points=(await api('points')).stores
  if(!creds)return login()
  await load(true)
}
async function load(force=false,historyPage=d?.historyPage?.number||1){
  if(!creds)return
  try{
    const next=await call('list',{historyPage})
    if(panel.open)return
    if(force||d?.arrivalVersion!==next.arrivalVersion||d?.rev!==next.rev||d?.today!==next.today||JSON.stringify(d?.campaigns)!==JSON.stringify(next.campaigns)){
      if(!date)date=next.today
      d=next;render()
    }
  }catch(e){
    if([401,403].includes(e.status)){offline();await init()}
    throw e
  }
}
const dated=()=>d.orders.filter(o=>date==='all'||date===(o.pickupDay||o.date))
const matches=o=>(o.no+' '+o.tail+' '+o.name+' '+o.lines.map(x=>x.name).join(' ')).toLowerCase().includes(query.trim().toLowerCase())
const weightNote=o=>o.weight?'<div class="notice"><b>'+h(o.weight.heading)+'</b><br>'+o.weight.details.map(h).join('<br>')+(o.weight.state==='settled'?'':'<br>待商家完成称重结算，请勿交付或重复收款。')+'</div>':''
const stage=o=>o.blocked?'held':o.status
const statusBadge=o=>o.blocked?'<span class="status packed">暂缓交付</span>':badge(o.status)
const visible=()=>dated().filter(o=>(filter===''||filter===stage(o))&&matches(o))
const order=id=>d.orders.find(o=>o.id===id)
const smallHead=o=>`<b>${h(o.name)}</b> ${o.tail?`<span class="muted">尾号 ${o.tail}</span>`:''}`
function render(){
  const rest=d.orders.filter(o=>o.status!=='done'&&(o.pickupDay||o.date)!==date).length
  const overdue=d.orders.filter(o=>o.pickup?.late).sort((a,b)=>a.pickup.until.localeCompare(b.pickup.until))
  const deliveries=(d.deliveries||[]).filter(r=>date==='all'||r.day===date)
  const options=['','paid','packed','ready','done']
  if(filter==='held'||dated().some(o=>o.blocked))options.push('held')
  app.innerHTML=brand(d.employee?'自提门店 · '+h(d.employee):'自提门店',iconButton('refresh','RefreshCw','刷新')+btn('exit',I('LogOut',17)+' 换店','subtle'))+
    `<section class="wrap ops">
    <div class="line storeHead"><div><h1>${h(d.store.name)}</h1><p>${I('MapPin',15)} ${h(d.store.address||'到店自提')}${pin(d.store)}</p></div>
      <div class="tools">${d.canEarn===false?'':btn('performance:30','本店经营','outline')+btn('earnings','佣金与对账','outline')}${btn('manifest',I('ListChecks')+' 清点单','outline')}${btn('code',I('BadgeCheck')+' 凭码核销','solid')}</div></div>
    ${d.lossHistory?.length?`<details class="promoNotice"><summary>本店配送货损 · 最近 ${d.lossHistory.length} 条</summary>${d.lossHistory.map(x=>`<p>${x.summary?'<b>'+h(x.summary)+'</b><br>':''}<b>订单 #${x.order}　${h(x.text)}</b><br>${h(x.at)}　${h(x.reply)} ${x.canReceive?btn('lossSign:'+x.id,'核对并签收补送','outline'):''}</p>`).join('')}</details>`:''}
    ${d.periods?.length?`<details class="promoNotice"><summary>本店定期订购 · 待交付 ${d.periods.length} 期</summary>${d.periods.map(p=>`<p><b>${p.date} · ${h(p.title)} · 第 ${p.no} 期</b><br>${h(p.goods)} · ${h(p.status)}</p>`).join('')}</details>`:''}
    ${d.activities?.length?`<details class="promoNotice"><summary>在售套餐与优惠 · ${d.activities.length} 项</summary>${d.activities.map(x=>`<p><b>${h(x.name)}</b> · ${h(x.text)} · 至 ${x.end}</p>`).join('')}</details>`:''}
    ${d.promos?.length?`<details class="promoNotice"><summary>本店推广码 · ${d.promos.length} 个</summary>${d.promos.map(p=>`<div class="line"><span>${h(p.name)}</span>${btn('promo:'+p.id,'展示推广码','text')}</div>`).join('')}</details>`:''}
    ${overdue.length?`<section class="campaigns"><h2>待联系 · ${overdue.length} 单</h2>${overdue.map(o=>`<article><div>${smallHead(o)} · ${h(o.pickup.result)}<p>${h(o.pickupText)}</p><small>${o.no}</small></div>${btn('late:'+o.id,'联系 / 改约','solid')}</article>`).join('')}</section>`:''}
    ${d.lateDone?.length?`<details class="ltFinished"><summary>近期退仓和报损结果</summary>${d.lateDone.map(r=>`<p>${r.no} · ${r.mode} · ${r.status}</p>`).join('')}</details>`:''}
    ${d.campaigns?.length?`<section class="campaigns"><h2>本店团购</h2>${d.campaigns.map(g=>`<article><div><b>${h(g.title)} · ${g.status}</b>
      <p>${g.pickup} 起提货　${g.state}</p><small>${h(g.detail)}</small></div></article>`).join('')}</section>`:''}
    ${d.historyPage?.pages>1?`<div class="tools">${d.historyPage.number>1?btn('history:'+(d.historyPage.number-1),'上一页','outline'):''} 已提货历史 ${d.historyPage.number}/${d.historyPage.pages} 页 · 共 ${d.historyPage.count} 笔 ${d.historyPage.number<d.historyPage.pages?btn('history:'+(d.historyPage.number+1),'下一页','outline'):''}</div><small>未提货单持续显示。日期、搜索和清点按当前页筛选，历史结算请看佣金与对账。</small>`:''}
    <div class="dates">
      ${btn('today','今天',date===d.today?'tinted':'')}${btn('all','全部日期',date==='all'?'tinted':'')}
      <input aria-label="交付日期" type="date" id="date" value="${date==='all'?'':date}">
      ${date!=='all'&&rest?btn('all','其他日期待处理 '+rest+' 单 '+I('ChevronRight',14),'text other'):''}
    </div>
    ${deliveries.length?`<section class="campaigns"><h2>配送签收</h2>${deliveries.map(r=>`<article><div>
      <b>${r.key} · ${h(r.title)} · ${r.state}</b><p>${r.no}　${r.time} ${r.state==='已排车'?'预计发车':'发车'} ${r.eta?h(r.eta):''}</p>
      <small>${h(r.goods)} · 已签收 ${r.received}/${r.ids.length} 单${r.held?' · 异常 '+r.held+' 单':''}</small></div>
      <div class="tools">${btn('delivery:'+r.key,'核对 / 上报异常','outline')}${r.pending.length?btn('sign:'+r.key,r.batch?'签收本批':'签收 '+r.pending.length+' 单','solid'):''}</div></article>`).join('')}</section>`:''}
    <div class="stages">${options.map(s=>btn('filter:'+s,`<strong>${dated().filter(o=>!s||stage(o)===s).length}</strong><span>${s==='held'?'异常':s?state[s]:'全部'}</span>`,s===filter?'chosen':'')).join('')}</div>
    <section class="sheet"><div class="line toolbar">
      <label class="search">${I('Search',17)}<input type="search" id="query" value="${h(query)}" placeholder="姓名、尾号、单号或商品" aria-label="搜索本店订单"></label>
      <span id="batch"></span></div>
      <div id="rows"></div></section>
    <p class="caption">门店只展示已收款的有效订单。尚未分货的订单不能确认到货。</p></section>`
  $('#date').onchange=e=>{if(e.target.value){date=e.target.value;filter=query='';render()}}
  $('#query').oninput=e=>{query=e.target.value;rows()}
  rows()
}
const batchRows=()=>visible().filter(o=>o.status==='packed'&&!o.blocked&&!o.byBatch)
function rows(){
  const priority={ready:1,packed:2,paid:3,done:4}
  const list=visible().sort((a,b)=>Number(b.blocked)-Number(a.blocked)||priority[a.status]-priority[b.status]||b.date.localeCompare(a.date)||b.id-a.id)
  const n=batchRows().length
  $('#batch').innerHTML=n?btn('batch','批量到货 ('+n+')','text'):`<small>${list.length} 单</small>`
  $('#rows').innerHTML=list.map(o=>`<article class="task">
    <div class="identity"><div>${smallHead(o)}</div><small>${(o.pickupDay||o.date).slice(5)} · ${o.no}</small>${o.groupText?`<small>${h(o.groupText)}</small>`:""}${o.pickupText?`<small>${h(o.pickupText)}</small>`:''}${o.qualityNotice?`<small class="warning">${h(o.qualityNotice)}</small>`:''}</div>
    ${o.dealText?`<p class="notice">${h(o.dealText)}</p>`:''}${weightNote(o)}<div class="goods">${o.lines.map(l=>`<span>${h(l.name)} <b>${h(l.description)}</b></span>`).join('')}</div>
    <div class="flags">${statusBadge(o)}<small>${o.online?o.groupId?'团购':'线上预订':'线下单'}</small></div>
    <div class="tools">${btn('view:'+o.id,'详情','text')}
    ${o.pickup?.late?btn('late:'+o.id,'联系 / 改约','outline'):o.blocked?btn('view:'+o.id,o.pickup?.transfer?'退仓中':'异常处理中','outline'):o.status==='packed'&&o.byBatch?'<small>'+h(o.batchText||'交接中')+' · 请按配送单签收</small>':o.status==='packed'?btn('receive:'+o.id,'确认到货','outline'):o.status==='ready'?btn((o.online?'code:':'hand:')+o.id,o.online?'凭码核销':'核对提货','solid'):''}</div>
  </article>`).join('')||blank('Inbox','没有符合条件的订单','可切换日期或状态查看其他订单。')
}
function info(o){
  return `<div class="line">${smallHead(o)}${statusBadge(o)}</div>${o.dealText?`<p class="notice">${h(o.dealText)}</p>`:''}${weightNote(o)}<p>${o.no}${o.dispatch?' · '+h(o.dispatch):''}${o.eta||o.driveHint?' · '+h(o.eta||o.driveHint):''}${o.promoLabel?' · '+h(o.promoLabel):''} · ${o.online?o.groupId?'团购':'线上预订':'线下单'}<br>${o.pickupDay||o.date} 自提 · ${h(d.store.name)}</p>${o.groupText?`<br>${h(o.groupText)}`:""}${ticket(o)}${o.pickupText?`<p class="notice">${h(o.pickupText)}</p>`:''}
    ${o.arrived?`<p>到货时间 ${time(o.arrived)}${o.picked?'<br>核销时间 '+time(o.picked):''}</p>`:''}`
}
function receive(list,doc){
  arrivalBatch=doc?.batch?doc.key:undefined
  if(arrivalBatch){arrivalIds=list.map(o=>o.id);return show('签收本批货物',`<p>${h(doc.title)} · ${h(doc.no)}</p><p>${h(doc.goods)}</p><p>本订单各批到齐后顾客才可提货。</p>`,btn('arrive','确认本批到货','solid wide'))}
  arrivalIds=list.map(o=>o.id)
  show('核对到货商品',`<p>共 ${list.length} 单。请逐单核实数量和规格，到货后顾客可查看提货码。</p>
  ${list.map(o=>`<div class="block">${info(o)}</div>`).join('')}`,btn('arrive','确认 '+list.length+' 单已到货','solid wide'))
}
function code(id){
  match=null
  show('凭码核销',`${id?info(order(id)):'<p>输入顾客出示的 6 位提货码，查询本店所有日期的待提货订单。</p>'}
    <label>提货码<input name="code" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required placeholder="000000" class="digits" autocomplete="off" autofocus></label>`,
    `<input type="hidden" name="id" value="${id||''}"><button class="solid wide">查找并核对</button>`,'code')
  panel.querySelector('[name=code]').focus()
}
function checkOrder(o,code,rev){
  match={id:o.id,code,rev}
  show('确认交付',info(o)+`<label class="radio"><input type="checkbox" name="confirm" required><span>${o.online?'已核对订单，确认商品交给提货人':'已核对线下凭据、提货人和商品'}</span></label>`,`<button class="solid wide">确认提货并核销</button>`,'finish')
}
function manifest(){
  const orders=dated().filter(o=>o.status!=='done'&&!o.blocked&&(!o.weight||o.weight.state==='settled'))
  const held=dated().filter(o=>o.blocked)
  const map=new Map()
  for(const o of orders)for(const l of o.lines){
    const title=l.name+(l.size?' · '+l.size+l.unit+'/'+l.label:' · '+l.unit)
    const row=map.get(title)||{label:l.label,paid:0,packed:0,ready:0}
    const whole=!l.size||Math.round(l.count*l.size*1000)===Math.round(l.qty*1000)
    const desc=whole?title:l.name+' · 拆零 '+l.unit
    const group=whole?row:map.get(desc)||{label:l.unit,paid:0,packed:0,ready:0}
    group[o.status]=Math.round((group[o.status]+(whole?l.count:l.qty))*1000)/1000
    map.set(desc,group)
  }
  const done=dated().filter(o=>o.status==='done')
  show('自提清点单',`<h3>${h(d.store.name)}</h3><p>${date==='all'?'全部日期':date} · 按订单交付日统计</p>
    ${dated().some(o=>o.weight&&o.weight.state!=='settled')?'<p class="notice">未完成称重结算的商品不计入清点数量。</p>':''}
    ${held.length?'<div class="warning">以下 '+held.length+' 单暂缓交付，已从清点数中扣除。<br>'+held.map(o=>h(o.no)).join('、')+'</div>':''}
    <table><thead><tr><th>商品 / 规格</th><th>待分货</th><th>待到店</th><th>待提货</th></tr></thead>
    <tbody>${[...map].map(([k,v])=>`<tr><td>${h(k)}</td>${['paid','packed','ready'].map(t=>`<td>${v[t]?v[t]+h(v.label):'—'}</td>`).join('')}</tr>`).join('')}</tbody></table>
    ${map.size?'':'<p>没有待交付商品。</p>'}
    <h3>已提货 ${done.length} 单</h3><p>对应门店费用 ${money(done.reduce((n,o)=>n+o.fee,0))}，以管理后台最终结算为准。</p>
    ${orders.map(o=>`<div class="block">${info(o)}</div>`).join('')}`,btn('print',I('Printer')+'打印清点单','solid wide'))
}
async function write(op,args){
  try{
    const next=await call(op,{rev:d.rev,...args})
    d=next;close();render();match=null
    toast(op==='lossReport'?'货损已上报，暂缓交付':op==='lossSign'?'补送已签收':op==='lateWork'?'处理记录已保存':op==='report'?'已上报，暂缓交付':op==='withdraw'?'已撤回':op==='arrive'?'已确认到货':'核销成功，已完成提货')
  }catch(e){
    if([409,403,401].includes(e.status)){close();await load(true)}
    throw e
  }
}
async function storePerformance(days){
  const auth=creds
  let data
  try{data=await call('performance',{days})}catch(e){
    if([401,403].includes(e.status)){offline();await init()}
    throw e
  }
  if(!auth||auth!==creds||auth.store!==d?.store.id)return
  const r=data.report
  show('本店经营与合作',`<div class="storeEarnings"><h3>${h(d.store.name)} · ${r.from} 至 ${r.to}</h3>
    <div class="tools">${[7,30,90].map(n=>btn('performance:'+n,'近 '+n+' 天',n===days?'solid':'outline')).join('')}</div>
    <p>上期 ${r.previous}，按交付日统计，净销售额只计已核销及退款。</p>
    <div class="storeAmounts">${r.metrics.map(m=>`<div><small>${h(m.label)}</small><b>${h(m.value)}</b><small>上期 ${h(m.prior)}</small></div>`).join('')}</div>
    <h3>当前政策 · ${h(r.state)}</h3><p>${h(r.policy)}<br>${h(r.targets)}</p><p>抵扣后待收 ${h(r.due)}，历史订单按下单政策结算。</p>
    ${[r.agreement,r.next].filter(Boolean).map(c=>`<details class="feeCard"><summary>${h(c.ref)} · ${h(c.state)}<small>${c.start} 至 ${c.end}</small></summary><p>${h(c.policy)}</p><p>${h(c.targets)}</p><p>${h(c.terms)}</p></details>`).join('')}
    ${r.notices.map(x=>`<p><b>${x.date} · 合作反馈</b><br>${h(x.message)}</p>`).join('')}</div>`,
    btn('performance:'+days,'刷新','outline')+btn('earnings','佣金与对账','solid'))
}
async function earnings(mode='orders',offset='0',version){
  const auth=creds
  let response
  try{response=await call('earnings',{feeMode:mode,feeOffset:+offset,...(version?{feeRev:+version}:{})})}catch(e){
    if([401,403].includes(e.status)){offline();await init()}
    throw e
  }
  if(!auth||auth!==creds)return
  const a=response.statement,p=a.page
  const pageLink=(n,text)=>btn('earnings:'+mode+':'+n+':'+a.rev,text,'outline')
  const pages=p?`<div class="tools">${p.start?pageLink(p.start-p.size,'上一页'):''}<small>共 ${p.count} 笔 · 第 ${1+Math.floor(p.start/p.size)} 页</small>${p.start+p.size<p.count?pageLink(p.start+p.size,'下一页'):''}</div>`:''
  const totals=[['累计佣金',a.commission],['累计提货费',a.pickup],['已实收',a.paid],['待结金额',a.due],['售后待扣回',a.credit],['抵扣后应收',a.netDue]]
  const lines=mode==='orders'?a.rows.slice().sort((x,y)=>Number(!!y.remaining)-Number(!!x.remaining)||y.day.localeCompare(x.day)).map(r=>`<details class="feeCard">
    <summary><b>${h(r.no)}</b> · ${r.remaining<0?'待扣回 '+money(-r.remaining):r.remaining?'待结 '+money(r.remaining):'已结清'}
    <small>${r.tripNo?r.tripNo+" · ":""}${r.groupTitle?h(r.groupTitle)+" · ":""}${r.legacy?'历史单':'核销'} ${r.day}　佣金 ${money(r.commission)}　提货费 ${money(r.pickup)}</small></summary>
    <p>${h(r.term)} · 到期 ${r.due}<br>净收款 ${money(r.net)} · 佣金比例 ${r.rate/100}%<br>每计费单位 ${money(r.piece)} · 已结净额 ${money(r.paid)}</p>
    ${r.history.map((x,i)=>`<p>${x.day} · ${i?'售后调整后':r.legacy?'期初':'核销时'}　佣金 ${money(x.commission)}　提货费 ${money(x.pickup)}</p>`).join('')}
    </details>`):a.bills.map(b=>`<details class="feeCard"><summary><b>${b.no}</b> · 实收 ${money(b.cash)}
      <small>${b.date} · ${h(b.method)}　结算 ${money(b.credit+b.cash)}　扣回 ${money(b.credit)}</small></summary>
      ${b.lines.map(l=>`<p>${h(l.no)}　${l.amount<0?'售后扣回':'结算'} ${money(Math.abs(l.amount))}</p>`).join('')}</details>`)
  show('佣金与对账',`<div class="storeEarnings"><h3>${h(a.name)} · ${h(a.term)}</h3>
    <p>当前佣金 ${a.rate/100}% · 提货费 ${money(a.piece)} / 计费单位</p>
    <div class="storeAmounts">${totals.map(([name,v])=>`<div><small>${name}</small><b>${money(v)}</b></div>`).join('')}</div>
    <p>逾期 ${money(a.late)}　今日到期 ${money(a.now)}　未来 3 天 ${money(a.soon)}</p>
    <p>已核销订单按下单时的约定计费，多付款从下次结算扣回。点击单号查看明细。</p>
    <div class="tools">${btn('earnings:orders','订单明细',mode==='orders'?'solid':'outline')}${btn('earnings:bills','结算记录',mode==='bills'?'solid':'outline')}</div>
    ${pages}${lines.join('')||'<p>本店暂无相关记录。</p>'}</div>`,btn('earnings:'+mode,'刷新','outline')+btn('print',p?'打印本页':'打印对账','solid'))
}
function lateForm(o){
  const p=o.pickup
  const logs=p.contacts.map(c=>`<p>${h(c.at.replace('T',' '))} · ${h(c.result)} · ${h(c.note)}</p>`).join('')
  show('超时未提货',`<p>${smallHead(o)} · ${o.no}</p><div class="warning">${h(o.pickupText)}</div>
    <div class="tools">${btn('latePhone:'+o.id,'查看联系号码','outline')}<b id="ltPhone"></b></div>
    ${o.qualityNotice?`<p class="warning">${h(o.qualityNotice)}</p>`:''}
    <input type="hidden" name="id" value="${o.id}">
    <label>处理方式<select name="action"><option value="contact">记录联系</option><option value="schedule">确认改约</option><option value="returning">登记退仓</option></select></label>
    <label id="lateResult">联系结果<select name="result"><option value="missed">未接通</option><option value="reached">已联系</option><option value="later">稍后再联系</option><option value="cancel">顾客要求退款</option></select></label>
    <div id="lateSchedule" hidden><label>新的最晚提货时间<input name="until" type="datetime-local" value="${p.ask}"></label>
      <p>${p.unbound?'无关联批次，不能改约':p.end?'最早批次到期日 '+p.end:''}</p>
      ${p.unknown?'<label class="ltCheck"><input type="checkbox" name="verified"> 已核实未填到期日批次的有效期</label>':''}</div>
    <p id="lateReturn" class="notice" hidden>请在实物离店时登记退仓。仓库实收和退款由后台确认。</p>
    <label>联系情况、改约核验或交接说明<textarea name="note" required maxlength="200"></textarea></label>
    ${logs}`,'<button class="solid wide" type="submit">保存处理记录</button>','lateWork')
  const select=$('#panel [name=action]')
  select.onchange=()=>{
    $('#lateResult').hidden=select.value!=='contact'
    $('#lateSchedule').hidden=select.value!=='schedule'
    $('#lateReturn').hidden=select.value!=='returning'
  }
}
async function click(act,x,offset,version){
  if(act==='promo'){
    const item=d.promos.find(p=>p.id===+x),result=await call('promoImage',{id:+x})
    return show('本店推广码',`<div class="promoCard"><h3>${h(item.name)}</h3><img alt="门店推广码" src="${h(result.png)}"><p>本机测试码，仅限电脑试用或在已连接的小程序内扫描。请勿作为提货码。</p><a href="${h(result.link)}" target="_blank" rel="noopener">打开顾客端 ↗</a></div>`,`<a class="solid" download="乡里鲜-${item.code}.png" href="${h(result.png)}">下载测试码</a>`)
  }
  if(act==='late')return lateForm(order(+x))
  if(act==='latePhone'){
    const {phone}=await call('latePhone',{id:+x,rev:d.rev})
    const n=$('#ltPhone')
    if(n)n.textContent=phone||'未登记完整手机号'
    return
  }
  if(act==='sign'||act==='delivery'){
    const r=d.deliveries.find(v=>v.key===x)
    if(act==='sign')return receive(r.pending.map(order),r)
    return show('配送单 '+r.key,`<p>${r.no} · ${h(r.title)} · ${r.state}</p>`+r.ids.map(id=>`<div class="block">${info(order(id))}${supportBox(order(id),true)}</div>`).join(''),btn('close','关闭','outline wide'))
  }
  if(act==='performance')return storePerformance(+x)
  if(act==='earnings')return earnings(x,offset,version)
  const id=+x
  if(act==='history'){date='all';return load(true,+x)}
  if(act==='refresh'){await load(true);return toast('已刷新')}
  if(act==='exit'){if(creds?.staffToken)await call('staffLogout').catch(()=>{});offline();login();return init()}
  if(act==='filter'){filter=x;return render()}
  if(act==='today'||act==='all'){date=act==='today'?d.today:'all';filter=query='';return render()}
  if(act==='view')return show('自提详情',info(order(id))+supportBox(order(id),true),btn('close','关闭','outline wide'))
  if(act==='receive')return receive([order(id)])
  if(act==='lossReport')return lossForm(order(id))
  if(act==='lossSign'){
    const o=d.orders.find(o=>o.losses?.some(r=>r.id===id&&r.canReceive))
    if(o&&confirm('已逐件清点补送商品，确认完好并签收？'))return write('lossSign',{id:o.id,lossId:id})
    return
  }
  if(act==='issue')return issueForm(order(id),true)
  if(act==='withdraw')return withdrawBox(order(id))
  if(act==='undoIssue')return write('withdraw',{id,requestId:order(id).requests.find(r=>r.state==='open').id})
  if(act==='batch')return receive(batchRows())
  if(act==='arrive')return write('arrive',{ids:arrivalIds,batch:arrivalBatch})
  if(act==='hand')return checkOrder(order(id),null,d.rev)
  if(act==='code')return code(id)
  if(act==='manifest')return manifest()
  if(act==='print')return window.print()
}
async function submit(action,f){
  if(action==='lateWork')return write('lateWork',{...f,id:+f.id,verified:f.verified==='on'})
  if(action==='lossReport')return write('lossReport',await submitLoss(f))
  if(action==='issue')return write('report',issueArgs(f))
  if(action==='login'){
    const auth={store:+f.store,access:f.access?.trim()}
    if(f.login){
      const r=await api('staffLogin',{store:auth.store,login:f.login,password:f.password})
      auth.staffToken=r.staffToken
    }
    const next=await api('list',auth)
    creds=auth;sessionStorage[key]=JSON.stringify(auth);d=next;date=d.today;render()
  }
  if(action==='code'){
    const r=await call('find',{code:f.code})
    if(f.id&&r.match.id!==+f.id)throw Error('该码与当前订单不符，请重新核对')
    checkOrder(r.match,f.code,r.rev)
  }
  if(action==='finish')return write('pickup',{...match,confirm:f.confirm==='on'})
}
listen(click,submit,()=>load())
run(init)
