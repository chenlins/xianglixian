import {mountMesh,closeMesh} from './mesh.js'
import {mountCluster,closeCluster} from './cluster.js'
import {mountHA,closeHA} from './failover.js'
import {profile as accountMenu,team,state as site} from './session.js'
import {mountNetwork,whField} from './networkdesk.js'
import {emptyNetwork,dispatchText} from './network.js'
import {mountAdvisor} from './advisor.js'
import {emptyStrategy} from './strategy.js'
import {mountFamily} from './familydesk.js'
import {emptyFamily,billDue} from './family.js'
import {openPeriodBuy} from './groupdesk.js'
import {mountPartners,partnerAlerts} from './partnerdesk.js'
import {emptyPartners,policy} from './partnership.js'
import {mountDeals,customerDeals} from './dealsdesk.js'
import {dealLabel,emptyDeals} from './deals.js'
import {channelOpen,sourceName} from './channels.js'
import {mountChannels} from './channeldesk.js'
import {bindScale,scaleFields,mountWeigh,weightDetail,weightForm} from './weighdesk.js'
import {scaleInfo,blockedWeight,goodsValue} from './weight.js'
import {mountMonitor,closeMonitor,monitorBadge} from './monitor.js'
import {mountRecovery,closeRecovery,backupBadge} from './recovery.js'
import {mountNotices,closeNotices} from './notices.js'
import {mountPay,closePay,online} from './wxpay.js'
import {mountTeam} from './team.js'
import {mountCash,fundPicker,fundReminder} from './cashdesk.js'
import {mountProfit,focusProfit} from './profitdesk.js'
import {mountLate} from './late.js'
import {pickupRows,stopPickup,emptyPickup,pickupView} from './pickup.js'
import {mountTrace,focusTrace} from './trace.js'
import {problem,labels as qualityLabels,stateOf,lotsOf} from './quality.js'
import {storeLedger} from './storefees.js'
import {emptySchedule} from './scheduler.js'
import {mountLoss} from './lossdesk.js'
import {lossHold} from './loss.js'
import {mountSchedule} from './scheduledesk.js'
import {emptyMotor} from './motor.js'
import {mountMotor} from './motordesk.js'
import {mountDrivers} from './driverdesk.js'
import {mountMap} from './mapdesk.js'
import {mountFleet,focusFleet,routeQuery} from './fleet.js'
import {tripNo,shipped,shares,expenseShares,docsFor} from './delivery.js'
import {groupQuery,mountGroups} from './groupdesk.js'
import {campaign,groupStatus,winning,reservations,pendingRefund} from './campaigns.js'
import {feeNotice,orderFees,financeStore,mountPayout,closePayout} from './payout.js'
import {buyQuery,groupPurchases,openAccounts,mountBuy,closeBuy,financePurchases} from './buy.js'
import {termLabel,termOf,reminders,purchaseStats,receiptMap,poNo,supplierTotals} from './purchases.js'
import {mountForecast,closeForecast} from './forecast.js'
import {mountDesk,closeDesk,deskBadge} from './desk.js'
import {mountCare,closeCare,selectCare} from './care.js'
import {mountDaily,closeDaily} from './daily.js'
import {targetQuote,servicePlan,serviceRows,caseCosts,caseLabel,eligibleLots,kinds,serviceSupplies,pendingFor} from './after.js'
import {replacements,outbound,mixAmounts,multiOptions,isSwap,swapCash,swapOptions,originalLines,wholeReturn,resized,remainingLines,returnState,returnOptions,planReturn} from './returns.js'
import {supplyTypes,supplyValues,references,planSupplies,linePackagingCosts,usageRows,manualUses,hasPicks} from './materials.js'
import {icon as I} from './icons.js'
import {visitOutcomes,stages,categories,dateStr,shift,valid,stats,total,lookup} from './domain.js'
import {plus,lineValue,product,quote,balanceRows,stockValues,moveLabels,lossExpenses,productSales} from './stock.js'
import {profiles,summary,byCommunity,findCustomers} from './customers.js'
import {saleQty,saleUnit,packLabel,capacity,countable,unitBreakdown,sameSize,stockQty} from './packs.js'
const $=(s,p=document)=>p.querySelector(s)
const $$=(s,p=document)=>[...p.querySelectorAll(s)]
const el=$('#app'),drawer=$('#drawer'),ask=$('#ask')
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const num=(x,d=0)=>x.toLocaleString('zh-CN',{minimumFractionDigits:d,maximumFractionDigits:d})
const money=(x,full=false)=>`${x<0?'−':''}¥${num(Math.abs(x)/100,full||x%100?2:0)}`
const fen=x=>Math.round(Number(x)*100)
const no=o=>'XL'+o.date.replaceAll('-','').slice(2)+String(o.id).padStart(4,'0')
const today=dateStr(),week=shift(today,-6)
const pages={
  home:['经营概览','LayoutDashboard'],profit:['利润分析','ChartColumnIncreasing'],cash:['资金与对账','Wallet'],weigh:['称重结算','Scale'],wxpay:['微信支付','HandCoins'],regions:['跨机房多活','ShieldCheck'],vm:['跨服务器高可用','ShieldCheck'],mesh:['分布式高可用','ShieldCheck'],cluster:['三机高可用集群','ShieldCheck'],failover:['异地监控与切换','ShieldCheck'],monitor:['服务器监控','ChartNoAxesCombined'],recovery:['备份与恢复','Database'],notices:['微信通知','Bell'],daily:['AI 经营日报','FileText'],forecast:['AI 销量预测','ChartColumnIncreasing'],care:['AI 客户维护','NotebookTabs'],desk:['AI 客服','BookOpen'],orders:['订单管理','ClipboardList'],dispatch:['门店分货','Package'],fleet:['配送管理','Truck'],late:['超时未提货','Clock'],
  requests:['售后与异常','ListChecks'],customers:['客户管理','Users'],channels:['推广渠道','ChartNoAxesCombined'],deals:['优惠与奖励','ShoppingBag'],after:['售后管理','Undo2'],
  groups:['团购预售','ShoppingBag'],payout:['门店结算','HandCoins'],purchase:['采购管理','PackageCheck'],products:['商品管理','ShoppingBasket'],inventory:['库存管理','Boxes'],trace:['质检溯源','PackageCheck'],materials:['包装耗材','Package'],
  suppliers:['供应商管理','Warehouse'],schedule:['智能排车','Truck'],losses:['配送货损','Truck'],motor:['车辆与司机结算','Truck'],drivers:['司机与轨迹','Truck'],maps:['地图与路线','MapPin'],network:['公司与仓配','Warehouse'],advisor:['AI 经营优化','ChartNoAxesCombined'],family:['定期订购与家庭套餐','CalendarDays'],partners:['门店经营与合作','Store'],stores:['门店管理','Store'],finance:['成本利润','ChartNoAxesCombined'],team:['员工与权限','Users'],books:['账本与备份','Database']
}
let page='home',book=/^(demo|live)\d*$/.test(localStorage.xlxBook)?localStorage.xlxBook:'demo',company,db,rev,busy=false,from=week,to=today,
  keyword='',filter='',point='',pn=1,metric='net',tab='stores',shipment='',trendData=[],timer
const storeName=id=>esc(lookup(db.stores,id)?.name||'—')
const supName=id=>esc(lookup(db.suppliers,id)?.name||'—')
document.addEventListener('click',e=>{
  if(e.target.closest('[data-fast-query]')){location.hash='query/'+book;location.reload()}
})
const bookName=()=>(book.startsWith('demo')?'演示账本':'正式账本')+(company&&(company.ver||book.length>4)?' · '+company.name:'')
const within=o=>o.date>=from&&o.date<=to
const all=()=>db.orders.filter(within).sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id)
const fees=()=>[...db.expenses,...lossExpenses(db)].filter(within).sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id)
const flag=status=>`<span class="badge ${status}">${stages[status]}</span>`
const btn=(a,text,icon='',kind='',data='')=>`<button type="button" class="${kind}" data-act="${a}" ${data}>${icon?I(icon,17):''}${text}</button>`
const mini=(a,title,icon,id='')=>btn(a,'',icon,'mini',`aria-label="${title}" title="${title}" data-id="${id}"`)
const option=(v,s,selected)=>`<option value="${esc(v)}" ${String(v)===String(selected)?'selected':''}>${esc(s)}</option>`
const options=(xs,val)=>xs.map(x=>option(x.id,x.name,val)).join('')
function msg(s){
  const t=$('#toast');clearTimeout(timer);t.textContent=s;t.classList.add('on')
  timer=setTimeout(()=>t.classList.remove('on'),3200)
}
function warn(message){
  const modal=[ask,drawer].find(d=>d.open)
  if(modal&&$('.err',modal))$('.err',modal).textContent=message
  else msg(message)
}
let wxPending=false
let selection,orderCount,version=0,queryTimer
const panelURL=(name,n=pn)=>'/panel/'+name+'?'+new URLSearchParams({page,from,to,pn:n,keyword,point,filter,...(page==='purchase'?buyQuery(name):page==='fleet'?routeQuery(name):page==='groups'?groupQuery(name):{}),...(page==='profit'?{dim:dimension,basis}:{})})
function accept(data,name){
  company=data.company;db=data.db;rev=data.rev;book=name;localStorage.xlxBook=book
  if(data.payout){db.payout=data.payout;db.overview=data.overview;db.feeWindow=data.feeWindow;db.payoutRev=rev}
  if(data.paidOnline)db.paidOnline=data.paidOnline
  selection=data.selection;orderCount=data.orderCount
  if(['orders','after','requests'].includes(page)&&selection)pn=selection.number
}
async function sync(action=null,newBook=book){
  if(busy)return false
  busy=true
  ++version
  let committed=false
  try{
    wxPending=false
    if(action){
      const r=await fetch('/api/'+newBook,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...action,rev,compact:true})})
      const reply=await r.json()
      if(!r.ok)throw Error(reply.error)
      wxPending=!!reply.paymentPending;committed=true
      if(action.op==='save'&&action.p.date&&!within(action.p))from=to=action.p.date
      if(action.op==='save'&&!action.id){keyword='';filter='';point='';pn=1}
    }
    const r=await fetch(panelURL(newBook),{cache:'no-store'})
    const data=await r.json()
    if(!r.ok)throw Error(data.error)
    accept(data,newBook)
    return true
  }catch(e){warn(committed?'提交已受理，请刷新核对，勿重复操作':e.message==='Failed to fetch'?'无法连接本地服务，请检查启动窗口':e.message);return false}
  finally{busy=false}
}
async function refreshWindow(){
  const previous=page
  if(drawer.open)drawer.close()
  if(await sync()&&page===previous){render();return true}
  return false
}
function rerun(){
  if(!['orders','after','requests'].includes(page)||!selection)return paint()
  clearTimeout(queryTimer)
  const check=++version,url=panelURL(book)
  queryTimer=setTimeout(async()=>{
    try{
      const res=await fetch(url),data=await res.json()
      if(check!==version||url!==panelURL(book)||drawer.open||ask.open)return
      if(!res.ok)throw Error(data.error)
      const focus=document.activeElement?.id==='search',pos=$('#search')?.selectionStart
      accept(data,book);paint()
      if(focus){$('#search').focus();$('#search').setSelectionRange(pos,pos)}
    }catch(e){if(check===version)warn(e.message)}
  },130)
}
async function commit(a,notice='已保存'){
  const pickAccount=document.querySelector('dialog[open] [name=fundAccount]:not(:disabled)')
  if(pickAccount?.value&&a.op!=='funds'&&!(a.op==='purchase'&&a.action==='create'))a={...a,fundAccount:+pickAccount.value}
  if(await sync(a)){
    if(ask.open)ask.close()
    if(drawer.open)drawer.close()
    if(a.op==='save'&&a.p.date&&!within(a.p)){
      from=to=a.p.date;notice+='，已切换到对应日期'
    }
    if(a.op==='save'&&!a.id){keyword='';filter='';point='';pn=1}
    render();msg(wxPending?'原路退款已提交，等待渠道确认。请勿重复转账':notice)
    return true
  }
}
async function go(p,newBook=book){
  if(busy)return false
  const prev={page,keyword,point,filter,shipment,pn,tab}
  page=p;keyword=point=filter=shipment='';pn=1;tab='stores'
  if(!await sync(null,newBook)){
    ;({page,keyword,point,filter,shipment,pn,tab}=prev)
    return false
  }
  resetCustomers();resetInventory();materialTab='stock';history.replaceState(null,'','#'+p)
  document.body.classList.remove('mobile')
  window.scrollTo(0,0);render();return true
}
function rangeLabel(){
  return from===to?(from===today?'今天':from):to===today&&from===week?'近 7 天':to===today&&from===shift(today,-29)?'近 30 天':from==='2000-01-01'&&to==='2099-12-31'?'全部日期':from+' 至 '+to
}
let renderedDay=''
let renderedMinute
function render(){
  renderedMinute=new Date(Date.now()+28800000).toISOString().slice(0,16)
  renderedDay=dateStr()
  const paymentCount=reminders(purchaseStats(db),renderedDay).count
  const dueCount=db.customers.filter(c=>c.next&&c.next<=dateStr()&&!c.quiet).length
  const waiting=db.orders.reduce((n,o)=>n+pendingFor(o).length,0)
  const issues=(db.requests||[]).filter(r=>r.active).length
  const feeCount=page==='payout'?(db.payout||storeLedger(db,total)).filter(a=>a.late+a.now+a.soon+a.credit>0).length:0
  const refundCount=(db.campaigns||[]).reduce((n,g)=>n+g.refunds.filter(r=>!r.at).length,0)
  const unassigned=page==='fleet'?docsFor(db).filter(d=>d.available).length:0
  const qHolds=db.lots.filter(l=>['hold','pending','recall'].includes(stateOf(db,l.id))).length
  const fundCount=page==='cash'?fundReminder(db):0
  const weights=db.orders.filter(o=>o.status==='paid'&&blockedWeight(o)).length
  const lateCount=page!=='late'?0:pickupRows(db).filter(x=>['late','ask','return','cash'].includes(x.tab)).length
  const subAlerts=(db.family?.bills||[]).filter(b=>billDue(b)>0).length+(db.family?.subs||[]).filter(s=>s.slots.some(x=>x.error)).length
  const partnerCount=partnerAlerts(db,renderedDay)
  const nav=k=>btn('go',pages[k][0]+(k==='family'&&subAlerts?'<small class="dueBadge">'+subAlerts+'</small>':'')+(k==='partners'&&partnerCount?'<small class="dueBadge" title="协议到期或考核待复查">'+partnerCount+'</small>':'')+(k==='weigh'&&weights?'<small class="dueBadge">'+weights+'</small>':'')+(k==='cash'&&fundCount?'<small class="dueBadge" title="资金待核对">'+fundCount+'</small>':'')+(k==='late'&&lateCount?'<small class="dueBadge" title="待处理提货订单">'+lateCount+'</small>':'')+(k==='trace'&&qHolds?'<small class="dueBadge" title="待检、隔离及召回批次">'+qHolds+'</small>':'')+(k==='fleet'&&unassigned?'<small class="dueBadge" title="未排车配送单">'+unassigned+'</small>':'')+(k==='groups'&&refundCount?'<small class="dueBadge" title="待退款">'+refundCount+'</small>':'')+(k==='payout'&&feeCount?`<small class="dueBadge" title="近期应结或有待扣款的门店">${feeCount}</small>`:'')+(k==='purchase'&&paymentCount?`<small class="dueBadge" title="逾期、今日或 3 天内到期 ${paymentCount} 单">${paymentCount}</small>`:'')+(k==='desk'?'<small id="deskBadge" class="dueBadge" style="display:none"></small>':'')+(k==='requests'&&issues?`<small class="dueBadge">${issues}</small>`:'')+(k==='after'&&waiting?`<small class="dueBadge" title="待处理 ${waiting} 项">${waiting}</small>`:'')+(k==='customers'&&dueCount?`<small class="dueBadge" title="待回访 ${dueCount} 人">${dueCount}</small>`:''),pages[k][1],'nav '+(k===page?'selected':''),`data-page="${k}"`)
  const orderButton=btn('newOrder','新建订单','Plus','primary')
  const primary={regions:'<div id="meshBar" class="actions"></div>',vm:'<div id="meshBar" class="actions"></div>',mesh:'<div id="meshBar" class="actions"></div>',cluster:'<div id="clusterBar" class="actions"></div>',failover:'<div id="haBar" class="actions"></div>',monitor:'<div id="monitorBar" class="actions"></div>',recovery:'<div id="backupBar" class="actions"></div>',notices:'<div id="noticeBar" class="actions"></div>',losses:'<div id="lossActions" class="actions"></div>',schedule:'<div id="scheduleActions" class="actions"></div>',motor:'<div class="actions" id="motorActions"></div>',drivers:btn('go','配送管理','Truck','','data-page="fleet"')+btn('go','地图与路线','MapPin','','data-page="maps"'),maps:'<div class="actions" id="mapActions"></div>',network:'<div class="actions" id="nwActions"></div>',advisor:'<div class="actions" id="adActions"></div>',family:'<div class="actions" id="familyActions"></div>',partners:'<div class="actions" id="partnerActions"></div>',deals:'<div class="actions" id="mkActions"></div>',channels:'<div class="actions" id="chActions"></div>',weigh:btn('reload','刷新','RefreshCw')+btn('go','商品设置','ShoppingBasket','primary','data-page="products"'),wxpay:'<div id="wxPayActions" class="actions"></div>',team:'<div id="teamActions" class="actions"></div>',cash:'<div id="cashActions" class="actions"></div>',profit:'<div id="pfActions" class="actions"></div>',late:'<div id="lateActions" class="actions"></div>',trace:'<div id="traceActions" class="actions"></div>',fleet:'<div id="fleetActions" class="actions"></div>',groups:'<div id="groupActions" class="actions"></div>',payout:'<div id="feeActions" class="actions"></div>',purchase:'<div id="buyActions" class="actions"></div>',forecast:'<div id="fcActions" class="actions"></div>',desk:'<div id="deskActions" class="actions"></div>',care:'<div id="careActions" class="actions"></div>',daily:'<div id="dailyActions" class="actions"></div>',requests:btn('requestExport','导出申请','Download','primary'),after:btn('go','从订单登记售后','Plus','primary','data-page="orders"'),materials:btn('newMaterial','新增耗材','Plus','primary'),products:btn('lateRules','商品提货时限','Clock')+btn('newProduct','新增商品','Plus','primary'),inventory:btn('newReceipt','采购入库','Plus','primary'),customers:btn('go','维护清单','NotebookTabs','','data-page="care"')+btn('newCustomer','新增客户','Plus','primary'),home:orderButton,orders:orderButton,stores:btn('go','门店经营与合作','ChartColumnIncreasing','','data-page="partners"')+btn('newPartner','新增门店','Plus','primary'),suppliers:btn('newPartner','新增供应商','Plus','primary'),finance:btn('go','利润分析','ChartColumnIncreasing','','data-page="profit"')+btn('newExpense','记录支出','Plus','primary'),dispatch:btn('export','导出清单','Download','primary'),books:btn('backup','导出备份','Download','primary')}
  el.innerHTML=`<aside><div class="brand"><img src="/logo.svg" alt="">乡里鲜</div>
    <nav><small>工作台</small><button class="nav" type="button" data-fast-query>${I('Search',18)}经营快查</button>${['home','profit','cash','wxpay','notices','daily','forecast','advisor','care','desk','groups','orders','weigh','requests','after','customers','channels','deals','family','dispatch','fleet','schedule','losses','drivers','motor','maps','late','partners','payout','finance'].map(nav).join('')}
    <small>商品与库存</small>${['network','products','purchase','inventory','trace','materials'].map(nav).join('')}
    <small>基础资料</small>${['suppliers','stores'].map(nav).join('')}
    <small>系统</small>${nav('team')}${site.lab?(site.regions?nav('regions'):site.hosts?nav('vm'):site.mesh?nav('mesh'):''):nav('monitor')+nav('failover')+nav('cluster')+nav('mesh')+nav('vm')+nav('regions')+nav('recovery')}${nav('books')}</nav>
    <div class="scenery"></div>
    <div class="local"><i></i>本地运行中 ${mini('reload','刷新数据','RefreshCw')}</div></aside>
    <div class="cover" data-act="sidebar"></div><main>
    ${site.lab?`<div class="haLab">${site.regions?'跨机房':site.hosts?'跨服务器':site.mesh?'分布式':site.trio?'三机':'双机'}演练站 · 数据独立，仅供测试</div>`:''}<header><div class="row">${mini('sidebar','切换侧栏','PanelLeft')}<span class="line"></span><span class="place">${I('MapPin',16)}泸州 · 江阳区</span></div>
    <div class="row">${btn('books',`<i class="dot ${book}"></i>${esc(bookName())} ${I('ChevronDown',14)}`,'','bookbtn')}
    <button id="monitorAlert" class="link" data-act="go" data-page="monitor" hidden></button><button id="backupAlert" type="button" class="link" data-act="go" data-page="recovery" hidden></button><span class="line"></span>${accountMenu()}</div></header>
    <div class="workspace"><div class="pagehead"><h1>${pages[page][0]}</h1><div class="actions">
    ${['regions','vm','mesh','cluster','failover','monitor','recovery','notices','losses','schedule','motor','drivers','maps','network','advisor','family','deals','weigh','wxpay','team','daily','forecast','groups','trace','fleet','late','purchase','payout','care','desk','products','inventory','materials','requests','after','books','customers','stores','suppliers'].includes(page)?'':btn('range',`${rangeLabel()} ${I('ChevronDown',14)}`,'CalendarDays','range')}
    ${['orders','customers','products','inventory','materials','after'].includes(page)?btn('export','导出','Download'):''}${primary[page]}</div></div>
    <div id="view"></div></div></main>`
  paint()
}
function blank(s='暂无记录'){return `<div class="blank">${I('Inbox',30)}${s}</div>`}
function table(head,rows,cls=''){
  return `<div class="scroll"><table class="${cls}"><thead><tr>${head.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>${rows.length?'':blank('没有符合条件的记录')}`
}
function kpis(items){
  return `<section class="kpis">${items.map(([name,value,ic,cls,hint])=>`<div class="kpi"><div class="label"><span class="tile ${cls}">${I(ic,18)}</span>${name}</div><strong class="${String(value).startsWith('−')?'neg':''}">${value}</strong><small>${hint}</small></div>`).join('')}</section>`
}
function trend(orders,expenses){
  if(selection)orders=selection.daily
  const start=from==='2000-01-01'&&to==='2099-12-31'?[...orders,...expenses].reduce((m,o)=>o.date<m?o.date:m,today):from
  const end=from==='2000-01-01'&&to==='2099-12-31'?[...orders,...expenses].reduce((m,o)=>o.date>m?o.date:m,today):to
  const days=(Date.parse(end)-Date.parse(start))/86400000+1
  const stride=Math.max(1,Math.ceil(days/31))
  let points=[]
  for(let i=0;i<days;i+=stride){
    const date=shift(start,i),last=shift(start,Math.min(days-1,i+stride-1)),f=o=>o.date>=date&&o.date<=last
    const sum=stats(selection?[]:orders.filter(f),expenses.filter(f))
    if(selection)for(const x of orders.filter(f))for(const k in x)if(typeof x[k]==='number')sum[k]+=x[k]
    points.push({date,last,...sum})
  }
  trendData=points
  const vals=points.map(x=>x[metric]/100),low=Math.min(0,...vals),high=Math.max(0,...vals),h=high-low||400
  const power=10**Math.floor(Math.log10(h/4))
  const step=([1,1.5,2,2.5,3,4,5,6,8,10].find(n=>n*power>=h/4)??10)*power
  const min=Math.floor(low/step)*step,max=Math.max((Math.ceil(high/step))*step,min+4*step)
  const x=i=>vals.length===1?300:i/(vals.length-1)*600
  const y=v=>10+160*(max-v)/(max-min)
  const coords=vals.map((v,i)=>[x(i),y(v)])
  let line='M'+coords[0].join(' ')
  for(let i=1;i<coords.length;i++){
    let [a,b]=coords[i-1],[c,d]=coords[i]
    line+=` C${a+(c-a)*.41} ${b} ${a+(c-a)*.59} ${d} ${c} ${d}`
  }
  const grid=Array.from({length:Math.round((max-min)/step)+1},(_,i)=>`<div class="gridline" style="top:${y(min+step*i)/1.8}%"><span>${num(+(min+step*i).toFixed(4),((min+step*i)%1)?2:0)}</span></div>`).join('')
  return `<section class="trend"><div class="secHead"><h2>经营趋势</h2><div class="tabs">${[['net','销售额'],['profit','利润']].map(([k,n])=>btn('metric',n,'',k===metric?'chosen':'',`data-key="${k}"`)).join('')}</div></div>
    <div class="graph">${grid}<svg viewBox="0 0 600 180" preserveAspectRatio="none"><defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#13af83" stop-opacity=".20"/><stop offset="100%" stop-color="#13af83" stop-opacity=".01"/></linearGradient></defs>
    ${points.length>1?`<path d="${line} L600 170 H0 Z" fill="url(#shade)"/><path class="trace" d="${line}" stroke="#0c9872" stroke-width="2.6" vector-effect="non-scaling-stroke" fill="none"/>`:''}</svg>
    ${coords.map(([a,b],i)=>`<div class="dotpoint" style="left:${a/6}%;top:${b/1.8}%"></div>${i%Math.ceil(days/stride/7)===0?`<span class="tick" style="left:${a/6}%">${points[i].date.slice(5).replace('-','/')}</span>`:''}`).join('')}
    <div class="tip" hidden></div></div></section>`
}





