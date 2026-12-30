import {storeLedger,planStore,billNo} from './storefees.js'
import {methods} from './purchases.js'
import {dateStr,total} from './domain.js'
let state,stop
const sum=(xs,f)=>xs.reduce((n,x)=>n+f(x),0)
const btn=(k,title,style='link')=>`<button type="button" class="${style}" data-fee="${k}">${title}</button>`
const detail=r=>`<button type="button" class="link" data-act="detail" data-id="${r.id}">${r.no}</button>`
const block=x=>`<small class="block">${x}</small>`
const go='<button type="button" class="link" data-act="go" data-page="payout">查看门店结算 →</button>'
import {fundPicker} from './cashdesk.js'
export function financeStore(db,from,to,money){
  const list=db.financePayout||storeLedger(db,total)
  if(!list.length)return ''
  const m=v=>money(v,true)
  const paid=sum((db.storeBills||[]).filter(b=>b.date>=from&&b.date<=to),b=>b.cash)
  const orders=db.orders.filter(o=>o.date>=from&&o.date<=to)
  const charged=db.analysis?.service.charged??sum(orders.filter(o=>o.status==='done'),o=>total(o).fee)
  const estimate=db.analysis?.service.estimate??sum(orders.filter(o=>['paid','packed'].includes(o.status)),o=>total(o).fee)
  return `<section class="buyFinance"><div class="secHead"><h2>自提门店结算</h2>${go}</div>
    <p>期间已核销费用 <b>${m(charged)}</b> 未核销预计费用 <b>${m(estimate)}</b> 期间实际付款 <b>${m(paid)}</b></p>
    <p>当前待结 <b>${m(sum(list,a=>a.due))}</b> 售后待扣回 <b>${m(sum(list,a=>a.credit))}</b> 各店抵扣后应付 <b>${m(sum(list,a=>a.netDue))}</b></p>
    <p>费用按交付日归集，利润已扣除未提货订单的预计费用。核销后计入门店应得，发生售后按原单重算。实际付款按结算日统计，抵扣和付款不再扣减利润。</p></section>`
}
export function feeNotice(list,money){
  const m=n=>money(n,true),late=sum(list,a=>a.late),now=sum(list,a=>a.now),soon=sum(list,a=>a.soon),credit=sum(list,a=>a.credit)
  if(!late&&!now&&!soon&&!credit)return ''
  return `<div class="payNotice"><div><b>门店结算提醒</b>${late?`<span class="neg">逾期 ${m(late)}</span>`:''}${now?`<span>今天到期 ${m(now)}</span>`:''}
    ${soon?`<span>未来 3 天 ${m(soon)}</span>`:''}${credit?`<span>待扣回 ${m(credit)}</span>`:''}</div>${go}</div>`
}
export function orderFees(db,o,money){
  const a=storeLedger(db,total,o.store)[0],r=a?.rows.find(x=>x.id===o.id),m=v=>money(v,true)
  if(!r)return ''
  return `<div class="fundStart orderFee"><div class="buyBetween"><b>门店结算 · ${r.term}</b>${go}</div>
    <p>${r.legacy?'历史单':'核销'} ${r.day}　到期 ${r.due}　费率 ${r.rate/100}%　每单位 ${m(r.piece)}</p>
    <p>佣金 ${m(r.commission)}　提货费 ${m(r.pickup)}　已结净额 ${m(r.paid)}　<b>${r.remaining<0?'待扣回':r.remaining?'待结':'已结清'} ${r.remaining?m(Math.abs(r.remaining)):''}</b></p>
    ${r.history.slice(1).map((x,i)=>`<small>${x.day} 售后调整　佣金 ${m(x.commission-r.history[i].commission)}　提货费 ${m(x.pickup-r.history[i].pickup)}</small>`).join('')}
    ${a.bills.flatMap(b=>b.lines.filter(l=>l.id===o.id).map(l=>`<small>${b.date} · ${billNo(b)}　${l.amount<0?'扣回':'结算'} ${m(Math.abs(l.amount))}</small>`)).join('')}</div>`
}
export function closePayout(){stop?.();stop=null}
export function mountPayout({db,book,saveStream,esc,money,fen,table,kpis,commit,panel,warn,csv}){
  if(state?.book!==book)state={book,tab:'stores',id:0,status:'all',q:''}
  if(db.overview)Object.assign(state,{tab:'stores',id:0})
  const s=state,list=db.payout||storeLedger(db,total),day=dateStr()
  const m=n=>money(n,true),byId=new Map(list.map(a=>[a.id,a]))
  const host=document.getElementById('view'),drawer=document.getElementById('drawer')
  const bar=document.getElementById('feeActions')
  if(!byId.has(s.id))s.id=0
  let all=list.flatMap(a=>a.rows.map(r=>({...r,store:a.id,name:a.name})))
  let index=new Map(all.map(r=>[r.id,r]))
  let bills=db.storeBills||[],busy=false,closed=false
  let win=db.feeWindow,delay
  async function loadDetails(id,offset=0,status=s.status,bill=0){
    if(!win&&(!db.overview||db.loadedAll||id&&byId.get(id)?.expanded))return true
    if(busy)return false
    busy=true
    try{
      const r=await fetch('/panel/'+book+'?page=payout&detail=1&store='+id+(win?'&'+new URLSearchParams({offset,status,bill,q:status==='pay'||status==='bill'?'':s.q}):''))
      const x=await r.json()
      if(closed)return false
      if(!r.ok||x.rev!==db.payoutRev)throw Error('账本已更新，请刷新门店结算')
      if(win){
        win=x.feeWindow
        for(const a of list)a.rows=[]
      }
      for(const a of x.payout)Object.assign(byId.get(a.id),a,{expanded:true})
      all=list.flatMap(a=>a.rows.map(r=>({...r,store:a.id,name:a.name})))
      index=new Map(all.map(r=>[r.id,r]))
      bills=id?bills.filter(b=>b.store!==id).concat(x.db.storeBills):x.db.storeBills
      if(!id)db.loadedAll=true
      return true
    }catch(e){warn(e.message);return false}
    finally{busy=false}
  }
  const empty=t=>`<div class="buyEmpty">${t}</div>`
  const selected=()=>s.id?list.filter(a=>a.id===s.id):list
  const settle=a=>a.due?btn('pay:'+a.id,'批量结算','primary batchBtn'):''
  const options=()=>`<select id="feeStore" aria-label="筛选门店"><option value="0">全部门店</option>${list.map(a=>`<option value="${a.id}" ${a.id===s.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select>`
  const filtered=()=>all.filter(r=>(!s.id||r.store===s.id)&&[r.no,r.name].join(' ').toLowerCase().includes(s.q.toLowerCase().trim())&&
    (s.status==='all'||(s.status==='open'?r.remaining>0:s.status==='credit'?r.remaining<0:s.status==='due'?r.remaining>0&&r.due<=day:!r.remaining)))
    .sort((a,b)=>Number(!!b.remaining)-Number(!!a.remaining)||b.day.localeCompare(a.day)||b.id-a.id)
  const balance=r=>r.remaining<0?`<b class="neg">待扣 ${m(-r.remaining)}</b>`:r.remaining?`<b class="amber">${m(r.remaining)}</b>`:'<span class="greenText">已结清</span>'
  function feePages(){
    if(!win)return ''
    return '<div class="pagination">'+(win.start?btn('prev','上一页'):'')+' 共 '+win.count+' 笔 · 第 '+(1+Math.floor(win.start/100))+' 页 '+(win.start+100<win.count?btn('next','下一页'):'')+'</div>'
  }
  function orders(){
    const xs=filtered()
    return xs.length?table(['订单 / 门店','核销日 / 账期','到期日','净收款','佣金 / 比例','提货费','已结净额','待结 / 待扣回'],xs.map(r=>`<tr>
      <td>${detail(r)}${block(esc(r.name))}</td><td>${r.day}${block((r.legacy?'历史 · ':'')+r.term)}</td>
      <td class="${r.remaining>0&&r.due<day?'neg':''}">${r.due}</td><td>${m(r.net)}</td>
      <td>${m(r.commission)}${block(r.rate/100+'%')}</td><td>${m(r.pickup)}</td><td>${m(r.paid)}</td>
      <td>${balance(r)}${r.history.length>1?block('售后调整 '+(r.history.length-1)+' 次'):''}</td></tr>`)):empty('没有匹配的已核销订单')
  }
  function overview(){
    if(!list.length)return empty('请先在门店管理添加自提点')
    return `<div class="buyTitle"><h2>门店应付</h2><small>按核销日计算到期日 · 仅同店抵扣</small></div>
      <div class="maturityBar">${[['已逾期',a=>a.late],['今天到期',a=>a.now],['未来 3 天',a=>a.soon],['到期需实付',a=>a.urgent]].map(([t,f])=>`<div><small>${t}</small><b>${m(sum(list,f))}</b></div>`).join('')}</div>
      <div class="storeMatrix">${table(['门店 / 账期','应得佣金','提货费','已实付','待结 / 最早到期','待扣回','抵扣后应付','操作'],list.map(a=>`<tr>
        <td><b>${esc(a.name)}</b>${block(a.term)}<button type="button" class="link" data-act="profitFor" data-dim="store" data-id="${a.id}">门店利润</button></td><td>${m(a.commission)}</td><td>${m(a.pickup)}</td>
        <td>${m(a.paid)}</td><td>${m(a.due)}${a.next?block(`<span class="${a.late?'neg':a.now?'amber':''}">${a.next}${a.late?' 逾期':a.now?' 今天':''}</span>`):''}</td>
        <td class="${a.credit?'neg':''}">${m(a.credit)}</td><td><b class="greenText">${m(a.netDue)}</b></td>
        <td>${settle(a)}${btn('rows:'+a.id,'明细')}${btn('sheet:'+a.id,'对账单')}</td></tr>`))}</div>
      <div class="buyNote">售后多付款在同店下次结算时优先扣回。不足部分继续保留。已收款未核销的预计费用 ${m(sum(list,a=>a.estimate))} 不参与付款。</div>`
  }
  function billRows(){
    const xs=bills.filter(b=>!s.id||b.store===s.id)
    return xs.length?table(['结算单号','日期','门店','本次结算','售后扣回','实付','方式 / 凭证','操作'],xs.map(b=>`<tr>
      <td>${btn('bill:'+b.id,billNo(b))}</td><td>${b.date}</td><td>${esc(byId.get(b.store).name)}</td><td>${m(b.cash+b.credit)}</td>
      <td>${m(b.credit)}</td><td class="greenText">${m(b.cash)}</td><td>${esc(b.method)}${block(esc(b.ref))}</td><td>${btn('export:'+b.id,'导出')}</td></tr>`)):empty('暂无结算记录')
  }
  function render(){
    bar.innerHTML=btn('sheet:0',s.id?'导出本店对账单':'导出对账单','')+'<button data-act="go" data-page="partners">门店经营与合作</button><button data-act="go" data-page="stores">门店设置</button>'
    const nav=[['stores','门店汇总'],['orders','订单明细'],['bills','结算记录']]
    const filters=[['all','全部状态'],['open','待结算'],['due','已到期'],['credit','待扣回'],['closed','已结清']]
    host.innerHTML=kpis([['应得佣金',m(sum(list,a=>a.commission)),'Wallet','mint','已核销 · 按净收款比例'],['应得提货费',m(sum(list,a=>a.pickup)),'PackageCheck','blue','按剩余计费数量'],['累计实付',m(sum(list,a=>a.paid)),'ReceiptText','violet','已扣回 '+m(sum(list,a=>a.offset))],
      ['抵扣后应付',m(sum(list,a=>a.netDue)),'HandCoins','orange','售后待扣回 '+m(sum(list,a=>a.credit))]])+
      `<div class="buyNav feeNav"><div class="buyTabs">${nav.map(([k,n])=>btn('tab:'+k,n,k===s.tab?'on':'')).join('')}</div><small>当前账本 · 全部门店累计</small></div>
      <section class="buyPage">${s.tab==='stores'?overview():`<div class="buyTitle"><div class="actions">${options()}${s.tab==='orders'?`<select id="feeStatus" aria-label="结算状态">${filters.map(([k,t])=>`<option value="${k}" ${s.status===k?'selected':''}>${t}</option>`).join('')}</select><input id="feeQuery" placeholder="订单号或门店" value="${esc(s.q)}" aria-label="搜索订单或门店">`:''}</div>${s.id?settle(byId.get(s.id)):''}</div>
      <div id="feeRows">${s.tab==='orders'?orders()+feePages():billRows()+feePages()}</div>`}</section>`
  }
  function sheet(id,single){
    const rows=[]
    for(const a of id?[byId.get(id)]:selected()){
      if(!single){
        rows.push(['门店','当前账期','应得佣金','提货费','累计实付','待结','待扣回','抵扣后应付','逾期','今天到期','未来三天到期'],
          [a.name,a.term,a.commission/100,a.pickup/100,a.paid/100,a.due/100,a.credit/100,a.netDue/100,a.late/100,a.now/100,a.soon/100])
        rows.push(['订单号','核销日','账期','到期日','净收款','比例（%）','佣金','提货单价','提货费','已结净额','待结','待扣回','来源'])
        for(const r of a.rows)rows.push([r.no,r.day,r.term,r.due,r.net/100,r.rate/100,r.commission/100,r.piece/100,r.pickup/100,r.paid/100,Math.max(0,r.remaining)/100,Math.max(0,-r.remaining)/100,r.legacy?'历史订单':'核销'])
        rows.push([],['订单号','售后日','佣金调整','提货费调整'])
        for(const r of a.rows)r.history.slice(1).forEach((x,i)=>rows.push([r.no,x.day,(x.commission-r.history[i].commission)/100,(x.pickup-r.history[i].pickup)/100]))
      }
      rows.push([],['门店','结算单','结算日','方式','凭证','本次结算','扣回','实际付款'])
      for(const b of a.bills.filter(b=>!single||b.id===single))rows.push([a.name,billNo(b),b.date,b.method,b.ref,(b.cash+b.credit)/100,b.credit/100,b.cash/100])
      rows.push([],['结算单','关联订单','分摊类型','金额（扣回为负）'])
      for(const b of a.bills.filter(b=>!single||b.id===single))for(const l of b.lines)rows.push([billNo(b),index.get(l.id).no,l.amount<0?'售后扣回':'结算',l.amount/100])
      rows.push([])
    }
    csv(rows,single?'门店结算-'+single:'门店对账-'+(id||s.id||'全部'))
  }
  function bill(b){
    panel('门店结算详情',`<div class="buyForm"><div class="buyCallout"><b>${esc(byId.get(b.store).name)}</b>　${billNo(b)} · ${b.date}</div>
      <p>结算 ${m(b.cash+b.credit)}　售后扣回 ${m(b.credit)}　实付 <b>${m(b.cash)}</b>　${esc(b.method)}　${esc(b.ref)}</p>
      ${table(['订单号','类型','当时应得','本次金额'],b.lines.map(l=>{
        const r=index.get(l.id),e=r.history[l.rev-1]
        return `<tr><td>${detail(r)}</td><td>${l.amount<0?'售后扣回':'结算'}</td><td>${m(e.commission+e.pickup)}</td><td>${m(l.amount)}</td></tr>`
      }))}<p>${esc(b.note)}</p><div>${btn('export:'+b.id,'导出结算单','')}</div></div>`,null,'','',true)
  }
  function pay(a){
    const rows=a.rows.filter(r=>r.remaining>0)
    panel('门店批量结算',`<div class="buyForm batchPay">
      <div class="buyBetween"><h2>${esc(a.name)}</h2><small>${day} · 当前待结 ${m(a.due)}</small></div>
      ${a.credit?`<div class="buyCallout">本店售后待扣回 <b>${m(a.credit)}</b>，本次自动优先扣回，余额留至下次。</div>`:''}
      ${rows.some(r=>r.legacy)?'<small class="batchWarn">含历史订单，请核对过往转账记录，避免重复付款。</small>':''}
      <div class="buyBetween"><b>已核销订单${win?' · 本批最多 100 笔，结清后可继续下一批':''}</b><div class="actions">${btn('due','只结到期')}${btn('all','全部待结')}${btn('none','清空')}</div></div>
      <div class="batchRows">${rows.map(r=>`<div class="batchLine">
        <label class="batchChoice"><input type="checkbox" name="pick" aria-label="选择 ${r.no}"><span><b>${r.no}</b>
          ${block((r.legacy?'历史 · ':'')+r.due+' 到期 · 待结 '+m(r.remaining))}
          ${block('佣金 '+m(r.commission)+' · 提货费 '+m(r.pickup))}</span></label>
        <label class="field">本次上限 / 元<input type="number" name="limit" min=".01" step=".01" max="${r.remaining/100}" value="${r.remaining/100}" required></label>
        <div class="allocation"></div></div>`).join('')}</div>
      <label class="field">本次结算总额（含扣回） / 元<input name="amount" type="number" min=".01" step=".01" required></label>
      <div id="feePreview" aria-live="polite"></div>
      <div class="formgrid batchCash">${fundPicker(db,esc)}<label class="field">付款方式<select name="method">${methods.map(k=>`<option>${k}</option>`).join('')}</select></label>
      <label class="field">付款凭证号<input name="ref" maxlength="60" placeholder="选填，整笔只填一次"></label></div>
      <label class="field">内部备注<input name="note" maxlength="160" placeholder="仅后台可见"></label>
      <small>按到期日优先分摊。请在付款或确认抵扣后登记，不会发起转账。</small></div>`,
      async v=>{
        const result=preview()
        if(!result)return warn('请核对结算金额')
        const {cash,credit,items,amount}=result
        await commit({op:'storePay',date:day,store:a.id,items,amount,cash,credit,method:v.method,ref:v.ref,note:v.note},'已登记门店结算，扣回 '+m(credit)+'，实付 '+m(cash))
      },'确认登记','',true)
    const form=drawer.querySelector('form'),amount=form.elements.amount,submit=form.querySelector('[type=submit]')
    const out=form.querySelector('#feePreview'),cashFields=form.querySelector('.batchCash')
    const choices=[...form.querySelectorAll('.batchLine')].map((n,i)=>({r:rows[i],pick:n.querySelector('[name=pick]'),limit:n.querySelector('[name=limit]'),result:n.querySelector('.allocation')}))
    function preview(reset=false){
      submit.disabled=true
      const items=[]
      for(const c of choices){
        c.limit.disabled=!c.pick.checked
        c.result.textContent='—'
        if(c.pick.checked)items.push({id:c.r.id,limit:fen(c.limit.value)})
      }
      const cap=sum(items,x=>x.limit)
      amount.max=cap/100
      if(reset)amount.value=cap?(cap/100).toFixed(2):''
      const value=fen(amount.value)
      try{
        const {cash,credit,lines}=planStore(a,items,value)
        const allocations=new Map(lines.map(l=>[l.id,l.amount]))
        for(const c of choices)if(allocations.has(c.r.id))c.result.innerHTML='<b>结算 '+m(allocations.get(c.r.id))+'</b>'
        cashFields.hidden=!cash
        for(const input of cashFields.querySelectorAll('input,select'))input.disabled=!cash
        const early=sum(lines.filter(l=>l.amount>0&&index.get(l.id).due>day),l=>l.amount)
        out.innerHTML=`<div class="fundSummary"><span>本次结算<b>${m(value)}</b></span><span>自动扣回<b>${m(credit)}</b></span><span>实际付款<b>${m(cash)}</b></span><span>剩余待结<b>${m(a.due-value)}</b></span></div>
          ${early?`<small class="batchWarn">含提前结算 ${m(early)}</small>`:''}
          ${credit?`<small class="block">扣回来源　${lines.filter(l=>l.amount<0).map(l=>index.get(l.id).no+' '+m(-l.amount)).join('、')}　剩余待扣 ${m(a.credit-credit)}</small>`:''}`
        submit.disabled=false
        submit.textContent=cash?'登记实付 '+m(cash):'确认抵扣'
        return {cash,credit,items,amount:value}
      }catch(e){
        out.innerHTML=items.length?`<span class="neg">${esc(e.message)}</span>`:'<small>暂无选中订单，提前结算可勾选未到期的订单。</small>'
        submit.textContent='确认登记'
      }
    }
    function pick(k){
      for(const c of choices){
        c.pick.checked=k==='all'||k==='due'&&c.r.due<=day
        c.limit.value=c.r.remaining/100
      }
      preview(true)
    }
    form.oninput=e=>{if(['pick','limit','amount'].includes(e.target.name))preview(e.target!==amount)}
    form.onclick=e=>{
      const k=e.target.closest('[data-fee]')?.dataset.fee
      if(['due','all','none'].includes(k))pick(k)
    }
    pick('due')
  }
  async function click(e){
    const el=e.target.closest('[data-fee]')
    if(!el)return
    const [key,v]=el.dataset.fee.split(':'),id=+v
    if(win&&key==='sheet'){
      const store=id||s.id||0
      return saveStream('/export/'+book+'?kind=payout&store='+store+'&rev='+db.payoutRev,'门店对账-'+(store||'全部')+'.csv')
    }
    if(win&&['prev','next'].includes(key)){
      if(await loadDetails(s.id,win.start+(key==='next'?100:-100),s.tab==='bills'?'bills':s.status))render()
      return
    }
    if(win&&['bill','export'].includes(key)&&!await loadDetails(bills.find(b=>b.id===id).store,0,'bill',id))return
    if(key==='rows'){s.status='all';s.q=''}
    if(['rows','pay','sheet'].includes(key)&&!await loadDetails(id,0,key==='pay'?'pay':key==='rows'?'all':s.status))return
    if(key==='tab'&&v!=='stores'&&!await loadDetails(s.id,0,v==='bills'?'bills':s.status))return
    if(key==='tab'){s.tab=v;if(v==='stores')s.id=0;render()}
    if(key==='rows'){Object.assign(s,{id,tab:'orders',q:'',status:'all'});render()}
    if(key==='pay')pay(byId.get(id))
    if(key==='sheet')sheet(id)
    if(key==='bill')bill(bills.find(b=>b.id===id))
    if(key==='export')sheet(bills.find(b=>b.id===id).store,id)
  }
  async function input(e){
    const x=e.target
    if(x.id==='feeStatus'){s.status=x.value;if(!win||await loadDetails(s.id))render()}
    if(x.id==='feeStore'){const value=+x.value;if(await loadDetails(value,0,s.tab==='bills'?'bills':s.status))s.id=value;render()}
    if(x.id==='feeQuery'){s.q=x.value;clearTimeout(delay);delay=setTimeout(async()=>{if(!win||await loadDetails(s.id)){const el=host.querySelector('#feeRows');if(el)el.innerHTML=orders()+feePages()}},250)}
  }
  const nodes=[bar,host,drawer]
  for(const n of nodes)n.addEventListener('click',click)
  host.addEventListener('input',input)
  stop=()=>{closed=true;clearTimeout(delay);for(const n of nodes)n.removeEventListener('click',click);host.removeEventListener('input',input)}
  render()
}

