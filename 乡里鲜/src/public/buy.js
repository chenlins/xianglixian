import {whField} from './networkdesk.js'
import {warehouseName} from './network.js'
import {fundPicker} from './cashdesk.js'
import {termLabel,dueDate,batchPlan,settlementNo,reminders,purchaseStats,poNo,methods,supplierTotals,supplierStatement,cashOf,creditOf,payName} from './purchases.js'
import {dateStr} from './domain.js'
import {countable} from './packs.js'
import {lineValue,quote,plus} from './stock.js'
let stop,state
export const buyQuery=book=>state?.book===book?{poQ:state.q,vendor:state.supplier,poStatus:state.status,poPage:state.pn||1,poBills:state.bn||1,poDetail:state.detail||0,poSales:state.sales||0}:{}
const find=(xs,id)=>xs.find(x=>x.id===id)
const sum=(rows,get)=>rows.reduce((n,x)=>n+get(x),0)
const units=(rows,key)=>rows.reduce((n,x)=>plus(n,x[key]||0),0)
function financePurchases(db,from,to,money){
  const pos=purchaseStats(db)
  if(!pos.length&&!db.procurement?.n)return ''
  const alerts=reminders(pos)
  const within=r=>r.date>=from&&r.date<=to
  const cost=db.procurement?.cost??sum(pos,o=>sum(o.ledger.filter(within),x=>x.amount))
  const paid=db.procurement?.cash??sum(pos,o=>sum(o.payments.filter(within),cashOf))
  return `<section class="buyFinance"><div class="secHead"><h2>采购与结算</h2><button class="link" data-act="go" data-page="purchase">查看采购单</button></div>
    <p>期间净入库 <b>${money(cost,true)}</b>　期间净付款 <b>${money(paid,true)}</b>　当前待付 <b>${money(sum(pos,o=>Math.max(0,o.due)),true)}</b>　当前应退 <b>${money(sum(pos,o=>Math.max(0,-o.due)),true)}</b></p>
    <p>当前待抵预付 <b>${money(sum(pos,o=>o.reserved),true)}</b>　可用留款 <b>${money(sum(pos,o=>o.balance),true)}</b></p>
    <p>已逾期 <b>${money(alerts.late,true)}</b>　今日到期 <b>${money(alerts.now,true)}</b>　未来 3 天 <b>${money(alerts.soon,true)}</b></p>
    <p>按验收、退供和结算日期统计。预付与尾款按实际付款记录，转余额和抵扣不计现金。订单按出库批次结转实际成本，供应商结算不重复扣减利润。</p></section>`
}
export function groupPurchases(book,id){
  state={book,mode:'orders',range:7,status:'',supplier:0,q:'团购 #'+id+' ·'}
}
export function openAccounts(book){
  state={book,mode:'accounts',range:7,status:'',supplier:0,q:''}
}
function closeBuy(){stop?.();stop=null}
function mountBuy({refreshWindow,saveStream,db,rev,book,esc,money,fen,no,table,kpis,commit,panel,msg,warn,csv,icon,go,printList}){

  if(state?.book!==book)state={book,mode:'plan',range:7,status:'',supplier:0,q:''}
  const s=state,pos=purchaseStats(db),day=dateStr(),vendors=db.suppliers.filter(x=>x.enabled),products=db.products.filter(x=>x.enabled)
  const alerts=reminders(pos,day)
  const host=document.getElementById('view'),top=document.getElementById('buyActions'),drawer=document.getElementById('drawer')
  const vendor=id=>find(db.suppliers,id)?.name||'—'
  const money2=n=>money(n,true)
  const option=(k,v,x)=>`<option value="${esc(k)}" ${String(k)===String(x)?'selected':''}>${esc(v)}</option>`
  const b=(key,title,cls='',ic='')=>`<button type="button" data-buy="${key}" class="${cls}">${ic?icon(ic,16):''}${title}</button>`
  const link=(key,title)=>b(key,title,'link')
  const tabs=(key,arr)=>`<div class="buyTabs">${arr.map(([k,v])=>b(key+':'+k,v,String(k)===String(s[key])?'on':'')).join('')}</div>`
  const heading=(h,t)=>`<div class="buyTitle"><h2>${h}</h2>${t}</div>`
  const empty=t=>`<div class="buyEmpty">${icon('Package',28)}${t}</div>`
  const field=(key,label,value='',attrs='',wide=false)=>`<label class="field ${wide?'wide':''}">${label}<input name="${key}" value="${esc(value)}" ${attrs}></label>`
  const select=(key,label,html)=>`<label class="field">${label}<select name="${key}" required>${html}</select></label>`
  const dates=(key,label,min,max='2099-12-31',v=day)=>field(key,label,v,`type="date" required min="${min}" max="${max}"`)
  const number=(key,label,value,unit,min=0,max=99999)=>field(key,label,value,`type="number" min="${min}" max="${max}" step="${countable(unit)?1:.001}" required`)
  const costInput=(v,title='进价 / 元')=>field('cost',title,v/100,'type="number" step=".01" min=".01" max="10000" required')
  const note=label=>field('note',label||'备注','','maxlength="160" placeholder="选填，最多 160 字"',true)
  const lineLabel=l=>l.name+' × '+l.qty+l.unit
  const check=(key,label,checked=false)=>`<label class="buyCheck"><input type="checkbox" name="${key}" ${checked?'checked':''}>${label}</label>`
  const due=o=>o.due?`<b class="${o.due>0?'amber':'neg'}">${o.due<0?'应退 ':''}${money2(Math.abs(o.due))}</b>`:o.reserved?'待抵 '+money2(o.reserved):o.balance?'已留款':o.actual||o.cash?'<span class="greenText">已结清</span>':'—'
  const btnPay=o=>[
    o.due?link('pay:'+o.id,o.due>0?'付尾款':'收回退款'):'',
    o.due<0?link('hold:'+o.id,'转余额'):'',
    o.prepayLimit&&find(vendors,o.supplier)?link('advance:'+o.id,'登记预付'):'',
    o.capacity&&o.availableCredit?link('use:'+o.id,'用余额'):''
  ].filter(Boolean).join('')
  const value=(n,style='')=>`<span class="${style}">${money2(n)}</span>`
  const creditActions=o=>btnPay(o)+(o.balance?link('withdraw:'+o.id,'退回余额'):'')
  const receiptLinks=x=>x.links?.map(l=>poLabel(l.order)+' '+money2(l.amount)).join('、')||''
  const paymentType=x=>`<b>${payName(x)}</b>${x.kind==='claim'?'<small class="block">'+money2(x.amount)+' · 非现金</small>':''}${x.kind==='use'||x.kind==='hold'?'<small class="block">无资金变动</small>':''}`
  const dueTotal=()=>sum(pos,o=>Math.max(o.due,0))
  const creditTotal=()=>sum(pos,o=>o.balance)
  const preTotal=()=>sum(pos,o=>o.reserved)
  const refundTotal=()=>sum(pos,o=>Math.max(-o.due,0))
  const status=o=>`<span class="badge ${o.active?'paid':o.status==='已取消'?'cancel':'done'}">${o.status}</span>${o.active&&o.eta<day?'<small class="block neg">已逾期</small>':''}`
  let plan,error='',closed=false,waiting=false
  const active=pos.filter(o=>o.active),late=active.filter(o=>o.eta<day)
  const view=db.purchasePage
  const pageBar=(x,k)=>x?`<div class="buyTitle"><span>共 ${x.count} 笔 · 第 ${x.page} / ${x.pages} 页</span><div>${x.page>1?b(k+':'+(x.page-1),'上一页'):''} ${x.page<x.pages?b(k+':'+(x.page+1),'下一页'):''}</div></div>`:''
  const poLabel=id=>view?.refs[id]||poNo(find(pos,id))
  const metrics=()=>kpis([['待到货采购单',active.length+' 单','Truck','blue',late.length?'逾期 '+late.length+' 单':'待到金额 '+money(sum(pos,o=>o.transit))],
    ['实际采购成本',money2(view?sum(view.totals,o=>o.actual):sum(pos,o=>o.actual)),'PackageCheck','mint','累计验收入库减退供'],
    ['已付供应商',money2(view?sum(view.totals,o=>o.cash):sum(pos,o=>o.cash)),'Wallet','violet','待抵预付 '+money2(preTotal())],
    ['待付供应商',money2(dueTotal()),'HandCoins','orange','应退 '+money2(refundTotal())+' · 余额 '+money2(creditTotal())]])

  const notAssigned=db.orders.filter(o=>o.status==='paid'&&o.date>=day&&(!o.campaign||db.campaigns?.some(g=>g.id===o.campaign&&g.result==='won'))&&o.lines.some(l=>!l.lot&&!l.batch&&(o.campaign||!find(db.products,l.kind)?.tracked)))
  const pendingHint=()=>notAssigned.length&&pos.some(o=>o.receipts.length)?`<div class="buyNote">有 ${notAssigned.length} 笔待分货订单含未匹配批次的商品。采购建议按商品合计抵扣，分货前请核对批次和供应商。　${link('allocate','匹配待分货订单')}</div>`:''
  function suggestions(){
    if(!plan)return []
    return plan.items.filter(p=>p.enabled).map(p=>{
      const ds=p.days.slice(0,s.range),firm=plus(p.todayFirm,units(ds,'firm')),optional=units(ds,'optional')
      const first=p.todayFirm?day:ds.find(d=>d.firm+d.optional>0)?.day
      return {...p,firm,optional,first,paid:units(ds,'paid'),predicted:units(ds,'predicted'),used:plus(p.todayTransit,units(ds,'transitUsed'))}
    }).sort((a,b)=>Number(b.firm>0)-Number(a.firm>0)||(a.first||'9999').localeCompare(b.first||'9999'))
  }
  function planning(){
    if(error)return empty(esc(error)+b('retry','刷新'))
    if(!plan)return empty('正在读取预测与库存…')
    const rows=suggestions()
    const pick=rows.filter(x=>x.firm>0||x.optional>0)
    return heading('AI 采购建议',tabs('range',[[1,'明天'],[7,'7 天'],[30,'30 天']]))+
      `<div class="buyHint">${plan.dates[0].day} 至 ${plan.dates[s.range-1].day} · 含今日待分货缺口　${link('forecast','查看预测依据')}</div>`+
      (rows.length?table(['商品 / 单位','预计销量','已付预订','可用库存','在途 / 抵扣','需落实','可选增备','最早缺口','操作'],rows.map(p=>`<tr>
        <td><b>${esc(p.name)}</b> <small>· ${esc(p.unit)}</small>${p.todayFirm?`<small class="block amber">其中今日 ${p.todayFirm}</small>`:''}</td>
        <td>${p.stats.ready?p.predicted:'<small>样本不足</small>'}</td><td>${p.paid}</td><td>${p.available}</td>
        <td>${p.transit} / ${p.used}${p.late?`<small class="block neg">逾期 ${p.late}</small>`:''}</td>
        <td class="${p.firm?'amber':''}"><b>${p.firm}</b></td><td>${p.stats.ready?p.optional:'—'}</td><td>${p.first||'—'}</td>
        <td>${link('add:'+p.id,'采购')}</td></tr>`)):empty('请先启用商品'))+
      `<div class="buyNote">先落实已付未配货和到期售后，再考虑预测增量。在途按预计到货日抵扣，逾期仍计在途，请先催货或关闭余量。待付订单单独核实。</div>
       <div class="buyBottom"><div><b>${pick.length} 款有采购建议</b><small class="block">默认只勾选有确定缺口的商品，生成前可逐项调整。</small></div>
       ${b('suggest','按建议生成采购单','primary','PackageCheck')}</div>`
  }
  function filtered(){
    if(view)return view.list.ids.map(id=>find(pos,id))
    return pos.filter(o=>(!s.supplier||s.supplier===o.supplier)&&(!s.status||(s.status==='open'?o.active:s.status==='due'?o.due!==0:s.status==='late'?o.active&&o.eta<day:o.status===s.status))&&
      [poNo(o),vendor(o.supplier),o.note,...o.lines.map(lineLabel),...o.receipts.flatMap(r=>r.items.map(l=>find(db.lots,l.lot)?.batch||''))].join(' ').toLowerCase().includes(s.q.trim().toLowerCase()))
  }
  function orderTable(){
    const rows=filtered()
    return rows.length?table(['采购单 / 下单日','供应商 / 商品','预计到货','进度','订货金额','实际成本','结算状态','操作'],rows.map(o=>`<tr>
      <td>${link('detail:'+o.id,poNo(o))}<small class="block">${o.created} ${db.network?esc(warehouseName(db,o.wh)):''}</small>${o.note.startsWith('团购 #')?'<small class="block">'+esc(o.note)+'</small>':''}</td>
      <td><b>${esc(vendor(o.supplier))}</b><small class="block" title="${esc(o.lines.map(lineLabel).join('、'))}">${esc(lineLabel(o.lines[0]))}${o.lines.length>1?' 等 '+o.lines.length+' 款':''}</small></td>
      <td>${o.eta}</td><td>${status(o)}</td><td>${money2(o.ordered)}</td><td>${money2(o.actual)}</td><td>${due(o)}${deadline(o)}</td>
      <td>${link('detail:'+o.id,'详情')}${o.active?link('receive:'+o.id,'验收'):''}${btnPay(o)}</td></tr>`)):empty(pos.length?'没有匹配的采购单':'还没有采购单，可从采购建议生成或手动新建')
  }
  function orders(){
    return `<div class="buyTitle"><div class="actions"><input type="search" id="buyQuery" placeholder="单号、商品、批次或供应商" aria-label="搜索采购单" value="${esc(s.q)}">
      <select aria-label="供应商筛选" id="buySupplier">${option(0,'全部供应商',s.supplier)+db.suppliers.map(x=>option(x.id,x.name,s.supplier)).join('')}</select>
      <select aria-label="采购单状态" id="buyStatus">${[['','全部状态'],['open','未到齐'],['due','待结算'],['late','已逾期'],...['待到货','部分到货','已到齐','已取消','已结单'].map(x=>[x,x])].map(([k,v])=>option(k,v,s.status)).join('')}</select>${link('reset','重置')}</div>
      ${b('allocate','匹配待分货订单','','Boxes')}</div><div id="buyList">${orderTable()}${pageBar(view?.list,'pn')}</div>`
  }
  function suppliers(){
    return (view?.totals||supplierTotals(pos)).map(x=>({...x,name:vendor(x.id)}))
  }
  const maturity=o=>o.schedule.map(x=>`<small class="block ${x.date<day?'neg':x.date===day?'amber':''}">${x.date} · ${money2(x.amount)}</small>`).join('')
  function deadline(o){
    const next=o.schedule[0]
    if(!next)return ''
    const title=next.date<day?'已逾期':next.date===day?'今日到期':next.date.slice(5)+' 到期'
    return `<small class="block ${next.date<day?'neg':next.date===day?'amber':''}">${title}${o.schedule.length>1?' · '+o.schedule.length+' 批':''}</small>`
  }
  const settlementLink=id=>id?link('record:'+id,settlementNo(find(db.settlements,id))):''
  function paymentNotice(){
    if(!alerts.count||s.mode==='accounts')return ''
    return `<div class="payNotice"><div><b>付款提醒</b>${alerts.late?`<span class="neg">已逾期 ${money2(alerts.late)}</span>`:''}
    ${alerts.now?`<span>今日到期 ${money2(alerts.now)}</span>`:''}${alerts.soon?`<span>未来 3 天 ${money2(alerts.soon)}</span>`:''}</div>${link('mode:accounts','查看待付 →')}</div>`
  }
  function maturitySummary(){
    return `<div class="maturityBar">${[['已逾期',alerts.late,'neg'],['今日到期',alerts.now,'amber'],['未来 3 天',alerts.soon,''],['更晚到期',alerts.later,'']].map(([label,x,cls])=>`<div><small>${label}</small><b class="${x?cls:''}">${money2(x)}</b></div>`).join('')}</div>`
  }
  function history(){
    const list=view?db.settlements.filter(t=>view.bills.ids.includes(t.id)):db.settlements||[]
    if(!list.length)return ''
    return pageBar(view?.bills,'bn')+heading('批量结算记录',`<small>共 ${list.length} 笔 · 点击结算单号查看分摊</small>`)+
      table(['结算单号 / 日期','供应商','采购单','结算总额','余额抵扣','实际付款','支付方式','凭证号','操作'],
        list.map(r=>`<tr><td>${settlementLink(r.id)}<small class="block">${r.date}</small></td><td>${esc(vendor(r.supplier))}</td><td>${r.lines.length}</td><td>${money2(r.credit+r.cash)}</td><td>${money2(r.credit)}</td><td>${value(r.cash,'greenText')}</td><td>${esc(r.method)}</td><td>${esc(r.ref)||'—'}</td><td>${link('recordCSV:'+r.id,'导出')}</td></tr>`))
  }
  function record(id,download=false){
    const t=find(db.settlements,id)
    const rows=t.lines.map(l=>({...l,po:find(pos,l.id)}))
    if(download)return csv([['结算单号','日期','供应商','方式','凭证号','采购单号','结算金额','余额抵扣','实付分摊','备注'],
      ...rows.map(l=>[settlementNo(t),t.date,vendor(t.supplier),t.method,t.ref,poLabel(l.id),(l.cash+l.credit)/100,l.credit/100,l.cash/100,t.note]),
      ['合计','','','','','',(t.cash+t.credit)/100,t.credit/100,t.cash/100]],'批量结算-'+settlementNo(t))
    panel('批量结算详情',`<div class="buyForm"><div class="buyCallout"><b>${esc(vendor(t.supplier))}</b>　${settlementNo(t)} · ${t.date}</div>
      <div class="fundSummary"><span>结算总额<b>${money2(t.cash+t.credit)}</b></span><span>余额抵扣<b>${money2(t.credit)}</b></span><span>实际付款<b>${money2(t.cash)}</b></span></div>
      <p>${esc(t.method)}　${esc(t.ref)}　${esc(t.note)}</p>
      ${table(['采购单','本次结算','余额抵扣','实付分摊','当前待付 / 应退'],rows.map(r=>`<tr><td>${link('detail:'+r.id,poLabel(r.id))}</td><td>${money2(r.cash+r.credit)}</td><td>${money2(r.credit)}</td><td>${money2(r.cash)}</td><td>${r.po?due(r.po):'查看原单'}</td></tr>`))}
      <div class="actions">${b('recordCSV:'+id,'导出结算单','','Download')}</div></div>`,null,'','',true)
  }
  function batch(supplier){
    const list=pos.filter(o=>o.supplier===supplier&&o.due>0).sort((a,b)=>a.schedule[0].date.localeCompare(b.schedule[0].date)||a.id-b.id)
    if(!list.length)return msg('该供应商暂无已验收待付货款')
    const r=reminders(list,day),available=sum(pos.filter(o=>o.supplier===supplier),o=>o.balance)
    const matured=o=>sum(o.schedule.filter(x=>x.date<=day),x=>x.amount)
    const initial=r.late+r.now
    const dueAll=sum(list,o=>o.due)
    panel('批量结算',`<div class="buyForm batchPay">
      <div class="buyBetween"><h2>${esc(vendor(supplier))}</h2><small>结算日 ${day} · 待付 ${money2(dueAll)}</small></div>
      <div class="buyBetween"><b>选择采购单</b><div class="actions">${link('pickDue','只结到期')}${link('pickAll','全部待付')}${link('pickNone','清空')}</div></div>
      ${initial?'':'<small class="batchWarn">暂无到期货款。若已提前付款，请勾选对应采购单或选择“全部待付”。</small>'}
      <div class="batchRows">
      ${list.map(o=>`<div class="batchLine" data-id="${o.id}">
        <label class="batchChoice"><input type="checkbox" name="pick" aria-label="选择 ${poNo(o)}"><span><b>${poNo(o)}</b><small class="block">${termLabel(o.term)} · 待付 ${money2(o.due)}</small>${maturity(o)}</span></label>
        ${field('cap','本次上限 / 元',o.due/100,`type="number" step=".01" min=".01" max="${o.due/100}" required`)}
        <div class="allocation"></div></div>`).join('')}</div>
      <small>待付已扣除本单预付。按验收批次的到期先后分摊，逾期优先，可降低单张上限或修改总额。</small>
      <div class="batchControl">${field('total','本次结算总额（含余额） / 元','','type="number" min=".01" step=".01" required')}
      ${check('auto','自动抵扣可用余额 '+money2(available),true)}</div>
      <div id="batchPreview" aria-live="polite"></div>
      <div class="formgrid batchCash">${fundPicker(db,esc)}${select('method','实际付款方式',methods.map(x=>option(x,x,'微信')).join(''))}${field('ref','付款凭证号','','maxlength="60" placeholder="选填，整笔只填一次"')}</div>
      ${note('结算备注')}
      <small>仅登记今天已完成的付款或已确认的抵扣。不会发起转账。</small>
      </div>`,v=>{
        const result=preview()
        if(!result)return warn('请核对勾选的单据和结算金额')
        const {items,credit,cash,amount,auto,lines}=result
        save({action:'batch',supplier,date:day,items,credit,cash,amount,auto,method:v.method,ref:v.ref,note:v.note},
          '已结算 '+lines.length+' 单，余额抵扣 '+money2(credit)+'，实付 '+money2(cash))
      },'确认登记','',true)
    const box=drawer.querySelector('.batchPay'),total=get(box,'total'),cashFields=box.querySelector('.batchCash'),auto=get(box,'auto')
    const submit=drawer.querySelector('[type=submit]'),label=box.querySelector('#batchPreview')
    const rows=[...box.querySelectorAll('.batchLine')].map((node,i)=>({o:list[i],pick:get(node,'pick'),cap:get(node,'cap'),output:node.querySelector('.allocation')}))
    auto.disabled=!available
    function preview(reset=false){
      const items=[]
      for(const {o,pick,cap,output} of rows){
        cap.disabled=!pick.checked
        if(pick.checked)items.push({id:o.id,limit:fen(cap.value)})
        output.textContent='—'
      }
      const limit=sum(items,i=>i.limit)
      total.max=limit/100
      if(reset)total.value=limit?(limit/100).toFixed(2):''
      const amount=fen(total.value)
      submit.disabled=true
      try{
        const plan=batchPlan(pos,supplier,items,amount,auto.checked)
        const byId=new Map(plan.lines.map(r=>[r.id,r]))
        const early=sum(list,o=>{
          const line=byId.get(o.id)
          return line?Math.max(0,line.cash+line.credit-matured(o)):0
        })
        for(const {o,output} of rows){
          const row=byId.get(o.id)
          if(row)output.innerHTML=`<b>实付 ${money2(row.cash)}</b><small class="block">抵余额 ${money2(row.credit)}</small>`
        }
        cashFields.hidden=!plan.cash
        for(const f of cashFields.querySelectorAll('input,select'))f.disabled=!plan.cash
        label.innerHTML=`<div class="fundSummary"><span>本次结算 ${plan.lines.length} 单<b>${money2(amount)}</b></span><span>抵扣余额<b>${money2(plan.credit)}</b></span><span>实际付款<b>${money2(plan.cash)}</b></span><span>结后待付<b>${money2(dueAll-amount)}</b></span></div>${early?`<small class="batchWarn">含提前结算 ${money2(early)}，请确认已与供应商核对。</small>`:''} `
        submit.textContent=plan.cash?'登记实付 '+money2(plan.cash):'确认余额抵扣'
        submit.disabled=false
        return {...plan,items,auto:auto.checked}
      }catch(e){
        label.innerHTML=items.length?`<span class="neg">${esc(e.message)}</span>`:'<small>请选择需要结算的货款</small>'
        submit.textContent='确认登记'
      }
    }
    function pick(mode){
      for(const {o,pick,cap} of rows){
        const limit=mode==='pickDue'?matured(o):o.due
        pick.checked=mode!=='pickNone'&&limit>0
        cap.value=(limit||o.due)/100
      }
      preview(true)
    }
    box.onclick=e=>{
      const key=e.target.closest('[data-buy]')?.dataset.buy
      if(['pickDue','pickAll','pickNone'].includes(key))pick(key)
    }
    box.oninput=e=>{
      if(['pick','cap','total','auto'].includes(e.target.name))preview(['pick','cap'].includes(e.target.name))
    }
    pick('pickDue')
  }
  function accounts(){
    const rows=suppliers().map(r=>({...r,term:termLabel(find(db.suppliers,r.id).term),alert:reminders(pos.filter(o=>o.supplier===r.id),day)}))
      .sort((a,b)=>(a.alert.next||'9999').localeCompare(b.alert.next||'9999')||b.due-a.due)
    if(!rows.length)return empty('在供应商管理设置账期，采购验收后可在这里批量结算')
    const unpaid=pos.filter(o=>o.due).sort((a,b)=>(a.schedule[0]?.date||'9999').localeCompare(b.schedule[0]?.date||'9999'))
    const records=pos.flatMap(o=>o.payments.map(p=>({...p,po:o}))).sort((a,b)=>b.id-a.id)
    return heading('供应商对账',`<div class="actions"><small>按批次到期，只计未结货款</small>${link('terms','设置账期')}</div>`)+maturitySummary()+
      table(['供应商 / 当前账期','实际采购','净付款','待抵预付','可用余额','待付 / 最早到期','应退','操作'],rows.map(r=>`<tr>
        <td><b>${esc(r.name)}</b><small class="block">${r.term} · ${r.count} 单</small></td>
        <td>${money2(r.actual)}</td><td>${money2(r.cash)}${r.claims?'<small class="block">另抵货损 '+money2(r.claims)+'</small>':''}</td><td>${money2(r.reserved)}</td><td>${value(r.balance,'greenText')}</td>
        <td><b>${money2(r.due)}</b>${r.alert.next?`<small class="block ${r.alert.late?'neg':r.alert.now?'amber':''}">${r.alert.late?'逾期 ':r.alert.now?'今日 ':''}${r.alert.next}</small>`:''}${r.alert.late+r.alert.now?`<small class="block">到期合计 ${money2(r.alert.late+r.alert.now)}</small>`:''}</td>
        <td>${money2(r.refund)}</td>
        <td>${r.due?b('batch:'+r.id,'批量结算','primary batchBtn'):''}${link('vendor:'+r.id,'查单')}${link('statement:'+r.id,'对账单')}</td></tr>`))+
      heading('待结算采购单',`<small>共 ${unpaid.length} 单 · 按最早到期日排列</small>`)+(unpaid.length?table(['采购单 / 账期','供应商','实际采购','本单已结算','待付 / 应退','到期日与未结金额','操作'],unpaid.map(o=>`<tr>
        <td>${link('detail:'+o.id,poNo(o))}<small class="block">${termLabel(o.term)}</small></td><td>${esc(vendor(o.supplier))}</td>
        <td>${money2(o.actual)}</td><td>${money2(o.paid)}</td><td>${due(o)}</td><td>${maturity(o)||'—'}</td><td>${btnPay(o)}</td></tr>`)):empty('当前无待结算款项'))+
      history()+
      heading(view?'本页及待办单据的结算流水':'结算流水',`<small>共 ${records.length} 笔</small>`)+(records.length?table(['日期','采购单 / 供应商','类型','资金变动','余额变动','方式','凭证号 / 来源单','备注'],records.map(r=>`<tr><td>${r.date}</td><td>${link('detail:'+r.po.id,poNo(r.po))}<small class="block">${esc(vendor(r.po.supplier))}</small></td><td>${paymentType(r)}${r.batch?`<small class="block">${settlementLink(r.batch)}</small>`:''}</td><td>${money2(cashOf(r))}</td><td>${money2(creditOf(r))}</td><td>${esc(r.method)}</td><td>${esc(r.ref||receiptLinks(r))||'—'}</td><td>${esc(r.note)||'—'}</td></tr>`)):empty('暂无付款记录'))
  }
  function advances(){
    const rows=pos.filter(o=>o.balance||o.reserved||o.due<0||o.prepayLimit||o.availableCredit&&o.capacity)
    const credits=suppliers().filter(r=>r.balance||r.reserved||r.refund)
    return heading('预付与留款',`<span class="fundLegend">待抵预付 ${money2(preTotal())}　可用余额 ${money2(creditTotal())}　应退 ${money2(refundTotal())}</span>`)+
      (credits.length?table(['供应商','累计预付','待抵预付','可用余额','应退未收','操作'],credits.map(t=>`<tr><td><b>${esc(t.name)}</b></td><td>${money2(t.prepaid)}</td><td>${money2(t.reserved)}</td><td class="greenText">${money2(t.balance)}</td><td>${money2(t.refund)}</td><td>${link('statement:'+t.id,'导出对账单')}</td></tr>`)):'')+
      `<div class="buyNote">定金和预付款优先抵本单验收货款。取消或退供后，选择收回退款或转入该供应商余额。在新单上点“用余额”即可抵扣。</div>`+
      heading('可操作的采购单',`<small>共 ${rows.length} 单</small>`)+
      (rows.length?table(['采购单 / 供应商','到货状态','待抵预付','本单留款余额','待付 / 应退','操作'],rows.map(o=>`<tr>
        <td>${link('detail:'+o.id,poNo(o))}<small class="block">${esc(vendor(o.supplier))}</small></td>
        <td>${status(o)}</td><td>${money2(o.reserved)}</td><td>${money2(o.balance)}</td><td>${o.due?due(o):'—'}</td><td>${creditActions(o)}</td></tr>`)):empty('可在新建采购单时登记定金，或在未到货单上登记预付'))
  }
  const get=(x,key)=>x.querySelector(`[name="${key}"]`)
  const nodes=()=>[...drawer.querySelectorAll('.buyRow')]
  const reset=()=>Object.assign(s,{pn:1,bn:1,detail:0,sales:0,supplier:0,status:'',q:''})
  async function save(a,message){
    if(waiting||closed)return
    const old={...s}
    if(a.action==='create'){reset();s.mode='orders'}
    waiting=true
    try{
      if(!await commit({op:'purchase',...a},message))Object.assign(s,old)
    }finally{waiting=false}
  }
  function fundingEditor(box,items){
    const groups=new Map()
    for(const x of items)groups.set(x.supplier,(groups.get(x.supplier)||0)+lineValue(x.cost,x.qty))
    const root=box.querySelector('#opening')
    for(const node of [...root.children])if(!groups.has(+node.dataset.supplier))node.remove()
    for(const [id,total] of groups){
      const balance=sum(pos.filter(o=>o.supplier===id),o=>o.balance)
      let node=root.querySelector(`[data-supplier="${id}"]`)
      if(!node){
        node=document.createElement('div')
        node.className='fundStart'
        node.dataset.supplier=id
        node.innerHTML=`<div class="buyBetween"><b>${esc(vendor(id))}</b><span class="fundOrdered"></span></div>
          <div class="buyFields three">
            ${select('fundKind','预付类型',option('deposit','定金','deposit')+option('advance','预付款','deposit'))}
            ${field('fundCash','已预付（元）','','type="number" min="0" step=".01" placeholder="0.00"')}
            ${field('fundUse','余额抵扣（元）','','type="number" min="0" step=".01" placeholder="0.00"'+(!balance?' disabled':''))}
          </div>
          <div class="formgrid fundCashInfo" hidden>
            ${fundPicker(db,esc)}${select('fundMethod','支付方式',methods.map(m=>option(m,m,'微信')).join(''))}
            ${field('fundRef','支付凭证号','','maxlength="60" placeholder="选填"')}
          </div>
          <div class="buyBetween"><small>可用余额 ${money2(balance)}</small><b class="fundLeft"></b></div>`
        root.append(node)
      }
      const paid=get(node,'fundCash'),use=get(node,'fundUse')
      const cash=fen(paid.value),credit=fen(use.value),left=total-cash-credit
      node.querySelector('.fundOrdered').textContent=termLabel(find(db.suppliers,id).term)+' · 订货 '+money2(total)
      node.querySelector('.fundCashInfo').hidden=!cash
      paid.max=Math.max(0,total-credit)/100
      use.max=Math.max(0,Math.min(balance,total-cash))/100
      const label=node.querySelector('.fundLeft')
      label.classList.toggle('neg',left<0||credit>balance)
      label.textContent=credit>balance?'可用余额不足':left<0?'超过订货金额':'预计尾款 '+money2(left)
    }
  }
  function readFunding(box){
    return [...box.querySelectorAll('.fundStart')].map(n=>({
      supplier:+n.dataset.supplier,kind:get(n,'fundKind').value,amount:fen(get(n,'fundCash').value),
      credit:fen(get(n,'fundUse').value),fundAccount:+get(n,'fundAccount').value,method:get(n,'fundMethod').value,ref:get(n,'fundRef').value
    })).filter(x=>x.amount||x.credit)
  }
  function draft(key){
    if(!vendors.length||!products.length)return msg('请先添加并启用供应商和商品')
    const auto=key==='suggest',manual=key==='new'
    const list=manual?[]:suggestions().filter(p=>auto?p.firm||p.optional:p.id===key)
    if(auto&&!list.length)return msg('暂无采购缺口，补充采购可点新建采购单')
    const eta=list.map(p=>p.first).filter(Boolean).sort()[0]||day
    const line=(p,info)=>{
      const sup=find(vendors,p.preferred)||vendors.find(x=>x.quotes?.[p.id]>0)||vendors[0]
      const q=info?.firm||info?.optional||1
      return `<div class="buyRow">
        <div class="buyBetween">${check('use',info?`<b>${esc(p.name)}</b>　需落实 ${info.firm} · 可选 ${info.optional} ${esc(p.unit)}`:'纳入采购',!auto||!info||!!info.firm)}
        ${link('remove','移除')}</div><div class="buyFields">
        ${select('kind','商品 / 单位',products.map(x=>option(x.id,x.name+' · '+x.unit,p.id)).join(''))}
        ${select('supplier','供应商',vendors.map(x=>option(x.id,x.name,sup.id)).join(''))}
        ${number('qty','数量 / '+esc(p.unit),q,p.unit,countable(p.unit)?1:.001)}
        ${costInput(quote(p,sup))}</div><div class="buyBetween"><small class="buySource"></small><b class="buyRowTotal"></b></div></div>`
    }
    const read=()=>nodes().filter(n=>get(n,'use').checked).map(n=>({
      kind:get(n,'kind').value,supplier:+get(n,'supplier').value,qty:+get(n,'qty').value,cost:fen(get(n,'cost').value)
    }))
    panel(auto?'确认 AI 采购清单':'新建采购单',`<div class="buyForm">${whField(db,esc)}
      <div class="buyCallout">同一供应商的商品自动合并成一张单。生成后计入在途，验收合格才入库。请自行联系供应商确认。</div>
      <div class="formgrid">${dates('eta','预计到货日',day,'2099-12-31',eta)}${field('note','采购备注','','maxlength="160"')}</div>
      <div id="buyLines">${list.length?list.map(x=>line(find(products,x.id),x)).join(''):line(products[0])}</div>
      ${b('append','添加商品','','Plus')}<div id="buyTotal"></div><h2>预付与余额抵扣 <small>选填</small></h2><small>只登记已实际支付的金额。定金与预付款均在验收时自动抵扣，余额抵扣不产生新付款。</small><div id="opening"></div></div>`,v=>{
        const lines=read()
        if(!lines.length)return warn('请至少勾选一行商品')
        save({action:'create',wh:+v.wh||1,eta:v.eta,note:v.note,lines,funding:readFunding(box),range:manual?0:s.range,version:plan?.version,day},'已生成 '+new Set(lines.map(l=>l.supplier)).size+' 张采购单')
      },'生成采购单','',true)
    const box=drawer.querySelector('.buyForm')
    function preview(){
      for(const n of nodes()){
        const enabled=get(n,'use').checked
        for(const el of n.querySelectorAll('.buyFields input,.buyFields select'))el.disabled=!enabled
        n.classList.toggle('skipped',!enabled)
        const sup=find(vendors,+get(n,'supplier').value),kind=get(n,'kind').value,p=find(products,kind)
        n.querySelector('.buySource').textContent=(sup.quotes?.[kind]!=null?'供应商报价 ':'商品默认价 ')+money2(quote(p,sup))
        n.querySelector('.buyRowTotal').textContent=enabled?money2(lineValue(fen(get(n,'cost').value),+get(n,'qty').value)):'未选'
      }
      const items=read()
      fundingEditor(box,items)
      box.querySelector('#buyTotal').textContent=`已选 ${items.length} 行 · ${new Set(items.map(l=>l.supplier)).size} 家供应商　预计 ${money2(sum(items,l=>lineValue(l.cost,l.qty)))}`
    }
    box.oninput=preview
    box.onchange=e=>{
      const n=e.target.closest('.buyRow')
      if(e.target.name==='kind')n.outerHTML=line(find(products,e.target.value))
      if(e.target.name==='supplier')get(n,'cost').value=quote(find(products,get(n,'kind').value),find(vendors,+e.target.value))/100
      preview()
    }
    box.onclick=e=>{
      const key=e.target.closest('[data-buy]')?.dataset.buy
      if(key==='remove')e.target.closest('.buyRow').remove()
      if(key==='append'){
        const p=products.find(p=>!nodes().some(n=>get(n,'kind').value===p.id))||products[0]
        box.querySelector('#buyLines').insertAdjacentHTML('beforeend',line(p))
        nodes().at(-1).scrollIntoView({block:'nearest'})
      }
      if(key)preview()
    }
    preview()
  }

  const summary=o=>`<div class="buyCallout"><b>${esc(vendor(o.supplier))}</b>　${poNo(o)} · ${termLabel(o.term)} · 预计 ${o.eta} 到货　${status(o)}</div>`
  const cross=()=>check('switchSupplier','同供应商缺货时，允许改用其他供应商的采购批次')
  function intake(o){
    const open=o.lines.filter(l=>l.open)
    const direct=open.some(l=>!find(products,l.kind)?.tracked)||(db.campaigns||[]).some(g=>g.purchases.includes(o.id))
    panel('分批验收入库',`<div class="buyForm">${summary(o)}${whField(db,esc,o.wh)}
      <div class="formgrid">${dates('date','验收日期',o.created,day)}${field('inspector','验收人','','maxlength="30"')}</div>
      <p>本单待抵预付 <b>${money2(o.reserved)}</b>，验收后自动抵扣。只填本次实收，未到的商品保留 0。拒收不入库、不计款，仍待补送。</p>
      ${open.map(l=>`<div class="buyRow"><div class="buyBetween"><b>${esc(l.name)} · 待到 ${l.open} ${esc(l.unit)}</b>${link('fill','全部合格')}</div>
      <div class="buyFields three">${number('qty','验收合格',0,l.unit,0,l.open)}${number('rejected','拒收数量',0,l.unit,0,l.open)}${costInput(l.cost,'实际进价 / 元')}</div>
      <div class="formgrid">${field('batch','入库批号','','maxlength="40" placeholder="留空自动生成"')}${field('expiry','到期日（选填）','','type="date" max="2099-12-31"')}</div></div>`).join('')}
      ${note('验收备注（拒收需注明原因）')}
      ${check('updateQuote','将实际进价同步到该供应商报价')}
      ${direct?check('allocate','按交付日为同商品待分货订单匹配库存，按批次更新成本',true)+cross():''}
      <div id="buyTotal"></div></div>`,v=>{
        const items=read().filter(x=>x.qty||x.rejected)
        if(!items.length)return warn('请填写本次验收数量')
        save({id:o.id,action:'receive',wh:+v.wh||1,date:v.date,inspector:v.inspector,note:v.note,items,updateQuote:!!v.updateQuote,allocate:!!v.allocate,switchSupplier:!!v.switchSupplier},'已登记验收，库存和采购应付已更新')
      },'确认验收','',true)
    const box=drawer.querySelector('.buyForm')
    const read=()=>nodes().map((n,i)=>({kind:open[i].kind,qty:+get(n,'qty').value,rejected:+get(n,'rejected').value,
      cost:fen(get(n,'cost').value),batch:get(n,'batch').value,expiry:get(n,'expiry').value}))
    box.oninput=()=>{
      const cost=sum(read(),x=>lineValue(x.cost,x.qty)),offset=Math.min(o.reserved,cost)
      const date=get(box,'date').value
      box.querySelector('#buyTotal').textContent='合格金额 '+money2(cost)+'　抵预付 '+money2(offset)+'　验收后待付 '+money2(Math.max(0,o.actual+cost-o.paid))+(date&&date>=o.created&&date<=day&&cost>Math.max(o.paid-o.actual,0)?'　本批到期 '+dueDate(date,o.term):'')
    }
    box.onclick=e=>{
      if(e.target.closest('[data-buy]')?.dataset.buy!=='fill')return
      const n=e.target.closest('.buyRow')
      get(n,'qty').value=open[nodes().indexOf(n)].open
      get(n,'rejected').value=0
      box.oninput()
    }
    box.oninput()
  }
  function transfer(o,action){
    const config={
      advance:['登记预付',o.prepayLimit,'仅登记已实际支付的定金或预付款。验收时先抵扣本单货款，按实际进价结算。'],
      hold:['转入供应商余额',-o.due,'请先与供应商确认留款。这笔金额会从应退转为可用余额，可用于同一供应商的其他采购单。'],
      use:['抵扣采购款',Math.min(o.capacity,o.availableCredit),'优先抵扣本单已验收尾款，再留作本单预付。按最早留款依次使用，不会产生新付款。'],
      withdraw:['收回留款余额',o.balance,'仅在收到供应商实际退回的留款后登记。本单可用留款和净付款将同时减少。']
    }
    const [title,limit,hint]=config[action],cash=['advance','withdraw'].includes(action)
    const isAdvance=action==='advance'
    panel(title,`<div class="buyForm">${summary(o)}
      <p>${esc(hint)}</p>
      <div class="fundSummary"><span>实际采购 <b>${money2(o.actual)}</b></span><span>本单待抵 <b>${money2(o.reserved)}</b></span>
        <span>${action==='use'?'其他采购单留款 '+money2(o.availableCredit):'本单留款 '+money2(o.balance)}</span></div>
      <div class="formgrid">
      ${isAdvance?select('kind','款项类型',option('deposit','定金','deposit')+option('advance','预付款','deposit')):''}
      ${field('amount','本次金额 / 元',isAdvance?'':limit/100,`type="number" step=".01" min=".01" max="${limit/100}" required placeholder="最多 ${limit/100}"`)}
      ${isAdvance?dates('date','支付日期',o.payments.at(-1)?.date||o.created,day):''}
      ${cash?fundPicker(db,esc)+select('method','支付方式',methods.map(v=>option(v,v,'微信')).join(''))+field('ref','凭证号','','maxlength="60" placeholder="选填"'):''}
      ${note()}</div>
      <small>本次最多 ${money2(limit)}。仅更新本机账本，不发起转账。</small></div>`,v=>
        save({action:isAdvance?v.kind:action,id:o.id,amount:fen(v.amount),date:v.date||day,method:v.method,ref:v.ref,note:v.note},title+'已记录'),'确认登记')
  }
  function closeOrder(o){
    const excess=Math.max(0,o.paid-o.actual)
    panel('关闭未到商品',`<div class="buyForm">${summary(o)}<p>未到数量将从在途中释放。已入库的批次和应付款项保留，不能重新打开。</p>
      ${excess?`<div class="buyCallout">关闭后多付 ${money2(excess)}，可选择下列处理方式。</div>`+
        select('handling','多付款处理',option('pending','列为应退，实际收到后再登记退款','pending')+option('keep','已确认留款，转入该供应商余额','pending')):''}
      ${field('note','关闭原因','','required maxlength="160"')}</div>`,v=>save({action:'close',id:o.id,keep:v.handling==='keep',note:v.note},'已关闭未到余量'),'确认关闭')
  }
  function pay(o){
    const refund=o.due<0,name=refund?'收回退款':'付款',max=Math.abs(o.due)/100
    panel('登记'+name,`<div class="buyForm">${summary(o)}<p>实际采购 ${money2(o.actual)}　本单已结算 ${money2(o.paid)}　${due(o)}</p>
      <div class="formgrid">${dates('date','结算日期',o.payments.at(-1)?.date||o.created,day)}
      ${field('amount','本次'+name+'金额 / 元',max,`type="number" step=".01" min=".01" max="${max}" required`)}
      ${fundPicker(db,esc)}${select('method','方式',methods.map(v=>option(v,v,'微信')).join(''))}${field('ref','凭证号','','maxlength="60" placeholder="选填"')}${note()}</div>
      <p>仅登记实际发生的线下款项。此操作不会发起转账或重复扣减利润。</p></div>`,v=>
      save({action:'pay',id:o.id,date:v.date,amount:fen(v.amount)*(refund?-1:1),method:v.method,ref:v.ref,note:v.note},'已登记'+name),'确认登记')
  }
  function detail(o){
    const lots=new Set(o.ledger.map(e=>e.lot))
    const sales=view?view.sales?.ids||[]:[...new Set(db.movements.filter(m=>m.order&&lots.has(m.lot)).map(m=>m.order))]
    panel('采购单详情',`<div class="buyForm">${summary(o)}
      <p>${o.created} 下单 · ${o.range?'参考 '+o.range+' 天预测':'手动采购'}　${esc(o.note)}</p>
      ${table(['商品','订货量','进价','已验收','累计拒收','待到'],o.lines.map(l=>`<tr><td>${esc(l.name)} · ${esc(l.unit)}</td><td>${l.qty}</td><td>${money2(l.cost)}</td><td>${l.accepted}</td><td>${l.rejected}</td><td>${l.open}</td></tr>`))}
      <p>订货 ${money2(o.ordered)}　实际采购 ${money2(o.actual)}　实际净付 ${money2(o.cash)}　结算状态 ${due(o)}</p>
      <div class="fundSummary"><span>累计预付 <b>${money2(o.prepaid)}</b></span><span>待抵预付 <b>${money2(o.reserved)}</b></span><span>已用余额 <b>${money2(o.used)}</b></span><span>本单留款余额 <b>${money2(o.balance)}</b></span></div>
      ${o.schedule.length?`<div class="maturityDetail"><b>待付明细 · ${termLabel(o.term)}</b>${maturity(o)}</div>`:''}
      ${o.closed?`<p>${o.closed.date} ${o.status} · ${esc(o.closed.note)}</p>`:''}
      <div class="actions">${o.active?b('receive:'+o.id,'到货验收','primary')+b('close:'+o.id,o.receipts.some(r=>r.items.some(x=>x.qty))?'关闭未到余量':'取消采购单'):''}
        ${creditActions(o)}${link('sheet:'+o.id,'导出采购单')}${link('print:'+o.id,'打印')}</div>
      <h2>验收记录</h2>${o.receipts.map(r=>`<div class="buyRow"><b>${r.date} · 验收 #${r.id}　${esc(r.inspector)}</b><span class="greenText">本批抵扣预付 ${money2(o.applied.get(r.id)||0)}</span>
        ${r.items.map(x=>{const lot=find(db.lots,x.lot),l=o.lines.find(l=>l.kind===x.kind)
          return `<p>${esc(l.name)}　合格 ${x.qty} · 拒收 ${x.rejected} ${esc(l.unit)}　${money2(x.cost)} / ${esc(l.unit)}　合计 ${money2(lineValue(x.cost,x.qty))}</p>${lot?`<small>批次 ${esc(lot.batch)}　${lot.expiry?'到期 '+lot.expiry:''}</small>`:''}`
        }).join('')}<p>${esc(r.note)}</p></div>`).join('')||'<small>尚未验收</small>'}
      ${o.ledger.filter(e=>e.type==='退供').map(e=>`<p>${e.date} · ${esc(find(db.lots,e.lot).batch)} 退供 ${money2(-e.amount)}</p>`).join('')}
      <h2>结算记录</h2>${o.payments.map(r=>`<p>${r.date} · ${esc(r.method)} · ${payName(r)} ${money2(Math.abs(r.amount))}　${esc(r.ref||receiptLinks(r))} ${esc(r.note)} ${settlementLink(r.batch)}</p>`).join('')||'<small>还没有结算记录</small>'}
      ${o.outgoing.length?`<h2>留款去向</h2>${o.outgoing.map(r=>`<p>${r.date} · ${link('detail:'+r.order,poLabel(r.order))} 抵扣 ${money2(r.amount)}</p>`).join('')}`:''}
      ${sales.length?`<h2>关联销售订单</h2>${view?.sales?.start?link('sales:'+Math.max(0,view.sales.start-50),'上一页'):''} ${view?.sales?.next?link('sales:'+(view.sales.start+50),'下一页'):''}<div class="actions">${sales.map(id=>`<button type="button" class="link" data-act="detail" data-id="${id}">${no(find(db.orders,id))}</button>`).join('')}</div>`:''}</div>`,null,'','',true)
  }
  const downloadPO=(kind,name,extra={})=>saveStream('/export/'+book+'?'+new URLSearchParams({...buyQuery(book),kind,rev,...extra}),name+'.csv').catch(e=>warn(e.message))
  function statement(id){
    if(view)return downloadPO('supplierStatement','供应商对账-'+id,{vendor:id,poQ:'',poStatus:''})
    const r=suppliers().find(x=>x.id===id)
    const rows=[['供应商','采购单','日期','类型','批次或凭证','采购成本变动（元）','实际净付变动（元）','余额变动（元）','余额结余（元）','验收抵扣（元）','货损抵扣（元）','方式','留款来源及金额','备注','批量结算单号','采购账期']]
    for(const e of supplierStatement(pos,id)){
      rows.push([vendor(id),poNo(find(pos,e.po)),e.date,e.type,e.lot?find(db.lots,e.lot).batch:e.ref||'',e.cost/100,e.cash/100,e.credit/100,e.balance/100,(e.applied||0)/100,(e.claim||0)/100,e.method||'',e.source||'',e.note||'',e.batch?settlementNo(find(db.settlements,e.batch)):'',termLabel(find(pos,e.po).term)])
    }
    rows.push([],['供应商','实际采购','净付款','待抵预付','可用余额','待付','应退'],[r.name,r.actual/100,r.cash/100,r.reserved/100,r.balance/100,r.due/100,r.refund/100])
    rows.push([],['采购单','结算账期','验收日','到期日','未付（元）','提醒'])
    for(const o of pos.filter(o=>o.supplier===id))for(const x of o.schedule){
      rows.push([poNo(o),termLabel(o.term),x.received,x.date,x.amount/100,x.date<day?'逾期':x.date===day?'今日到期':'未到期'])
    }
    csv(rows,'供应商对账-'+id)
  }
  function download(){
    if(s.mode==='plan'){
      if(!plan)return msg('预测尚未就绪')
      return csv([['商品','单位','预计销量','已付预订','明日可用','在途','在途抵扣','需落实（含今日）','可选增备','最早缺口'],...suggestions().map(x=>[x.name,x.unit,x.stats.ready?x.predicted:'',x.paid,x.available,x.transit,x.used,x.firm,x.optional,x.first||''])],'采购清单-'+s.range+'天')
    }
    if(s.mode==='accounts'||s.mode==='funds')return csv([['供应商','采购单','未到齐','实际采购','实际净付','累计预付','待抵预付','可用余额','累计使用余额','货损抵扣','待付','应退','当前账期','最早到期日','逾期未付','今日到期','未来三天到期'],...suppliers().map(x=>{
      const alert=reminders(pos.filter(o=>o.supplier===x.id),day)
      return [x.name,x.count,x.open,x.actual/100,x.cash/100,x.prepaid/100,x.reserved/100,x.balance/100,x.used/100,x.claims/100,x.due/100,x.refund/100,termLabel(find(db.suppliers,x.id).term),alert.next,alert.late/100,alert.now/100,alert.soon/100]
    })],'供应商结算')
    if(view)return downloadPO('purchaseList','采购单汇总')
    csv([['采购单','供应商','下单日','预计到货','状态','订货金额','实际成本','实际净付','累计预付','待抵预付','已用余额','本单留款余额','本单已结算','其中货损抵扣','待付','应退','备注','结算账期','最早到期日'],...filtered().map(o=>[poNo(o),vendor(o.supplier),o.created,o.eta,o.status,o.ordered/100,o.actual/100,o.cash/100,o.prepaid/100,o.reserved/100,o.used/100,o.balance/100,o.paid/100,o.claims/100,Math.max(o.due,0)/100,Math.max(-o.due,0)/100,o.note,termLabel(o.term),o.schedule[0]?.date||''])],'采购单汇总')
  }

  function render(){
    top.innerHTML=b('export','导出','', 'Download')+b('new','新建采购单','primary','Plus')
    host.innerHTML=metrics()+paymentNotice()+`<div class="buyNav">${tabs('mode',[['plan','采购建议'],['orders','采购单'],['funds','预付与余额'],['accounts','供应商结算']])}
      ${late.length?link('late',late.length+' 单逾期未到'):'<small>当前账本 · 全部采购记录</small>'}</div>
      <section class="buyPage">${['accounts','funds'].includes(s.mode)?'':pendingHint()}${s.mode==='orders'?orders():s.mode==='accounts'?accounts():s.mode==='funds'?advances():planning()}</section>`
  }
  async function refresh(){
    if(waiting||closed||drawer.open||document.hidden&&plan||s.mode!=='plan')return
    try{
      const result=await (await fetch('/forecast/'+book)).json()
      if(closed||drawer.open||s.mode!=='plan')return
      if(result.error)throw Error(result.error)
      if(result.rev!==rev||result.day!==day)throw Error('账本或日期已更新，请刷新页面')
      if(plan?.generated===result.generated&&!error)return
      plan=result;error=''
    }catch(e){error=e.message;plan=null}
    if(!closed&&s.mode==='plan')render()
  }
  function click(e){
    const el=e.target.closest('[data-buy]')
    if(!el||waiting)return
    const [key,v]=el.dataset.buy.split(':'),o=find(pos,+v)
    if(key==='pn'||key==='bn'){s[key]=+v;return refreshWindow()}
    if(view&&(key==='sales'||key==='detail'&&view.sales?.id!==+v)){
      if(key==='detail'){s.detail=+v;s.sales=0}else s.sales=+v
      s.open=true
      return refreshWindow()
    }
    if(key==='mode'||key==='range'){s[key]=key==='mode'?v:+v;render();if(s.mode==='plan')refresh();return}
    if(key==='retry')return location.reload()
    if(key==='forecast')return go('forecast')
    if(key==='export')return download()
    if(key==='new'||key==='suggest'||key==='add')return draft(v||key)
    if(['reset','vendor','late'].includes(key)){
      reset();s.mode='orders'
      if(key==='vendor')s.supplier=+v
      if(key==='late')s.status='late'
      if(view){s.pn=1;return refreshWindow()}
      return render()
    }
    if(key==='terms')return go('suppliers')
    if(key==='batch')return batch(+v)
    if(key==='record'||key==='recordCSV')return record(+v,key==='recordCSV')
    if(key==='statement')return statement(+v)
    if(key==='detail')return detail(o)
    if(key==='receive')return intake(o)
    if(key==='pay')return pay(o)
    if(key==='sheet'||key==='print'){
      const rows=[['采购单','供应商','到货日','商品','单位','数量','进价','金额','备注'],...o.lines.map(l=>[poNo(o),vendor(o.supplier),o.eta,l.name,l.unit,l.qty,l.cost/100,lineValue(l.cost,l.qty)/100,o.note])]
      return (key==='print'?printList:csv)(rows,'采购单-'+poNo(o))
    }
    if(key==='close')return closeOrder(o)
    if(['advance','hold','use','withdraw'].includes(key))return transfer(o,key)
  }
  let delayed
  function input(e){
    if(view&&['buyQuery','buySupplier','buyStatus'].includes(e.target.id)){
      const query=e.target.id==='buyQuery'
      if(query)s.q=e.target.value
      else if(e.target.id==='buySupplier')s.supplier=+e.target.value
      else s.status=e.target.value
      s.pn=1
      clearTimeout(delayed)
      delayed=setTimeout(async()=>{
        if(closed)return
        if(await refreshWindow()&&query)document.getElementById('buyQuery')?.focus()
      },query?350:0)
      return
    }
    if(e.target.id==='buyQuery'){s.q=e.target.value;host.querySelector('#buyList').innerHTML=orderTable()}
    if(e.target.id==='buySupplier'){s.supplier=+e.target.value;render()}
    if(e.target.id==='buyStatus'){s.status=e.target.value;render()}
  }
  for(const node of [host,top,drawer])node.addEventListener('click',click)
  host.addEventListener('input',input)
  const timer=setInterval(refresh,60000)
  stop=()=>{
    clearTimeout(delayed)
    closed=true
    clearInterval(timer)
    for(const node of [host,top,drawer])node.removeEventListener('click',click)
    host.removeEventListener('input',input)
  }
  render()
  if(view&&s.open){s.open=false;const item=find(pos,s.detail);if(item)detail(item)}
  refresh()
}
export {mountBuy,closeBuy,financePurchases}