function chartHover(){
  const g=$('.graph');if(!g)return
  const tip=$('.tip',g)
  g.onpointermove=e=>{
    let rect=g.getBoundingClientRect(),p=(e.clientX-rect.left)/rect.width,i=Math.min(trendData.length-1,Math.max(0,Math.round(p*(trendData.length-1)))),d=trendData[i]
    tip.style.left=Math.max(0,Math.min(rect.width-145,p*rect.width-60))+'px'
    tip.hidden=false;tip.innerHTML=`${d.date}${d.date!==d.last?' ~ '+d.last:''}<br>${metric==='net'?'销售额':'利润'} <b>${money(d[metric],true)}</b>`
    $$('.dotpoint',g).forEach((x,j)=>x.classList.toggle('focus',j===i))
  }
  g.onpointerleave=()=>{tip.hidden=true;$$('.dotpoint',g).forEach(x=>x.classList.remove('focus'))}
}
function linesText(o){return esc(linesPlain(o))}
function orderFlag(o){
  const state=groupStatus(db,o),w=scaleInfo(o)
  return (w&&o.status==='paid'?'<span class="badge '+(w.state==='settled'?'done':'unpaid')+'">'+w.label+'</span> ':'')+(state?'<span class="badge paid">'+state+'</span>':flag(o.status))+(o.campaign?'<small class="block">团 #'+o.campaign+' · '+esc(campaign(db,o.campaign).title)+'</small>':'')
}
function orderTable(xs,short=false){
  return table(['订单编号','客户','商品明细','自提门店','订单金额','状态',...short?[]:['交付日期'],'操作'],xs.map(o=>`<tr><td>${btn('detail',no(o),'','numberlink',`data-id="${o.id}"`)}${db.network?'<small class="block">'+esc(dispatchText(db,o))+'</small>':''}</td><td>${cbutton('profile',esc(o.customer),o.customerId,'personLink')}${db.channels?.length?'<small>'+esc(sourceName(db,lookup(db.customers,o.customerId)?.origin))+'</small>':''}</td><td class="wrapCell">${linesText(o)}</td><td>${storeName(o.store)}</td><td class="num">${money(total(o).sum,true)}${swapCash(o).extra?`<small class="block">含补收 ${money(swapCash(o).extra,true)}</small>`:''}${o.returned?`<small class="block">实收 ${money(total(o).net,true)}</small>`:''}</td><td>${orderFlag(o)}${stopPickup(db,o)?'<small class="block neg">'+esc(stopPickup(db,o))+'</small>':''}${o.web||o.arrived?`<small class="block">${online(db,o.id)?'微信已收款':o.web?'线上预订':'线下单'}${o.status==='packed'?(o.arrived?' · 已到店':' · 待到店'):''}</small>`:''}${pendingFor(o).length?` <small class="amber">售后待办 ${pendingFor(o).length}</small>`:''}${o.returned&&o.status!=='refund'?` <small>${o.services?.some(c=>c.kind==='mixed'&&c.ship)?'混合售后':swapCash(o).refund===o.returned?'换货退差':o.returns?.some(e=>e.kind==='return')?'部分退货':o.returns?.some(e=>e.kind==='damage')?'破损退款':'部分退款'}</small>`:''}</td>${short?'':`<td>${o.date}</td>`}<td>${btn('detail','详情','','link',`data-id="${o.id}"`)}${o.status==='paid'&&blockedWeight(o)?cbutton('weightForm',o.weigh?'查看差额':'称重',o.id):pausedOrder(o)?'<span class="badge unpaid">暂缓交付</span>':!short&&(!o.campaign||o.status==='unpaid')&&['paid','packed','unpaid'].includes(o.status)?btn('next',{paid:'分货',packed:'提货',unpaid:'收款'}[o.status],'','link',`data-id="${o.id}"`):''}</td></tr>`))
}
function payAlert(){
  const r=reminders(purchaseStats(db))
  return r.count?`<div class="payNotice"><div><b>采购付款提醒</b>${r.late?`<span class="neg">已逾期 ${money(r.late,true)}</span>`:''}
    ${r.now?`<span>今日到期 ${money(r.now,true)}</span>`:''}${r.soon?`<span>未来 3 天 ${money(r.soon,true)}</span>`:''}</div>
    ${btn('accounts','查看待付 '+I('ArrowRight',14),'','link')}</div>`:''
}
function dashboard(xs,ex,s){
  if(selection){s={...selection.sum};const extra=stats([],ex).extra;s.extra+=extra;s.profit-=extra}
  const cost=s.cost+s.fee+s.extra
  return (selection?'':payAlert()+feeNotice(storeLedger(db,total),money))+kpis([['销售额',money(s.net,true),'Wallet','mint',`已收款 ${money(s.gross)} · 退款 ${money(s.returned)}`],['有效订单',`${s.count}<em> 单</em>`,'ClipboardList','blue',`已售 ${soldSummary(xs)}`],['经营利润',money(s.profit,true),'ChartNoAxesCombined','violet',`总成本 ${money(cost)}`],['待分货',`${s.pendingOrders}<em> 单</em>`,'Package','orange',`另有 ${s.waitingOrders} 单待提货`]])+`<div class="charts">${trend(xs,ex)}${split(xs)}</div>
    <section class="recent"><div class="secHead"><h2>最近订单</h2>${btn('go','全部订单 '+I('ArrowRight',15),'','link','data-page="orders"')}</div>${orderTable(xs.slice(0,6),true)}</section>`
}
function filtered(){
  return all().filter(o=>(!filter||o.status===filter||filter==='partial'&&(o.returns?.some(e=>e.kind==='return')||o.services?.some(c=>c.ship&&includesMethod(c,'return')))&&o.status!=='refund'||filter==='damage'&&o.returns?.some(e=>e.kind==='damage')||filter==='waiting'&&pendingFor(o).length)&&(!point||o.store==point)&&[no(o),o.customer,o.phone,o.note,...o.lines.map(l=>l.batch+' '+l.name)].join(' ').toLowerCase().includes(keyword.trim().toLowerCase()))
}
const search=hint=>`<label class="search">${I('Search',17)}<input aria-label="搜索" placeholder="${hint}" id="search" value="${esc(keyword)}"></label>`
const storeFilter=()=>`<select id="point" aria-label="筛选门店"><option value="">全部门店</option>${options(db.stores,point)}</select>`
function paginate(xs,fn){
  if(['orders','after','requests'].includes(page)&&selection)return fn(xs)+`<div class="pagination">共 ${selection.count} 条 ${mini('prev','上一页','ChevronLeft')}${selection.number} / ${Math.max(1,Math.ceil(selection.count/selection.size))}${mini('nextpage','下一页','ChevronRight')}</div>`
  const max=Math.max(1,Math.ceil(xs.length/12));pn=Math.max(1,Math.min(pn,max))
  return fn(xs.slice((pn-1)*12,pn*12))+`<div class="pagination">共 ${xs.length} 条 ${mini('prev','上一页','ChevronLeft')}${pn} / ${max}${mini('nextpage','下一页','ChevronRight')}</div>`
}
function orders(){
  const xs=filtered(),s=selection?.sum||stats(xs)
  return `<section><div class="bar">${search('订单号、客户、电话或批次')}${storeFilter()}<select id="filter" aria-label="筛选状态"><option value="">全部状态</option>${Object.entries(stages).map(([k,n])=>option(k,n,filter)).join('')}${option('partial','部分退货',filter)}${option('damage','破损退款',filter)}${option('waiting','售后待办',filter)}</select>${btn('resetFilter','重置','','link')}</div>
    <div class="summary">有效订单 <b>${s.count} 单</b> 已售 <b>${soldSummary(xs)}</b> 净收款 <b>${money(s.net,true)}</b></div>${paginate(xs,rows=>orderTable(rows))}</section>`
}
function partners(){
  const sup=page==='suppliers'
  const debt=new Map(sup?(db.supplierSummary||supplierTotals(purchaseStats(db))).map(r=>[r.id,r]):[])
  const rows=db[page].filter(p=>[p.name,p.phone,p.contact,p.address,p.note].join(' ').toLowerCase().includes(keyword.trim().toLowerCase()))
  const bt=x=>`<td class="operations">${mini('editPartner','编辑','Pencil',x.id)}${mini('toggle',x.enabled?'停用':'启用',x.enabled?'Archive':'ArchiveRestore',x.id)}${mini('del','删除','Trash2',x.id)}</td>`
  return `<section><div class="bar">${search('名称、联系人、电话或地址')}<small>共 ${rows.length} 家 · ${sup?'报价变更只影响新订单':'显示当前执行政策，编辑可设协议外的默认值'}</small></div>`+
  paginate(sup?rows:rows.map(x=>({...x,...policy(db,x)})),xs=>table([sup?'供应商':'门店','联系人','电话',sup?'已报价商品':'销售佣金',sup?'在库批次':'提货费 / 单位',...(sup?['待付 / 应退','待抵预付 / 可用余额']:[]),'地址','状态','操作'],xs.map(x=>`<tr><td><b>${esc(x.name)}</b><small class="block">${termLabel(x.term)}</small></td><td>${esc(x.contact)||'—'}</td><td>${esc(x.phone)||'—'}</td><td>${sup?Object.keys(x.quotes).length+' 款':x.rate/100+'%'}</td><td>${sup?balanceRows(db).filter(l=>l.supplier===x.id&&l.qty>0).length+' 批':money(x.piece)}</td>${sup?`<td>${money(debt.get(x.id)?.due||0)} / ${money(debt.get(x.id)?.refund||0)}</td><td>${money(debt.get(x.id)?.reserved||0)} / ${money(debt.get(x.id)?.balance||0)}</td>`:''}<td>${esc(x.address)||'—'}</td><td><span class="badge ${x.enabled?'done':'cancel'}">${x.enabled?'正常':'已停用'}</span></td>${bt(x)}</tr>`)))+'</section>'
}
const eligible=()=>all().filter(o=>winning(db,o)&&!blockedWeight(o)&&!problem(db,o)&&total(o).active&&(!shipment||o.status===shipment)&&(!point||o.store==point))
const groups=()=>db.stores.map(store=>({store,orders:eligible().filter(o=>o.store===store.id)})).filter(x=>x.orders.length)
function supplierRows(){
  const map=new Map()
  for(const o of eligible())for(let l of remainingLines(o)){
    let key=JSON.stringify([o.date,l.supplier,l.kind,l.batch,l.cost,l.lot])
    if(!map.has(key))map.set(key,[o.date,lookup(db.suppliers,l.supplier).name,l.name,l.batch||'—',l.cost/100,0,0,0,l.unit,l.lot?'库存出库':'按单采购'])
    let r=map.get(key)
    r[5]=plus(r[5],l.qty);r[6]+=lineValue(l.cost,l.qty);if(o.status==='paid')r[7]=plus(r[7],l.qty)
  }
  return [...map.values()].map(r=>{r[6]=r[6]/100;return r})
}
const procurement=['交付日期','供应商','商品','批次','单位进价','数量','成本（元）','待分货','单位','货源']
function dispatch(){
  const s=stats(eligible()),data=groups()
  return `<section><div class="bar"><div class="tabs">${btn('disp','按门店分货','Store',tab==='stores'?'chosen':'','data-key="stores"')}${btn('disp','按供应商备货','Warehouse',tab==='sup'?'chosen':'','data-key="sup"')}</div>${storeFilter()}<select id="shipment" aria-label="分货状态"><option value="">全部有效订单</option>${['paid','packed','done'].map(k=>option(k,'仅'+stages[k],shipment)).join('')}</select>${btn('print','打印','Printer','right')}</div>
    ${all().some(o=>o.status==='paid'&&blockedWeight(o))?'<p class="wgNote">待称重、待补退订单暂不分货。<button data-act="go" data-page="weigh" class="link">前往称重结算</button></p>':''}
    <div class="summary">商品 <b>${describeSales(eligible())}</b> 待分货 <b>${s.pendingOrders} 单</b> 待提货 <b>${s.waitingOrders} 单</b></div>
    ${tab==='sup'?table(procurement,supplierRows().map(r=>'<tr>'+r.map(n=>`<td>${esc(n)}</td>`).join('')+'</tr>')):table(['自提门店','有效订单','商品及数量','待分货','待提货','已完成','操作'],data.map(({store,orders})=>{
      const x=stats(orders)
      return `<tr><td><b>${esc(store.name)}</b></td><td>${x.count} 单</td><td class="wrapCell">${describeSales(orders)}</td><td class="amber">${x.pendingOrders} 单</td><td>${x.waitingOrders} 单</td><td>${x.count-x.pendingOrders-x.waitingOrders} 单</td><td>${btn('storeList','分货单','','link',`data-id="${store.id}"`)}</td></tr>`
    }))}
    <p class="footnote">质检暂停的订单已排除。团购单由${btn('go','配送管理','Truck','link','data-page="fleet"')}安排发车。当天备货建议选择「仅待分货」。打印与导出保留当前日期、门店及状态筛选。</p></section>`
}
function periodStats(xs,ex){
  if(!db.analysis)return stats(xs,ex)
  const s={...db.analysis.sum},extra=stats([],ex).extra
  s.profit-=extra;s.extra+=extra
  return s
}
function finance(xs,ex,s){
  const activity=db.analysis?.service
  const byTrip=expenseShares(db)
  const recovery=activity?.recovery??xs.reduce((n,o)=>n+(o.lossCredit||0),0),reship=activity?.reship??xs.reduce((n,o)=>n+(o.lossFee||0),0)
  let costs=s.cost+s.fee+s.extra+recovery
  return kpis([['净销售额',money(s.net,true),'Wallet','mint',`退款 ${money(s.returned)}`],['商品及包装成本',money(s.cost,true),'ShoppingBag','blue',`商品 ${money(s.purchase)} · 包装 ${money(s.packaging,true)}`],['门店及其他费用',money(s.fee+s.extra+recovery,true),'ReceiptText','orange',`门店费用 ${money(s.fee)}`],['经营利润',money(s.profit,true),'ChartNoAxesCombined','violet',`利润率 ${s.net?(s.profit/s.net*100).toFixed(1)+'%':'—'}`]])+
  `${(activity?.ship??xs.some(o=>o.services?.some(c=>c.ship)))?`<p class="caseInfo">商品及包装成本已包含售后净成本变动 ${money(s.serviceCost,true)}。换货及混合售后补收 ${money(activity?.extra??xs.reduce((n,o)=>n+swapCash(o).extra,0),true)}，退回 ${money(activity?.refund??xs.reduce((n,o)=>n+swapCash(o).refund,0),true)}，按原单交付日统计。</p>`:''}<section><div class="secHead"><h2>门店收支</h2>${btn('export','导出明细','Download')}</div>${table(['门店','已收款','已退款','净销售额','采购成本','包装成本','门店费用','车次配送','补送运费','货损收回','扣配送后结余'],db.stores.map(p=>{
    const orders=xs.filter(o=>o.store===p.id),x=db.analysis?.stores[p.id]||stats(orders)
    const delivery=ex.reduce((n,e)=>n+(byTrip.get(e.id)?.store===p.id?e.amount:0),0)
    if(!x.gross&&!delivery)return ''
    return `<tr><td>${esc(p.name)}</td>${[x.gross,x.returned,x.net,x.purchase,x.packaging,x.fee,delivery,x.reship??orders.reduce((n,o)=>n+(o.lossFee||0),0),x.recovery??orders.reduce((n,o)=>n+(o.lossCredit||0),0),x.profit-delivery].map(n=>`<td>${money(n,true)}</td>`).join('')}</tr>`
  }).filter(Boolean))}<div class="summary">总成本 <b>${money(costs,true)}</b> 经营利润 = 净销售额 − 总成本 + 已收赔偿与抵扣 ${money(recovery,true)}。总成本含补送运费 ${money(reship,true)}。</div></section>
  ${financeStore(db,from,to,money)}${financePurchases(db,from,to,money)}${financialProducts(xs)}${packBreakdown(xs)}
  <section><div class="secHead"><h2>其他支出 <small>${money(s.extra+recovery-reship,true)}</small></h2>${btn('newExpense','记录支出','Plus','link')}</div>${paginate(ex,rows=>table(['日期','支出类型','金额','备注','操作'],rows.map(e=>`<tr><td>${e.date}</td><td>${esc(e.category)}${e.channel?'<small>'+esc(sourceName(db,e.channel))+'</small>':''}</td><td>${money(e.amount,true)}</td><td>${esc(e.note)||'—'}</td><td>${byTrip.has(e.id)?btn('go','车次分摊','Truck','link','data-page="fleet"'):e.automatic?'<small>库存自动记账</small>':mini('editExpense','编辑','Pencil',e.id)+mini('del','删除','Trash2',e.id)}</td></tr>`)))}</section>
  <p class="footnote">按订单交付日和支出日期归集，车次配送费已计入其他支出，请勿重复录入同一笔运费或人工费。</p>`
}
function books(){
  return `<section class="settings"><h2>当前使用 · ${esc(bookName())}</h2><p>各公司拥有独立账本。演示环境可使用虚构订单和商家练习。</p>
    <div class="setting"><div><b>公司与仓配</b><p>新增、切换公司，设置仓库和配送区域，查看同一环境的经营汇总。</p></div>${btn('go','切换公司','Warehouse','','data-page="network"')}</div>
    <div class="setting"><div><b>用户端与自提门店端</b><p>查看本机试用入口和正式门店访问码。</p></div><a href="/ports">打开双端入口 ↗</a></div>
    <div class="setting"><div><b>切换到${book.startsWith('demo')?'正式':'演示'}账本</b><p>当前账本包含 ${orderCount} 笔订单、${db.suppliers.length} 家供应商和 ${db.stores.length} 家门店。</p></div>${btn('switch','切换账本','NotebookTabs')}</div>
    <div class="setting"><div><b>从备份恢复</b><p>加密备份限同一安装、同一账本。请另存整站备份和恢复密钥。司机轨迹、照片、聊天记录和支付渠道凭证需用整站备份恢复。兼容小型旧 JSON。</p></div>${btn('import','选择备份','Upload')}<input hidden type="file" id="upload" accept=".xlbook,.json"></div>
    ${book.startsWith('demo')?`<div class="setting"><div><b>演示数据</b><p>恢复示例会重新生成近 21 天的虚构订单。</p></div><div class="actions">${btn('blank','清空演示','','danger')}${btn('demo','恢复示例','RotateCcw')}</div></div>`:''}</section>
    <section class="settings"><h2>记账说明</h2><p>新账本请先新增供应商和门店。商品可按不同单位计价。提货费仅按已勾选该费用的商品数量收取。</p><p>确认收款时自动扣减商品和包装耗材库存，进入分货清单。已分货的订单可登记提货。退差价保留备货数量，退货退款按所选商品减少备货。全退后移出分货清单，可分别选择保留无法追回的商品和耗材成本。</p><p>资金与对账按实际收付登记，启用前的历史金额仅供期初核对。请设置各账户期初余额及默认收付账户，日末核对实际余额。</p><p>销售额按交付日统计净收款，支出按登记日期归集。未核销订单的门店费用计入预计成本。核销后计入门店应付，退款按净收款重算，已多付部分从同店后续结算中扣回。系统不执行实际收付款。</p><p>本机版 · 数据文件 data/shop.sqlite · 备份含客户信息，请妥善保管。</p></section>`
}
let dimension='store',basis='closed'
function periodDesk(){
  const p=db.period,n=p.now,b=p.before
  const tabs={store:'自提门店',product:'商品',trip:'配送车次',route:'配送线路',campaign:'团购',channel:'推广渠道',date:'交付日'}
  const label=k=>{
    if(!k)return '未归属'
    if(p.dim==='route'){
      const [start,ids,back]=JSON.parse(k)
      return [start,...ids.map(storeName),...(back?[start]:[])].join(' → ')
    }
    if(p.dim==='date')return k
    if(p.dim==='trip')return '车次 #'+k
    const a=({campaign:db.campaigns,store:db.stores,product:db.products,channel:db.channels})[p.dim]
    const x=a?.find(v=>v.id===k)
    return x?.name||x?.title||String(k)
  }
  const m=v=>money(v,true)
  const head=[tabs[p.dim],'计入订单','净销售额','退款','采购','包装','配送','佣金','提货费','独立报损','其他支出','已收赔偿','净利润','上期净利','增减']
  const line=({key,now:x,before:y})=>[label(key),x.orders,...[x.net,x.refund,x.purchase,x.packaging,x.delivery,x.commission,x.pickup,x.writeOff,x.other,x.recovery,x.profit,y.profit,x.profit-y.profit].map(m)]
  const update=async(dim,mode)=>{
    const old=[dimension,basis];dimension=dim;basis=mode
    if(await sync())render()
    else [dimension,basis]=old
  }
  $('#pfActions').innerHTML='<select aria-label="分析维度" id="periodDim">'+Object.entries(tabs).map(([k,v])=>`<option value="${k}" ${k===p.dim?'selected':''}>${v}</option>`).join('')+'</select><label class="check"><input id="periodOpen" type="checkbox" '+(p.includeOpen?'checked':'')+'>含已付待提</label><button id="periodCsv">导出对比</button>'
  $('#periodDim').onchange=e=>update(e.target.value,basis)
  $('#periodOpen').onchange=e=>update(dimension,e.target.checked?'all':'closed')
  $('#periodCsv').onclick=()=>csv([head,...p.rows.map(line)],tabs[p.dim]+'利润对比')
  $('#view').innerHTML=kpis([['净销售额',m(n.net),'Wallet','mint','上期 '+m(b.net)],['采购及包装',m(n.purchase+n.packaging),'ShoppingBag','blue','配送费 '+m(n.delivery)],['经营净利润',m(n.profit),'ChartNoAxesCombined','violet','上期 '+m(b.profit)],['净利变化',m(n.profit-b.profit),'ReceiptText','orange','计入 '+n.orders+' 单']])+
    `<section><div class="secHead"><h2>${tabs[p.dim]}利润对比</h2><small>${p.prior?'上期 '+p.prior.join(' 至 '):'所选日期无可比上期'}</small></div>${table(head,p.rows.map(r=>'<tr>'+line(r).map(v=>'<td>'+esc(String(v))+'</td>').join('')+'</tr>'))}<p class="footnote">费用按原入账日与商品行权重分摊。订单含多种商品时，各商品订单数不可直接相加。</p></section>`
}

function paint(){
  closeDaily();closeCare(page!=='care');closeDesk();closeForecast();closeBuy();closePayout()
  closePay();closeNotices();closeRecovery();closeMonitor();closeHA();closeCluster();closeMesh()
  if(!site.lab){backupBadge();monitorBadge()}
  if(['mesh','vm','regions'].includes(page))return mountMesh({esc,table,regional:page==='regions'||site.regions,vm:page==='vm'||site.hosts})
  if(page==='cluster')return mountCluster({esc,table,panel,drawer,msg,warn})
  if(page==='failover')return mountHA({esc,table,panel,drawer,msg,warn})
  if(page==='monitor')return mountMonitor({esc,table,panel,drawer,msg,warn})
  if(page==='recovery')return mountRecovery({esc,table,panel,drawer,msg,warn})
  if(page==='network')return mountNetwork({db,book,company,esc,money,table,csv,panel,drawer,icon:I,commit,warn,go,msg,no})
  if(page==='advisor')return mountAdvisor({db,book,rev,esc,money,fen,panel,drawer,table,csv,icon:I,commit,warn,go,checkUpdates,
    newStore:async site=>{if(!await go('stores'))return;editPartner(null,{name:(site.area+'自提点').slice(0,36),address:site.entry?.address||site.area})}})
  if(page==='family')return mountFamily({db,book,panel,drawer,commit,esc,fen,money,table,csv,icon:I,warn,go,buy:id=>{openPeriodBuy(book,id);go('groups')}})
  if(page==='partners')return mountPartners({db,book,from,to,panel,drawer,commit,esc,fen,money,table,no,csv,icon:I,warn,settlementFields,bindTerms,go})
  if(page==='deals')return mountDeals({db,book,panel,drawer,commit,esc,fen,money,table,kpis,no,csv,icon:I,warn})
  if(page==='channels')return mountChannels({db,from,to,book,rev,panel,drawer,esc,table,commit,warn,msg,csv,money,kpis,no,editExpense,icon:I})
  if(page==='weigh')return mountWeigh({db,h:esc,no,storeName,table,book})
  if(page==='notices')return mountNotices({book,esc,table,panel,drawer,confirmBox,msg,warn})
  if(page==='wxpay')return mountPay({book,rev,esc,money,table,panel,drawer,confirmBox,commit,msg,warn,icon:I,checkUpdates})
  if(page==='team')return mountTeam({book,panel,drawer,msg,warn,confirmBox,table})
  if(page==='desk')return mountDesk({book,esc,icon:I,panel,confirmBox,msg,warn,orders:db.orders,no})
  deskBadge(book)
  if(page==='care')return mountCare({book,db,rev,esc,money,icon:I,msg,panel,commit,telMask,checkUpdates})
  if(page==='cash')return mountCash({book,db,from,to,rev,exportPages,esc,money,fen,panel,confirmBox,commit,table,csv,msg,no,icon:I})
  if(page==='profit'&&db.period)return periodDesk()
  if(page==='profit')return mountProfit({db,book,from,to,esc,money,panel,drawer,csv,no,icon:I})
  if(page==='late')return mountLate({db,book,esc,table,commit,panel,drawer,confirmBox,csv,no,money,linesPlain})
  if(page==='trace')return mountTrace({db,book,esc,table,commit,panel,drawer,confirmBox,csv,no})
  if(page==='losses')return mountLoss({db,book,esc,money,fen,commit,panel,drawer,table,warn,fundPicker,online})
  if(page==='schedule')return mountSchedule({db,book,rev,esc,money,fen,commit,panel,drawer,table,csv,warn,msg,go})
  if(page==='motor')return mountMotor({db,book,rev,esc,money,fen,commit,panel,drawer,table,csv,warn,msg,go})
  if(page==='drivers')return mountDrivers({db,book,rev,esc,money,commit,panel,drawer,warn,msg,go,checkUpdates})
  if(page==='maps')return mountMap({db,book,rev,esc,money,table,commit,panel,drawer,warn,msg,go})
  if(page==='fleet')return mountFleet({refreshWindow,db,book,rev,go,esc,money,fen,table,commit,panel,drawer,confirmBox,warn,msg,csv,no,linesText,linesPlain})
  if(page==='groups')return mountGroups({refreshWindow,db,book,esc,money,fen,table,commit,panel,confirmBox,warn,csv,drawer,linesText})
  if(page==='payout')return mountPayout({db,book,saveStream,esc,money,fen,table,kpis,commit,panel,warn,csv})
  if(page==='purchase')return mountBuy({refreshWindow,saveStream,db,rev,book,esc,money,fen,no,table,kpis,commit,panel,msg,warn,csv,icon:I,go,printList})
  if(page==='forecast')return mountForecast({book,esc,csv,panel,warn,msg,icon:I})
  if(page==='daily')return mountDaily({book,esc,money,icon:I,go:(target,day,next)=>{
    if(['dispatch','orders','finance'].includes(target))from=to=target==='finance'?day:next
    go(target==='customers'?'care':target)
  },msg,saveFile,bookName:bookName()})
  const xs=all(),ex=fees(),s=periodStats(xs,ex)
  $('#view').innerHTML=({requests:requestBoard,products,inventory,materials,customers,after,home:dashboard,orders,dispatch,finance,suppliers:partners,stores:partners,books})[page](xs,ex,s)
  chartHover()
  if(page==='customers')customerFilterEvents()
  if(['products','inventory'].includes(page))inventoryListeners()
  const input=$('#search')
  if(input)input.oninput=e=>{
    if(e.isComposing)return
    keyword=input.value;pn=1;const pos=input.selectionStart;rerun();$('#search').focus();$('#search').setSelectionRange(pos,pos)
  }
  if(input)input.oncompositionend=()=>{keyword=input.value;pn=1;rerun();$('#search').focus()}
  if($('#point'))$('#point').onchange=e=>{point=e.target.value;pn=1;rerun()}
  if($('#shipment'))$('#shipment').onchange=e=>{shipment=e.target.value;paint()}; if($('#filter'))$('#filter').onchange=e=>{filter=e.target.value;pn=1;rerun()}
  if($('#upload'))$('#upload').onchange=async e=>{
    const f=e.target.files[0];if(!f)return
    try{
      if(/\.xlbook$/i.test(f.name)){
        const url=bookURL()
        return confirmBox('恢复'+esc(bookName()),'将覆盖本账本并清除对应司机授权、轨迹、交货照片、聊天记录和旧预测。请先备份现有数据。',async v=>{
          if(busy)return
          busy=true
          try{
            const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-XLX-Confirm':encodeURIComponent(v.secret)},body:f})
            const x=await r.json()
            if(!r.ok)throw Error(x.error)
            ask.close();busy=false
            if(await sync()){render();msg('已恢复 '+x.orders+' 笔订单')}
          }catch(e){warn(e.message)}finally{busy=false}
        },'确认覆盖',true,input('secret','店主密码','','type="password" autocomplete="current-password" required'))
      }
      if(f.size>=14*1024*1024)return warn('旧 JSON 请使用旧版离线迁移。新版请选择 .xlbook 加密备份')
      const data=JSON.parse(await f.text())
      if(![1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36].includes(data.version)||data.book!==book||!Array.isArray(data.db?.orders))throw Error()
      confirmBox('恢复'+esc(bookName()),`将用备份中的 ${data.db.orders.length} 笔订单及其他资料替换当前账本。对应账本的司机授权、轨迹、异常、交货照片及客服聊天记录会清除，常见问题保留。旧预测记录会清除，旧日报会按新数据补算，请先保存所需日报和现有数据。`,()=>commit({op:'restore',data},'账本已恢复'),'确认覆盖',true)
    }catch{msg('请使用本系统当前账本导出的备份')}finally{e.target.value=''}
  }
}
const bookURL=()=>'/book-stream/'+book+'?rev='+rev
async function targetFile(name){
  if(window.showSaveFilePicker){
    const handle=await window.showSaveFilePicker({suggestedName:name})
    return {out:await handle.createWritable(),finish:async()=>{},cleanup:()=>{}}
  }
  // OPFS keeps large fallback downloads out of the JavaScript heap.
  if(navigator.storage?.getDirectory){
    const dir=await navigator.storage.getDirectory(),key='xlx-'+crypto.randomUUID()
    const handle=await dir.getFileHandle(key,{create:true})
    const remove=()=>dir.removeEntry(key).catch(()=>{})
    if(handle.createWritable){
      return {out:await handle.createWritable(),cleanup:remove,finish:async()=>{
        const a=document.createElement('a'),url=URL.createObjectURL(await handle.getFile())
        a.href=url;a.download=name;a.click()
        setTimeout(()=>{URL.revokeObjectURL(url);remove()},120000)
      }}
    }
    await remove()
  }
  throw Error('当前浏览器无法流式保存，请在本机 Chrome 或 Edge 打开后台')
}
async function saveStream(url,name,transform){
  let target
  try{
    target=await targetFile(name)
    const r=await fetch(url)
    if(!r.ok)throw Error((await r.json()).error)
    const stream=transform?transform(r.body):r.body
    await stream.pipeTo(target.out)
    await target.finish()
    return true
  }catch(e){
    if(target){await target.out.abort().catch(()=>{});target.cleanup()}
    if(e.name!=='AbortError')warn(e.message)
    return false
  }
}
async function downloadBook(){
  if(await saveStream(bookURL(),'乡里鲜-'+book+'-'+dateStr()+'-r'+rev+'.xlbook'))msg('已导出加密账本，请保留整站备份')
}
function encodeCSV(rows){
  const cell=v=>'"'+(typeof v==='string'&&/^[\s]*[=+@\-\t\r]/.test(v)?"'":'')+String(v??'').replaceAll('"','""')+'"'
  return rows.map(row=>row.map(cell).join(',')+'\r\n').join('')
}
async function exportPages(name,load,rows){
  let target
  const original=db,version=rev,source=book,view=page
  try{
    busy=true
    target=await targetFile(name+'-'+dateStr()+'.csv')
    const writer=target.out.getWriter(),encoder=new TextEncoder()
    try{
      let n=0,expected
      for(let part=1;;part++){
        const data=await load(part)
        if(db!==original||rev!==version||book!==source||page!==view||data.rev!==version)throw Error('数据或页面已变化，请重新导出')
        const pack=rows(data)
        expected??=pack.count
        if(expected!==pack.count||pack.rows.length<2&&n<expected)throw Error('导出中断，请重试')
        await writer.write(encoder.encode((part===1?'\uFEFF':'')+encodeCSV(pack.rows.slice(part===1?0:1))))
        n+=pack.rows.length-1
        if(n===expected)break
        if(n>expected)throw Error('导出条数不符')
      }
      await writer.close()
      await target.finish();msg('已导出 '+n+' 条')
    }finally{writer.releaseLock()}
  }catch(e){
    if(target){await target.out.abort().catch(()=>{});target.cleanup()}
    if(e.name!=='AbortError')warn(e.message)
  }finally{busy=false}
}
function exportCases(){
  const args=panelURL(book,1),original=db,source=book
  return exportPages(pages[page][0],async n=>{
    if(panelURL(source,1)!==args)throw Error('筛选已变化，请重新导出')
    const r=await fetch(panelURL(source,n)+'&batch=1')
    const data=await r.json()
    if(!r.ok)throw Error(data.error)
    return data
  },data=>{
    try{db=data.db;return {count:data.selection.count,rows:page==='requests'?requestRowsCSV():caseCSV()}}
    finally{db=original}
  })
}

async function exportOrders(){
  const name=bookName()+'-'+pages[page][0]+'-'+dateStr()+'.csv',finance=page==='finance'
  const params=new URLSearchParams({kind:'batch',from,to,rev,...(finance?{}:{keyword,filter,point})})
  const original=db,version=rev,source=book
  let carry='',finished=false,count=0
  busy=true
  try{
    const ok=await saveStream('/export/'+source+'?'+params,name,stream=>stream.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream({
      start(controller){controller.enqueue('\uFEFF'+encodeCSV(orderRows([])))},
      transform(text,controller){
        if(book!==source||rev!==version||db!==original)throw Error('页面已切换，请重新导出')
        const lines=(carry+text).split('\n')
        carry=lines.pop()
        for(const line of lines){
          const item=JSON.parse(line)
          if(item.end){finished=true;continue}
          count+=item.orders.length
          try{
            db={...original,...item}
            controller.enqueue(encodeCSV(orderRows(item.orders).slice(1)))
          }finally{db=original}
        }
      },
      flush(controller){
        if(!finished||carry||!finance&&count!==selection.count||finance&&db.analysis&&count!==db.analysis.count)throw Error('导出未完成，请重试')
        if(finance)controller.enqueue(encodeCSV(report().slice(1+all().length)))
      }
    })).pipeThrough(new TextEncoderStream()))
    if(ok)msg('已导出 '+count+' 笔订单')
  }finally{busy=false}
}
function saveFile(content,name,type){
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([content],{type}))
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)
}
function orderRows(xs){
  return [['交付日','订单号','客户','客户来源','访问入口','门店','商品','状态','原始应收','累计实收','退款','净收款','进货成本','包装成本','商品及包装成本','门店费用','补送运费','货损赔偿与抵扣','扣其他支出前结余','批次及供应商（原单）','剩余分货耗材','备注','原单商品','逐笔退货退款','售后净成本变动（已计入）','补发换货与混合售后记录','其中换货及混合售后补收','其中换货及混合售后退款','配送车次','配送分摊（计入其他支出）'],...xs.map(o=>{
    let t=total(o)
    return [o.date,no(o),o.customer,sourceName(db,lookup(db.customers,o.customerId)?.origin),o.web?.promo?sourceName(db,o.web.promo):'',lookup(db.stores,o.store).name,linesPlain(o),stages[o.status],...[t.sum-swapCash(o).extra,t.gross,o.returned,t.net,t.purchase,t.packaging,t.cost,t.fee,o.lossFee||0,o.lossCredit||0,t.profit].map(n=>n/100),originalLines(o).map(l=>[l.name,l.batch,lookup(db.suppliers,l.supplier).name,l.qty+l.unit].join(' ')).join(' / '),supplyText(o),o.note,originalLines(o).map(l=>l.name+' × '+unitBreakdown(l)).join('，'),(o.returns||[]).filter(e=>e.kind!=='swap').map(e=>[e.date,returnSummary(o,e),backText(o,e),'退 '+money(e.amount,true),e.note].filter(Boolean).join(' · ')).join(' / '),t.serviceCost/100,(o.services||[]).map(c=>[c.date,kinds[c.kind],caseLabel(c),caseTitle(o,c),isSwap(c)?settledText(c):'',caseNotes(o,c)].filter(Boolean).join(' · ')).join(' / '),swapCash(o).extra/100,swapCash(o).refund/100,...(shipped(db,o.id)?[tripNo(shipped(db,o.id)),shares(shipped(db,o.id)).find(r=>r.id===o.id).cost/100]:['',0])]
  })]
}
function report(){
  if(page==='after')return caseCSV()
  if(page==='materials')return materialCSV()
  if(page==='customers')return customersCSV()
  if(['products','inventory'].includes(page))return catalogExport()
  if(page==='dispatch'){
    if(tab==='sup')return [procurement,...supplierRows()]
    return [['日期','门店','订单号','客户','商品及数量','包装耗材','状态','备注','待办售后（请在原单确认）'],...groups().flatMap(g=>g.orders.map(o=>[o.date,g.store.name,no(o),o.customer,linesPlain(o),supplyText(o),stages[o.status],o.note,pendingText(o.customerId)]))]
  }
  let xs=page==='orders'?filtered():all(),ex=fees(),s=periodStats(xs,ex)
  const rows=orderRows(xs)
  if(page==='finance')rows.push([],['日期','支出分类','金额（元）','备注','推广渠道'],...ex.map(e=>[e.date,e.category,e.amount/100,e.note,e.channel?sourceName(db,e.channel):'']),[],['净销售额','采购','包装成本','门店费','其他支出（含补送运费，减已收赔偿与抵扣）','经营利润'],[s.net,s.purchase,s.packaging,s.fee,s.extra,s.profit].map(n=>n/100))
  if(page==='finance')rows.push([],...productReport(xs),[],...packReport(xs))
  return rows
}
function csv(rows,label){
  const cell=v=>'"'+(typeof v==='string'&&/^[\s]*[=+@\-\t\r]/.test(v)?"'":'')+String(v).replaceAll('"','""')+'"'
  saveFile('\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n'),bookName()+'-'+label+'-'+dateStr()+'.csv','text/csv;charset=utf-8')
}
function printList(rows,title){
  if(rows.length<2)return msg('没有可打印的记录')
  $('#paper').innerHTML=`<h2>${esc(title)} · ${esc(bookName())}</h2><p>${from} 至 ${to}</p>`+table(rows[0],rows.slice(1).map(row=>'<tr>'+row.map(v=>`<td>${esc(v)}</td>`).join('')+'</tr>'))
  window.print()
}
const input=(name,label,value='',attrs='',className='')=>`<label class="field ${className}">${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`
const amount=(name,label,value,min=0,max=10000)=>input(name,label,value,`type="number" step=".01" min="${min}" max="${max}" required`)
const select=(name,label,html)=>`<label class="field">${label}<select name="${name}" required>${html}</select></label>`
const note=x=>input('note','备注',x,'maxlength="200" placeholder="选填"','wide')
const dateInput=(d=today,label='交付日期')=>input('date',label,d,'type="date" required min="2000-01-01" max="2099-12-31"')
function panel(title,body,submit,save='保存',extra='',wide=false){
  drawer.className=wide?'large':''
  drawer.innerHTML=`<form><div class="modalhead"><h2>${title}</h2>${mini('close','关闭','X')}</div><div class="inner">${body}</div>
    <div class="err" role="alert"></div><div class="footer">${extra}${btn('close',submit?'取消':'关闭')}${submit?`<button class="primary" type="submit">${save}</button>`:''}</div></form>`
  $('form',drawer).onsubmit=e=>{e.preventDefault();if(submit)submit(Object.fromEntries(new FormData(e.target)),e.target)}
  if(!drawer.open)drawer.showModal()
  $('.inner',drawer).scrollTop=0
}
function confirmBox(title,description,cb,label='确认',danger=false,custom=''){
  ask.innerHTML=`<form><div class="modalhead"><h2>${title}</h2>${mini('close','关闭','X')}</div><div class="inner"><p>${description}</p>${custom}</div>
  <div class="err" role="alert"></div><div class="footer">${btn('close','取消')}<button class="${danger?'redBtn':'primary'}" type="submit">${label}</button></div></form>`
  $('form',ask).onsubmit=async e=>{e.preventDefault();await cb(Object.fromEntries(new FormData(e.target)))}
  ask.showModal()
}
function range(){
  const list=[['今天',today,today],['近 7 天',week,today],['近 30 天',shift(today,-29),today],['本月',today.slice(0,8)+'01',today],['全部日期','2000-01-01','2099-12-31']]
  const choose=async(a,b)=>{
    if(!valid(a)||!valid(b)||a>b)return warn('请检查起止日期')
    from=a;to=b;pn=1;ask.close();if(await sync())render()
  }
  confirmBox('选择日期范围',page==='cash'?'按资金日期筛选流水和收支。余额及应收应付按当前状态显示。':page==='channels'?'按首访日统计访客，按建档日统计新增，按交付日统计订单，按支出日统计费用。':'按交付日统计订单，按支出日期统计费用。',v=>choose(v.start,v.end),'应用',false,`<div class="actions presets">${list.map(([n],i)=>btn('preset',n,'','','data-id="'+i+'"')).join('')}</div><div class="formgrid">${input('start','开始日期',from,'type="date" required')}${input('end','结束日期',to,'type="date" required')}</div>`)
  $$('[data-act=preset]',ask).forEach((b,i)=>b.onclick=()=>choose(...list[i].slice(1)))
}
function settlementFields(p){
  const term=termOf(p.term)
  return select('termCycle','结算账期',[['cash','现结'],['week','周结'],['month','月结 · 每月指定日'],['next','月结 · 次月指定日']].map(([k,n])=>option(k,n,term.cycle)).join(''))+
    '<label class="field">结算日<select name="termDay"></select></label><small class="wide">'+(['stores','partners'].includes(page)?'以核销日为准，修改仅影响新订单。':'以每批合格验收日为准，修改仅影响新采购单。')+'结算日当天计入本期，短月取月末。</small>'
}
function bindTerms(p){
  const cycle=$('[name=termCycle]',drawer),day=$('[name=termDay]',drawer),saved=termOf(p.term)
  const draft={[saved.cycle]:saved.day}
  day.onchange=()=>{draft[cycle.value]=+day.value}
  cycle.onchange=()=>{
    const type=cycle.value,weekly=type==='week'
    day.disabled=type==='cash'
    day.innerHTML=day.disabled?option(0,page==='suppliers'?'验收当天':'核销当天',0):Array.from({length:weekly?7:31},(_,i)=>
      option(i+1,weekly?'周'+'一二三四五六日'[i]:i===30?'月末':(i+1)+' 日',draft[type]??(weekly?5:type==='next'?10:31))).join('')
  }
  cycle.onchange()
}
function editPartner(id,seed={}){
  const p=lookup(db[page],id)||seed,sup=page==='suppliers'
  const text=sup?'供应商':'门店'
  panel((id?'编辑':'新增')+text,`<div class="formgrid">
    ${input('name',text+'名称',p.name,'maxlength="36" required','wide')}${input('contact','联系人',p.contact,'maxlength="25"')}${input('phone','联系电话',p.phone,'maxlength="24" type="tel"')}
    ${input('address','地址',p.address,'maxlength="100"','wide')}
    ${sup?'':input('hours','提货时段（顾客可见）',p.hours,'maxlength="100" placeholder="按实际门店安排填写，未填时提示联系商家"','wide')}
    ${sup?settlementFields(p)+quoteInputs(p,false):amount('rate','销售佣金（%）',(p.rate||0)/100,0,100)+amount('piece','提货费（元 / 单位）',(p.piece||0)/100)+settlementFields(p)}
    ${note(p.note)}</div><p class="hint">${sup?'报价用于采购入库与按单采购，已入库商品按批次进价结算。':'这里设置默认政策。合作协议生效期间，按协议的佣金、提货费和账期执行。'} 修改时不重算历史订单。</p>`,v=>{
      v.term={cycle:v.termCycle,day:+(v.termDay||0)}
      if(sup)v.quotes=parseQuoteInputs(v)
      else for(const key of ['rate','piece'])v[key]=fen(v[key])
      commit({op:'save',k:page,id,p:{...v,enabled:p.enabled!==false}})
    })
  bindTerms(p)
}
function channelField(id=0,field='origin'){
  if(!db.channels?.length)return ''
  const choices=db.channels.filter(x=>field==='channel'||channelOpen(db,x)||x.id===id)
  return select(field,field==='origin'?'客户来源':'推广渠道',option(0,'未归因',id)+choices.map(x=>option(x.id,x.name+(channelOpen(db,x)?'':' · 已暂停'),id)).join(''))
}
function editExpense(id,channel=0){
  const p=lookup(db.expenses,id)||(channel?{category:'营销推广',channel}:{})
  panel(id?'编辑支出':'记录支出',`<div class="formgrid">${dateInput(p.date,'支出日期')}${select('category','费用类别',categories.map(c=>option(c,c,p.category)).join(''))}${amount('amount','支出金额（元）',p.amount?p.amount/100:'',.01,1e6)}${id?'':fundPicker(db,esc,'expense')}${channelField(p.channel,'channel')}${note(p.note)}</div><p class="hint">已领用的包装耗材、采购成本和门店费用由订单自动计入。这里只登记额外发生的费用。</p>`,v=>commit({op:'save',k:'expenses',id,p:{...v,channel:v.category==='营销推广'?(+v.channel||0):0,amount:fen(v.amount)}}))
  const cat=$('[name=category]',drawer),link=$('[name=channel]',drawer)
  if(link){cat.onchange=()=>{link.closest('label').style.display=cat.value==='营销推广'?'':'none'};cat.onchange()}
}

















function supplyPreview(plan){
  if(!plan.usage.length&&!plan.errors.length)return ''
  return `<div class="materialPreview${plan.errors.length?' warnStock':''}"><b>收款时领用</b>
    ${plan.usage.map(u=>`<div><span>${esc(u.name)} × ${u.qty} ${esc(u.unit)}</span><b>${u.missing?'待补货':money(u.cost,true)}</b></div>`).join('')}
    ${plan.errors.length?`<strong>${esc(plan.errors.join('，'))}。请处理后再确认收款。</strong>`:''}</div>`
}
function deductionLabel(row){
  if(!row.parts.length)return '临时添加'
  if(row.perOrder&&row.packQty)return '按量＋按单'
  return row.perOrder?'按订单':'按数量'
}
function actualMaterials(plan){
  const rest=db.materials.filter(m=>!plan.usage.some(r=>r.material===m.id))
  return `<div class="useSheet"><div class="useToolbar"><b>本单耗材</b>
    ${btn('resetUses','全部恢复','RotateCcw','link')}
    ${rest.length?`<select id="addOrderUse" aria-label="临时添加耗材">${option('','＋ 添加耗材','')}${rest.map(m=>option(m.id,m.name+' / '+m.unit)).join('')}</select>`:''}</div>
    ${plan.usage.length?`<div class="useSheetHead"><span>耗材 / 扣减方式</span><span>实际用量</span><span>成本 / 余量</span><span></span></div>`:'<small>没有预设耗材，可按实际需要添加。</small>'}
    ${plan.usage.map(r=>`<div class="actualRow" data-material="${r.material}">
      <div class="actualName"><b>${esc(r.name)}</b><small></small></div>
      <label><input type="number" name="useQty" data-material="${r.material}" value="${r.qty}" aria-label="${esc(r.name)}实际用量" min="0" max="${Math.max(999999,Math.ceil(r.auto))}" step="1" required><span>${esc(r.unit)}</span></label>
      <span class="actualCost"><span></span><small></small></span><div class="actualAction"></div></div>`).join('')}
    <div class="useWarning" role="alert"></div>
    ${plan.usage.length?'<small class="useFoot">填 0 表示本单不用。手动填写的数量固定，其他耗材随商品数量更新。</small>':''}</div>`
}
function showActual(plan,typing){
  const scope=$('#orderSupplies',drawer)
  if(!db.materials.length)return
  const edited=plan.usage.some(x=>x.manual)
  if(!typing)scope.innerHTML=actualMaterials(plan)
  $('[data-act=resetUses]',scope).hidden=!edited
  for(const r of plan.usage){
    const el=$('.actualRow[data-material="'+r.material+'"]',scope)
    el.classList.toggle('custom',r.manual)
    el.classList.toggle('short',!!r.missing)
    const source=deductionLabel(r)
    $('.actualName small',el).textContent=source+(r.manual&&r.parts.length?' · 默认 '+Number(r.auto.toFixed(3)):'')+(r.manual?' · 手动':'')
    $('.actualCost span',el).textContent=r.missing?'缺 '+r.missing+r.unit:money(r.cost,true)
    $('.actualCost small',el).textContent=r.missing?'可用 '+num(r.available):'余 '+num(r.available-r.qty)
    const extra=!r.parts.length
    $('.actualAction',el).innerHTML=extra?mini('undoUse','移除临时耗材','Trash2',r.material):r.manual?mini('undoUse','恢复自动用量','RotateCcw',r.material):mini('skipUse','本单不用','Trash2',r.material)
  }
  $('.useWarning',scope).textContent=plan.errors.join('，')
}
function materialDetails(o){
  if(o.status==='unpaid')return supplyPreview(planSupplies(db,o.lines,o))
  const rows=usageRows(o)
  if(!rows.length||o.status==='cancel')return ''
  const state=o.returns?'原单领用，回库见售后记录':!hasPicks(o)?'未使用':o.status==='refund'?o.materialsLost?'已使用，保留成本':'已全部退回原批次':'已领用'
  return `<h3>包装耗材 <small>${state}</small></h3>${rows.map(r=>`<div class="detailLine"><b>${esc(r.name)} × ${r.qty} ${esc(r.unit)}</b>
    <b>${money(r.cost,true)}</b><small>${deductionLabel(r)}${r.manual?' · 手动调整'+(r.parts.length?'（默认 '+r.auto+'）':''):''}　${r.picks.map(x=>'HC'+x.lot+' · '+x.qty+' × '+money(x.cost,true)).join(' / ')}</small></div>`).join('')}`
}
function supplyText(...orders){
  const amounts=new Map()
  for(const o of orders)for(const u of (o.returns?returnState(o).supplies.map(m=>({...m,qty:m.open})):usageRows(o))){
    if(!u.qty)continue
    const key=JSON.stringify([u.material,u.name,u.unit])
    const row=amounts.get(key)??{name:u.name,unit:u.unit,qty:0}
    row.qty+=u.qty
    amounts.set(key,row)
  }
  return [...amounts.values()].map(x=>x.name+' × '+x.qty+x.unit).join(' / ')
}
function recipeText(p){
  return [p,...p.packs].flatMap(s=>(s.recipe||[]).map(r=>{
    const m=lookup(db.materials,r.material)
    return (s===p?'散卖':packLabel(s,p.unit))+' · '+m.name+' × '+r.per+m.unit+'（'+ruleLabel(r)+'）'
  })).join(' / ')
}
function editOrder(id,chosen){
  const o=lookup(db.orders,id)||{}
  if(!db.products.some(p=>p.enabled)&&!id)return confirmBox('请先添加商品','当前无在售商品',()=>{ask.close();go('products')},'去商品管理')
  const changes=new Map(manualUses(o).map(u=>[u.material,u.qty]))
  const overrides=()=>[...changes].map(([material,qty])=>({material,qty}))
  const current=lookup(db.customers,chosen||o.customerId)
  if(!id)for(const [k,label] of [['suppliers','供应商'],['stores','门店']]){
    if(!db[k].some(s=>s.enabled))return confirmBox('先设置'+label,`当前没有启用的${label}。添加后即可录入订单。`,async()=>{ask.close();if(await go(k))editPartner()},'新增'+label)
  }
  panel(id?'编辑订单':'新建订单',`${orderCustomerUI(current)}<div class="formgrid">

    ${dateInput(o.date)}${select('store','自提门店',options(db.stores.filter(x=>x.enabled||x.id===o.store),o.store||point||getProfile(current?.id)?.orders.find(o=>lookup(db.stores,o.store)?.enabled)?.store))}
    </div><div class="subhead"><b>商品明细</b>${btn('addLine','添加商品','Plus','link')}</div>
    <div id="items">${(o.lines||[{}]).map(lineForm).join('')}</div>
    <div class="formgrid">${id?'':select('status','收款状态','<option value="unpaid">待收款</option><option value="paid">已收款，待分货</option>')}${id?'':fundPicker(db,esc,'sale')}${note(o.note)}</div>
    <div id="orderSupplies"></div><div class="calc"></div>`,v=>{
      const {date,store,customer,phone,note,status}=v
      commit({op:'save',k:'orders',id,p:{date,customerId:+v.customerId,origin:+v.origin||0,community:v.community,store:+store,customer,phone,note,status,lines:readLines(),overrides:overrides()}},id?'订单已更新':'订单已创建')
    },'保存订单')
  const form=$('form',drawer)
  const editor=$('#orderSupplies',drawer)
  function resetAlert(){$('.err',drawer).textContent=''}
  editor.onclick=e=>{
    const button=e.target.closest('button')
    if(!button)return
    const {act,id}=button.dataset
    if(act==='skipUse')changes.set(+id,0)
    else if(act==='undoUse')changes.delete(+id)
    else if(act==='resetUses')changes.clear()
    else return
    resetAlert();preview()
  }
  form.oninput=e=>{
    const control=e.target
    if(control.id==='addOrderUse')return
    if(control.name==='useQty'){
      const qty=control.valueAsNumber
      if(!Number.isSafeInteger(qty)||qty<0||qty>999999){
        control.setCustomValidity('用量须为 0 至 999999 的整数')
        $('.useWarning',editor).textContent='请填写 0 至 999999 的整数'
        return
      }
      control.setCustomValidity('')
      changes.set(+control.dataset.material,qty)
      resetAlert();preview(true);return
    }
    if(control.closest('.item')&&control.tagName==='SELECT')return
    if(control.closest('.orderCustomer'))similarCustomers()
    if(control.closest('.item')||control.name==='store')preview()
  }
  form.onchange=e=>{
    const item=e.target.closest('.item')
    if(item){orderFields(e,item);preview()}
    if(e.target.id==='addOrderUse'&&e.target.value){
      const material=+e.target.value
      changes.set(material,1);resetAlert();preview()
      const field=$('input[data-material="'+material+'"]',editor)
      field.focus();field.select()
    }
    if(e.target.name==='store')preview()
  }
  function preview(typing=false){
    const plan=planSupplies(db,readLines(),o,overrides()),lines=plan.lines,id=+form.elements.store.value,s=o.store===id?o:policy(db,lookup(db.stores,id)||{})
    const t=total({status:'paid',returned:0,piece:s.piece,rate:s.rate,lines,sharedUses:plan.sharedUses})
    $$('.itemFoot',drawer).forEach((f,i)=>{
      $('span',f).textContent='小计 '+money(lineValue(lines[i].price,saleQty(lines[i])),true)
      $('button',f).disabled=lines.length===1
    })
    packPreview(lines,o,plan.errors.length>0,linePackagingCosts(plan))
    showActual(plan,typing)
    $('.calc',drawer).innerHTML=`<div>应收金额 <strong>${money(t.sum,true)}</strong></div><small>商品 ${money(t.purchase,true)} · 包装 ${plan.errors.length?'待核算':money(t.packaging,true)} · 门店费用 ${money(t.fee,true)}<br>${plan.errors.length?'库存补齐后再核算利润':`商品及包装成本 ${money(t.cost,true)} · 扣其他支出前 ${money(t.profit,true)}`}</small>`
  }
  $('[data-act=addLine]',drawer).onclick=()=>{
    if($$('.item',drawer).length>=20)return warn('每单最多添加 20 项商品')
    $('#items').insertAdjacentHTML('beforeend',lineForm());preview();$('#items').lastElementChild.scrollIntoView({block:'nearest'})
  }
  $('#items').onclick=e=>{
    if(e.target.closest('[data-act=removeLine]')&&$$('.item',drawer).length>1){e.target.closest('.item').remove();preview()}
  }
  preview()
}
function pairs(items){
  return `<dl>${items.map(([a,b])=>`<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>`
}
function returnSummary(o,e){
  if(e.kind==='damage')return o.lines[e.index].name+' · 破损 '+e.qty+o.lines[e.index].unit+'（商品和耗材不回库）'
  if(e.kind==='credit')return '仅退差价，商品与库存不变'
  return e.items.map(x=>{
    const l=o.lines[x.index],line=resized(l,x.qty)
    if(x.base!=null)line.qty=x.base
    return l.name+' × '+unitBreakdown(line)+' · '+(l.lot?(x.restock?(o.services?.some(c=>c.ship&&c.index===x.index)?'按实际出库批次退回':'退回 '+l.batch):'不回库'):(x.restock?'冲回进货成本':'保留进货成本'))
  }).join('，')
}
function backText(o,e){
  if(e.kind!=='return')return ''
  const {supplies}=returnState(o)
  return e.materials.map(x=>{
    const m=supplies.find(m=>m.key===x.key)
    return m.name+' × '+x.qty+m.unit
  }).join('，')||'无耗材回库'
}
function returnHistory(o){
  if(!o.returns)return ''
  const state=returnState(o)
  const supplies=state.supplies.filter(m=>m.returned||m.open!==m.original)
  return `<div class="returnBalance"><b>${o.status==='refund'?'商品已全部退完':o.returns.some(e=>e.kind==='swap')?'售后保留商品':'退货后剩余'}</b><strong>净收 ${money(total(o).net,true)}</strong>
    ${o.status!=='refund'?`<span>${linesText(o)}</span>`:''}
    ${supplies.map(m=>`<small>${esc(m.name)} · 已回库 ${m.returned}${esc(m.unit)}${m.original-m.returned-m.open?' · 未回库 '+(m.original-m.returned-m.open)+esc(m.unit):''}</small>`).join('')}</div>
    ${o.returns.some(e=>e.kind!=='swap')?'<h3>退货退款记录</h3>':''}${o.returns.filter(e=>e.kind!=='swap').reverse().map(e=>`<div class="detailLine returnEvent"><b>${e.date} · ${kinds[e.kind]}</b><b>${money(e.amount,true)}</b>
    <small>${esc(returnSummary(o,e))}</small>${e.kind==='return'?`<small>耗材回库 · ${esc(backText(o,e))}</small>`:''}${e.note?`<small>备注 · ${esc(e.note)}</small>`:''}</div>`).join('')}
    ${o.priorCredit?`<small>退货前已退差价 ${money(o.priorCredit,true)}</small>`:''}`
}
function returnForm(id){
  const o=lookup(db.orders,id),t=total(o),state=returnState(o)
  const restockDefault=o.status==='paid'
  const available=state.rows.filter(r=>r.remaining)
  const lineTitle=l=>l.name+' · '+(l.pack?packLabel(l.pack,l.unit):'散卖 / '+l.unit)
  const controls=available.map(r=>{
    const l=r.line,unit=esc(saleUnit(l)),label=esc(lineTitle(l)),step=wholeReturn(l)?1:.001
    return `<div class="rLine" data-index="${r.index}">
      <div class="rTop"><label><input type="checkbox" name="pickLine" aria-label="退回${label}"><b>${label}</b></label><b class="rPrice">${money(l.price,true)} / ${unit}</b></div>
      <small>${l.lot?'批次 '+esc(l.batch):supName(l.supplier)} · 可退 ${r.remaining} ${unit}${l.pack&&r.base!==resized(l,r.remaining).qty?`（含拆包，共 ${r.base}${esc(l.unit)}）`:``} · ${money(r.net,true)}</small>
      <div class="rOperation"><label>退货数量 <input type="number" name="returnQty" min="${step}" max="${r.remaining}" step="${step}" value="${Math.min(1,r.remaining)}" disabled required aria-label="${label}退货数量"> ${unit}</label>
      <label><input type="checkbox" name="restock" ${restockDefault?'checked':''} disabled>${l.lot?'商品回库':'冲回进货成本'}</label></div>
      <small class="rFeedback"></small></div>`
  }).join('')
  panel('退货退款',`<div class="rHead"><div><b>${esc(o.customer)} · ${no(o)}</b><small>${storeName(o.store)} · ${o.date}</small></div><div><small>剩余可退</small><strong>${money(t.net,true)}</strong></div></div>
    <div class="subhead"><b>选择退货商品</b>${btn('rAll','全选剩余商品','','link')}</div>
    <div class="rLines">${controls}</div>
    <small class="rGuide">回库时冲回对应成本。已使用或损坏的商品请取消勾选，保留成本。</small>
    <div id="rSupplies"></div>
    <div id="rPreview" aria-live="polite"></div>
    <div class="rNote">${input('returnNote','退货原因 / 备注','','maxlength="200" placeholder="选填，如客户少要一盒"')}</div>`,()=>{
      const plan=preview(false)
      if(!plan)return
      const {event,updated}=plan
      const goods=esc(returnSummary(o,event)),supplies=esc(backText(updated,event))
      confirmBox('确认登记退货退款',`本次退款 <b>${money(event.amount,true)}</b>，退后实收 ${money(total(updated).net,true)}。<br>${goods}<br>耗材回库 · ${supplies}<br>${online(db,o.id)?'微信原路退款，到账结果以渠道确认为准，勿另行转账。':'仅记录线下已完成的退款。'}`,()=>commit({op:'returnItems',id,items:event.items,materials:event.materials,amount:event.amount,note:event.note},'退货退款已登记，库存和成本已更新'),'确认登记',true,online(db,o.id)?'':fundPicker(db,esc,'refund'))
    },'核对退款',cbutton('detail','返回订单',id,'link'))
  const form=$('form',drawer),supplies=$('#rSupplies',drawer),calc=$('#rPreview',drawer)
  const lines=$$('.rLine',form),submit=$('button[type=submit]',form)
  const prefs=new Map()
  function materialOptions(options){
    if(!options.length){supplies.innerHTML='';return}
    supplies.innerHTML=`<div class="subhead"><b>包装耗材回库</b><small>只勾选可再次使用的耗材</small></div>
      <div class="rMats">${options.map(({m,released,max})=>{
        const pref=prefs.get(m.key)
        const on=pref?.on??(restockDefault&&released>0)
        const qty=Math.min(max,pref?.qty??(released||1))
        const explain=m.shared?(released?'本次可回库 '+released+m.unit:'仍与剩余商品共用，默认不回库'):lineTitle(o.lines[m.links[0].index])
        return `<div class="rMat" data-key="${m.key}">
          <label><input type="checkbox" name="restockUse" ${on?'checked':''} aria-label="${esc(m.name)}回库"><span><b>${esc(m.name)}</b><small>${esc(explain)}</small></span></label>
          <label><input type="number" name="useBack" step="1" min="1" max="${max}" value="${qty}" ${on?'':'disabled'} required aria-label="${esc(m.name)}回库数量"><span>${esc(m.unit)}</span></label></div>`
      }).join('')}</div>`
  }
  function preview(rebuild=true){
    submit.disabled=true
    const items=[]
    for(const row of lines){
      const index=+row.dataset.index,l=o.lines[index]
      const checked=$('[name=pickLine]',row).checked
      const field=$('[name=returnQty]',row),stock=$('[name=restock]',row)
      field.disabled=stock.disabled=!checked
      const hint=$('.rFeedback',row)
      hint.textContent=''
      if(!checked)continue
      const qty=field.valueAsNumber,restock=stock.checked
      items.push({index,qty,restock})
      if(field.validity.valid){
        const base=Math.min(state.rows[index].base,resized(l,qty).qty)
        hint.textContent=(l.pack?'折合 '+base+' '+l.unit+' · ':'')+(restock?(l.lot?(o.services?.some(c=>c.ship&&c.index===index)?'按实际出库批次退回':'退回原批次 '+l.batch):'冲回对应成本'):'不回库，保留成本')
      }
    }
    if(!items.length){
      supplies.innerHTML=''
      calc.innerHTML='<div class="hint">勾选商品后，将按原成交价和剩余实收计算退款。</div>'
      return
    }
    try{
      const {options}=returnOptions(o,items)
      if(rebuild)materialOptions(options)
      const materials=$$('.rMat',supplies).filter(r=>$('[name=restockUse]',r).checked).map(row=>({key:row.dataset.key,qty:$('[name=useBack]',row).valueAsNumber}))
      const plan=planReturn(o,{items,materials,note:form.elements.returnNote.value})
      const next=total(plan.updated)
      calc.innerHTML=`<div class="calc"><div>本次退款 <strong>${money(plan.event.amount,true)}</strong></div>
        <div>退款后实收 <b>${money(next.net,true)}</b></div>
        <small>商品成本 ${money(next.purchase,true)} · 包装成本 ${money(next.packaging,true)}<br>门店费用 ${money(next.fee,true)} · 扣其他支出前结余 ${money(next.profit,true)}</small></div>
        ${o.returned?'<small class="rGuide">已扣除之前的退款，金额按剩余可退数量和实收分摊。</small>':''}`
      submit.disabled=false
      return plan
    }catch(e){
      if(rebuild)supplies.innerHTML=''
      calc.innerHTML='<p class="rError">'+esc(e.message)+'</p>'
    }
  }
  $('[data-act=rAll]',drawer).onclick=()=>{
    for(const row of lines){
      $('[name=pickLine]',row).checked=true
      const f=$('[name=returnQty]',row);f.value=f.max
    }
    preview()
  }
  form.oninput=e=>{
    const control=e.target
    if(control.name==='returnNote')return
    const row=control.closest('.rMat')
    if(row){
      const on=$('[name=restockUse]',row).checked,field=$('[name=useBack]',row)
      field.disabled=!on
      prefs.set(row.dataset.key,{on,qty:field.validity.valid&&field.valueAsNumber>0?field.valueAsNumber:1})
      preview(false)
    }else preview(control.name!=='restock')
  }
  preview()
}
function deliveryInfo(o){
  const t=shipped(db,o.id)
  if(!t)return ''
  const cost=shares(t).find(l=>l.id===o.id).cost
  return pairs([['配送车次',tripNo(t)],['配送分摊（已计其他支出）',money(cost,true)],['扣配送后结余',money(total(o).profit-cost,true)]])
}
function details(id){

  const o=lookup(db.orders,id),t=total(o),data=`data-id="${id}"`,edit=!o.deal&&!db.deals?.links.some(l=>l.order===id)&&!o.weigh&&!o.campaign&&['paid','unpaid'].includes(o.status)&&!o.returned&&!o.services?.length
  const next=pausedOrder(o)||o.status==='paid'&&blockedWeight(o)||o.campaign&&o.status!=='unpaid'?null:{unpaid:'登记收款',paid:'确认分货',packed:'确认提货'}[o.status]
  panel('订单详情',`<div class="subhead first"><b>${no(o)}</b>${orderFlag(o)}</div>${pairs([...(!o.campaign&&o.status==='unpaid'&&o.holdUntil?[['预占到期',o.holdUntil.replace('T',' ')]]:[]),...(o.campaign?[['团购提货',campaign(db,o.campaign).pickup.replace('T',' ')],...(o.status==='unpaid'?[['预占到期',o.holdUntil.replace('T',' ')]]:[])]:[]),['交付日期',o.date],['自提门店',storeName(o.store)],...(o.agreement?[['下单协议',esc(lookup(db.partners.contracts,o.agreement)?.ref)+' · 佣金 '+o.rate/100+'% · 提货费 '+money(o.piece,true)]]:[]),['原单称呼',esc(o.customer)],['客户来源',esc(sourceName(db,lookup(db.customers,o.customerId)?.origin))],...(o.web?.promo?[['访问入口',esc(sourceName(db,o.web.promo))]]:[]),['联系电话',esc(o.phone)||'—'],...(o.arrived?[['门店到货',new Date(o.arrived).toLocaleString('zh-CN')]]:[]),...(o.picked?[['门店核销',new Date(o.picked).toLocaleString('zh-CN')]]:[]),...(!pausedOrder(o)&&o.web&&o.status==='packed'&&o.arrived?[['提货码（核实身份后提供）',esc(o.web.code)]]:[]),['备注',esc(o.note)||'—']])}
  <div class="personRef">${cbutton('profile',esc(lookup(db.customers,o.customerId).name)+' · '+communityName(lookup(db.customers,o.customerId).community),o.customerId,'link','UserRound')}${db.customers.length>1&&!o.deal&&!db.deals?.links.some(l=>l.order===id)?cbutton('relink','更正归属',id,'link muted'):''}</div>
  ${pickupView(db,o).pickupText?`<p class="ltNote">${esc(pickupView(db,o).pickupText)} ${btn('go','提货跟进','Clock','link','data-page="late"')}</p>`:''}${problem(db,o)?`<p class="qtAlert">${esc(problem(db,o))}</p>`:''}${[...lotsOf(o,true)].map(id=>cbutton('traceLot','追溯 '+esc(lookup(db.lots,id)?.batch)+' · '+qualityLabels[stateOf(db,id)],id)).join(' ')}
  ${o.deal?`<div class="mkNotes"><b>${esc(dealLabel(db,o))}</b><br>下单原价 ${money(o.deal.base,true)} · 优惠后 ${money(o.deal.base-o.deal.packageCut-o.deal.couponCut,true)}</div>`:''}
  ${weightDetail(o,esc)}${requestLinks(o)}${orderService(o)}${reminder(o.customerId,o.id)}${returnHistory(o)}
  <h3>${o.returns?'原单商品':'商品明细'}</h3>${originalLines(o).map(l=>`<div class="detailLine"><b>${esc(l.name)} × ${esc(unitBreakdown(l))}</b><b>${money(goodsValue(o,l),true)}</b><small>${supName(l.supplier)} · 批次 ${esc(l.batch)||'未登记'}<br>${l.cut?'下单分摊优惠 '+money(l.cut,true)+'　原':''}售价 ${money(l.price)} / ${esc(saleUnit(l))}　进价 ${money(l.cost)} / ${esc(l.unit)}　采购成本 ${money(lineValue(l.cost,l.qty),true)}</small></div>`).join('')}
  ${materialDetails(o)}
  ${orderFees(db,o,money)}${deliveryInfo(o)}
  ${pairs([...orderCash(o,t),['净收款',money(t.net,true)],['采购成本',money(t.purchase,true)],['包装成本',money(t.packaging,true)],['商品及包装成本',money(t.cost,true)],...(o.services?.some(c=>c.ship)?[['其中售后净成本变动',money(t.serviceCost,true)]]:[]),[['paid','packed'].includes(o.status)?'预计门店费用':'门店费用',money(t.fee,true)],['扣其他支出前结余','<b>'+money(t.profit,true)+'</b>']])}
  <div class="actions">${edit?btn('editOrder','编辑订单','Pencil','',data):''}${o.status==='unpaid'?btn('cancel','取消订单','','danger',data):''}${!o.deal&&!o.campaign&&['unpaid','cancel'].includes(o.status)?btn('del','删除','Trash2','danger',data):''}
  ${t.active?btn('returnItems','退货退款','Undo2','danger',data)+btn('refund','退差价 / 全退','','',data):''}${!(o.status==='packed'&&shipped(db,o.id))&&['packed','done'].includes(o.status)&&!db.storeBills?.some(b=>b.lines.some(l=>l.id===o.id))?btn('backstep',o.status==='done'?'撤销提货':'撤销分货','','',data):''}</div>`,null,'',next?btn('next',next,'Check','primary',data):'')
}
function storeList(id){
  const {store,orders}=groups().find(x=>x.store.id===id)
  const s=stats(orders),supplies=supplyText(...orders)
  panel(esc(store.name)+' · 分货单',`<p>${from} 至 ${to}　${esc(store.contact)} ${esc(store.phone)}</p>
    <div class="summary">商品 <b>${describeSales(orders)}</b></div>
    ${supplies?`<div class="summary">分货耗材 <b>${esc(supplies)}</b></div>`:''}
    ${table(['交付日','客户','商品','包装耗材','状态','操作'],orders.map(o=>`<tr><td>${o.date}</td><td>${esc(o.customer)}${reminder(o.customerId)}</td><td class="wrapCell">${linesText(o)}</td><td class="wrapCell">${esc(supplyText(o))||'—'}</td><td>${orderFlag(o)}</td><td>${btn('detail','详情','','link',`data-id="${o.id}"`)}</td></tr>`))}
    <p class="hint">打印仅包含本店清单。实际交付后，可在订单详情中逐笔确认提货。</p>`,null,'',btn('printStore','打印','Printer','',`data-id="${id}"`)+(orders.some(o=>o.status==='paid'&&o.campaign)?btn('go','团购排车','Truck','','data-page="fleet"'):'')+(orders.some(o=>o.status==='paid'&&!o.campaign)?btn('batch','确认普通单分货','Check','primary',`data-id="${id}"`):''),true)
}
function refund(id){
  const o=lookup(db.orders,id),t=total(o)
  confirmBox('退差价 / 全退',`剩余可退 ${money(t.net,true)}。退差价不改数量。填满剩余金额会退掉所有剩余商品。只退部分商品请用「退货退款」。${online(db,id)?'本单将申请微信原路退款，勿另行转账。':'仅记录线下已完成的退款。'}`,v=>commit({op:'refund',id,amount:fen(v.amount),lost:!!v.lost,materialsLost:!!v.materialsLost},'退款已登记'),'确认登记',true,
    `${online(db,o.id)?'':fundPicker(db,esc,'refund')}${amount('amount','本次退款（元）',t.net/100,.01,t.net/100)}<label class="check"><input name="lost" type="checkbox" ${o.status!=='paid'?'checked':''}>全退后商品不回库，保留采购成本</label>${(o.returns?returnState(o).supplies.some(m=>m.open):hasPicks(o))?`<label class="check"><input name="materialsLost" type="checkbox" ${o.status!=='paid'?'checked':''}>全退后剩余耗材不回库，保留对应成本</label><small>已用掉的包装请勾选。未勾选时，剩余耗材退回原批次。</small>`:''}`)
}
async function start(newBook=book,initialPage="home"){
  if(await go(initialPage,newBook))return
  else if(!db)el.innerHTML=`<div class="blank">无法读取本地账本。${btn('reload','重新连接','RefreshCw')}</div>`
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-act]')
  if(!b||busy)return
  const a=b.dataset.act,id=Number(b.dataset.id)||undefined
  const o=lookup(db?.orders||[],id)
  if(a==='materialTab'){materialTab=b.dataset.key;keyword=filter='';pn=1;return paint()}
  if(a==='newMaterial'||a==='editMaterial')return materialForm(id)
  if(a==='supplyIn'||a==='supplyAdjust')return supplyForm(id,a==='supplyAdjust')
  if(a==='supplyInfo')return supplyInfo(id)
  if(a==='newProduct'||a==='editProduct')return productForm(b.dataset.kind)
  if(a==='editPack'){productForm(b.dataset.kind);$('.packEditor',drawer).scrollIntoView({block:'center'});return}
  if(a==='toggleProduct'){
    const item=product(db,b.dataset.kind)
    return commit({op:'product',id:item.id,p:{...item,enabled:!item.enabled}},item.enabled?'已停用，保留历史记录':'商品已启用')
  }
  if(a==='newReceipt'||a==='receive')return receiving(b.dataset.kind)
  if(a==='adjust')return adjustBatch(id)
  if(a==='stockTab'){resetInventory(b.dataset.key);return paint()}
  if(a==='stockLots'||a==='stockMoves'){resetInventory(a==='stockLots'?'lots':'moves');inv.kind=b.dataset.kind;return paint()}
  if(a==='low'){const prior=inv.state;resetInventory();inv.state=prior==='low'?'':'low';return paint()}
  if(a==='clearStock'){resetInventory(inv.mode);return paint()}

if(a==='people'||a==='areas'){crm.mode=a==='areas'?'areas':'list';pn=1;return paint()}
  if(a==='clearCRM'){resetCustomers(crm.mode);return paint()}
  if(a==='dueNow'||a==='inactive'){
    const kind=a==='dueNow'?'due':'inactive30',toggle=filter===kind
    resetCustomers()
    if(!toggle){filter=kind;crm.sort=kind==='due'?'next':'gap'}
    return paint()
  }
  if(a==='areaDetail'){crm.area=b.dataset.area;crm.mode='list';pn=1;return paint()}
  if(a==='newCustomer'||a==='editCustomer')return customerForm(id)
  if(a==='viewCare'){
    if(drawer.open)drawer.close()
    selectCare(id,book);return go('care')
  }
  if(a==='profileNext'||a==='profilePrev')return profile(id,Number($('#customerPg').textContent)+(a==='profileNext'?1:-1))
  if(a==='profile'){if(page!=='customers'){drawer.close();if(!await go('customers'))return}return profile(id)}
  if(a==='buyAgain')return editOrder(undefined,id)
  if(a==='switchCustomer')return chooseCustomer()
  if(a==='asNew'){fillCustomer();return ask.close()}
  if(a==='chooseCustomer')return fillCustomer(lookup(db.customers,id))
  if(a==='follow')return followUp(id)
  if(a==='followDays'){
    const date=$('[name=date]',drawer).value
    if(valid(date))$('[name=next]',drawer).value=shift(date,id)
    return
  }
  if(a==='mergeCustomer'||a==='relink')return linkDialog(id,a==='mergeCustomer')
  if(a==='delCustomer')return confirmBox('删除空档案','确认删除这位没有订单和回访记录的客户？',()=>commit({op:'delete',k:'customers',id},'已删除空档案'),'删除',true)
  if(a==='close')return b.closest('dialog').close()
  if(a==='reload')return location.reload()
  if(a==='sidebar')return document.body.classList.toggle(matchMedia('(max-width:850px)').matches?'mobile':'collapse')
  if(a==='traceLot'){if(drawer.open)drawer.close();focusTrace(id);return go('trace')}
  if(a==='schedule'){focusFleet(book,b.dataset.key);return go('fleet')}
  if(a==='groupPO'){groupPurchases(book,id);return go('purchase')}
  if(a==='accounts'){openAccounts(book);return go('purchase')}
  if(a==='profitFor'){
    const dim=b.dataset.dim
    const day=dim==='trip'?lookup(db.trips,id)?.start:dim==='campaign'?lookup(db.campaigns,id)?.pickup:null
    if(day)from=to=day.slice(0,10)
    if(drawer.open)drawer.close()
    focusProfit(dim,id)
    return go('profit')
  }
  if(a==='lateRules'){if(!await go('late'))return;return document.querySelector('#lateActions [data-late=rules]').click()}
  if(a==='go'){if(drawer.open)drawer.close();return go(b.dataset.page)}
  if(a==='books')return go('books')
  if(a==='switch')return start(book.startsWith('demo')?'live':'demo')
  if(a==='backup'&&!site.lab)return downloadBook()
  if(a==='backup')try{
    await team({action:'export',book,rev})
    return await saveStream('/export/'+book+'?kind=backup&rev='+rev,'乡里鲜-'+bookName()+'-'+dateStr()+'.json')
  }catch(e){return warn(e.message)}
  if(a==='import')return $('#upload').click()
  if(['demo','blank'].includes(a)){
    const blank=a==='blank'
    return confirmBox(blank?'清空演示账本':'恢复示例订单','这会替换演示账本中现有的订单、门店、供应商和支出，同时清除司机授权、轨迹、交货凭证、异常、演示聊天和预测记录并重算演示日报，保留常见问题。正式账本不受影响。',()=>commit({op:'reset',blank},'演示数据已更新'),'确认',true)
  }
  if(a==='range')return range()
  if(a==='metric'){metric=b.dataset.key;paint();return}
  if(a==='disp'){tab=b.dataset.key;paint();return}
  if(a==='resetFilter')return go(page)
  if(a==='prev'||a==='nextpage'){pn+=a==='prev'?-1:1;return rerun()}
  if(a==='export'&&db.queue)return exportCases()
  if(a==='export'&&(page==='orders'&&selection||page==='finance')&&(!site.lab||db.analysis||selection))return exportOrders()
  if(a==='export')return csv(report(),(page==='customers'&&crm.mode==='areas'?'小区分析':pages[page][0])+(page==='dispatch'&&tab==='sup'?'-采购':''))
  if(a==='print')return printList(report(),tab==='stores'?'分货清单':'采购清单')
  if(a==='printStore'){
    const name=lookup(db.stores,id).name
    return printList(report().filter((row,i)=>!i||row[1]===name),name+' · 分货单')
  }
  if(a==='newPartner'||a==='editPartner')return editPartner(id)
  if(a==='newOrder'||a==='editOrder'){
    if(selection){
      busy=true
      try{
        const r=await fetch(panelURL(book)+'&edit=1'),data=await r.json()
        if(!r.ok||data.rev!==rev)return warn('数据已更新，请刷新后编辑')
        db.customers=data.db.customers
      }catch(e){return warn(e.message)}finally{busy=false}
    }
    return editOrder(id)
  }
  if(a==='newExpense'||a==='editExpense')return editExpense(id)
  if(a==='mixCase')return multiForm(id,undefined,true)
  if(a==='multiCase')return multiForm(id)
  if(a==='newCase')return serviceForm(id)
  if(a==='shipCase')return (pendingFor(o).find(c=>c.id===+b.dataset.case)?.targets?multiForm:serviceForm)(id,+b.dataset.case)
  if(a==='cancelCase'){
    const c=pendingFor(o).find(x=>x.id===+b.dataset.case)
    if(c)return confirmBox('取消待办',esc(o.customer+' · '+kinds[c.kind]+' · '+caseTitle(o,c))+'<br>取消后将释放可售后数量，不影响库存、收款及成本。',v=>commit({op:'service',id,caseId:c.id,action:'cancel',note:v.reason},'已取消待办'),'确认取消',true,input('reason','取消原因（选填）','','maxlength="200"'))
    return
  }
  if(a==='requestView')return requestPanel(id)
  if(a==='requestExport')return requestExport()
  if(a==='weighChicken')return productForm('chicken',true)
  if(a==='weightForm')return weightForm(o,{db,h:esc,no,panel,drawer,confirmBox,commit,warn,book})
  if(a==='undoWeight')return confirmBox('撤销本次称重','恢复预订数量，重新录入实重。已收退的差价不能撤销。',()=>commit({op:'unweigh',id,delta:o.weigh.delta,at:o.weigh.at},'已撤销，请重新称重'),'确认撤销',true)
  if(a==='detail'){
    if(db.queue||db.period||db.profileRows||['cash','payout','deals','desk','motor'].includes(page)){
      busy=true
      try{
        const r=await fetch('/panel/'+book+'?page=orders&one='+id),x=await r.json()
        if(!r.ok||x.rev!==rev||x.db.orders[0]?.id!==id)return warn('原订单已更新，请刷新后查看')
        // Keep the source page's closure intact. Drawer actions need the
        // complete order context and are refreshed on the next commit.
        db=x.db;db.paidOnline=x.paidOnline
      }catch(e){return warn(e.message)}finally{busy=false}
    }
    return details(id)
  }
  if(a==='storeList')return storeList(id)
  if(a==='returnItems')return returnForm(id)
  if(a==='refund')return refund(id)
  if(a==='toggle'){
    const p=lookup(db[page],id)
    return commit({op:'save',k:page,id,p:{...p,enabled:!p.enabled}},p.enabled?'已停用，历史数据保留':'已启用')
  }
  if(a==='del'){
    const k=drawer.open?'orders':page==='finance'?'expenses':page
    return confirmBox('删除记录','确认删除这条记录？有关联订单的供应商或门店只能停用。',()=>commit({op:'delete',k,id},'已删除'),'删除',true)
  }
  if(a==='batch'){
    const rows=eligible().filter(x=>x.store===id&&x.status==='paid'&&!x.campaign),s=stats(rows)
    return confirmBox('确认整店分货',`${storeName(id)} · ${from} 至 ${to}<br>本次共 ${s.count} 单，${describeSales(rows)}。确认已分好货，转为待提货？`,()=>commit({op:'move',ids:rows.map(x=>x.id),to:'packed'},'已分货'),'确认分货')
  }
  if(['next','backstep','cancel'].includes(a)){
    const dest=a==='cancel'?'cancel':a==='backstep'?(o.status==='done'?'packed':'paid'):{unpaid:'paid',paid:'packed',packed:'done'}[o.status]
    const title=a==='cancel'?'取消订单':a==='backstep'?'撤销上一步':{paid:'确认已收款',packed:'确认分货',done:'确认已提货'}[dest]
    return confirmBox(title,`${no(o)} · ${esc(o.customer)} · ${money(total(o).sum,true)}<br>${a==='next'&&dest==='paid'?'仅用于已确认的线下收款。小程序付款请先查单，勿重复登记。<br>'+supplyPreview(planSupplies(db,o.lines,o)):''}订单将从「${stages[o.status]}」变更为「${stages[dest]}」。`,()=>commit({op:'move',ids:[id],to:dest},'已更新为'+stages[dest]),'确认',a==='cancel',o.status==='unpaid'&&dest==='paid'?fundPicker(db,esc,'sale'):'')
  }
})
for(const d of [drawer,ask])d.addEventListener('click',e=>{if(e.target===d&&e.clientX<d.getBoundingClientRect().left)d.close()})
const customerGroups={service:'售后待处理',first:'仅一天购买',repeat:'复购客户',due:'待回访',inactive30:'30 天未购',inactive60:'60 天未购',new:'尚未购买',quiet:'不打扰'}
const crm={mode:'list',area:null,origin:'',sort:'latest'}
function resetCustomers(mode='list'){
  crm.mode=mode;crm.area=null;crm.origin='';crm.sort='latest';keyword=filter='';pn=1
}
const crmRows=()=>db.profileRows||profiles(db)
const getProfile=id=>lookup(crmRows(),id)
const communityName=name=>esc(name)||'<small>未登记</small>'
const telMask=p=>{const digits=String(p||'').replace(/\D/g,'');return !p?'':digits.length<7?'****':digits.slice(0,3)+'****'+digits.slice(-4)}
const accountLabel=c=>`${c.name} · ${c.community||'未登记小区'} · ${telMask(c.phone)||'未留电话'} · C${c.id}`
function selectedPeople(rows=crmRows()){
  if(crm.origin!=='')rows=rows.filter(c=>(c.origin||0)===+crm.origin)
  return findCustomers(filter==='service'?rows.filter(c=>c.orders.some(o=>pendingFor(o).length)):rows,{keyword,community:crm.area,group:filter==='service'?'':filter,sort:crm.sort})
}
const cbutton=(act,text,id,kind='link',ic='')=>btn(act,text,ic,kind,`data-id="${id}"`)
function followLabel(c){
  if(c.quiet)return '<span class="badge">不打扰</span>'
  return c.next?`<span class="${c.due?'amber':''}">${c.next}</span>${c.due?'<small class="amber">待回访</small>':''}`:'<small>未安排</small>'
}
function crmTable(xs){
  return table(['客户','小区 / 来源','购买次数','购买商品 / 单数','累计消费','上次购买','下次回访','操作'],xs.map(c=>
    `<tr><td>${cbutton('profile',esc(c.name),c.id,'link personName')}<small>${esc(telMask(c.phone))||'C'+c.id}</small>${c.orders.some(o=>pendingFor(o).length)?'<small class="amber">售后待处理</small>':''}</td>
    <td title="${esc(c.community)}">${communityName(c.community)}<small>${esc(sourceName(db,c.origin))}</small></td>
    <td><b>${c.count} 单</b><small>${c.days} 个购买日</small></td>
    <td class="wrapCell">${esc(historyProducts(c))}</td>
    <td class="num">${money(c.net,true)}</td><td>${c.last||'—'}<small>${c.gap===null?c.booked?'已预订':'未购买':c.gap?c.gap+' 天前':'今天'}</small></td>
    <td>${followLabel(c)}</td><td>${cbutton('profile','详情',c.id)}${c.quiet?'':cbutton('follow','回访',c.id)}</td></tr>`),'crmTable')
}
function areaTable(xs){
  return table(['小区','客户数','已购买','复购客户','复购率','商品及销量','累计消费','待回访','操作'],xs.map(r=>
    `<tr><td><b>${communityName(r.community)}</b></td><td>${r.people} 人</td><td>${r.buyers} 人</td>
    <td>${r.repeat} 人</td><td>${r.rate}</td><td class="wrapCell">${esc(historyProducts(r,false))}</td>
    <td class="num">${money(r.net,true)}</td><td>${r.due} 人</td><td>${btn('areaDetail','查看客户','','link',`data-area="${esc(r.community)}"`)}</td></tr>`),'crmAreas')
}
function customers(){
  const all=crmRows(),rows=selectedPeople(all),s=summary(rows),list=crm.mode==='list'
  const areas=[...new Set(all.map(r=>r.community))].sort((a,b)=>a.localeCompare(b,'zh'))
  const sorters={latest:'最近购买优先',gap:'最久未购优先',net:'累计消费最高',count:'购买次数最多',next:'最早回访优先'}
  const opts=(xs,v)=>Object.entries(xs).map(([key,label])=>option(key,label,v)).join('')
  return kpis([['客户人数',`${s.people}<em> 人</em>`,'Users','mint',`已购买 ${s.buyers} 人 · 未购买 ${s.people-s.buyers} 人`],
    ['复购率',s.rate,'RefreshCw','blue',`复购 ${s.repeat} 人 / 购买 ${s.buyers} 人`],
    ['累计消费',money(s.net,true),'Wallet','violet',`${s.count} 笔有效订单`],
    ['待回访',`${s.due}<em> 人</em>`,'CalendarDays','orange','含今日及已过期计划']])+
    `<section><div class="secHead crmHead"><div class="tabs">${btn('people','客户列表','Users',list?'chosen':'')}${btn('areas','小区分析','MapPin',!list?'chosen':'')}</div>
    <div class="actions">${btn('dueNow','待回访 '+all.filter(x=>x.due).length,'Clock',filter==='due'?'activeFilter':'')}${btn('inactive','30 天未购','CalendarRange',filter==='inactive30'?'activeFilter':'')}</div></div>
    <div class="bar crmBar">${search('姓名、手机、小区、备注或编号')}
    ${db.channels?.length?`<select id="crmOrigin" aria-label="客户来源"><option value="">全部来源</option>${option(0,'未归因',crm.origin)}${db.channels.map(x=>option(x.id,x.name,crm.origin)).join('')}</select>`:''}
    <select id="community" aria-label="小区"><option value="">全部小区</option>${areas.map(n=>option('v'+n,n||'未登记小区',crm.area===null?null:'v'+crm.area)).join('')}</select>
    <select id="filter" aria-label="客户分组"><option value="">全部客户</option>${opts(customerGroups,filter)}${db.products.map(p=>option('item:'+p.id,'买过 '+skuTitle(p),filter)).join('')}</select>
    ${list?`<select id="crmSort" aria-label="客户排序">${opts(sorters,crm.sort)}</select>`:''}
    ${btn('clearCRM','重置','','link')}</div>
    ${list?paginate(rows,crmTable):paginate(byCommunity(rows),areaTable)}
    </section><p class="footnote">按当前筛选汇总，统计截至今天的全部交付日。已收款且未全退的订单按净收款计入，未来预订单独列示。至少两个不同购买日算复购。</p>`
}
function customersCSV(){
  const rows=selectedPeople()
  if(crm.mode==='areas')return [['小区','客户数','购买人数','复购人数','复购率','商品及销量','累计消费（元）','待回访人数'],...byCommunity(rows).map(r=>[r.community||'未登记',r.people,r.buyers,r.repeat,r.rate,historyProducts(r,false),r.net/100,r.due])]
  return [['客户编号','客户称呼','电话（脱敏）','所在小区','客户来源','购买次数（单）','购买日数','复购','商品、销量及单数','累计消费（元）','客单价（元）','首次购买','上次购买','距今天数','平均间隔天数','未来已收款订单数','最后回访','下次回访','不打扰','售后记录数','待处理售后'],...rows.map(c=>['C'+c.id,c.name,telMask(c.phone),c.community,sourceName(db,c.origin),c.count,c.days,c.repeat?'是':'否',historyProducts(c),c.net/100,c.average/100,c.first,c.last,c.gap??'',c.interval??'',c.booked,c.visits[0]?.date||'',c.next,c.quiet?'是':'否',serviceRows(c.orders).length,pendingText(c.id)])]
}
function customerFilterEvents(){
  if($('#crmOrigin'))$('#crmOrigin').onchange=e=>{crm.origin=e.target.value;pn=1;rerun()}
  if($('#community'))$('#community').onchange=e=>{crm.area=e.target.value?e.target.value.slice(1):null;pn=1;rerun()}
  if($('#crmSort'))$('#crmSort').onchange=e=>{crm.sort=e.target.value;pn=1;rerun()}
}
function customerForm(id){
  const c=lookup(db.customers,id)||{}
  panel(id?'编辑客户 · C'+id:'新增客户',`<div class="formgrid">
    ${input('name','客户称呼',c.name,'required maxlength="32" placeholder="如 王女士"')}
    ${input('phone','联系电话',c.phone,'type="tel" maxlength="24" placeholder="选填"')}
    ${input('community','所在小区',c.community,'maxlength="50" list="areas" placeholder="输入小区或从已有小区中选择"','wide')}${areasList()}
    ${channelField(c.origin)}
    ${input('next','下次回访',c.next,'type="date" min="2000-01-01" max="2099-12-31"')}
    <label class="check"><input type="checkbox" name="quiet" ${c.quiet?'checked':''}>不打扰，清除提醒</label>
    ${input('note','客户备注',c.note,'maxlength="200" placeholder="如 偏好小规格，周六下午提货"','wide')}
    </div><p class="hint">更改来源会重算该客户全部历史订单的渠道利润。小区与提货门店独立记录。老客户下单请直接选择已有档案，修改档案会保留历史订单上的原始联系信息。</p>`,async v=>{
      if(await commit({op:'save',k:'customers',id,p:{...v,origin:+v.origin||0,quiet:!!v.quiet}},'客户档案已保存')){
        if(page==='customers'&&!id){resetCustomers();paint()}
        profile(id||db.seq)
      }
    },'保存档案',id?cbutton('profile','返回档案',id):'')
  const quiet=$('[name=quiet]',drawer),next=$('[name=next]',drawer)
  quiet.onchange=()=>{next.disabled=quiet.checked}
  quiet.onchange()
}
function areasList(){
  return `<datalist id="areas">${[...new Set(db.customers.map(x=>x.community).filter(Boolean))].map(n=>`<option value="${esc(n)}"></option>`).join('')}</datalist>`
}
async function profile(id,part=1){
  let c=getProfile(id)
  if(c&&db.profileRows){
    try{
      const res=await fetch('/panel/'+book+'?page=customers&customer='+id+'&cp='+part)
      const x=await res.json()
      if(!res.ok||x.rev!==rev)return warn('客户数据已变化，请刷新再试')
      c={...c,orders:x.db.orders}
    }catch(e){return warn(e.message)}
  }
  if(!c)return
  const purchases=c.orders.filter(o=>total(o).active&&o.date<=dateStr())
  const store=c.lastStore||purchases[0]?.store
  const stage=c.repeat?'复购客户':c.count?'首购客户':c.booked?'已预订':'暂无成交'
  panel('客户档案 · C'+id,`<div class="identity"><div class="personAvatar">${esc(Array.from(c.name)[0])}</div><div><h2>${esc(c.name)} <span class="badge ${c.repeat?'done':'packed'}">${stage}</span></h2>
  <p>${communityName(c.community)}　${esc(c.phone)||'未登记电话'} · 来源 ${esc(sourceName(db,c.origin))}</p></div>${cbutton('editCustomer','编辑',id,'right','Pencil')}</div>
  <div class="personStats">${[['累计消费',money(c.net,true)],['购买次数',c.count+' 单'],...Object.values(c.items).map(i=>[esc(i.name),i.times+' 单 · '+i.qty+' '+esc(i.unit)])].map(([k,v])=>`<div><small>${k}</small><b>${v}</b></div>`).join('')}</div>
  <div class="crmFacts">${pairs([['首购日期',c.first||'—'],['上次购买',c.last?c.last+' · '+(c.gap?c.gap+' 天前':'今天'):'—'],['平均间隔',c.interval===null?'—':c.interval+' 天'],['购买日数',c.days+' 天']])}
  ${pairs([['客单价',c.count?money(c.average,true):'—'],['上次提货点',store?storeName(store):'—'],['后续预订',c.booked+' 单'],['下次回访',followLabel(c)]])}</div>
  ${c.note?`<p class="customerNote">${esc(c.note)}</p>`:''}
  ${customerDeals(db,c,esc,money)}${customerCases(c.orders)}
  <div class="subhead"><b>回访记录 · ${c.visits.length}</b>${cbutton('viewCare','维护建议',id,'link','NotebookTabs')}${c.quiet?'<small>已设置不打扰</small>':cbutton('follow','登记回访',id,'link','Plus')}</div>
  <div class="visits">${c.visits.map(x=>`<div><small>${x.date}${x.outcome?' · '+visitOutcomes[x.outcome]:''}</small><span>${esc(x.text)}${x.next?' · 约定 '+x.next+' 再联系':''}</span></div>`).join('')||'<small>暂无回访记录</small>'}</div>
  <div class="subhead"><b>全部订单 · ${c.orderCount??c.orders.length}</b>${c.orderCount>25?'<span>'+(part>1?cbutton('profilePrev','上一页',id,'link'):'')+' 第 <b id="customerPg">'+part+'</b> 页 '+(part*25<c.orderCount?cbutton('profileNext','下一页',id,'link'):'')+'</span>':''}<small>按交付日期倒序</small></div>
  ${table(['交付日期','门店','商品','净收款','状态','操作'],c.orders.map(o=>`<tr><td>${o.date}${o.date>dateStr()&&total(o).active?'<small> 预订</small>':''}</td><td>${storeName(o.store)}</td><td class="wrapCell">${linesText(o)}</td><td>${money(total(o).net,true)}</td><td>${orderFlag(o)}${o.returns&&o.status!=='refund'?'<small class="block">'+(o.services?.some(c=>c.kind==='mixed'&&c.ship)?'混合售后':o.returns.some(e=>e.kind==='swap')?'已换货':'部分退款')+'</small>':''}</td><td>${cbutton('detail','详情',o.id)}</td></tr>`),'historyTable')}
  <div class="subhead">${db.customers.length>1?cbutton('mergeCustomer','合并重复档案',id,'link muted'):'<span></span>'}${!c.orders.length&&!c.visits.length?cbutton('delCustomer','删除空档案',id,'danger','Trash2'):''}</div>`,null,'',cbutton('buyAgain','为客户开单',id,'primary','Plus'),true)
}
function followUp(id){
  const c=getProfile(id)
  if(!c||c.quiet)return
  panel('登记回访 · '+esc(c.name),`<p class="followIntro">${communityName(c.community)}　${esc(c.phone)||'未留电话'}<br>上次购买 ${c.last||'—'}　原回访计划 ${c.next||'未安排'}</p>
    <div class="formgrid">${input('date','本次回访日期',dateStr(),`type="date" min="2000-01-01" max="${dateStr()}" required`)}
    ${input('next','下次回访（留空即完成）','','type="date" min="2000-01-01" max="2099-12-31"')}
    <div class="actions wide">${[7,14,30].map(n=>btn('followDays',n+' 天后','','',`data-id="${n}"`)).join('')}</div>
    <label class="field wide">沟通结果<textarea name="text" rows="4" maxlength="300" required placeholder="记录本次反馈、偏好和下一步安排"></textarea></label></div>
    <p class="hint">这里只记录回访情况和提醒，不会向客户发送消息。</p>`,async v=>{
      if(await commit({op:'visit',id,p:v},'回访已记录'))profile(id)
    },'保存回访',cbutton('profile','返回档案',id))
}
function customerPicker(exclude){
  return `<div class="pick">${input('find','查找已有档案','','autocomplete="off" placeholder="输入称呼、手机、小区或编号"')}
    <select name="target" required aria-label="选择客户" size="5"></select></div>`
}
function enablePicker(where,exclude){
  const input=$('[name=find]',where),target=$('[name=target]',where)
  const refresh=()=>{
    const q=input.value.trim().toLowerCase()
    target.innerHTML=db.customers.filter(c=>c.id!==exclude&&[accountLabel(c),c.phone].join(' ').toLowerCase().includes(q)).slice(0,150).map(c=>option(c.id,accountLabel(c))).join('')
    target.selectedIndex=-1
  }
  input.oninput=refresh;refresh()
}
function linkDialog(id,merge){
  const o=merge?null:lookup(db.orders,id)
  const c=getProfile(merge?id:o.customerId)
  const title=merge?'合并重复档案':'更正订单归属'
  const description=merge?'把当前档案的全部订单、回访和备注转入下面选择的档案，保留目标档案的姓名、小区和电话。当前档案将移除，无法直接撤销。':'只调整本笔订单的客户归属，保留原订单上的称呼、电话和金额。'
  confirmBox(title,`当前为 ${esc(accountLabel(c))}。${description}`,async v=>{
    const target=+v.target
    if(!target)return warn('请选择目标客户')
    if(await commit(merge?{op:'merge',id,target}:{op:'relink',id,customerId:target},'客户关联已更新'))profile(target)
  },merge?'确认合并':'确认更正',merge,customerPicker()+`<label class="check"><input type="checkbox" required>我已核对所选客户与订单归属</label>`)
  enablePicker(ask,c.id)
}
function orderCustomerUI(c){
  return `<div class="orderCustomer">${db.customers.length?`<div class="subhead first"><b>客户档案</b>${btn('switchCustomer',c?'更换客户':'选择老客户','Users','link')}</div>`:''}
  <input type="hidden" name="customerId" value="${c?.id||''}">
  <div class="formgrid">
    ${input('customer','客户称呼',c?.name,'required maxlength="32" placeholder="如 王女士"'+(c?' readonly':''))}
    ${input('phone','联系电话',c?.phone,'type="tel" maxlength="24" placeholder="选填"'+(c?' readonly':''))}
    ${input('community','所在小区',c?.community,'list="areas" maxlength="50" placeholder="选填，独立于自提门店"'+(c?' readonly':''),'wide')}${areasList()}
    ${c?`<small>客户来源 · ${esc(sourceName(db,c.origin))}</small>`:channelField()}
    </div><div id="similar"></div>${reminder(c?.id)}
    ${c?`<p class="customerNote">已关联 C${c.id} · ${esc(c.note||'已有客户档案')}${c.quiet?' · 不打扰':''}</p>`:''}</div>`
}
function similarCustomers(){
  const form=$('.orderCustomer',drawer)
  if(!form||$('[name=customerId]',form).value)return
  const name=$('[name=customer]',form).value.trim(),phone=$('[name=phone]',form).value.trim()
  const matches=db.customers.filter(c=>(name&&c.name===name)||(phone.length>=4&&c.phone.includes(phone)))
  $('#similar',form).innerHTML=matches.length?`<small>找到相似客户，若为同一人可直接选择</small>${matches.slice(0,4).map(c=>cbutton('chooseCustomer',esc(accountLabel(c)),c.id,'link')).join('')}`:''
}
function fillCustomer(c){
  $('.orderCustomer',drawer).outerHTML=orderCustomerUI(c)
}
function chooseCustomer(){
  confirmBox('选择客户','选择已有客户后会带入联系方式和小区。',v=>{
    const c=lookup(db.customers,+v.target)
    if(!c)return warn('请选择客户')
    fillCustomer(c);ask.close()
  },'使用该客户',false,customerPicker()+btn('asNew','改为新客户','Plus','link'))
  enablePicker(ask)
}

const inv={mode:'balances',category:'',kind:'',supplier:'',state:''}
function resetInventory(mode='balances'){
  Object.assign(inv,{mode,category:'',kind:'',supplier:'',state:''})
  pn=1;keyword=''
}
const skuTitle=p=>p.name+' / '+p.unit
const skuOpts=(items,id)=>items.map(p=>option(p.id,skuTitle(p),id)).join('')
const quantityInput=(name,label,value,min=.001)=>input(name,label,value,`type="number" step=".001" min="${min}" max="99999" required`)
const stockAction=(act,label,p,icon='',cls='link')=>btn(act,label,icon,cls,`data-kind="${p.id}"`)
const listValues=(key,extras=[])=>[...new Set([...db.products.map(p=>p[key]),...extras])]
const datalist=(name,arr)=>`<datalist id="${name}">${arr.map(v=>`<option value="${esc(v)}"></option>`).join('')}</datalist>`
const itemName=p=>`<div class="itemName"><span class="itemIcon">${I(p.id==='chicken'||p.id==='duck'?'Bird':p.category==='蛋品'?'ShoppingBasket':'Leaf',18)}</span><div><b>${esc(p.name)}</b><small>${esc(p.category)} · ${esc(p.unit)}</small></div></div>`
const inventoryMark=p=>!p.enabled?'<span class="badge cancel">已停用</span>':!p.tracked?'<span class="badge packed">按单采购</span>':!p.available?'<span class="badge refund">无可售库存</span>':p.low?'<span class="badge paid">库存偏低</span>':'<span class="badge done">库存正常</span>'
const matchStock=(...xs)=>xs.join(' ').toLowerCase().includes(keyword.toLowerCase().trim())
const filterChoices=(id,title,values,val)=>`<select id="${id}" aria-label="${title}"><option value="">${title}</option>${values.map(([k,n])=>option(k,n,val)).join('')}</select>`
const categoryFilter=()=>filterChoices('stockCategory','全部分类',listValues('category').map(x=>[x,x]),inv.category)
const skuFilter=()=>filterChoices('stockKind','全部商品',db.products.map(p=>[p.id,skuTitle(p)]),inv.kind)
const supplierFilter=()=>filterChoices('stockSupplier','全部供应商',db.suppliers.map(p=>[p.id,p.name]),inv.supplier)
function groupStock(){
  const {lots}=reservations(db)
  return stockValues(db).map(p=>{
    const held=p.lots.reduce((n,l)=>plus(n,lots.get(l.id)||0),0),available=plus(p.available,-p.lots.filter(l=>!l.stopped&&(!l.expiry||l.expiry>=dateStr())).reduce((n,l)=>plus(n,lots.get(l.id)||0),0))
    return {...p,held,available,low:p.enabled&&p.tracked&&available<=p.threshold}
  })
}
function filterStockValues(){
  return groupStock().filter(p=>matchStock(p.name,p.category,p.unit,packageText(p),p.note,lookup(db.suppliers,p.preferred)?.name)&&
    (!inv.category||p.category===inv.category)&&(!inv.kind||p.id===inv.kind)&&
    (!inv.state||({tracked:p.tracked,direct:!p.tracked,low:p.low,zero:p.tracked&&!p.available,disabled:!p.enabled,active:p.enabled})[inv.state]))
}
function inventoryListeners(){
  for(const [id,field] of [['stockKind','kind'],['stockSupplier','supplier'],['stockCategory','category'],['stockState','state']]){
    const e=$('#'+id)
    if(e)e.onchange=()=>{inv[field]=e.value;pn=1;rerun()}
  }
}
function products(){
  const rows=filterStockValues(),active=db.products.filter(p=>p.enabled)
  return kpis([['商品总数',db.products.length,'ShoppingBasket','mint',`在售 ${active.length} 款`],['商品分类',listValues('category').length,'Tags','blue',`共 ${listValues('unit').length} 种计量单位`],['库存销售',active.filter(x=>x.tracked).length,'Boxes','violet','按入库批次扣减库存'],['按单采购',active.filter(x=>!x.tracked).length,'Truck','orange','按订单记录采购成本']])+
   `<section><div class="bar stockBar">${search('商品、分类、单位或默认供应商')}${categoryFilter()}${filterChoices('stockState','全部商品',[['tracked','库存销售'],['direct','按单采购'],['active','在售'],['disabled','已停用']],inv.state)}${btn('clearStock','重置','','link')}</div>
   ${paginate(rows,list=>table(['商品 / 分类','基础进价','销售规格 / 售价','基础毛利率','默认供应商','库存 / 采购方式','操作'],list.map(p=>{
     const baseMat=(p.recipe||[]).reduce((n,u)=>n+lookup(db.materials,u.material).cost*u.per,0)
     const pct=(p.price-p.cost-baseMat)*100/p.price
     const rule=db.pickup?.rules.find(r=>r.kind===p.id)
     return `<tr><td>${itemName(p)}${p.scale?'<small class="block greenText">称重 · 每'+esc(p.unit)+'预估 '+p.scale.each+p.scale.unit+'</small>':''}${rule?`<small class="block">最晚提货 · ${rule.days?'交付后 '+rule.days+' 天':'交付当天'} ${esc(rule.time)}</small>`:''}</td><td>${money(p.cost,true)}</td><td>${priceOptions(p)}</td><td class="${pct<0?'neg':'greenText'}">${pct.toFixed(1)}%</td>
     <td>${p.preferred?storeSupplier(p.preferred):'<small>按需选择</small>'}</td><td>${inventoryMark(p)}${p.tracked?`<small class="block">可售 ${p.available} ${esc(p.unit)}</small>`:''}</td>
     <td>${stockAction('editProduct','编辑',p)}${stockAction('editPack','包装',p)}${p.tracked&&p.enabled&&p.tracked?stockAction('receive','入库',p):''}${stockAction('toggleProduct',p.enabled?'停用':'启用',p,'','link muted')}</td></tr>`
   }),'stockTable'))}</section><p class="footnote">参考毛利率按散卖价、商品和耗材默认进价估算。实际成本以订单为准。</p>`
}
function storeSupplier(id){return supName(id)+(lookup(db.suppliers,id)?.enabled?'':'（已停用）')}
function quoteInputs(p,byProduct){
  const list=byProduct?db.suppliers:db.products
  return `<div class="wide quoteSection"><div class="subhead first"><b>${byProduct?'分供应商报价':'各商品进价'}</b><small>留空沿用商品默认进价</small></div>
    <div class="formgrid">${list.map(x=>{
      const n=byProduct?x.quotes[p.id]:p.quotes?.[x.id]
      return input('quote_'+x.id,esc(byProduct?x.name:skuTitle(x))+(x.enabled?'':'（已停用）'),n==null?'':n/100,`type="number" step=".01" min="0" max="10000" placeholder="${byProduct?'默认进价':money(x.cost,true)}"`)
    }).join('')}</div>${!list.length?'<small>新增供应商后可分别设置进价。</small>':''}</div>`
}
function parseQuoteInputs(v){
  return Object.fromEntries(Object.entries(v).filter(([k,x])=>k.startsWith('quote_')&&x!=='').map(([k,x])=>[k.slice(6),fen(x)]))
}
function productForm(kind,enableScale=false){
  const p=product(db,kind)||{name:'',unit:'',category:'',tracked:true,threshold:0,enabled:true}
  const unitLocked=!!kind&&(db.lots.some(l=>l.kind===kind)||db.orders.some(o=>o.lines.some(l=>l.kind===kind)))
  const preferred=db.suppliers.filter(x=>x.enabled||x.id===p.preferred)
  panel(kind?'编辑商品 · '+esc(p.name):'新增商品',`<div class="formgrid">
    ${input('name','商品名称及规格',p.name,'maxlength="40" required placeholder="如 林下鸡蛋"','wide')}
    ${input('category','商品分类',p.category,'list="categories" maxlength="20" required placeholder="可输入新分类"')}
    ${input('unit','基础单位（进货与库存）',p.unit,`list="units" maxlength="10" required placeholder="枚、盒、斤、袋…" ${unitLocked?'readonly':''}`)}
    ${datalist('categories',listValues('category',['蔬菜','水果','粮油']))}${datalist('units',listValues('unit',['盒','盘','斤','公斤','袋','份']))}
    ${unitLocked?'<small class="wide">已有订单或批次，基础单位已锁定。可在下方添加或调整销售包装。</small>':''}
    ${amount('cost','进价（元 / 基础单位）',kind?p.cost/100:'')}${amount('price','散卖价（元 / 基础单位）',kind?p.price/100:'',.01)}
    ${scaleFields(p,enableScale)}
    ${packEditor(p)}
    ${select('preferred','默认供应商',option(0,'按需选择',p.preferred)+options(preferred,p.preferred))}
    ${select('tracked','销售方式',option('stock','库存销售',p.tracked?'stock':'direct')+option('direct','按单采购',p.tracked?'stock':'direct'))}
    <div id="safety">${quantityInput('threshold','库存预警值',p.threshold,0)}</div>
    <label class="check"><input type="checkbox" name="service" ${p.service?'checked':''}>按销售件数计提货费</label>
    <small class="wide">勾选后每盒或每盘按一件收取提货费，散卖按基础数量计算。库存销售需先入库，按单采购只按订单计成本。</small>
    ${quoteInputs(p,true)}${note(p.note)}</div>`,async v=>{
      const row={scale:v.useScale?{unit:v.scaleUnit,each:+v.scaleEach}:null,recipe:readRecipe($('.baseRecipe',drawer)),packs:readPacks(),name:v.name,category:v.category,unit:v.unit,preferred:+v.preferred,service:!!v.service,tracked:v.tracked==='stock',price:fen(v.price),cost:fen(v.cost),threshold:+v.threshold,enabled:p.enabled,note:v.note,quotes:parseQuoteInputs(v)}
      if(await commit({op:'product',id:kind,p:row},'商品已保存')){
        resetInventory();if(!kind){keyword=row.name}paint()
      }
    },'保存商品')
  bindPacks()
  bindScale(drawer)
  const mode=$('[name=tracked]',drawer)
  mode.onchange=()=>{$('#safety').hidden=mode.value!=='stock'}
  mode.onchange()
}
function lotsForStock(){
  return balanceRows(db).filter(l=>(!inv.kind||inv.kind===l.kind)&&(!inv.supplier||+inv.supplier===l.supplier)&&
   matchStock(product(db,l.kind).name,l.batch,lookup(db.suppliers,l.supplier).name)&&
   (!inv.state||inv.state==='in'&&l.qty>0||inv.state==='empty'&&!l.qty||inv.state==='expired'&&l.qty>0&&l.expiry&&l.expiry<dateStr()))
}
function historyRows(){
  const lots=new Map(db.lots.map(l=>[l.id,l]))
  return db.movements.map(m=>({...m,row:lots.get(m.lot)})).filter(({row,type,order,note})=>
    (!inv.kind||inv.kind===row.kind)&&(!inv.supplier||+inv.supplier===row.supplier)&&(!inv.state||inv.state===type)&&
    matchStock(product(db,row.kind).name,row.batch,lookup(db.suppliers,row.supplier).name,note,order?no(lookup(db.orders,order)):''))
}
function inventory(){
  const all=groupStock().filter(p=>p.tracked||p.qty>0),low=all.filter(p=>p.low),value=all.reduce((a,p)=>a+p.value,0)
  const lots=balanceRows(db).filter(l=>l.qty>0),outdated=lots.filter(l=>l.expiry&&l.expiry<dateStr())
  const mode=inv.mode,bal=mode==='balances',batch=mode==='lots'
  const choices=bal?[['low','触发预警'],['zero','无可售库存']]:batch?[['in','尚有结存'],['empty','已用完'],['expired','已过期']]:Object.entries(moveLabels)
  const rows=bal?filterStockValues().filter(p=>p.tracked||p.qty>0):batch?lotsForStock():historyRows()
  return kpis([['库存成本',money(value,true),'Wallet','mint','按各批次结存计算'],['在库批次',lots.length,'Boxes','blue',`库存商品 ${all.length} 款`],['库存预警',low.length,'CircleAlert','orange','可售数量不高于预警值'],['过期批次',outdated.length,'Clock','violet','已过期批次不可销售']])+
   `<section><div class="secHead crmHead"><div class="tabs">${[['balances','商品库存','Boxes'],['lots','批次明细','Package'],['moves','出入库流水','ScrollText']].map(([k,n,i])=>btn('stockTab',n,i,k===mode?'chosen':'',`data-key="${k}"`)).join('')}</div>
    ${btn('low','库存预警 '+low.length,'CircleAlert',inv.state==='low'?'activeFilter':'')}</div>
    <div class="bar stockBar">${search(bal?'商品名称、分类或单位':'商品、批次或供应商')}${bal?categoryFilter():skuFilter()+supplierFilter()}${filterChoices('stockState',mode==='moves'?'全部类型':'全部状态',choices,inv.state)}${btn('clearStock','重置','','link')}</div>
    ${paginate(rows,bal?balanceTable:batch?lotTable:movementTable)}</section>
    <p class="footnote">整包装可售量按一笔订单估算，受商品批次和耗材库存限制。收款时扣减基础库存。入库不计入当期支出，售出按批次结转成本，报损自动计入其他支出。</p>`
}
function balanceTable(rows){
  return table(['商品 / 单位','批次数','结存','可售','预警值','库存成本','状态','操作'],rows.map(p=>`<tr>
    <td>${itemName(p)}</td><td>${p.lots.filter(l=>l.qty>0).length}</td><td>${p.qty} ${esc(p.unit)}</td><td class="num">${p.available} ${esc(p.unit)}${p.held?`<small class="block">订单预占 ${p.held}</small>`:packStockHint(p,p.lots)}</td>
    <td>${p.threshold}</td><td>${money(p.value,true)}</td><td>${inventoryMark(p)}</td>
    <td>${stockAction('stockLots','批次',p)}${p.enabled&&p.tracked?stockAction('receive','入库',p):''}${stockAction('stockMoves','流水',p)}</td></tr>`),'stockTable')
}
function lotTable(rows){
  const origin=receiptMap(db)
  return table(['商品 / 入库日','批次号','供应商','进价','剩余数量','库存成本','到期日期','操作'],rows.map(l=>{
    const p=product(db,l.kind)
    return `<tr><td>${esc(p.name)}<small class="block">${l.date}</small></td><td>${esc(l.batch)}${origin.has(l.id)?`<small class="block">${poNo(origin.get(l.id))}</small>`:''}</td><td>${supName(l.supplier)}</td>
      <td>${money(l.cost,true)}</td><td class="num">${l.qty} ${esc(p.unit)}${packStockHint(p,[l])}</td><td>${money(lineValue(l.cost,l.qty),true)}</td>
      <td class="${l.expiry&&l.expiry<dateStr()?'neg':''}">${l.expiry||'—'}</td><td>${cbutton('traceLot','追溯 · '+qualityLabels[stateOf(db,l.id)],l.id)} ${cbutton('adjust','调整 / 报损',l.id)}</td></tr>`
  }),'stockTable')
}
function movementTable(rows){
  return table(['日期','变动类型','商品 / 批次','供应商','数量变动','成本金额','关联订单 / 备注'],rows.map(m=>{
    const l=m.row,p=product(db,l.kind)
    return `<tr><td>${m.date}</td><td><span class="badge ${m.qty>0?'done':'paid'}">${moveLabels[m.type]}</span></td><td>${esc(p.name)}<small class="block">${esc(l.batch)}</small></td><td>${supName(l.supplier)}</td>
      <td class="num ${m.qty>0?'greenText':'amber'}">${m.qty>0?'+':''}${m.qty} ${esc(p.unit)}</td><td>${money(lineValue(l.cost,Math.abs(m.qty)),true)}</td>
      <td>${m.order?cbutton('detail',no(lookup(db.orders,m.order)),m.order):esc(m.note)||'—'}</td></tr>`
  }),'stockTable')
}

function receiving(kind){
  const items=db.products.filter(p=>p.enabled&&p.tracked)
  if(!items.length)return confirmBox('先设置库存商品','请建立一种销售方式为“库存销售”的商品。',async()=>{ask.close();if(await go('products'))productForm()},'新增商品')
  const suppliers=db.suppliers.filter(x=>x.enabled)
  if(!suppliers.length)return confirmBox('先添加供应商','每次入库需要登记实际供货方。',async()=>{ask.close();if(await go('suppliers'))editPartner()},'新增供应商')
  const item=lookup(items,kind)||items[0]
  panel('采购入库',`<div class="formgrid">${whField(db,esc)}${select('kind','商品 / 单位',skuOpts(items,item.id))}
    ${select('supplier','供货方',options(suppliers,item.preferred))}
    ${quantityInput('qty','入库数量','')}${amount('cost','本批进价（元 / 单位）','')}
    ${dateInput(dateStr(),'入库日期')}${input('expiry','到期日（选填）','','type="date" min="2000-01-01" max="2099-12-31"')}
    ${input('batch','入库批号','','maxlength="40" placeholder="留空自动生成，重复进货请区分批号"','wide')}
    ${note('')}<label class="check wide"><input type="checkbox" name="updateQuote">同步为该供应商的最新报价</label></div>
    <div class="calc"></div>`,async v=>{
      if(await commit({op:'receive',p:{...v,wh:+v.wh||1,supplier:+v.supplier,qty:+v.qty,cost:fen(v.cost),updateQuote:!!v.updateQuote}},'已入库，可在批次和流水查看')){
        if(page==='inventory'){resetInventory('lots');inv.kind=v.kind;paint()}
      }
    },'确认入库')
  const f=$('form',drawer).elements
  f.date.max=dateStr()
  function preview(){
    const p=product(db,f.kind.value)
    $('.calc',drawer).innerHTML=`<div>批次成本<strong>${money(lineValue(fen(f.cost.value),+f.qty.value),true)}</strong></div><small>单位 ${esc(p.unit)} · 默认售价 ${money(p.price,true)} · 入库时不重复记支出</small>`
  }
  function prices(){f.cost.value=quote(product(db,f.kind.value),lookup(db.suppliers,+f.supplier.value))/100;preview()}
  f.kind.onchange=()=>{
    const pref=product(db,f.kind.value).preferred
    if(lookup(suppliers,pref))f.supplier.value=pref
    prices()
  }
  f.supplier.onchange=prices;$('form',drawer).oninput=preview
  prices()
}
function adjustBatch(id){
  const l=balanceRows(db).find(x=>x.id===id),p=product(db,l.kind)
  panel('调整库存',`<div class="stockNote">${itemName(p)}${pairs([['供应商',supName(l.supplier)],['批次',esc(l.batch)],['账面数量',l.qty+' '+esc(p.unit)],['单位进价',money(l.cost,true)]])}</div>
    <div class="formgrid">${whField(db,esc)}${select('type','变动原因',['loss','sendback','gain'].map(k=>option(k,moveLabels[k])).join(''))}
    ${quantityInput('qty','变动数量（'+esc(p.unit)+'）','')}
    ${input('note','说明','','maxlength="200" required placeholder="如 包装破损、退回上游、盘点补录"','wide')}</div>
    <div class="calc"></div><p class="hint">报损将自动生成支出。供应商退货按已退回采购款处理，盘盈增加库存，两者均不直接计入本期利润。</p>`,async v=>{
      await commit({op:'adjust',p:{...v,wh:+v.wh||1,qty:+v.qty,lot:id}},'已记录库存变动')
    },'确认调整')
  const f=$('form',drawer).elements
  function preview(){
    const n=+f.qty.value,type=f.namedItem('type').value
    $('.calc',drawer).innerHTML=`<div>调整后结存<strong>${plus(l.qty,type==='gain'?n:-n)} ${esc(p.unit)}</strong></div><small>新增报损支出 ${money(type==='loss'?lineValue(l.cost,n):0,true)}</small>`
  }
  $('form',drawer).oninput=preview;preview()
}
function catalogExport(){
  if(page==='products')return [['商品名称','分类','单位','默认进价','散卖价','其他包装及售价','耗材及用量','默认供应商','销售方式','预警值','提货费按量计','状态','备注',...db.suppliers.map(s=>s.name+' 报价')],...filterStockValues().map(p=>[p.name,p.category,p.unit,p.cost/100,p.price/100,packageText(p),recipeText(p),lookup(db.suppliers,p.preferred)?.name||'',p.tracked?'库存销售':'按单采购',p.threshold,p.service?'是':'否',p.enabled?'正常':'停用',p.note,...db.suppliers.map(s=>s.quotes[p.id]==null?'':s.quotes[p.id]/100)])]
  if(inv.mode==='balances')return [['商品','分类','单位','结存','可售','单笔整包装可售（任选一种）','预警值','成本金额','触发预警'],...filterStockValues().filter(r=>r.tracked||r.qty>0).map(p=>[p.name,p.category,p.unit,p.qty,p.available,bundleCapacity(p,p.lots),p.threshold,p.value/100,p.low?'是':'否'])]
  if(inv.mode==='lots')return [['商品','单位','批次','供应商','入库日','到期日','进价','余量','库存成本'],...lotsForStock().map(l=>[product(db,l.kind).name,product(db,l.kind).unit,l.batch,lookup(db.suppliers,l.supplier).name,l.date,l.expiry,l.cost/100,l.qty,lineValue(l.cost,l.qty)/100])]
  return [['日期','类型','商品','批次','供应商','单位','变动量','单位成本','订单','说明'],...historyRows().map(m=>[m.date,moveLabels[m.type],product(db,m.row.kind).name,m.row.batch,lookup(db.suppliers,m.row.supplier).name,product(db,m.row.kind).unit,m.qty,m.row.cost/100,m.order?no(lookup(db.orders,m.order)):'',m.note])]
}
function lineForm(l={},prior=null){
  const list=db.products.filter(p=>p.enabled||p.id===l.kind)
  const p=lookup(list,l.kind)||list[0]
  const opts=db.suppliers.filter(s=>s.enabled||s.id===l.supplier)
  const tracked=l.lot!=null?!!l.lot:p.tracked
  const lots=tracked?balanceRows(db).filter(r=>!r.stopped&&r.kind===p.id&&lookup(opts,r.supplier)&&(r.id===l.lot||r.qty>0&&(!r.expiry||r.expiry>=dateStr()))).sort((a,b)=>(a.expiry||'9999').localeCompare(b.expiry||'9999')||a.id-b.id):[]
  const sup=lookup(opts,l.supplier)||lookup(opts,p.preferred)||opts[0]
  const lot=lookup(lots,l.lot)||lots.find(x=>x.supplier===sup?.id)||lots[0]
  const unit=esc(p.unit)
  const purchased=receiptMap(db)
  const received=!p.tracked&&!tracked?eligibleLots(db,{kind:p.id}).filter(x=>purchased.has(x.id)):[]
  const chooseLot=received.length?`<label class="field wide">采购批次<select name="poBatch">
    <option value="">收款时自动匹配同供应商，未匹配部分按单采购</option>
    ${received.map(r=>option(r.id,lookup(opts,r.supplier).name+' · '+r.batch+' · 余 '+r.qty+p.unit+' · '+money(r.cost,true)+'/'+p.unit,'')).join('')}</select></label>`:''
  const sell=esc(l.pack?.label||p.unit),byPack=!!l.pack
  return `<div class="item" data-service="${l.service??p.service}"><div class="formgrid">
    ${select('kind','商品 / 单位',skuOpts(list,p.id))}
    ${tracked?`<input name="supplier" type="hidden" value="${lot?.supplier||''}"><label class="field">供应商<input value="${lot?supName(lot.supplier):'尚未入库'}" readonly></label>
    <label class="field wide">库存批次（供应商 · 批号 · 当前可售）<select name="lot" required>${lots.map(x=>option(x.id,lookup(opts,x.supplier).name+' · '+x.batch+' · '+x.qty+p.unit+' · '+money(x.cost)+'/'+p.unit+(x.expiry?' · 到期 '+x.expiry:''),lot.id)).join('')||'<option value="">没有可售批次，请先采购入库</option>'}</select></label>
    <input name="batch" type="hidden" value="${esc(lot?.batch||'')}">`:select('supplier','供应商',options(opts,sup?.id))}
    ${chooseLot}${packSelect(p,l)}
    ${byPack?input('qty','数量（'+sell+'）',l.pack.count,'type="number" required min="1" max="99999" step="1"'):quantityInput('qty','数量（'+sell+'）',l.qty??1)}
    ${amount('price','售价（元 / '+sell+'）',(l.price??p.price)/100,.01)}
    ${tracked?input('cost','批次进价（元 / '+unit+'）',lot?lot.cost/100:'','readonly'):amount('cost','进价（元 / '+unit+'）',(l.cost??quote(p,sup))/100)}
    ${tracked?'<small class="lotHint">收款时扣库存。跨批次销售请分行录入。</small>':input('batch','批次',l.batch,'maxlength="40" placeholder="按单采购，选填"')}
    </div>${p.packs.length||l.pack?'<div class="packHint"></div>':''}<div class="itemFoot"><span></span>${btn('removeLine','移除','Trash2','link muted')}</div></div>`
}
function readLines(){
  return $$('.item',drawer).map(x=>{
    const val=k=>$('[name="'+k+'"]',x)?.value
    const pack=readSaleSelection(k=>$('[name="'+k+'"]',x))
    return {kind:val('kind'),supplier:+val('supplier'),pack,qty:pack?stockQty(pack.size,pack.count):+val('qty'),price:fen(val('price')),cost:fen(val('cost')),batch:val('batch'),lot:+val('lot')||0,service:x.dataset.service==='true'}
  })
}
function orderFields(e,item){
  const el=k=>$('[name='+k+']',item),kind=el('kind').value,p=product(db,kind)
  if(e.target.name==='kind')item.outerHTML=lineForm({kind})
  if(e.target.name==='supplier')el('cost').value=quote(p,lookup(db.suppliers,+el('supplier').value))/100
  if(e.target.name==='pack')packageChange(item,el)
  if(e.target.name==='lot'||e.target.name==='poBatch'){
    const lot=lookup(db.lots,+e.target.value)
    if(lot)item.outerHTML=lineForm({kind,pack:readSaleSelection(el),lot:lot.id,supplier:lot.supplier,qty:+el('qty').value,price:fen(el('price').value),service:item.dataset.service==='true'})
  }
}
function unitsText(rows){
  const map=new Map()
  for(const l of rows)map.set(l.unit,plus(map.get(l.unit)||0,l.qty))
  return [...map].map(([unit,qty])=>qty+' '+unit).join(' · ')||'—'
}
function linesPlain(o){return remainingLines(o).map(l=>l.name+' × '+unitBreakdown(l)).join('，')||'已全部退货'}
const splitPack=r=>r.packed&&stockQty(r.size,r.salesQty)!==r.qty
const describeSales=orders=>productSales(orders,true).filter(x=>x.qty).map(x=>esc(x.name)+' '+(splitPack(x)?x.qty+' '+esc(x.unit)+'（'+esc(packLabel(x,x.unit))+'，含拆包）':x.packed?x.salesQty+' '+esc(x.label)+'（'+x.size+esc(x.unit)+'/件，共'+x.qty+esc(x.unit)+'）':x.qty+' '+esc(x.unit))).join(' · ')||'—'
function historyProducts(c,times=true){
  return Object.values(c.items).map(x=>x.name+' '+x.qty+' '+x.unit+(times?'（'+x.times+' 单）':'')).join('，')||'—'
}
function soldSummary(orders){
  const items=(selection?.sales||productSales(orders)).filter(x=>x.qty>0)
  return esc(unitsText(items))
}
const productReport=xs=>[['商品','净销量','单位','净销售额','销货成本','其中包装成本','商品毛利'],...(db.analysis?.sales||productSales(xs)).map(p=>[p.name,p.qty,p.unit,p.net/100,p.cost/100,p.packaging/100,(p.net-p.cost)/100])]
function financialProducts(xs){
  return `<section><div class="secHead"><h2>商品毛利</h2><small>共用耗材成本按关联商品金额分摊，未扣门店费及其他支出</small></div>
    ${table(['商品','净销量','净销售额','销货成本','其中包装成本','商品毛利','毛利率'],(db.analysis?.sales||productSales(xs)).map(x=>`<tr><td>${esc(x.name)}</td><td>${x.qty} ${esc(x.unit)}</td><td>${money(x.net,true)}</td><td>${money(x.cost,true)}</td><td>${money(x.packaging,true)}</td><td class="${x.net<x.cost?'neg':'greenText'}">${money(x.net-x.cost,true)}</td><td>${x.net?((x.net-x.cost)*100/x.net).toFixed(1)+'%':'—'}</td></tr>`))}</section>`
}
function split(xs){
  const rows=(selection?.sales||productSales(xs)).filter(r=>r.qty)
  const total=rows.reduce((n,r)=>n+r.net,0)
  const groups=rows.length<=3?rows:[...rows.slice(0,2),{name:'其他',net:rows.slice(2).reduce((n,r)=>n+r.net,0)}]
  let stops=[],base=0
  const colors=['#109775','#f4b45b','#8296da']
  const content=groups.map((p,i)=>{
    const pct=total?p.net/total*100:0
    stops.push(colors[i]+' '+base+'% '+(base+pct)+'%');base+=pct
    return `<div><span><i class="dot" style="background:${colors[i]}"></i>${esc(p.name)}</span><strong>${p.qty?p.qty+' '+esc(p.unit):'合计'}</strong><small>${pct.toFixed(1)}%</small></div>`
  }).join('')
  return `<section class="split"><div class="secHead"><h2>商品销售占比</h2><small>按净销售额</small></div><div class="ringwrap"><div class="ring" style="background:${total?'conic-gradient('+stops.join(',')+')':'#eaf1ef'}"><div><b>${rows.length}</b><small>售出商品种类</small></div></div>
  <div class="legend">${content||'<small>暂无销售</small>'}</div></div></section>`
}

const ruleLabel=r=>r.mode==='order'?'按订单':'按数量'
function useEditor(u={}){
  const m=lookup(db.materials,u.material)||db.materials[0]
  return `<div class="useEdit">
    <select aria-label="选择耗材" name="material" required>${db.materials.map(x=>option(x.id,x.name+' / '+x.unit,m?.id)).join('')}</select>
    <select aria-label="扣减方式" name="deductMode">${option('pack','按数量',u.mode||'pack')}${option('order','按订单',u.mode)}</select>
    <input type="number" name="per" required min="1" max="9999" step="1" aria-label="耗材用量" value="${u.per??1}">
    <span class="useValue"></span>${mini('dropUse','移除耗材','Trash2')}</div>`
}
function recipeEditor(s,base=false){
  return `<div class="recipe ${base?'baseRecipe':''}"><div class="useHead"><b>${base?'散卖耗材':'包装耗材'}</b>${db.materials.length?btn('addUse','添加耗材','Plus','link'):'<small>请先在「包装耗材」新增</small>'}</div>
    <div class="useRows">${(s.recipe||[]).map(useEditor).join('')}</div><small class="useEstimate"></small></div>`
}
function readRecipe(parent){
  return $$('.useEdit',parent).map(row=>({material:+$('[name=material]',row).value,per:+$('[name=per]',row).value,mode:$('[name=deductMode]',row).value}))
}
function showUsePrices(scope,stock){
  let cost=0,capacityLeft=Infinity,sharedCost=0,hasShared=false
  const rows=$$('.useEdit',scope)
  const seen=new Set()
  let duplicate=false
  for(const row of rows){
    const id=+$('[name=material]',row).value,n=+$('[name=per]',row).value
    const m=lookup(stock,id)
    if(seen.has(id))duplicate=true
    seen.add(id)
    cost+=m.cost*n
    if($('[name=deductMode]',row).value==='order'){
      hasShared=true;sharedCost+=m.cost*n
      if(n>m.qty)capacityLeft=0
    }else if(n>0)capacityLeft=Math.min(capacityLeft,Math.floor(m.qty/n))
    const label=$('.useValue',row)
    label.textContent=money(m.cost*n,true)
    label.title=`现存 ${m.qty} ${m.unit} · 参考进价 ${money(m.cost,true)} / ${m.unit}`
  }
  const summary=$('.useEstimate',scope)
  summary.classList.toggle('neg',duplicate||capacityLeft===0)
  summary.textContent=duplicate?'同种耗材请合并填写用量':rows.length?`每份 ${money(cost-sharedCost,true)}`+(hasShared?` ＋ 每单 ${money(sharedCost,true)}`:'')+(isFinite(capacityLeft)?` · 单笔最多 ${capacityLeft} 份`:''):''
  return cost
}
function changeRecipe(e,action){
  if(action==='dropUse')e.target.closest('.useEdit').remove()
  if(action==='addUse'){
    const parent=e.target.closest('.recipe'),rows=$('.useRows',parent)
    const used=readRecipe(parent)
    if(used.length>=20)return warn('每种规格最多配置 20 种耗材')
    const available=db.materials.find(m=>!used.some(x=>x.material===m.id))
    if(!available)return warn('已添加全部耗材，可直接修改用量')
    rows.insertAdjacentHTML('beforeend',useEditor({material:available.id}))
    $('select',rows.lastElementChild).focus()
  }
  if(['addUse','dropUse'].includes(action))$('.err',drawer).textContent=''
}
function capacityWithMaterials(s,n,stock){
  for(const u of s.recipe||[]){
    const m=lookup(stock,u.material)
    n=u.mode==='order'?(m.qty>=u.per?n:0):Math.min(n,Math.floor(m.qty/u.per))
  }
  return n
}
function packRow(p={}){
  return `<div class="packEdit"><div class="packInputs">
    ${input('packName','包装单位',p.label??'','required maxlength="10" placeholder="盒、盘、袋"')}
    ${input('packSize','每包含量',p.size??'','type="number" required min=".001" max="99999" step=".001" placeholder="如 10"')}
    ${amount('packPrice','整包售价（元）',p.price!=null?p.price/100:'',.01)}
    ${mini('dropPack','移除规格','Trash2')}</div>${recipeEditor(p)}<div class="packInfo"></div></div>`
}
function packEditor(p){
  return `<div class="wide packEditor"><div class="subhead first"><b>销售包装</b>${btn('addPack','添加规格','Plus','link')}</div>
    <small>按数量随销售件数扣减，按订单在同单内共用。同种耗材的每单用量取最大值。参考成本按仅买一份估算。</small>
    ${recipeEditor(p,true)}
    <div id="packRows">${(p.packs||[]).map(packRow).join('')}</div>
    <small class="emptyPacks">目前仅按基础单位销售。可添加盒、盘等规格。</small></div>`
}
function parsePack(row){
  const get=k=>$('[name='+k+']',row).value
  return {label:get('packName').trim(),size:+get('packSize'),price:fen(get('packPrice')),recipe:readRecipe(row)}
}
function readPacks(){return $$('.packEdit',drawer).map(parsePack)}
function bindPacks(){
  const block=$('.packEditor',drawer),holder=$('#packRows',block),form=$('form',drawer)
  const stock=supplyValues(db)
  const update=()=>{
    showUsePrices($('.baseRecipe',block),stock)
    const unit=form.elements.unit.value.trim(),cost=fen(form.elements.cost.value)
    for(const row of $$('.packEdit',holder)){
      const supplies=showUsePrices(row,stock)
      const p=parsePack(row),sub=$('.packInfo',row),size=$('[name=packSize]',row)
      size.step=countable(unit)?'1':'.001';size.min=countable(unit)?'1':'.001'
      if(!p.label||!p.size||!unit){sub.textContent='例如 1 盒 = 10 枚，按整盒售卖';continue}
      const lineCost=lineValue(cost,p.size)+supplies
      sub.textContent=`1 ${p.label} = ${p.size} ${unit}`+(p.price?`  ·  折合 ${money(Math.round(p.price/p.size),true)} / ${unit}`:'')+(form.elements.cost.value!==''?`  ·  参考成本 ${money(lineCost,true)}`+(p.price?`  ·  毛利 ${money(p.price-lineCost,true)}`:''):'')
    }
  }
  form.oninput=form.onchange=update
  block.onclick=e=>{
    const action=e.target.closest('[data-act]')?.dataset.act
    changeRecipe(e,action)
    if(action==='addPack'){
      if(holder.children.length>=30)return warn('最多设置 30 个包装规格')
      holder.insertAdjacentHTML('beforeend',packRow())
      $('[name=packName]',holder.lastElementChild).focus()
    }
    if(action==='dropPack')e.target.closest('.packEdit').remove()
    update()
  }
  update()
}
function priceOptions(p){
  const per=(unit,price)=>`<div><span>${esc(unit)}</span><b>${money(price,true)}</b></div>`
  return `<div class="skuPrices">${per(p.unit,p.price)}${p.packs.map(x=>per(packLabel(x,p.unit),x.price)).join('')}</div>`
}
function bundleCapacity(p,lots){
  if(!p.packs.length)return ''
  const eligible=lots.filter(l=>!l.stopped&&l.qty>0&&(!l.expiry||l.expiry>=dateStr())&&lookup(db.suppliers,l.supplier)?.enabled)
  const stock=supplyValues(db)
  return p.packs.map(x=>capacityWithMaterials(x,eligible.reduce((n,l)=>n+capacity(l.qty,x.size),0),stock)+' '+x.label+'（'+x.size+p.unit+'）').join(' 或 ')
}
const packStockHint=(p,lots)=>p.packs.length?`<small class="packAvailable">最多 ${esc(bundleCapacity(p,lots))}</small>`:''
const packageText=p=>p.packs.map(x=>`${packLabel(x,p.unit)} ${money(x.price,true)}`).join(' / ')
function packSelect(p,l){
  const packs=p.packs.map(x=>({...x}))
  if(l.pack&&!packs.some(x=>sameSize(x,l.pack)))packs.push({...l.pack,price:l.price,old:true})
  if(!packs.length)return ''
  const html=([x,label,i])=>`<option value="${i}" data-size="${x.size}" data-unit="${esc(x.label)}" data-price="${x.price}" ${i&&sameSize(x,l.pack)||!i&&!l.pack?'selected':''}>${esc(label)} · ${money(x.price,true)}${x.old?'（历史规格）':''}</option>`
  return `<label class="field wide">销售单位<select name="pack">${html([{size:1,label:p.unit,price:p.price},p.unit+'（基础单位）',0])}${packs.map((x,i)=>html([x,packLabel(x,p.unit),i+1])).join('')}</select></label>`
}
function readSaleSelection(el){
  const sel=el('pack')?.selectedOptions[0]
  if(!sel||sel.value==='0')return undefined
  return {label:sel.dataset.unit,size:+sel.dataset.size,count:+el('qty').value}
}
function packageChange(item,el){
  const option=el('pack').selectedOptions[0],q=el('qty'),price=el('price')
  const unit=option.dataset.unit,whole=option.value!=='0'
  q.parentElement.firstChild.textContent='数量（'+unit+'）'
  price.parentElement.firstChild.textContent='售价（元 / '+unit+'）'
  q.step=whole?'1':'.001';q.min=q.step
  if(!q.value||+q.value<=0||(whole&&!Number.isInteger(+q.value)))q.value=1
  price.value=+option.dataset.price/100
}
function packPreview(lines,old,missing,amounts){
  const lots=new Map(balanceRows(db).map(l=>[l.id,l.qty]))
  if(old.status==='paid')for(const l of old.lines)if(l.lot)lots.set(l.lot,plus(lots.get(l.lot)||0,l.qty))
  for(const l of lines)if(l.lot)lots.set(l.lot,plus(lots.get(l.lot)||0,-l.qty))
  $$('.item',drawer).forEach((item,i)=>{
    const line=lines[i],p=product(db,line.kind),info=$('.packHint',item)
    if(!info)return
    const balance=lots.get(line.lot)
    const note=line.pack?`${line.pack.count} ${line.pack.label} × ${line.pack.size} ${p.unit} = ${line.qty} ${p.unit}`:'散卖 '+line.qty+' '+p.unit
    const message=balance==null?'':balance<0?`本批缺 ${-balance} ${p.unit}`:`整单后本批剩 ${balance} ${p.unit}`
    const packaging=amounts[i],cost=lineValue(line.cost,line.qty)+packaging
    info.classList.toggle('short',balance<0)
    info.innerHTML=`<b>${esc(note)}</b><span>${esc(message)}</span><small>${missing?'耗材待核对':`成本 ${money(cost,true)}${packaging?'（含包装 '+money(packaging,true)+'）':''} · 毛利 ${money(lineValue(line.price,saleQty(line))-cost,true)}`}</small>`
  })
}
const packReport=xs=>[['商品','销售规格','销售数量','基础数量','基础单位','净销售额','销货成本','其中包装成本','毛利'],...(db.analysis?.packs||productSales(xs,true)).map(x=>[x.name,x.packed?packLabel(x,x.unit)+(splitPack(x)?' 含拆包':''):x.unit,x.salesQty,x.qty,x.unit,x.net/100,x.cost/100,x.packaging/100,(x.net-x.cost)/100])]
function packBreakdown(xs){
  const rows=(db.analysis?.packs||productSales(xs,true))
  if(!rows.some(x=>x.packed))return ''
  return `<section><div class="secHead"><h2>包装销售明细</h2><small>按成交时的包装规格拆分，已包含在商品毛利中</small></div>`+
    table(['商品','销售规格','销量','折合基础数量','净销售额','销货成本','其中包装成本','毛利'],rows.map(r=>`<tr><td>${esc(r.name)}</td><td>${esc(r.packed?packLabel(r,r.unit):'散卖')}</td><td>${r.salesQty} ${esc(r.label)}${splitPack(r)?'（含拆包）':''}</td><td>${r.qty} ${esc(r.unit)}</td><td>${money(r.net,true)}</td><td>${money(r.cost,true)}</td><td>${money(r.packaging,true)}</td><td class="${r.net>=r.cost?'greenText':'neg'}">${money(r.net-r.cost,true)}</td></tr>`))+'</section>'
}

// 包装耗材库存、采购和领用流水
let materialTab='stock'
function materialRows(){
  if(materialTab==='moves')return db.supplyMoves.map(m=>({...m,item:lookup(db.materials,m.material),sale:lookup(db.orders,m.order)}))
    .filter(m=>(!filter||filter===m.type)&&matchStock(m.item.name,m.note,'HC'+m.lot,m.sale?no(m.sale):''))
  return supplyValues(db).map(m=>({...m,refs:references(db,m.id)}))
    .filter(m=>(!filter||(filter==='low'?m.low:filter==='zero'?!m.qty:!m.refs.length))&&matchStock(m.name,m.unit,m.note,...m.refs.map(r=>r.p.name)))
}
const refLabel=({p,s})=>p.name+' · '+(p===s?'散卖（'+p.unit+'）':packLabel(s,p.unit))
function materialCSV(){
  if(materialTab==='moves')return [['日期','类型','耗材','入库批次','数量变动','单位','进价','金额变动','订单号','备注'],...materialRows().map(m=>[m.date,supplyTypes[m.type],m.item.name,'HC'+m.lot,m.qty,m.item.unit,m.cost/100,m.qty*m.cost/100,m.sale?no(m.sale):'',m.note])]
  return [['耗材','单位','结存','预警值','默认进价','库存成本','规格、扣减方式及用量','备注'],...materialRows().map(m=>[m.name,m.unit,m.qty,m.threshold,m.cost/100,m.value/100,m.refs.map(r=>refLabel(r)+' · '+ruleLabel(r)+' × '+r.per).join(' / '),m.note])]
}
function materials(){
  const data=supplyValues(db),rows=materialRows(),balances=materialTab==='stock'
  const low=data.filter(m=>m.low).length,zero=data.filter(m=>!m.qty).length
  const configured=db.products.flatMap(p=>[p,...p.packs]).filter(s=>s.recipe?.length).length
  const value=data.reduce((sum,m)=>sum+m.value,0)
  return kpis([['耗材种类',data.length,'Package','mint','各规格可共用同一种耗材'],['库存成本',money(value,true),'Wallet','blue','按剩余批次进价计算'],['库存预警',low,'CircleAlert','orange',`其中缺货 ${zero} 种`],['已配置规格',configured,'ShoppingBasket','violet','可在商品包装中调整用量']])+
    `<section><div class="secHead crmHead"><div class="tabs">${btn('materialTab','耗材库存','Boxes',balances?'chosen':'','data-key="stock"')}${btn('materialTab','出入库流水','ScrollText',balances?'':'chosen','data-key="moves"')}</div>
    ${btn('go','设置商品包装','ShoppingBasket','link','data-page="products"')}</div>
    ${data.length?`<div class="bar stockBar">${search(balances?'耗材、备注或关联商品':'耗材、入库批次、订单号或备注')}${filterChoices('filter',balances?'全部状态':'全部类型',balances?[['low','库存预警'],['zero','已缺货'],['unused','未关联规格']]:Object.entries(supplyTypes),filter)}${btn('materialTab','重置','','link',`data-key="${materialTab}"`)}</div>
    ${paginate(rows,list=>balances?materialsTable(list):suppliesTable(list))}`:
    `<div class="matEmpty">${I('Package',34)}<h2>还没有包装耗材</h2><p>先登记鸡蛋盒、蛋托或手提袋，再到商品包装中设置每份用量。</p>${btn('newMaterial','新增耗材','Plus','primary')}</div>`}</section>
    <p class="footnote">采购入库增加库存，收款时按入库日期先后领用。耗材成本自动计入订单，报损自动计入其他支出。</p>`
}
function materialsTable(rows){
  const {supplies}=reservations(db)
  return table(['耗材 / 单位','库存 / 预警值','默认进价','库存成本','关联规格','状态','操作'],rows.map(m=>`<tr>
    <td><div class="itemName"><span class="itemIcon">${I('Package',18)}</span><div><b>${esc(m.name)}</b><small>单位 · ${esc(m.unit)}</small></div></div></td>
    <td><b>${num(m.qty)} ${esc(m.unit)}</b><small class="block">预警 ≤ ${num(m.threshold)}${supplies.get(m.id)?` · 订单预占 ${supplies.get(m.id)}`:""}</small></td><td>${money(m.cost,true)}</td><td>${money(m.value,true)}</td>
    <td class="wrapCell">${m.refs.length?m.refs.slice(0,2).map(r=>esc(refLabel(r))+' · '+ruleLabel(r)+' × '+r.per).join('<br>')+(m.refs.length>2?`<small class="block">共 ${m.refs.length} 个规格</small>`:''):'<small>未配置</small>'}</td>
    <td>${!m.qty?'<span class="badge refund">已缺货</span>':m.low?'<span class="badge paid">库存偏低</span>':'<span class="badge done">库存正常</span>'}</td>
    <td>${cbutton('supplyIn','入库',m.id)}${cbutton('supplyAdjust','盘点',m.id)}${cbutton('supplyInfo','明细',m.id)}${cbutton('editMaterial','编辑',m.id,'link muted')}</td></tr>`),'stockTable')
}
function suppliesTable(rows){
  return table(['日期','类型','耗材 / 批次','数量变动','进价','成本金额','订单 / 备注'],rows.map(m=>`<tr><td>${m.date}</td><td>${supplyTypes[m.type]}</td>
    <td>${esc(m.item.name)}<small class="block">HC${m.lot}</small></td><td class="${m.qty>0?'greenText':''}">${m.qty>0?'+':''}${m.qty} ${esc(m.item.unit)}</td><td>${money(m.cost,true)}</td>
    <td>${money(Math.abs(m.qty)*m.cost,true)}</td><td class="wrapCell">${m.order?cbutton('detail',no(m.sale),m.order):esc(m.note)||'—'}</td></tr>`))
}
const integerInput=(k,label,n,min=1,max=999999)=>input(k,label,n,`type="number" step="1" min="${min}" max="${max}" required`)
function materialForm(id){
  const m=lookup(db.materials,id)||{}
  const locked=id&&(references(db,id).length||db.supplyMoves.some(x=>x.material===id)||db.orders.some(o=>usageRows(o).some(u=>u.material===id)))
  panel(id?'编辑耗材':'新增耗材',`<div class="formgrid">
    ${input('name','耗材名称及规格',m.name,'required maxlength="36" placeholder="如 鸡蛋盒（10枚）"','wide')}
    ${input('unit','最小计量单位',m.unit||'个',`maxlength="8" required placeholder="个、张、根" ${locked?'readonly':''}`)}
    ${amount('cost','默认进价（元 / 单位）',id?m.cost/100:'')}
    ${integerInput('threshold','库存预警值',m.threshold??0,0)}
    ${!id?integerInput('opening','期初库存',0,0):''}
    ${note(m.note)}</div>
    <p class="hint">耗材按整数领用，请选用最小单位。${locked?'已有使用记录，单位已锁定。':''}${id?'修改进价不会改变已入库的批次和历史订单。':'期初库存按默认进价入库，后续补货可填写实际进价。'}</p>`,async v=>{
      const p={name:v.name,unit:v.unit,cost:fen(v.cost),threshold:+v.threshold,note:v.note,opening:+v.opening||0}
      if(await commit({op:'material',id,p},id?'耗材已更新':'耗材已登记')){
        materialTab='stock';keyword=id?'':v.name.trim();filter='';pn=1;paint()
      }
    },id?'保存耗材':'确认新增')
}
function supplyForm(id,adjust){
  const m=lookup(supplyValues(db),id),unit=esc(m.unit)
  panel((adjust?'盘点调整':'耗材入库')+' · '+esc(m.name),`<div class="stockNote">当前库存 <b>${m.qty} ${unit}</b>　库存成本 ${money(m.value,true)}</div><div class="formgrid">
    ${whField(db,esc)}${adjust?select('type','调整类型',option('loss','报损出库')+option('gain','盘盈入库')):''}
    ${dateInput(today,adjust?'盘点日期':'入库日期')}
    ${integerInput('qty',(adjust?'变动数量':'入库数量')+'（'+unit+'）','')}
    <div class="supplyPrice">${amount('cost','实际进价（元 / '+unit+'）',m.cost/100)}</div>
    ${input('note',adjust?'调整原因':'备注', '',adjust?'required maxlength="200" placeholder="如 受潮破损"':'maxlength="200" placeholder="可填写来源或采购单号"','wide')}
    </div><div class="calc"></div>`,v=>commit({op:'supply',p:{wh:+v.wh||1,material:id,type:v.type||'in',date:v.date,cost:fen(v.cost),qty:+v.qty,note:v.note}},adjust?'已登记盘点调整':'已入库并更新默认进价'),adjust?'确认调整':'确认入库')
  const form=$('form',drawer),f=form.elements
  function preview(){
    const loss=f.type?.value==='loss',qty=+f.qty.value
    $('.supplyPrice',form).hidden=loss;f.cost.disabled=loss
    const left=m.qty+(loss?-qty:qty)
    let needed=qty,cost=0
    for(const l of m.lots)if(l.date<=f.date.value){
      const n=Math.min(l.qty,needed);cost+=l.cost*n;needed-=n
    }
    $('.calc',form).innerHTML=`<div>${loss?'报损成本':'入库金额'}<strong>${loss&&needed?'库存不足':money(loss?cost:qty*fen(f.cost.value),true)}</strong></div><small>变动后库存 ${left} ${unit} · ${loss?'按原批次进价计入其他支出':'入库不计入当期支出'}</small>`
  }
  form.oninput=preview;preview()
}
function supplyInfo(id){
  const m=lookup(supplyValues(db),id),refs=references(db,id)
  panel('耗材明细 · '+esc(m.name),`${pairs([['现存数量',m.qty+' '+esc(m.unit)],['库存成本',money(m.value,true)],['备注',esc(m.note)||'—']])}
    <h3>剩余批次</h3>${m.lots.length?table(['入库日 / 批次','结存','进价','金额'],m.lots.map(l=>`<tr><td>${l.date}<small class="block">HC${l.id}</small></td><td>${l.qty}</td><td>${money(l.cost,true)}</td><td>${money(l.qty*l.cost,true)}</td></tr>`)):blank('暂无库存')}
    <h3>关联商品</h3>${refs.length?refs.map(r=>`<div class="detailLine"><b>${esc(refLabel(r))}</b>${ruleLabel(r)} × ${r.per} ${esc(m.unit)}${stockAction('editPack','设置',r.p)}</div>`).join(''):blank('尚未关联商品')}
    <h3>最近变动</h3>${db.supplyMoves.filter(x=>x.material===id).slice(0,12).map(x=>`<div class="detailLine"><b>${x.date}　${supplyTypes[x.type]}</b>${x.qty>0?'+':''}${x.qty} ${esc(m.unit)}<small>HC${x.lot} · ${money(x.cost,true)} / ${esc(m.unit)}　${x.order?cbutton('detail',no(lookup(db.orders,x.order)),x.order):esc(x.note)}</small></div>`).join('')||blank('尚无出入库记录')}`,null,'',cbutton('supplyIn','采购入库',id,'primary','Plus'))
}

function mixedBalance(c){
  const x=mixAmounts(c)
  const parts=[]
  if(x.refund)parts.push('退货 '+money(x.refund,true))
  if(c.targets.length)parts.push('换出抵扣 '+money(x.exchange,true),'换入 '+money(x.newGoods,true),x.exchangeDelta?'换货应'+(x.exchangeDelta>0?'补 ':'退 ')+money(Math.abs(x.exchangeDelta),true):'等价换货')
  if(c.sources.some(s=>s.method==='resend'))parts.push('免费补发')
  return parts.join(' · ')
}
function reviewMixed(o,c,a,summary,details){
  let freeIndex=c.targets.length
  const lines=c.sources.map(({index,qty,credit,method},i)=>{
    const l=o.lines[index]
    const back=c.ship?(c.ship.restock[i]?l.lot?'退回 '+esc(l.batch):'冲回进价':'保留成本'):''
    const replacement=method==='resend'?c.ship?.lines[freeIndex++]:null
    const free=replacement?(esc(replacement.batch||'按单采购')+' · 免费'):'免费'
    return `<span>${kinds[method]} · ${esc(groupedTitle(l,qty))}</span><b>${method==='resend'?free:money(credit,true)+(back?' · '+back:'')}</b>`
  })
  const out=c.targets.map((t,i)=>{
    const picked=c.ship?.lines[i]
    return `<span>换入 · ${esc(groupedTitle(t,t.qty))}</span><b>${picked?esc(picked.batch||'按单采购')+' · ':''}${money(lineValue(t.price,saleQty(t)),true)}</b>`
  })
  const pack=c.ship?`<br>旧包装回库 · ${esc(packBackText(o,c)||'无')}<br>新领耗材 · ${esc(multiUsage(o,c).filter(u=>u.qty).map(u=>u.name+' × '+u.qty+u.unit).join('、')||'无')}`:''
  if(c.ship&&c.delta>0&&online(db,o.id))return warn('微信已收款，补款商品请另下订单，勿在原单补收')
    const label=c.ship&&c.delta<0&&online(db,o.id)?'申请原路退款':!c.ship?'确认登记':c.delta>0?'确认已补收并处理':c.delta<0?'确认已退款并处理':'确认已处理'
  confirmBox('核对混合售后',`<span class="mixAsk"><b>${esc(o.customer)}</b><strong>${summary}</strong></span>
    <span class="mixBreakdown">${lines.join('')}${out.join('')}</span>
    ${mixedBalance(c)}${pack}<br><b>${c.ship?'售后净收':'预计售后净收'} ${money(total(o).net+c.delta,true)}</b><br>${details}
    ${c.ship?'<br>微信支付订单的退款走原支付渠道，其他订单请核实线下收付。':''}`,()=>commit(a,c.ship?'混合售后完成，'+settledText(c):'已登记混合售后，处理时再结算'),label,false,c.ship&&c.delta&&!online(db,o.id)?fundPicker(db,esc,c.delta>0?'sale':'refund'):'')
}
function includesMethod(c,k){
  return c.kind===k||c.kind==='mixed'&&c.sources.some(x=>x.method===k)
}
function serviceName(c){
  return c.kind==='mixed'?'混合售后':c.targets?'多商品换货':kinds[c.kind]
}
function settledText(c){
  const sign=c.delta>0?'补收':'退回'
  const label=c.state==='cancel'?'取消前预计':c.ship?'已':'预计'
  return c.delta?label+sign+' '+money(Math.abs(c.delta),true):c.kind==='mixed'?'无需补退':'等价换货'
}
function packBackText(o,c){
  if(!c.ship?.back?.length)return ''
  const {supplies}=returnState(o)
  return c.ship.back.map(x=>{
    const m=supplies.find(r=>r.key===x.key)
    return m.name+' × '+x.qty+m.unit
  }).join('、')
}
function orderCash(o,t){
  const pending=pendingRefund(db,o)
  if(pending)return [['累计收款',money(t.gross,true)],['已退款',money(o.returned-pending.amount,true)],['待退款',money(pending.amount,true)]]
  const {extra,refund}=swapCash(o)
  if(o.weigh&&!extra&&!refund){
    const w=o.weigh,more=w.state==='settled'?Math.max(0,w.delta):0
    return [['预订金额',money(t.gross-more,true)],...(w.delta?[[w.state==='settled'?w.delta>0?'称重补款':'称重退差':w.delta>0?'待补款':'待退差价',money(Math.abs(w.delta),true)]]:[]),['累计收款',money(t.gross,true)],['累计退款',money(o.returned,true)]]
  }
  return extra||refund?[['原单金额',money(t.sum-extra,true)],[o.services?.some(c=>c.kind==='mixed'&&c.ship)?'售后补收':'换货补收',money(extra,true)],['累计收款',money(t.gross,true)],['累计退款（含换货及混合售后 '+money(refund,true)+'）',money(o.returned,true)]]:
    [['订单金额',money(t.sum,true)],['已退款',money(o.returned,true)]]
}
function groupedTitle(line,qty){
  const count=line.pack?Math.round(qty*1000)/Math.round(line.pack.size*1000):0
  return line.name+' '+(count&&Number.isInteger(count)?count+' '+line.pack.label+'（'+qty+line.unit+'）':qty+line.unit)
}
function multiUsage(o,c){
  return usageRows({lines:outbound(o,c).map((t,i)=>({...t,uses:c.ship.lines[i].uses})),sharedUses:c.ship.sharedUses})
}
function groupNotes(o,c){
  const original=c.sources.map(({index,credit,method},i)=>{
    if(method==='resend')return ''
    const l=o.lines[index]
    const back=c.ship?(c.ship.restock[i]?l.lot?'退回 '+l.batch:'冲回进价':'保留成本'):''
    return [l.name+(method==='return'?' 退货 ':' 抵扣 ')+money(credit,true),back].filter(Boolean).join(' · ')
  })
  const next=outbound(o,c).map((t,i)=>{
    const lot=c.ship?.lines[i]
    return [(i>=c.targets.length?'补发 ':'')+t.name+' '+money(lineValue(t.price,saleQty(t)),true),lot&&(lot.batch||'按单采购'),lot&&lookup(db.suppliers,lot.supplier)?.name].filter(Boolean).join(' · ')
  })
  return [...original,...next,c.ship&&multiUsage(o,c).filter(x=>x.qty).map(x=>x.name+' × '+x.qty+x.unit).join('、'),c.ship?.note].filter(Boolean).join(' / ')
}
function caseTitle(o,c){
  if(c.kind==='mixed'){
    const picked=c.sources.map(s=>kinds[s.method]+' '+groupedTitle(o.lines[s.index],s.qty))
    if(c.targets.length)picked.push('换入 '+c.targets.map(t=>groupedTitle(t,t.qty)).join('、'))
    return picked.join('，')
  }
  if(c.targets)return c.sources.map(({index,qty})=>groupedTitle(o.lines[index],qty)).join('、')+' → '+c.targets.map(t=>groupedTitle(t,t.qty)).join('、')
  if(c.kind==='full')return '原单全部商品'
  if(c.kind==='credit'||c.kind==='return')return returnSummary(o,c)
  const l=o.lines[c.index]
  if(c.target){
    const packs=l.pack?Math.round(c.qty*1000)/Math.round(l.pack.size*1000):0
    const from=packs&&Number.isInteger(packs)?packs+' '+l.pack.label+'（'+c.qty+l.unit+'）':c.qty+' '+l.unit
    const to=c.target.pack?c.target.pack.count+' '+c.target.pack.label+'（'+c.target.qty+c.target.unit+'）':c.target.qty+' '+c.target.unit
    return l.name+' '+from+' → '+c.target.name+' '+to
  }
  return l.name+' × '+c.qty+' '+l.unit+(l.pack?' · '+packLabel(l.pack,l.unit):'')
}
function caseNotes(o,c,dates=true){
  const cost=caseCosts(o,c)
  return [c.note,c.kind==='mixed'?mixedBalance(c):isSwap(c)?'旧货抵扣 '+money(c.credit,true)+' · 新货 '+money(c.credit+c.delta,true):'',
    c.ship?.back?.length?'旧包装回库 '+packBackText(o,c):'',dates?(c.state==='pending'?c.due||'下次随单处理':c.closed?'处理日 '+c.closed:''):'',c.cancelNote,
    c.targets?groupNotes(o,c):c.ship?[c.ship.batch||'按单采购',lookup(db.suppliers,c.ship.supplier)?.name,c.kind==='exchange'?c.ship.restock?o.lines[c.index].lot?'旧货已退回原批次':'旧货已冲回进价':'旧货不回库':'',c.ship.uses.map(x=>x.name+' × '+x.qty+x.unit).join('、'),c.ship.note].filter(Boolean).join(' · '):'',
    c.ship?'发出 '+money(cost.goods,true)+' · 耗材 '+money(cost.packing,true)+(cost.recovered?' · 冲回 '+money(cost.recovered,true):''):''].filter(Boolean).join(' / ')
}
function serviceTag(c){
  const cls=c.state==='pending'?'paid':c.state==='cancel'?'cancel':'done'
  return `<span class="badge ${cls}">${caseLabel(c)}</span>`
}
function caseAction(o,c){
  if(c.state!=='pending')return ''
  const info=`data-id="${o.id}" data-case="${c.id}"`
  return btn('shipCase','去'+kinds[c.kind],'','link',info)+btn('cancelCase','取消','','link muted',info)
}
const amountForCase=(o,c)=>isSwap(c)?settledText(c)+(c.ship?'<small class="block">净成本 '+money(caseCosts(o,c).net,true)+'</small>':''):c.amount?'退款 '+money(c.amount,true):c.ship?'净成本 '+money(caseCosts(o,c).net,true):''
function caseList(list){
  return list.map(({o,c})=>`<div class="caseItem">
    <div><b>${serviceName(c)} · ${esc(caseTitle(o,c))}</b>${serviceTag(c)}</div>
    <small>${c.date}　${cbutton('detail',no(o),o.id,'link')}　${amountForCase(o,c)}</small>
    ${caseNotes(o,c)?`<small>${esc(caseNotes(o,c))}</small>`:''}
    ${c.state==='pending'?`<div class="caseButtons">${caseAction(o,c)}</div>`:''}</div>`).join('')
}
function pendingText(id,except=0){
  return db.orders.filter(o=>o.customerId===id&&o.id!==except).flatMap(o=>pendingFor(o).map(c=>caseLabel(c)+' '+caseTitle(o,c)+(c.due?' · '+c.due:' · 下次随单'))).join('，')
}
function pendingLinks(id,except){
  return db.orders.filter(o=>o.customerId===id&&o.id!==except).flatMap(o=>pendingFor(o).map(c=>btn('shipCase','去'+kinds[c.kind]+' '+(c.kind==='mixed'?c.sources.length+' 行':c.targets?'多商品 · '+c.targets.length+' 行':esc(o.lines[c.index].name)+' '+c.qty+esc(o.lines[c.index].unit))+' · '+no(o),'','link',`data-id="${o.id}" data-case="${c.id}"`))).join('')
}
function reminder(id,except=0){
  const text=id?pendingText(id,except):''
  return text?`<div class="caseReminder"><b>客户有待处理售后</b><span>${esc(text)}</span><small>请在原单或售后管理确认发出，不计入本次销售。</small>${except?pendingLinks(id,except):''}</div>`:''
}
const requestOrigin=r=>r.source==='customer'?'顾客售后':'门店异常'
const pausedOrder=o=>lossHold(db,o.id)||!!stopPickup(db,o)||!!problem(db,o)||requestsFor(o).some(r=>r.source==='store'&&r.active)
const requestsFor=o=>(db.requests||[]).filter(r=>r.orderId===o.id)
const formatRequestDate=ts=>new Date(ts).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
const isOverdue=r=>r.active&&Date.now()-Date.parse(r.created)>=86400000
const requestButton=(r,cls='link')=>cbutton('requestView',r.active?'去处理':'查看记录',r.id,cls)
function requestSet(){
  if(db.queue)return db.requests.map(r=>({r,o:lookup(db.orders,r.orderId)}))
  const orders=new Map(db.orders.map(o=>[o.id,o]))
  return (db.requests||[]).map(r=>({r,o:orders.get(r.orderId)})).filter(({r,o})=>o&&(!point||point==r.store)&&
    (!filter||filter===r.state||filter===r.source||filter==='aged'&&isOverdue(r)||filter==='active'&&r.active)&&
    matchStock(o.customer,o.phone,no(o),r.kind,r.product,requestOrigin(r),...r.events.map(x=>x.note)))
    .sort((a,b)=>Number(b.r.active)-Number(a.r.active)||(a.r.active?a.r.created.localeCompare(b.r.created):b.r.updated.localeCompare(a.r.updated)))
}
function requestBoard(){
  const rows=db.requests||[],todo=rows.filter(r=>r.active)
  return kpis([
    ['顾客待跟进',db.queue?.buyers??todo.filter(r=>r.source==='customer').length,'Users','mint','申请不直接计入退款'],
    ['暂停交付',db.queue?.stores??todo.filter(r=>r.source==='store').length,'Store','orange','解决门店异常后恢复'],
    ['超过 24 小时',db.queue?.aged??rows.filter(isOverdue).length,'Clock','violet','按首次提交时间计算'],
    ['已办结',db.queue?.done??rows.filter(r=>r.state==='done').length,'CircleCheck','blue','不含撤回及未受理']
  ])+`<section><div class="bar stockBar">${search('姓名、手机、单号或问题')}${storeFilter()}
  ${filterChoices('filter','全部申请',[['active','待跟进'],['open','待受理'],['working','处理中'],['aged','超 24 小时'],['customer','顾客售后'],['store','门店异常'],['done','已办结'],['rejected','未受理'],['withdrawn','已撤回']],filter)}
  ${btn('resetFilter','重置','','link')}</div>
  ${paginate(requestSet(),xs=>table(['来源 / 时间','顾客 / 门店','问题与数量','最近进展','状态','操作'],xs.map(({o,r})=>`<tr>
    <td><b>${requestOrigin(r)} #${r.id}</b><small class="block ${isOverdue(r)?'amber':''}">${formatRequestDate(r.created)} ${isOverdue(r)?' · 超时':''}</small></td>
    <td>${esc(o.customer)} · ${storeName(r.store)}<div>${cbutton('detail',no(o),o.id,'link')}</div></td>
    <td class="wrapCell"><b>${r.kind} · ${esc(r.product)}</b><small class="block">${esc(r.events[0].note)}</small></td>
    <td class="wrapCell">${r.events.length>1?esc(r.events.at(-1).note):'等待后台受理'}</td>
    <td><span class="badge ${r.active?'unpaid':r.state==='done'?'done':'cancel'}">${r.label}</span></td>
    <td>${requestButton(r)}</td></tr>`),'stockTable'))}</section>
    <p class="footnote">待跟进的申请优先，按提交时间排序。答复会显示给提交人。退款、补发和换货请在原单办理，回复本身不会改变账款。</p>`
}
function requestRowsCSV(){return [['编号','来源','提交时间','原单','顾客','门店','类型','商品与数量','状态','已处理基本数量','待处理基本数量','进度记录'],...requestSet().map(({r,o})=>[r.id,requestOrigin(r),r.created,no(o),o.customer,lookup(db.stores,r.store).name,r.kind,r.product,r.label,r.source==='customer'&&r.reason!=='other'?r.handled:'',r.active&&r.remaining?r.remaining:'',r.events.map(e=>formatRequestDate(e.created)+' '+e.label+' '+e.note).join('\n')])]}
function requestExport(){
  if(db.queue)return exportCases()
  csv(requestRowsCSV(),'售后与到货异常')
}
function requestPanel(id){
  const r=lookup(db.requests||[],id)
  if(!r)return warn('申请已变化，请刷新')
  const o=lookup(db.orders,r.orderId)
  const allow=!r.remaining
  const choices=[['working',r.state==='open'?'受理并回复':'补充进度'],...(r.state==='working'&&allow?[['done','回复并办结']]:[]),['rejected','说明原因并不予受理']]
  panel(requestOrigin(r)+' #'+id,`<div class="subhead first"><b>${r.kind} · ${r.label}</b>${cbutton('detail','打开原单处理',o.id,'link','ReceiptText')}</div>
    ${pairs([['原单',no(o)],['顾客',esc(o.customer)],['门店',storeName(r.store)],['商品',esc(r.product)]])}
    <h3>处理记录</h3>${r.events.map(e=>`<div class="detailLine"><b>${e.label}</b><small>${formatRequestDate(e.created)}</small><small style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(e.note)}</small></div>`).join('')}
    ${r.active?`<p class="footnote">${r.source==='store'?'办理期间暂停交付。解决后请回复并办结，通知门店重新清点。':allow?'回复后顾客可在订单查看。请核对实际处理数量再办结。':'尚需处理 '+r.remaining+esc(o.lines[r.line].unit)+'。请从原单办理，足量后可办结。'}</p>
      <div class="formGrid">${select('state','处理方式',choices.map(([key,v])=>option(key,v,'working')).join(''))}
      <label class="field" style="grid-column:1/-1">给${r.source==='store'?'门店':'顾客'}的回复<textarea name="note" maxlength="200" required rows="4" placeholder="写明安排或实际处理结果"></textarea></label></div>`:''}`,
    r.active?v=>commit({op:'requestUpdate',requestId:id,state:v.state,note:v.note},'进度已更新'):null,'保存并回复')
}
function requestLinks(o){
  return requestsFor(o).map(r=>`<div class="detailLine"><b>${requestOrigin(r)} · ${r.kind} · ${r.label}</b>${requestButton(r)}<small>${esc(r.product)} · ${esc(r.events[0].note)}</small></div>`).join('')
}
function orderService(o){
  const rows=(o.services||[]).slice().reverse().map(c=>({o,c}))
  const can=total(o).active&&returnState(o).rows.some(r=>r.eligible>0)
  if(!can&&!rows.length)return ''
  return `<div class="subhead multiActions"><b>售后处理</b>${can?'<div>'+cbutton('newCase','破损退款 / 补发 / 换货',o.id,'link','Undo2')+cbutton('multiCase','多商品换货',o.id,'link')+cbutton('mixCase','混合售后',o.id,'multiStart','Boxes')+'</div>':''}</div>${caseList(rows)}`
}
function caseFilter(){
  if(db.queue)return db.queue.cases.map(([oid,n])=>serviceRows([lookup(db.orders,oid)])[n])
  return serviceRows(db.orders).filter(({o,c})=>{
    const client=lookup(db.customers,o.customerId)
    return (!point||o.store==point)&&(!filter||filter===c.state||includesMethod(c,filter)||filter==='swap'&&isSwap(c)&&includesMethod(c,'exchange')||filter==='multi'&&c.targets&&c.kind!=='mixed'||filter==='due'&&c.state==='pending'&&c.due&&c.due<=dateStr())&&
      matchStock(o.customer,client.name,client.community,client.phone,no(o),caseTitle(o,c),caseNotes(o,c))
  })
}
function after(){
  const rows=serviceRows(db.orders),waiting=rows.filter(({c})=>c.state==='pending')
  const count=kind=>waiting.filter(({c})=>includesMethod(c,kind)).length
  const due=waiting.filter(({c})=>c.due&&c.due<=dateStr()).length
  const finished=rows.filter(({c})=>c.ship)
  return kpis([['待补发',db.queue?.resend??count('resend'),'Truck','mint','确认发出时扣库存'],['待换货',db.queue?.exchange??count('exchange'),'Boxes','blue','含跨商品与规格换货'],['到期待处理',db.queue?.due??due,'CircleAlert','orange','含今天及已逾期'],['已处理售后单',db.queue?.done??rows.filter(({c})=>c.state==='done').length,'Package','violet','发货售后净成本 '+money(db.queue?.cost??finished.reduce((s,{o,c})=>s+caseCosts(o,c).net,0),true)]])+
    `<section><div class="bar stockBar">${search('订单号、客户、小区、商品或原因')}${storeFilter()}
    ${filterChoices('filter','全部售后',[['pending','待处理'],['mixed','混合售后'],['due','到期待处理'],['resend','补发'],['exchange','全部换货'],['swap','换商品 / 规格'],['multi','多商品换货'],['damage','破损退款'],['return','退货退款'],['credit','退差价'],['full','整单退款'],['done','已完成'],['cancel','已取消']],filter)}
    ${btn('resetFilter','重置','','link')}</div>
    ${paginate(caseFilter(),xs=>table(['客户 / 原单','售后事项','登记 / 处理日期','状态','补退及净成本','操作'],xs.map(({o,c})=>{
      const cust=lookup(db.customers,o.customerId)
      return `<tr><td>${cbutton('profile',esc(cust.name),o.customerId,'link')}<small class="block">${esc(cust.community)||storeName(o.store)}</small>${cbutton('detail',no(o),o.id,'numberlink')}</td>
        <td class="wrapCell"><b>${serviceName(c)} · ${esc(caseTitle(o,c))}</b><small class="block">${esc(caseNotes(o,c,false))}</small></td>
        <td>登记 ${c.date}<small class="block ${c.state==='pending'&&c.due&&c.due<=dateStr()?'amber':''}">${c.state==='pending'?c.due?'约定 '+c.due:'下次随单':c.closed?(c.state==='cancel'?'取消 ':'发出 ')+c.closed:''}</small></td>
        <td>${serviceTag(c)}</td><td>${amountForCase(o,c)||'—'}</td><td>${caseAction(o,c)||cbutton('detail','查看原单',o.id)}</td></tr>`
    }),'stockTable serviceTable'))}</section><p class="footnote">待处理事项优先展示，覆盖全部日期。混合售后的补退和成本计入原单。微信原单退款须等待渠道确认，其他收付请先线下核实。</p>`
}
function caseCSV(){
  return [['登记日期','原单','客户','小区','门店','类型','商品及数量','状态','约定日期','处理日期','实际退款','实际补收','退货和换出合计抵扣','换入金额','应补退差额（正补负退）','发出成本','新增耗材','旧货及包装冲回','净成本变动','备注和批次','混合售后退货金额','混合售后换货差额（正补负退）','补发商品及数量'],...caseFilter().map(({o,c})=>{
    const m=lookup(db.customers,o.customerId),cost=caseCosts(o,c)
    return [c.date,no(o),m.name,m.community,lookup(db.stores,o.store).name,serviceName(c),caseTitle(o,c),caseLabel(c),c.due||'',c.closed||'',(c.amount||(isSwap(c)&&c.ship?Math.max(0,-c.delta):0))/100,isSwap(c)&&c.ship?Math.max(0,c.delta)/100:0,isSwap(c)?c.credit/100:'',isSwap(c)?(c.credit+c.delta)/100:'',isSwap(c)?c.delta/100:'',cost.goods/100,cost.packing/100,cost.recovered/100,cost.net/100,caseNotes(o,c),c.kind==='mixed'?mixAmounts(c).refund/100:'',c.kind==='mixed'?mixAmounts(c).exchangeDelta/100:'',c.kind==='mixed'?replacements(o,c.sources).map(t=>groupedTitle(t,t.qty)).join('、'):c.kind==='resend'?caseTitle(o,c):'']
  })]
}
function customerCases(orders){
  const cases=serviceRows(orders)
  return '<div class="subhead"><b>售后记录 · '+cases.length+'</b></div>'+(caseList(cases)||'<small>暂无售后记录</small>')
}
function serviceForm(id,caseId){
  const o=lookup(db.orders,id),t=total(o),todo=caseId&&pendingFor(o).find(x=>x.id===caseId)
  const rows=returnState(o).rows.filter(r=>todo?r.index===todo.index:r.eligible>0)
  if(!rows.length||caseId&&!todo)return warn('已没有可以处理的数量，请刷新后再试')
  const changes=new Map(),overrides=()=>[...changes].map(([material,qty])=>({material,qty}))
  let row=rows[0],l=row.line,kind=todo?.kind||'damage'
  const lineName=r=>r.line.name+' · '+(r.line.pack?packLabel(r.line.pack,r.line.unit):'散卖')+' · '+(r.line.batch||'明细 '+(r.index+1))+' · 可处理 '+r.eligible+r.line.unit
  panel(todo?'确认'+kinds[kind]:'售后处理',`<div class="rHead"><div><b>${esc(o.customer)} · ${no(o)}</b><small>${storeName(o.store)} · ${o.date}</small></div><div><small>原单净收</small><strong>${money(t.net,true)}</strong></div></div>
    ${todo?`<div class="caseReminder"><b>${esc(caseTitle(o,todo))}</b><span>${esc(todo.note||'未填写原因')} · ${todo.due||'下次随单'}</span></div>`:
      `<div class="tabs caseTabs">${['damage','resend','exchange','swap'].map(k=>btn('serviceKind',k==='swap'?'换商品 / 规格':k==='exchange'?'原样换货':kinds[k],'',k===kind?'chosen':'',`data-key="${k}"`)).join('')}${cbutton('multiCase','多商品换货',id,'')}${cbutton('mixCase','混合售后',id,'')}</div>
      ${select('lineIndex','原单商品',rows.map(r=>option(r.index,lineName(r),row.index)).join(''))}`}
    <div id="caseFields"></div><div id="swapFields"></div><div id="sendFields"></div>
    <div id="orderSupplies"></div>
    <div id="casePreview" aria-live="polite"></div>
    <div class="rNote">${input('caseNote',todo?'发出备注（选填）':'售后原因（选填）','','maxlength="200" placeholder="'+(todo?'如随今天的订单送到门店':'如到货时发现破损')+'"')}</div>`,review,'核对售后',cbutton('detail','返回订单',id,'link'))
  const form=$('form',drawer),f=form.elements,editor=$('#orderSupplies',drawer),output=$('#casePreview',form)
  const submit=$('button[type=submit]',form)
  const products=db.products.filter(p=>p.enabled)
  let swap=!!todo?.target
  const quantity=()=>f.sourceUnit?.value==='pack'?stockQty(l.pack.size,f.caseQty.valueAsNumber):f.caseQty.valueAsNumber
  const qty=()=>todo?todo.qty:quantity()
  const sending=()=>!!todo||kind!=='damage'&&f.when.value==='send'
  const targetProduct=()=>product(db,todo?.target?.kind||f.targetKind?.value)
  function sourceQuantity(){
    const allow=l.pack&&row.eligible>=l.pack.size
    return `<div class="field"><span>换出数量</span><div class="swapQuantity">
      <input type="number" name="caseQty" aria-label="换出数量" required>
      <select name="sourceUnit" aria-label="换出单位">${allow?option('pack',l.pack.label+' · '+l.pack.size+l.unit,'pack'):''}${option('base',l.unit,allow?'pack':'base')}</select>
      </div></div>`
  }
  function sourceLimits(){
    const packed=f.sourceUnit.value==='pack'
    const step=packed||countable(l.unit)?1:.001,max=packed?capacity(row.eligible,l.pack.size):row.eligible
    Object.assign(f.caseQty,{min:step,max,step,value:Math.min(1,max)})
  }
  function targetSpecs(){
    const p=targetProduct(),specs=p.packs
    const old=specs.findIndex(r=>sameSize(r,l.pack))
    const preferred=p.id===l.kind?specs.findIndex(r=>!sameSize(r,l.pack)):old>=0?old:l.pack&&specs.length?0:-1
    f.targetPack.innerHTML=option(0,'散卖 / '+p.unit+' · '+money(p.price,true),preferred+1)+specs.map((s,i)=>option(i+1,packLabel(s,p.unit)+' · '+money(s.price,true),preferred+1)).join('')
    targetLimits()
  }
  function targetLimits(){
    const p=targetProduct(),spec=p.packs[+f.targetPack.value-1]
    const step=spec||countable(p.unit)?1:.001
    Object.assign(f.targetCount,{min:step,step,max:spec?Math.min(99999,capacity(99999,spec.size)):99999,value:1})
    $('#targetUnit',form).textContent=spec?.label||p.unit
  }
  function targetSelection(){
    if(todo)return todo.target
    const p=targetProduct(),spec=p.packs[+f.targetPack.value-1],count=f.targetCount.valueAsNumber
    if(!f.targetCount.validity.valid)throw Error('请核对换入数量，整包装和计件商品按整数换入')
    return targetQuote(db,{kind:p.id,qty:spec?stockQty(spec.size,count):count,pack:spec?{label:spec.label,size:spec.size,count}:null})
  }
  function initTarget(){
    const holder=$('#swapFields',form)
    holder.innerHTML=''
    if(!swap)return
    if(!todo){
      sourceLimits()
      holder.innerHTML=`<div class="swapTarget"><div class="swapLine">${select('targetKind','换入商品',options(products,l.kind))}${select('targetPack','规格及单价','')}
        <label class="field"><span>数量（<span id="targetUnit"></span>）</span><input type="number" name="targetCount" required></label>
        </div></div>`
      targetSpecs()
    }
    holder.insertAdjacentHTML('beforeend','<div id="swapSettlement" aria-live="polite"></div>')
  }
  function settlement(target,q,ship){
    const {credit,options}=swapOptions(o,row.index,q,false,[],caseId)
    const value=lineValue(target.price,saleQty(target)),delta=value-credit
    $('#swapSettlement',form).innerHTML=`<div class="swapMoney ${delta<0?'payBack':''}">
      <span>旧货抵扣<b>${money(credit,true)}</b></span><span>新货金额<b>${money(value,true)}</b></span>
      <span>${ship?'':'预计'}${delta<0?'应退客户':delta>0?'客户应补':'无需补退'}<strong>${money(Math.abs(delta),true)}</strong></span></div>
      <small class="rGuide">换出 ${q} ${esc(l.unit)}，换入 ${target.qty} ${esc(target.unit)}。按旧货剩余实收抵扣，${todo?'新货沿用登记时售价。':'新货使用当前售价。'}</small>`
    if(!ship)return []
    const box=$('#swapBack',form)
    const key=JSON.stringify(options.map(x=>[x.m.key,x.max]))
    if(box.dataset.spec!==key){
      box.dataset.spec=key
      box.innerHTML=options.length?`<div class="swapBackTitle">旧包装回库 <small>只勾选实际收回且能复用的耗材</small></div>
        <div class="rMats">${options.map(({m,max})=>`<div class="rMat" data-key="${m.key}"><label><input type="checkbox" name="recoverSwap"><span>${esc(m.name)}</span></label>
        <label><input name="swapBackQty" type="number" min="1" max="${max}" step="1" value="${max}" required disabled aria-label="${esc(m.name)}旧包装回库数量"> ${esc(m.unit)}</label></div>`).join('')}</div>`:''
    }
    return $$('.rMat',box).filter(r=>$('[name=recoverSwap]',r).checked).map(r=>({key:r.dataset.key,qty:$('[name=swapBackQty]',r).valueAsNumber}))
  }
  function fields(keepQty=false){
    const step=countable(l.unit)?1:.001
    const value=(keepQty&&f.caseQty?.value)||Math.min(1,row.eligible)
    $('#caseFields',form).innerHTML=todo?'':`<div class="formgrid caseGrid">
      ${swap?sourceQuantity():input('caseQty','处理数量（'+esc(l.unit)+'）',value,`type="number" min="${step}" max="${row.eligible}" step="${step}" required`)}
      ${kind==='damage'?`<div class="caseHint">按原单实收折算到${esc(l.unit)}。<br>破损商品及原包装均不回库。</div>`:
        select('when','处理时间',option('register','稍后处理 / 下次随单',kind==='resend'?'register':'')+option('send','现在发出',kind==='exchange'?'send':''))}
      </div>`
    initTarget()
    outgoingFields()
  }
  const swapPackaging=()=>swap?'<div id="swapBack"></div>':''
  function outgoingFields(keepOld=false){
    const previous=keepOld?{due:f.due?.value,restock:f.restock?.checked,back:$('#swapBack',form)}:null
    editor.innerHTML=''
    changes.clear()
    let html=''
    if(kind!=='damage'){
      if(!sending()){
        html=`<div class="caseGrid">${input('due','约定日期（留空表示下次随单）','','type="date" min="'+dateStr()+'"')}</div>`
      }else{
        const p=swap?targetProduct():product(db,l.kind),lots=eligibleLots(db,{kind:p.id}),sups=db.suppliers.filter(s=>s.enabled)
        const sup=sups.find(s=>s.id===(swap?p.preferred:l.supplier))||sups[0]
        const required=swap?(todo?.target.qty||((p.packs[+f.targetPack.value-1]?.size||1)*f.targetCount.valueAsNumber)):qty()
        const first=lots.find(r=>r.qty>=required)||lots[0]
        html=`<div class="subhead"><b>${kinds[kind]}出库</b><small>${swap?esc(p.name)+' · 按换入规格领料':'同商品等量发出'}</small></div>`+
          (p.tracked||lots.some(x=>receiptMap(db).has(x.id)&&x.qty>=required)?select('lot','发出批次 · 按到期日排序',lots.map(r=>option(r.id,r.batch+' · '+lookup(db.suppliers,r.supplier).name+' · 余 '+r.qty+p.unit+' · '+money(r.cost,true)+'/'+p.unit,first.id)).join('')||option('','暂无可用批次，请先入库','')):
            `<div class="formgrid">${select('supplier','供应商',options(sups,sup?.id))}${amount('cost','实际进价（元 / '+esc(p.unit)+'）',sup?quote(p,sup)/100:'')}${input('batch','采购批次（选填）','','maxlength="40"','wide')}</div>`)+
          (kind==='exchange'?`<label class="check"><input name="restock" type="checkbox">${l.lot?'旧货可再售，退回原批次 '+esc(l.batch):'旧货已退回，冲回原进货成本'}</label><small class="rGuide">破损或不能再售时请勿勾选。${swap?'未回库的旧货和包装保留成本。':'原包装成本保留。'}</small>`:'')+
          swapPackaging()+`<label class="check" id="casePack" hidden><input name="packed" type="checkbox">按原包装规格发出并套用对应耗材</label>
           <small class="rGuide">${swap?'新包装按换入规格计算，可调整实际用量。':'默认按散卖配置建议耗材。随单共用包装时，请将重复的用量改为 0。'}</small>`
      }
    }
    $('#sendFields',form).innerHTML=html
    if(previous){
      if(f.due)f.due.value=previous.due||''
      if(f.restock)f.restock.checked=!!previous.restock
      if(previous.back)$('#swapBack',form)?.replaceWith(previous.back)
    }
    preview()
  }
  function preview(typing=false){
    submit.disabled=true
    $('.err',drawer).textContent=''
    if(swap)$('#swapSettlement',form).innerHTML=''
    try{
      const ship=sending(),q=qty()
      if(!todo&&(!f.caseQty.validity.valid||!Number.isFinite(q)))throw Error(f.sourceUnit?.value==='pack'?'换出数量须为 1 至 '+f.caseQty.max+' 的整数':'请输入不超过 '+row.eligible+ l.unit+' 的正数'+(countable(l.unit)?'，数量须为整数':'，最多三位小数'))
      const a=todo?{op:'service',id,caseId,action:'send'}:{op:'service',id,index:row.index,kind,qty:q,note:f.caseNote.value}
      if(kind!=='damage'&&!todo){
        a.action=f.when.value
        if(!ship)a.due=f.due.value
      }
      const target=swap?targetSelection():null
      const back=swap?settlement(target,q,ship):[]
      if(swap&&!todo)a.target=target
      if(ship){
        const plan=serviceSupplies(db,target||l,target?.qty||q,overrides(),swap?!!target.pack:f.packed.checked)
        $('#casePack',form).hidden=swap||!plan.asPack
        if(!plan.asPack)f.packed.checked=false
        showActual(plan,typing)
        if(swap&&$('.useToolbar b',editor))$('.useToolbar b',editor).textContent='新包装耗材'
        a.ship={back,lot:+f.lot?.value||0,restock:!!f.restock?.checked,packed:f.packed.checked,overrides:overrides(),note:todo?f.caseNote.value:''}
        if(!f.lot)Object.assign(a.ship,{supplier:+f.supplier.value,cost:fen(f.cost.value),batch:f.batch.value})
      }
      const {updated,record}=servicePlan(db,o,a),next=total(updated)
      const cost=caseCosts(o,record),m=x=>money(x,true)
      let title,value,desc,notice
      if(swap){
        const {credit,delta}=record
        a.credit=credit;a.delta=delta
        title=(ship?'':'预计')+(delta>0?'客户应补':delta<0?'应退客户':'无需补退')
        value=m(Math.abs(delta))
        desc='旧货抵扣 '+m(credit)+' · 新货金额 '+m(credit+delta)+'<br>'
        if(ship){
          desc+='换货后净收 '+m(next.net)+' · 商品及包装成本 '+m(next.cost)+'<br>新货 '+m(cost.goods)+' · 新包装 '+m(cost.packing)+' · 回库冲减 '+m(cost.recovered)+'<br>微信原单可原路退差价，额外补收请另行开单。'
          notice='已完成换货，'+settledText(record)
        }else{
          desc+='仅登记待办，保留新货单价。确认发出时按原单剩余实收结算差价。'
          notice='已登记待换货，未扣库存或登记补退'
        }
      }else if(kind==='damage'){
        a.amount=record.amount
        title='登记破损退款';value=m(record.amount)
        desc='退款后净收 '+m(next.net)+' · 保留商品及包装成本 '+m(next.cost)+'<br>微信原单将申请原路退款，其他订单登记线下退款。'
        notice='已登记退款 '+value+'，库存不变'
      }else if(ship){
        title=kinds[kind]+'净成本';value=m(cost.net)
        desc='商品 '+m(cost.goods)+' · 耗材 '+m(cost.packing)+(cost.recovered?' · 旧货冲回 '+m(cost.recovered):'')+'<br>发出后原单净收不变，商品及包装成本 '+m(next.cost)
        notice='已确认'+kinds[kind]+'，库存和成本已更新'
      }else{
        title='登记待'+kinds[kind];value=a.due||'下次随单'
        desc='本次只登记待办，确认发出时再扣商品、耗材库存并计入成本。'
        notice='已登记待'+kinds[kind]+'，可在售后管理中处理'
      }
      const profit=ship||kind==='damage'?'<br>原单结余（扣其他支出前） '+m(t.profit)+' → '+m(next.profit):''
      output.innerHTML=`<div class="calc"><div>${title}<strong>${value}</strong></div><small>${desc}${profit}</small></div>`
      submit.disabled=false
      return {a,title,value,desc,profit,notice,record}
    }catch(err){
      output.innerHTML=`<p class="caseError">${esc(err.message)}</p>`
    }
  }
  function review(){
    const result=preview()
    if(!result)return
    const {a,title,value,desc,profit,notice,record}=result
    const shipping=record.ship?`<br>发出 · ${esc(record.ship.batch||'按单采购')} ／ ${esc(record.ship.uses.map(u=>u.name+' × '+u.qty+u.unit).join('、')||'无新增耗材')}${kind==='exchange'?(record.ship.restock?l.lot?' ／ 旧货退回原批次':' ／ 旧货冲回进价':' ／ 旧货不回库'):''}`:''
    if(record.ship&&record.delta>0&&online(db,o.id))return warn('微信已收款，补款商品请另下订单，勿在原单补收')
    const label=online(db,o.id)&&(kind==='damage'||record.ship&&record.delta<0)?'申请原路退款':swap&&record.ship&&record.delta?(record.delta>0?'确认已补收并发出':'确认已退款并发出'):kind==='damage'?'确认已退款':record.ship?'确认已发出':'确认登记'
    confirmBox('核对'+kinds[kind],`${esc(o.customer+' · '+caseTitle(o,record))}${shipping}${record.ship?.back?.length?'<br>旧包装回库 · '+esc(packBackText(o,record)):''}<br>${title} <b>${value}</b><br>${desc}${profit}`,()=>commit(a,notice),label,kind==='damage',!online(db,o.id)&&(kind==='damage'||(record.ship&&record.delta))?fundPicker(db,esc,record.delta>0?'sale':'refund'):'')
  }
  form.onclick=e=>{
    const button=e.target.closest('[data-act]')
    if(!button)return
    const {act,id,key}=button.dataset
    if(act==='serviceKind'){
      if((swap?'swap':kind)===key)return
      if(key==='swap'&&!products.length)return warn('请先启用要换入的商品')
      const keep=!swap
      swap=key==='swap'
      kind=swap?'exchange':key
      for(const b of $$('.caseTabs button',form))b.classList.toggle('chosen',b===button)
      return fields(keep)
    }
    if(act==='skipUse')changes.set(+id,0)
    else if(act==='undoUse')changes.delete(+id)
    else if(act==='resetUses')changes.clear()
    else return
    preview()
  }
  form.oninput=e=>{
    const x=e.target
    if(x.name==='useQty'){
      if(!x.validity.valid){submit.disabled=true;output.innerHTML='<p class="caseError">请填写非负整数用量</p>';return}
      changes.set(+x.dataset.material,x.valueAsNumber)
      preview(true)
    }else if(['caseQty','cost','due','targetCount','swapBackQty'].includes(x.name))preview()
  }
  form.onchange=e=>{
    const x=e.target
    if(x.name==='lineIndex'){row=rows.find(r=>r.index===+x.value);l=row.line;return fields()}
    if(x.name==='sourceUnit'){sourceLimits();return preview()}
    if(x.name==='targetKind'){targetSpecs();return outgoingFields(true)}
    if(x.name==='targetPack'){targetLimits();return outgoingFields(true)}
    if(x.name==='recoverSwap'){$('[name=swapBackQty]',x.closest('.rMat')).disabled=!x.checked;return preview()}
    if(x.name==='when')return outgoingFields()
    if(x.name==='supplier')f.cost.value=quote(swap?targetProduct():product(db,l.kind),lookup(db.suppliers,+x.value))/100
    if(x.id==='addOrderUse'&&x.value){
      const material=+x.value
      changes.set(material,1);preview()
      const field=$('input[data-material="'+material+'"]',editor)
      field?.focus();field?.select()
    }else if(['lot','supplier','restock','packed'].includes(x.name))preview()
  }
  fields()
}
function multiForm(id,caseId,mixed=false){
  const o=lookup(db.orders,id),t=total(o),todo=caseId&&pendingFor(o).find(c=>c.id===caseId)
  mixed=!!todo?todo.kind==='mixed':mixed
  const state=returnState(o)
  const rows=todo?todo.sources.map(s=>state.rows[s.index]):state.rows.filter(r=>r.eligible>0)
  const type=mixed?'混合售后':'多商品换货'
  const products=db.products.filter(p=>p.enabled),vendors=db.suppliers.filter(x=>x.enabled)
  if(!rows.length||caseId&&!todo)return warn('当前没有可换商品，请刷新后重试')
  if(!products.length&&!todo&&!mixed)return warn('请先启用换入商品')
  const changes=new Map(),m=x=>money(x,true)
  const freebies=new WeakMap(),methods=['return','resend','exchange']
  function oldRow(r,i,split=''){
    const l=r.line,locked=todo?.sources[i],checked=!!locked||!i||!!split
    const full=l.pack&&r.eligible>=l.pack.size
    return `<div class="msOld" data-locked="${i}" data-index="${r.index}">
      <label class="msTitle"><input type="checkbox" name="msPick" ${checked?'checked':''} ${locked?'disabled':''}>
        <span><b>${esc(l.name)} · ${esc(l.pack?packLabel(l.pack,l.unit):'散卖')}</b>
        <small>${esc(l.batch)||supName(l.supplier)} · ${locked?'已约定 '+locked.qty+esc(l.unit):'可处理 '+r.eligible+esc(l.unit)}</small>${mixed&&!locked&&r.eligible>(countable(l.unit)?1:.001)?(split?btn('mixRemove','移除拆分','','link'):btn('mixSplit','拆分处理','','link')):''}</span></label>
      ${mixed?`<select name="msMethod" aria-label="${esc(l.name)}售后方式" ${locked?'disabled':''}>${methods.map(k=>option(k,kinds[k],locked?.method||split||'return')).join('')}</select>`:''}
      ${locked?`<b>${locked.qty} ${esc(l.unit)}</b>`:`<div class="msQty">
        <input type="number" aria-label="${esc(l.name)}处理数量" name="msOut" required>
        <select aria-label="${esc(l.name)}处理单位" name="msUnit">${full?option('pack',l.pack.label+' · '+l.pack.size+l.unit,'pack'):''}${option('base',l.unit,full?'pack':'base')}</select></div>`}
      <label class="msStock"><input type="checkbox" name="msRestore"> ${l.lot?'旧货回库':'冲回进价'}</label>
      <b class="msCredit">—</b></div>`
  }
  panel((todo?'确认':'')+type,`<div class="msTop"><div><b>${esc(o.customer)} · ${no(o)}</b>
    <small>${storeName(o.store)} · 当前净收 ${m(t.net)}</small></div>
    ${todo?`<b>${todo.due||'下次随单'}</b>`:select('msWhen','处理时间',option('send',mixed?'现在处理':'现在换货','send')+option('register','稍后处理 / 下次随单'))}</div>
    ${todo?.note?`<div class="caseReminder">${esc(todo.note)}</div>`:''}
    <div id="msDate" hidden>${input('msDate','约定日期（留空表示下次随单）','','type="date" min="'+dateStr()+'"')}</div>
    <div id="msTotal" aria-live="polite"></div>
    <div class="subhead msSub"><b>${mixed?'选择商品与售后方式':'换出商品'}</b>${todo?'':btn('msAll','全选商品','','link')}</div>
    <div id="msOriginal">${rows.map((r,i)=>oldRow(r,i)).join('')}</div>
    <small class="rGuide" id="msTip">${mixed?'补发免费，原商品不回库。退换货按剩余实收抵扣。':'按旧货剩余实收抵扣。'}只勾选实际收回、可以再售的旧货，未回库部分保留成本。</small>
    <div id="msExchange"><div class="subhead msSub"><b>换入商品</b>${todo?'<small>采用登记时的售价</small>':btn('msAdd','添加换入商品','Plus','link')}</div>
    <div id="msNew"></div></div><div id="msFree" hidden><div class="subhead msSub"><b>免费补发</b><small>不增加销售额，发出时计入成本</small></div><div id="msFreeList"></div></div><div id="msBack"></div><div id="orderSupplies"></div>
    <div id="msResult"></div>
    <div class="rNote">${input('msNote',todo?'发出备注（选填）':mixed?'售后原因（选填）':'换货原因（选填）','','maxlength="200" placeholder="记录客户反馈和处理约定"')}</div>`,
    review,mixed?'核对售后':'核对换货',cbutton('detail','返回订单',id,'link')+'<span id="msFoot"></span>',true)
  const form=$('form',drawer),f=form.elements,old=$$('.msOld',form),next=$('#msNew',form)
  const result=$('#msResult',form),totalBar=$('#msTotal',form),footer=$('#msFoot',form),backBox=$('#msBack',form)
  const editor=$('#orderSupplies',form),submit=$('button[type=submit]',form)
  const field=(row,key)=>$('[name="'+key+'"]',row)
  const send=()=>!!todo||f.msWhen.value==='send'
  form.classList.toggle('mixForm',mixed)
  const methodOf=node=>mixed?field(node,'msMethod').value:'exchange'
  const freeList=$('#msFreeList',form)
  function configureOld(node,reset=false){
    const picked=field(node,'msPick').checked
    const r=rows.find(x=>x.index===+node.dataset.index)
    const restore=field(node,'msRestore')
    const replace=methodOf(node)==='resend'
    if(mixed){
      field(node,'msMethod').disabled=!!todo||!picked
      node.dataset.method=methodOf(node)
      if(replace)restore.checked=false
    }
    restore.disabled=replace||!picked||!send()
    if(!picked)restore.checked=false
    if(todo)return
    const q=field(node,'msOut'),unit=field(node,'msUnit')
    q.disabled=unit.disabled=!picked
    if(reset){
      const pack=unit.value==='pack',step=pack||countable(r.line.unit)?1:.001
      const max=pack?capacity(r.eligible,r.line.pack.size):r.eligible
      Object.assign(q,{min:step,max,step,value:Math.min(1,max)})
    }
  }
  function selected(){
    const sources=[],restock=[]
    for(const node of old){
      $('.msCredit',node).textContent='—'
      if(!field(node,'msPick').checked)continue
      const index=+node.dataset.index,l=o.lines[index]
      const locked=todo?.sources[+node.dataset.locked],method=methodOf(node)
      let qty=locked?.qty
      if(!todo){
        const q=field(node,'msOut')
        if(!q.validity.valid)throw Error('请核对'+l.name+'处理数量，最多可选 '+q.max+' '+(field(node,'msUnit').value==='pack'?l.pack.label:l.unit))
        qty=field(node,'msUnit').value==='pack'?stockQty(l.pack.size,q.valueAsNumber):q.valueAsNumber
      }
      sources.push({index,qty,...(mixed?{method,...(method==='resend'?{packed:locked?locked.packed:field(node,'msUnit').value==='pack'}:{})}:{})})
      restock.push(field(node,'msRestore').checked)
    }
    return {sources,restock}
  }
  function addTarget(locked){
    if(next.children.length>=20)return warn('一次最多换入 20 行商品')
    const index=next.children.length
    const current=product(db,locked?.kind)||(!index&&lookup(products,rows[0].line.kind))||products[0]
    const node=document.createElement('div')
    node.className='msRow'
    node.innerHTML=`<div class="msMain">
      ${locked?`<b>${esc(groupedTitle(locked,locked.qty))}</b>`:
        `${select('msKind','换入商品',skuOpts(products,current.id))}${select('msPack','规格与单价','')}
        <label class="field"><span class="msCountTitle">数量</span><input type="number" name="msCount" aria-label="换入数量" required></label>`}
      <div class="msAmount"><small>小计</small><b>—</b></div>
      ${locked?'':mini('msRemove','移除换入商品','Trash2')}</div><div class="msSupply"></div>`
    next.append(node)
    if(!locked)specOptions(node,!index)
    supplyFields(node)
  }
  const fixed=node=>freebies.get(node)||todo?.targets[Array.from(next.children).indexOf(node)]
  const item=node=>product(db,fixed(node)?.kind||field(node,'msKind').value)
  const spec=node=>item(node).packs[+field(node,'msPack').value-1]
  function specOptions(node,initial=false){
    const p=item(node),src=rows[0].line
    let choice=0
    if(initial&&src.pack&&src.kind===p.id)choice=p.packs.findIndex(s=>!sameSize(s,src.pack))+1
    field(node,'msPack').innerHTML=option(0,'散卖 / '+p.unit+' · '+m(p.price),choice)+
      p.packs.map((s,i)=>option(i+1,packLabel(s,p.unit)+' · '+m(s.price),choice)).join('')
    countLimits(node)
  }
  function countLimits(node){
    const p=item(node),s=spec(node)
    const step=s||countable(p.unit)?1:.001
    $('.msCountTitle',node).textContent='数量（'+(s?.label||p.unit)+'）'
    Object.assign(field(node,'msCount'),{min:step,max:s?Math.min(99999,capacity(99999,s.size)):99999,step,value:1})
  }
  function supplyFields(node){
    const p=item(node),holder=$('.msSupply',node),fixedLine=fixed(node)
    const qty=fixedLine?.qty||(spec(node)?.size||1)*field(node,'msCount').valueAsNumber
    const needs=eligibleLots(db,{kind:p.id}).filter(l=>p.tracked||receiptMap(db).has(l.id))
    const first=needs.find(x=>x.qty>=qty)||needs[0]
    const vendor=lookup(vendors,p.preferred)||vendors[0]
    holder.innerHTML=p.tracked||needs.some(x=>x.qty>=qty)?select('msLot','发出批次',needs.map(x=>option(x.id,x.batch+' · '+lookup(vendors,x.supplier).name+' · 余 '+x.qty+p.unit+' · '+m(x.cost)+'/'+p.unit,first.id)).join('')||option('','暂无可用批次，请先入库','')):
      select('msSupplier','供应商',options(vendors,vendor?.id))+amount('msCost','进价（元 / '+esc(p.unit)+'）',vendor?quote(p,vendor)/100:'')+input('msBatch','采购批次','','maxlength="40" placeholder="选填"')
    for(const control of $$('select,input',holder))control.disabled=!send()
  }
  function readTarget(node){
    if(fixed(node))return fixed(node)
    const p=item(node),s=spec(node),q=field(node,'msCount')
    if(!q.validity.valid)throw Error('请核对'+p.name+'的换入数量，计件或整包装请填整数')
    const count=q.valueAsNumber
    return targetQuote(db,{kind:p.id,qty:s?stockQty(s.size,count):count,pack:s?{label:s.label,size:s.size,count}:null})
  }
  function pick(node){
    if(field(node,'msLot'))return {lot:+field(node,'msLot').value}
    return {supplier:+field(node,'msSupplier').value,cost:fen(field(node,'msCost').value),batch:field(node,'msBatch').value}
  }
  function oldPackaging(options){
    const signature=JSON.stringify(options.map(x=>[x.m.key,x.max]))
    if(backBox.dataset.signature!==signature){
      const saved=new Map($$('.rMat',backBox).map(row=>[row.dataset.key,{on:field(row,'msRecover').checked,qty:field(row,'msBackQty').valueAsNumber}]))
      backBox.dataset.signature=signature
      backBox.innerHTML=options.length?`<div class="subhead msSub"><b>旧包装回库</b><small>只勾选可复用的包装</small></div><div class="rMats">${options.map(({m,max})=>{
        const prior=saved.get(m.key),on=prior?.on
        const origin=m.shared?'共用':o.lines[m.links[0].index].name
        return `<div class="rMat" data-key="${m.key}"><label><input type="checkbox" name="msRecover" ${on?'checked':''}><span><b>${esc(m.name)}</b><small>${esc(origin)} · 可回 ${max}${esc(m.unit)}</small></span></label>
          <label><input name="msBackQty" type="number" required min="1" max="${max}" step="1" value="${Math.min(prior?.qty||max,max)}" ${on?'':'disabled'} aria-label="${esc(m.name)}回库数量"> ${esc(m.unit)}</label></div>`
      }).join('')}</div>`:''
    }
    return $$('.rMat',backBox).filter(r=>field(r,'msRecover').checked).map(r=>({key:r.dataset.key,qty:field(r,'msBackQty').valueAsNumber}))
  }
  function mode(){
    const shipping=send()
    form.classList.toggle('msPending',!shipping)
    $('#msDate',form).hidden=shipping
    f.msDate.disabled=shipping
    for(const el of $$('.msSupply input,.msSupply select',form))el.disabled=!shipping
    for(const row of old)configureOld(row)
    for(const el of $$('input',backBox))el.disabled=!shipping||el.name==='msBackQty'&&!field(el.closest('.rMat'),'msRecover').checked
    if(!shipping)editor.innerHTML=''
  }
  function prepareExchange(sources){
    const exchange=!mixed||sources.some(x=>x.method==='exchange')
    $('#msExchange',form).hidden=!exchange
    if(exchange&&!next.children.length){
      if(!products.length)throw Error('请先启用换入商品')
      addTarget()
    }
    for(const el of $$('select,input',next))el.disabled=!exchange||!!el.closest('.msSupply')&&!send()
    return exchange?Array.from(next.children):[]
  }
  function freeFields(lines){
    $('#msFree',form).hidden=!lines.length
    const oldNodes=Array.from(freeList.children)
    const nodes=lines.map(t=>{
      let node=oldNodes.find(el=>freebies.get(el).source===t.source)
      if(!node){
        node=document.createElement('div')
        node.className='msRow mixFree'
        node.innerHTML='<div class="msMain"><b></b><strong>¥0.00</strong></div><div class="msSupply"></div>'
        freebies.set(node,t)
        supplyFields(node)
      }
      freebies.set(node,t)
      $('.msMain b',node).textContent=groupedTitle(t,t.qty)+(t.pack?' · 整包补发':' · 散装补发')
      return node
    })
    if(nodes.length!==oldNodes.length||nodes.some((node,i)=>node!==oldNodes[i]))freeList.replaceChildren(...nodes)
    return nodes
  }
  function splitRow(node){
    const index=+node.dataset.index,r=state.rows[index]
    const taken=old.filter(x=>+x.dataset.index===index).map(methodOf)
    const method=methods.find(k=>!taken.includes(k))
    if(!method)return warn('该商品的三种处理方式均已添加')
    if(old.length>=20)return warn('一次最多 20 行，请先移除不用的拆分行')
    field(node,'msPick').checked=true
    configureOld(node)
    node.insertAdjacentHTML('afterend',oldRow(r,old.length,method))
    const extra=node.nextElementSibling
    old.splice(old.indexOf(node)+1,0,extra)
    field(extra,'msUnit').value='base'
    configureOld(extra,true)
    if(field(node,'msUnit').value==='pack'&&+field(node,'msOut').value>=capacity(r.eligible,r.line.pack.size)&&r.eligible>1){
      field(node,'msUnit').value='base'
      configureOld(node,true)
    }
  }
  function preview(typing=false){
    submit.disabled=true
    $('.err',drawer).textContent=''
    totalBar.innerHTML=footer.textContent=result.innerHTML=''
    if(!todo)$('[data-act=msAll]',form).textContent=old.every(node=>field(node,'msPick').checked)?'取消全选':'全选商品'
    for(const b of $$('[data-act=msRemove]',next))b.disabled=next.children.length===1
    try{
      const shipping=send(),{sources,restock}=selected()
      const nodes=prepareExchange(sources)
      if(!sources.length){freeFields([]);oldPackaging([]);editor.innerHTML=''}
      const {items,credit,options}=multiOptions(o,sources,restock,[],caseId,mixed)
      const selectedRows=old.filter(el=>field(el,'msPick').checked)
      items.forEach((x,i)=>$('.msCredit',selectedRows[i]).textContent=x.method==='resend'?'免费':m(x.credit))
      const free=mixed?replacements(o,items):[],extras=freeFields(free)
      const targets=nodes.map(node=>{
        $('.msAmount b',node).textContent='—'
        const target=readTarget(node)
        $('.msAmount b',node).textContent=m(lineValue(target.price,saleQty(target)))
        return target
      })
      const value=targets.reduce((n,x)=>n+lineValue(x.price,saleQty(x)),0),delta=value-credit
      const action=shipping?'send':'register'
      const label=(shipping?'':'预计')+(delta>0?'客户应补':delta<0?'应退客户':'无需补退')
      const diff=m(Math.abs(delta))
      const a={op:'service',id,action,credit,delta,...(todo?{caseId}:{kind:mixed?'mixed':'exchange',sources,targets,due:shipping?'':f.msDate.value,note:f.msNote.value})}
      totalBar.innerHTML=`<div class="swapMoney ${delta<0?'payBack':''}"><span>换出抵扣 · ${items.length} 行<b>${m(credit)}</b></span>
        <span>换入合计 · ${targets.length} 行<b>${m(value)}</b></span><span>${label}<strong>${diff}</strong></span></div>`
      if(mixed){
        const amount=mixAmounts({sources:items,credit,delta})
        const exchangeLabel=amount.exchangeDelta>0?'换货应补':amount.exchangeDelta<0?'换货应退':'换货差额'
        totalBar.innerHTML=`<div class="swapMoney mixMoney ${delta<0?'payBack':''}">
          <span>退货金额<b>${m(amount.refund)}</b></span>
          <span>${exchangeLabel}<b>${m(Math.abs(amount.exchangeDelta))}</b></span>
          <span>补发 · ${free.length} 行<b>¥0.00</b></span>
          <span>${label}<strong>${diff}</strong></span></div>
          ${targets.length?`<small class="rGuide">换出抵扣 ${m(amount.exchange)} · 换入金额 ${m(value)}</small>`:''}`
      }
      footer.textContent=label+' '+diff
      if(shipping){
        const back=oldPackaging(options)
        const shipped=[...targets,...free]
        const overrides=shipped.length?[...changes].map(([material,qty])=>({material,qty})):[]
        const plan=planSupplies(db,shipped,null,overrides)
        if(shipped.length)showActual(plan,typing)
        else editor.innerHTML=''
        if($('.useToolbar b',editor))$('.useToolbar b',editor).textContent=mixed?'补发与换货耗材':'本次换货耗材'
        a.ship={lines:[...nodes,...extras].map(pick),restock,back,overrides,note:todo?f.msNote.value:''}
      }
      const {record,updated}=servicePlan(db,o,a)
      const costs=caseCosts(updated,record),after=total(updated)
      const details=shipping?`发出商品 ${m(costs.goods)} · 新包装 ${m(costs.packing)} · 旧货及包装冲回 ${m(costs.recovered)}
        <br>处理后商品及包装成本 ${m(after.cost)} · 门店费用 ${m(after.fee)}<br>原单结余（扣其他支出前） ${m(t.profit)} → ${m(after.profit)}`:
        `预计处理 · ${a.due||'下次随单'}。保留换入单价，确认处理时重新核对抵扣、结算差价并扣减库存。`
      result.innerHTML=`<div class="calc"><div>${mixed?(shipping?'售后净收':'预计售后净收'):shipping?'换货后净收':'预计换后净收'}<strong>${m(t.net+delta)}</strong></div><small>${details}</small></div>`
      submit.disabled=false
      return {a,record,details,summary:label+' '+diff}
    }catch(e){
      const error='<p class="caseError">'+esc(e.message)+'</p>'
      if(!totalBar.innerHTML)totalBar.innerHTML=error
      else result.innerHTML=error
      footer.textContent='请检查明细'
    }
  }
  function review(){
    const prepared=preview()
    if(!prepared)return
    const {a,record:c,summary,details}=prepared
    if(mixed)return reviewMixed(o,c,a,summary,details)
    const from=c.sources.map(({index,qty,credit},i)=>{
      const l=o.lines[index]
      return esc(groupedTitle(l,qty))+' · '+m(credit)+(c.ship?(c.ship.restock[i]?l.lot?' · 回库':' · 冲回进价':' · 不回库'):'')
    })
    const to=c.targets.map((line,i)=>esc(groupedTitle(line,line.qty))+' · '+m(lineValue(line.price,saleQty(line)))+(c.ship?' · '+esc(c.ship.lines[i].batch||'按单采购'):''))
    const pack=c.ship?'<br>旧包装回库 · '+esc(packBackText(o,c)||'无')+'<br>新领耗材 · '+esc(multiUsage(o,c).filter(u=>u.qty).map(u=>u.name+' × '+u.qty+u.unit).join('、')||'无'):''
    if(c.ship&&c.delta>0&&online(db,o.id))return warn('微信已收款，补款商品请另下订单，勿在原单补收')
    const label=c.ship&&c.delta<0&&online(db,o.id)?'申请原路退款':!c.ship?'确认登记':c.delta>0?'确认已补收并发出':c.delta<0?'确认已退款并发出':'确认已换货'
    confirmBox('核对多商品换货',`<b>${esc(o.customer)} · ${summary}</b><br>换出抵扣 ${m(c.credit)}<br>${from.join('<br>')}<br>换入合计 ${m(c.credit+c.delta)}<br>${to.join('<br>')}${pack}<br><b>${c.ship?'换货后净收':'预计换后净收'} ${m(t.net+c.delta)}</b><br>${details}${c.ship?'<br>请核对交付信息，微信原单退款按原渠道处理。':''}`,()=>commit(a,c.ship?'换货完成，'+settledText(c):'已登记多商品换货，发出后结算'),label,false,c.ship&&c.delta&&!online(db,o.id)?fundPicker(db,esc,c.delta>0?'sale':'refund'):'')
  }
  form.onclick=e=>{
    const b=e.target.closest('[data-act]')
    if(!b)return
    const {act,id}=b.dataset
    if(act==='mixSplit')splitRow(b.closest('.msOld'))
    else if(act==='mixRemove'){
      const row=b.closest('.msOld')
      old.splice(old.indexOf(row),1);row.remove()
    }else if(act==='msAll'){
      const check=old.some(node=>!field(node,'msPick').checked)
      for(const node of old){field(node,'msPick').checked=check;configureOld(node)}
    }else if(act==='msAdd')addTarget()
    else if(act==='msRemove'&&next.children.length>1)b.closest('.msRow').remove()
    else if(act==='skipUse')changes.set(+id,0)
    else if(act==='undoUse')changes.delete(+id)
    else if(act==='resetUses')changes.clear()
    else return
    preview()
    if(act==='msAdd')next.lastElementChild.scrollIntoView({block:'nearest'})
  }
  form.onchange=e=>{
    const x=e.target,row=x.closest('.msRow')
    if(x.name==='msWhen')mode()
    else if(x.name==='msMethod'){
      const row=x.closest('.msOld'),unit=field(row,'msUnit')
      unit.value=x.value==='resend'?'base':unit.options[0].value
      configureOld(row,true)
    }
    else if(['msPick','msUnit'].includes(x.name))configureOld(x.closest('.msOld'),x.name==='msUnit')
    else if(x.name==='msKind'){specOptions(row);supplyFields(row)}
    else if(x.name==='msPack'){countLimits(row);supplyFields(row)}
    else if(x.name==='msSupplier')field(row,'msCost').value=quote(item(row),lookup(vendors,+x.value))/100
    else if(x.name==='msRecover')field(x.closest('.rMat'),'msBackQty').disabled=!x.checked
    else if(x.id==='addOrderUse'&&x.value){
      const material=+x.value
      changes.set(material,1);preview()
      const el=$('input[data-material="'+material+'"]',editor)
      el?.focus();el?.select()
      return
    }else if(!['msRestore','msLot'].includes(x.name))return
    preview()
  }
  form.oninput=e=>{
    const x=e.target
    if(x.name==='useQty'){
      if(!x.validity.valid){submit.disabled=true;result.innerHTML='<p class="caseError">请填写非负整数用量</p>';return}
      changes.set(+x.dataset.material,x.valueAsNumber);preview(true)
    }else if(['msOut','msCount','msCost','msBackQty','msDate'].includes(x.name))preview()
  }
  old.forEach(node=>configureOld(node,true))
  if(todo)todo.targets.forEach(addTarget)
  else if(!mixed)addTarget()
  mode()
  preview()
}
// 编辑中保留草稿，沿用原有版本校验，防止覆盖其他端的更新。
const canRefresh=()=>db&&!busy&&!document.hidden&&!drawer.open&&!ask.open&&!document.activeElement?.matches('input,select,textarea')
async function checkUpdates(){
  if(!canRefresh())return
  if(renderedDay!==dateStr()||page==='groups'&&db.campaigns?.some(g=>!g.result&&g.start<=new Date(Date.now()+28800000).toISOString().slice(0,16)&&g.start>renderedMinute))render()
  const seen=book,url=panelURL(book),token=version
  try{
    const meta=await (await fetch('/revision/'+seen)).json()
    if(seen!==book||!canRefresh()||meta.rev===rev)return
    const current=await (await fetch(url)).json()
    if(token===version&&url===panelURL(book)&&canRefresh()&&current.rev>rev){accept(current,seen);render()}
  }catch{}
}
window.addEventListener('focus',checkUpdates)
setInterval(checkUpdates,5000)
setInterval(()=>{if(db&&!document.hidden&&page!=='desk')deskBadge(book)},7000)
const hashEntry=location.hash.slice(1)
const entry=site.lab&&(['monitor','recovery','failover','cluster'].includes(hashEntry)||!site.mesh&&hashEntry==='mesh'||!site.hosts&&hashEntry==='vm'||!site.regions&&hashEntry==='regions')?'home':hashEntry
start(book,Object.hasOwn(pages,entry)?entry:'home')
