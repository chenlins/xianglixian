import {fundState,exportFunds,openItems,cashSummary,fundRoutes,fundTypes,fundLabels,balanceAt,reconcileDay,fundAlerts,financeDay} from './funds.js'
import {total,stats,shift,valid} from './domain.js'
import {lossExpenses} from './stock.js'

const q=s=>document.querySelector(s)
const btn=(key,label,cls='link')=>`<button type="button" class="${cls}" data-fd="${key}">${label}</button>`
const page=(id,label)=>`<button type="button" class="link" data-act="go" data-page="${id}">${label}</button>`
const option=(v,label,chosen)=>`<option value="${v}" ${String(v)===String(chosen)?'selected':''}>${label}</option>`
const amount=(name,label,value='',min='0.01')=>`<label class="field">${label}（元）<input required name="${name}" type="number" min="${min}" max="100000000000" step="0.01" value="${value}" placeholder="0.00"></label>`
const note=(label,required=true)=>`<label class="field wide">${label}<input name="note" maxlength="120" ${required?'required':''}></label>`
const calendar=day=>`<label class="field">实际日期<input name="date" type="date" min="2000-01-01" max="${financeDay()}" required value="${day}"></label>`
const flag=status=>`<span class="fdFlag ${status==='已相符'?'ok':status==='未对账'?'':'bad'}">${status}</span>`
const kind=r=>r.key?r.key.split(':')[0]:r.kind
const pick=(accounts,h,selected,auto=false)=> (auto?option(0,'按支付方式匹配默认账户',selected):'')+accounts.map(x=>option(x.id,h(x.name)+(x.type===x.name?'':' · '+x.type),selected)).join('')
export function fundPicker(db,h,route){
  const s=fundState(db.funds)
  return `<label class="field fdChoice">资金账户<select name="fundAccount">${pick(s.accounts,h,s.defaults[route],!route)}</select></label>`
}
export function fundReminder(db){
  if(!db.funds)return 0
  const s=db.cashState||fundState(db.funds),day=financeDay()
  return fundAlerts(s,day).filter(x=>x.status!=='未对账'||x.date<day).length+s.accounts.filter(a=>balanceAt(s,a.id,day).balance<0).length
}
let ui={}
export function mountCash(ctx){
  const {db,book,from,to,esc:h,fen,money,panel,commit,table,csv,icon,confirmBox}=ctx
  const today=financeDay()
  if(ui.book!==book)ui={book,tab:'accounts',account:0,type:'',day:today,page:1,term:''}
  const view=q('#view'),tools=q('#cashActions')
  const f=exportFunds(db,total),s=db.cashState||fundState(f),alerts=fundAlerts(s),open=db.cashDue||openItems(db,total)
  const m=n=>money(n,true)
  const num=n=>`<b class="${n<0?'neg':''}">${m(n)}</b>`
  const name=id=>s.accounts.find(a=>a.id===id)?.name||''
  const selected=()=>cashSummary(s,from,to,ui.account)
  const recent=cashSummary(s,shift(today,-6),today)
  const liquid=recent.closing-open.due
  const bad=s.accounts.filter(a=>balanceAt(s,a.id,today).balance<0)
  const diffs=alerts.filter(x=>x.status!=='未对账').length
  const missing=alerts.filter(x=>x.status==='未对账'&&x.date<today).length
  const enough=(s.first||f.events[0]?.at)<=shift(today,-6)
  const days=!enough?'记账满 7 天后估算':recent.outgo>0?Math.max(0,liquid*7/recent.outgo).toFixed(1)+' 天':'暂无支出基准'
  const save=(action,data,info)=>commit({op:'funds',action,...data},info)
  const tabs={accounts:'资金账户',flow:'资金流水',reconcile:'每日对账',due:'应收应付',turnover:'资金周转',history:'期初参考'}
  const selector=(n,title,v=1,items=s.accounts)=>`<label class="field">${title}<select name="${n}" required>${pick(items,h,v)}</select></label>`
  const modes={...fundLabels}
  const head=(title,extra='')=>`<div class="secHead"><h2>${title}</h2><div class="actions">${extra}</div></div>`
  const line=(a,b)=>`<div class="fdLine"><span>${a}</span><span>${b}</span></div>`
  const tr=xs=>'<tr>'+xs.map(x=>'<td>'+x+'</td>').join('')+'</tr>'
  const nav=(p,title)=>p==='orders'?title:page(p,title)
  const source=(id,label)=>`<button class="numberlink" type="button" data-act="detail" data-id="${id}">${h(label)}</button>`

  function render(){
    tools.innerHTML=btn('defaults','默认账户')+btn('new','新增账户','')+btn('transfer','账户转账','primary')
    const r=cashSummary(s,from,to)
    const info=[['当前总余额',recent.closing,'截至 '+today],['期间经营净流入',r.net,'收入 '+m(r.income)+' · 支出 '+m(r.outgo)],['当前待收',open.expected,'含未收订单和供应商应退'],['当前应付',open.due,'含采购、门店及顾客待退款']]
    view.innerHTML=`<section class="fdOverview"><div class="fdNumbers">${info.map(([t,v,n])=>`<div><span>${t}</span><strong class="${v<0?'neg':''}">${m(v)}</strong><small>${n}</small></div>`).join('')}</div>
    <div class="fdMoneyStrip"><span>扣除应付后 ${num(liquid)}　${enough&&recent.outgo>0?'按近 7 天经营支出可覆盖 ':'周转天数 · '}${days}</span>${btn('tab:turnover','查看资金周转 →')}</div>
    </section>
    ${diffs||missing||bad.length?`<div class="fdWarn"><b>${[diffs?diffs+' 项差异或待复核':'',missing?missing+' 项往日未对账':'',bad.length?bad.length+' 个账户余额为负':''].filter(Boolean).join(' · ')}</b>${btn('alerts','逐项核对 →')}</div>`:''}
    <section id="fdMain"><div class="fdTabs">${Object.entries(tabs).map(([k,label])=>btn('tab:'+k,label,k===ui.tab?'current':'')).join('')}</div><div id="fdContent"></div></section>`
    const content=q('#fdContent')
    content.innerHTML=({accounts,flow,reconcile,due,turnover,history})[ui.tab]()
    if(ui.tab==='flow'){
      q('#fdAccount').onchange=e=>{ui.account=+e.target.value;ui.page=1;render()}
      q('#fdType').onchange=e=>{ui.type=e.target.value;ui.page=1;paintRows()}
      q('#fdTerm').oninput=e=>{ui.term=e.target.value;ui.page=1;paintRows()}
      paintRows()
    }
    if(ui.tab==='reconcile')q('#fdDay').onchange=e=>{if(valid(e.target.value)&&e.target.value<=today){ui.day=e.target.value;render()}else e.target.value=ui.day}
  }
  function accounts(){
    return head('账户余额',btn('capital','投入 / 取出','')+btn('tab:reconcile','去对账 →'))+
      (!s.rows.length?`<p class="fdIntro">请先点“设置”录入各账户的期初余额。${s.base.length?'已有 '+(s.baseCount??s.base.length)+' 条旧业务仅作期初参考，不重复计入。':''}新收付会自动记账。</p>`:'')+
      table(['资金账户','当前余额','期初余额','期间流入','期间流出','今日对账','操作'],s.accounts.map(a=>{
        const r=cashSummary(s,from,to,a.id),d=reconcileDay(s,a.id,today)
        return tr([btn('account:'+a.id,h(a.name),'link fdName')+`<small class="block">${a.type===a.name?'':a.type}</small>`,num(d.balance),m(a.opening),m(r.rows.reduce((n,x)=>n+Math.max(0,x.value),0)),m(r.rows.reduce((n,x)=>n+Math.max(0,-x.value),0)),btn('check:'+a.id+':'+today,flag(d.status)),btn('account:'+a.id,'流水')+'　'+btn('edit:'+a.id,'设置')])
      }))+`<p class="footnote">期间按顶部所选日期统计，账户流入和流出含调拨与投入取出。总余额按今日计算。这里仅做本地登记，不会操作真实账户。</p>`
  }
  const rowLabel=x=>x.kind==='transfer'?name(x.account)+' → '+name(x.other):x.kind==='capital'?(x.amount>0?'资金投入':'资金取出'):x.title
  const typeText=x=>x.key&&x.prior&&['expense','trip'].includes(kind(x))?'费用更正':modes[kind(x)]
  const matching=()=>selected().rows.filter(x=>(!ui.type||kind(x)===ui.type)&&[rowLabel(x),x.ref,x.note,name(x.account),x.id,x.method,typeText(x)].join(' ').toLowerCase().includes(ui.term.trim().toLowerCase()))
  function flow(){
    const v=selected()
    return `<div class="fdTools"><select aria-label="资金账户" id="fdAccount">${option(0,'全部账户',ui.account)+pick(s.accounts,h,ui.account)}</select>
      <select aria-label="流水类型" id="fdType">${option('','全部类型',ui.type)+Object.entries(modes).map(([k,t])=>option(k,t,ui.type)).join('')}</select>
      <input type="search" placeholder="查单号、凭证、备注" id="fdTerm" value="${h(ui.term)}">
      ${btn('csv',icon('Download',15)+' 导出流水','')}</div>
      <div class="fdMoneyStrip"><span>所选账户 · 期初 ${m(v.opening)}　经营净额 ${m(v.net)}　内部调拨净额 ${m(v.incoming-v.outgoing)}　投入净额 ${m(v.capital)}　期末 ${num(v.closing)}</span></div>
      <div id="fdRows"></div><p class="footnote">类型和搜索词只筛选下方明细。转账在全部账户中显示一次，两边账户分别显示收支。点流水编号可核对凭证或更正账户。</p>`
  }
  let lastRows=[],request=0
  const snapshot=()=>({from,to,account:ui.account,type:ui.type,term:ui.term})
  async function fetchRows(journal,part,params,batch=false){
    const r=await fetch('/panel/'+book+'?'+new URLSearchParams({page:'cash',journal,part,...params,batch:batch?1:0}))
    const data=await r.json()
    if(!r.ok||data.rev!==ctx.rev)throw Error(data.error||'账本已更新，请刷新资金页')
    return data
  }
  async function paintRows(){
    const n=++request
    let result
    if(db.cashState){
      try{result=(await fetchRows('flow',ui.page,snapshot())).journal}
      catch(e){if(n===request)ctx.msg(e.message);return}
      if(n!==request||ui.tab!=='flow'||!q('#fdRows'))return
    }
    const rows=result?.rows||matching(),count=result?.count??rows.length,pages=Math.max(1,Math.ceil(count/20))
    ui.page=Math.max(1,Math.min(ui.page,pages))
    const subset=result?rows:rows.slice((ui.page-1)*20,ui.page*20)
    lastRows=subset
    q('#fdRows').innerHTML=table(['编号 / 日期','业务类型','账户','来源 / 凭证','金额','操作'],subset.map(x=>tr([
      btn('line:'+x.id,'#'+x.id)+`<small class="block">${x.date}</small>`,typeText(x),h(x.other?'内部调拨':name(x.account)),
      `<div class="fdWrap">${h(rowLabel(x))}<small class="block">${h(x.ref||x.note||'')}</small></div>`,
      x.other&&!ui.account?'转 '+m(-x.amount):num(x.value),btn('line:'+x.id,'明细')
    ])))+`<div class="fdMoneyStrip"><span>${count} 条 · 第 ${ui.page} / ${pages} 页</span><div>${ui.page>1?btn('prev','上一页'):''}　${ui.page<pages?btn('next','下一页'):''}</div></div>`
  }
  function reconcile(){
    const {day}=ui
    const rows=s.accounts.map(a=>reconcileDay(s,a.id,day))
    const records=s.checks.filter(x=>x.date===day).reverse()
    return `<div class="fdTools"><b>对账日</b><input aria-label="对账日" id="fdDay" value="${day}" type="date" min="2000-01-01" max="${today}">${btn('alerts','全部待核对（'+alerts.length+'）','')+btn('checkCsv','导出当日对账')}</div>`+
    table(['账户','当日流入','当日流出','账面日末','实点余额','差异','状态','操作'],rows.map(r=>tr([h(name(r.account)),m(r.plus),m(r.minus),num(r.balance),r.last?m(r.last.actual):'—',r.last?num(r.diff):'—',flag(r.status),btn('check:'+r.account+':'+day,r.last?'重新核对':'对账')])) )+
    `<p class="footnote">差异 = 实点 − 账面。补录、更正账户或修改期初后，受影响的记录会标记“需复核”。对账不会自动改余额。</p>`+
    (records.length?head('当天对账记录')+table(['账户','登记日','当时账面','实点','当时差异','说明'],records.map(x=>tr([h(name(x.account)),x.at,m(x.expected),m(x.actual),num(x.actual-x.expected),`<div class="fdWrap">${h(x.note)}</div>`]))):'')
  }
  function due(){
    const block=(title,total,rows)=>head(title+' · '+m(total))+table(['类别','来源','交付或到期日','金额','查看'],rows.map(x=>tr([
      x.kind,h(x.name),(x.date||'—')+(x.late?'　<span class="neg">逾期</span>':''),num(x.amount),x.id?source(x.id,'原订单')+'　'+nav(x.page,'办理'):page(x.page,'去核对')
    ])))
    return `<p class="fdIntro">截至今天。预订待收按订单金额展示，未收款不算余额。门店应付已减同店可扣回金额。供应商留款、预付并非可用现金。</p>`+
      block('待支付',open.due,open.payable)+block('待收回',open.expected,open.receivable)+block('预付、留款和待扣回',open.held,open.credit)
  }
  function turnover(){
    const r=cashSummary(s,from,to)
    const inRange=x=>x.date>=from&&x.date<=to
    const profit=db.cashProfit??stats(db.orders.filter(inRange),[...db.expenses,...lossExpenses(db)].filter(inRange)).profit
    const values=[['期初资金',r.opening],['经营流入',r.income],['经营流出',-r.outgo],['经营净流入',r.net],['投入 / 取出净额',r.capital],['期末资金',r.closing],['同期经营利润（含未提货）',profit],['现金净流入减经营利润',r.net-profit]]
    const grouped=new Map()
    for(const x of r.rows){
      if(!grouped.has(x.date))grouped.set(x.date,{date:x.date,in:0,out:0,capital:0,transfer:0})
      const p=grouped.get(x.date)
      if(x.other)p.transfer-=x.amount
      else if(x.kind==='capital')p.capital+=x.amount
      else if(x.kind==='transit'){if(x.amount>0)p.in+=x.amount;else p.out-=x.amount}
      else if(x.key.startsWith('sale:')||x.key.startsWith('purchase:')&&x.amount>0)p.in+=x.amount
      else p.out-=x.amount
    }
    let end=r.closing
    const daily=[...grouped.values()].map(x=>{
      const data=tr([x.date,m(x.in),m(x.out),num(x.in-x.out),m(x.transfer),m(x.capital),num(end)])
      end-=x.in-x.out+x.capital
      return data
    })
    return `<div class="fdSplit"><div><h3>期间资金变化</h3>${values.map(([k,v])=>line(k,num(v))).join('')}</div>
      <div><h3>当前支付能力</h3>${line('当前账户合计',m(recent.closing))+line('待支付',m(open.due))+line('支付后剩余',num(liquid))+line('近 7 天经营流出',m(recent.outgo))+line('日均流出',enough?m(Math.round(recent.outgo/7)):'数据不足')+line('预计可覆盖',days)}
      <p>按最近 7 个自然日的已登记流出估算，未包含待收款和未发生的采购计划。刚开始记账时数据不足，仅作参考。</p></div></div>
      <p class="footnote">收付按实际日期归集，利润按交付日和成本归集。预付款、未售库存、待退款、门店账期和启用前的历史订单均可能造成差额。${page('profit','查看利润分析')}</p>
      ${head('每日现金流')+table(['日期','经营流入','经营流出','经营净额','内部转账','投入净额','日末余额'],daily)}`
  }
  function history(){
    const list=s.base.slice().sort((a,b)=>b.date.localeCompare(a.date))
    return `<p class="fdIntro">启用前的业务汇总仅用于核对。历史收付的到账日期和账户不完整，不计入账户流水。请把开始记账前各账户的实际余额录入“资金账户 → 设置”。</p>`+
      head('历史来源 · '+(s.baseCount??list.length)+' 项',btn('baseCsv','导出全部'))+
      table(['业务日期','类别','单据','原累计收付'],list.slice(0,100).map(x=>tr([x.date,typeText(x),h(x.title),m(x.amount)])))+
      '<p class="footnote">展示前 100 项，订单日期为交付日。启用后发生的尾款和退款仍按实际收付入账。</p>'
  }
  function accountForm(id){
    const a=s.accounts.find(x=>x.id===id)
    panel(a?'账户设置':'新增账户',`<div class="formgrid">
      <label class="field">账户名称<input name="name" required maxlength="30" value="${h(a?.name)}" placeholder="如 微信经营户"></label>
      <label class="field">账户类型<select name="type" ${a?'disabled':''}>${fundTypes.map(k=>option(k,k,a?.type)).join('')}</select></label>
      ${amount('opening','期初余额',a?a.opening/100:0,0)}</div>
      <p>填写该账户第一笔流水前的余额。修改期初会重算历史余额并提示复核。后续注资请点“投入 / 取出”。不需要填写卡号或密码。</p>`,
      v=>save('account',{account:a?.id||0,type:a?.type||v.type,name:v.name,opening:fen(v.opening)},'账户已保存'))
  }
  function defaults(){
    panel('默认入账账户',`<p>未单独选择账户时按以下规则登记。采购和门店结算按付款方式匹配。修改只影响后续收付。</p>
    <div class="formgrid">${Object.entries(fundRoutes).map(([k,title])=>{
      const type=k==='银行转账'?'银行卡':k
      return selector(k,title,s.defaults[k],fundTypes.includes(type)?s.accounts.filter(a=>a.type===type):s.accounts)
    }).join('')}</div>`,v=>save('routes',{defaults:Object.fromEntries(Object.keys(fundRoutes).map(k=>[k,+v[k]]))},'默认账户已更新'))
  }
  function transfer(internal){
    const nonce=crypto.randomUUID()
    panel(internal?'账户转账':'投入 / 取出',`<p>只登记已经完成的资金变动，不会操作微信或银行卡，不计入经营利润。</p><div class="formgrid">
      ${selector('account',internal?'转出账户':'资金账户')}
      ${internal?selector('other','转入账户',2):'<label class="field">类型<select name="sign"><option value="1">投入本金</option><option value="-1">取回本金</option></select></label>'}
      ${amount('amount',internal?'转账金额':'本金金额')}${calendar(today)}${note('说明或凭证号',!internal)}
      </div><div id="fdPreviewCash" class="fdIntro"></div>`,v=>{
        const value=fen(v.amount)*(internal?-1:+v.sign)
        if(internal&&v.account===v.other){q('#drawer .err').textContent='请选择不同的转出和转入账户';return}
        const direction=internal?h(name(+v.account))+' → '+h(name(+v.other)):h(name(+v.account))+(value>0?' 投入':' 取出')
        return confirmBox('确认登记',direction+'　'+m(Math.abs(value))+'<br>'+v.date+' · 请核实款项已实际收付。',()=>save(internal?'transfer':'capital',{account:+v.account,other:+v.other||0,date:v.date,amount:value,note:v.note,nonce},'已登记资金变动'),'确认入账')
      },'核对金额')
    const form=q('#drawer form')
    const preview=()=>{
      const v=Object.fromEntries(new FormData(form))
      if(valid(v.date))q('#fdPreviewCash').textContent='该日账面余额 '+m(balanceAt(s,+v.account,v.date).balance)
    }
    form.oninput=preview;preview()
  }
  async function checkDay(id,date){
    const r=reconcileDay(s,id,date)
    let changes=s.rows.filter(x=>x.date===date&&(x.account===id||x.other===id))
    if(db.cashState){
      try{changes=(await fetchRows('flow',1,{from:date,to:date,account:id},true)).journal.rows}
      catch(e){ctx.msg(e.message);return}
    }
    panel('每日对账',`<h3>${h(name(id))} · ${date}</h3>
      ${line('日初余额',m(r.balance-r.plus+r.minus))+line('当日流入',m(r.plus))+line('当日流出',m(r.minus))+line('日末账面余额',num(r.balance))}
      ${r.last?`<p>上次实点 ${m(r.last.actual)} · ${flag(r.status)} ${h(r.last.note)}</p>`:''}
      <div class="formgrid">${amount('actual','实际日末余额','',0)}<div class="field">实点差异<b id="fdDiff">—</b></div>${note('核对说明（有差异必填）',false)}</div>
      <p>核对后记录差异，不自动生成调整费用。检查原单、账户归属和期初后再复核。</p>
      ${changes.length<r.count?'<p>展示前 200 笔，全部金额已计入。可在资金流水按日期和账户导出明细。</p>':''}${table(['当日来源','变动'],changes.map(x=>tr([h(rowLabel(x)),num(x.account===id?x.amount:-x.amount)])))}`,
      v=>{ui.day=date;ui.tab='reconcile';return save('check',{account:id,date,stamp:r.stamp,expected:r.balance,actual:fen(v.actual),note:v.note},'已记录对账结果')},'登记对账')
    const input=q('#drawer [name=actual]')
    input.oninput=()=>{
      const d=fen(input.value)-r.balance
      q('#fdDiff').innerHTML=input.value?num(d):'—'
      q('#drawer [name=note]').required=!!d
    }
  }
  function detail(id){
    const x=(db.cashState?lastRows:s.rows).find(x=>x.id===id)
    if(!x)return ctx.msg('流水已变更，请刷新')
    const category=kind(x),sourceId=Number(x.key?.split(':')[1])
    const link=['sale','refund'].includes(category)?db.family?.bills.some(b=>b.id===sourceId)?page('family','查看订购收退款'):source(sourceId,'查看原订单'):({purchase:'purchase',batch:'purchase',trip:'fleet',wage:'motor',vehicle:'motor',store:'payout',expense:'finance'})[category]
    const routes=(s.moved||[]).filter(z=>z.row===id)
    const list=routes.map(r=>`<p>${r.at} · ${h(name(r.from))} → ${h(name(r.to))} · ${h(r.note)}</p>`).join('')
    const body=line('流水编号','#'+id)+line('资金日期',x.date)+line('记录日期',x.at)+line('类型',typeText(x))+line('来源',h(rowLabel(x)))+line('账户',h(name(x.account)))+
      line('金额',num(x.amount))+line('凭证 / 说明',h(x.ref||x.note||'—'))+
      (link?`<p>${link.startsWith('<')?link:page(link,'核对原始记录')}</p>`:'')+list
    panel('资金流水明细',body+(x.key?`<h3>更正账户</h3><p>只用于原业务记错账户，保留原金额与更正记录。支出和车次的更正记录一起移动。已有支付方式的凭证限同类型账户。实际调拨请用“账户转账”。</p>
      <div class="formgrid">${selector('account','实际收付账户',x.account,s.accounts.filter(t=>!x.method||t.type===(x.method==='银行转账'?'银行卡':x.method)))+note('更正原因')}</div>`:''),x.key?v=>save('assign',{row:id,account:+v.account,note:v.note},'已更正流水归属') :null,'更正归属')
  }
  function showAlerts(){
    panel('待核对事项',`${bad.map(x=>line(h(x.name)+' · 余额为负',num(balanceAt(s,x.id,today).balance))).join('')}
      <p>有收付的日期需要逐户核对。修改原记录后，请根据当天实际日末余额重新核对。</p>
      ${table(['账户','日期','状态','差额','办理'],alerts.map(x=>tr([h(name(x.account)),x.date,flag(x.status),x.diff===null?'—':m(x.diff),btn('check:'+x.account+':'+x.date,'对账')])))}`,null,'','',true)
    q('#drawer [class=scroll]')?.addEventListener('click',handle)
  }
  function handle(e){
    const k=e.target.closest('[data-fd]')?.dataset.fd
    if(!k)return
    const [cmd,v,date]=k.split(':'),id=+v
    if(cmd==='tab'){ui.tab=v;ui.page=1;render()}
    if(cmd==='account'){ui.tab='flow';ui.page=1;ui.type='';ui.term='';ui.account=id;render()}
    if(cmd==='new'||cmd==='edit')accountForm(id)
    if(cmd==='transfer'||cmd==='capital')transfer(cmd==='transfer')
    if(cmd==='defaults')defaults()
    if(cmd==='prev'||cmd==='next'){ui.page+=cmd==='prev'?-1:1;paintRows()}
    if(cmd==='check')checkDay(id,date)
    if(cmd==='alerts')showAlerts()
    if(cmd==='line')detail(id)
    if(db.cashState&&(cmd==='csv'||cmd==='baseCsv')){
      const params=snapshot(),base=cmd==='baseCsv'
      return ctx.exportPages(base?'期初参考':'资金流水',n=>fetchRows(base?'base':'flow',n,params,true),data=>{
        const {count,rows:items}=data.journal
        return {count,rows:base?[['日期','类别','来源','期初参考（元）'],...items.map(x=>[x.date,typeText(x),x.title,x.amount/100])]:[['编号','日期','类别','来源','记账账户','转入账户','金额（元）','内部转账（元）','凭证','登记日'],...items.map(x=>[x.id,x.date,typeText(x),rowLabel(x),name(x.account),name(x.other),x.other&&!ui.account?0:x.value/100,x.other?-x.amount/100:0,x.note||x.ref,x.at])]}
      })
    }
    if(cmd==='csv')csv([['编号','日期','类别','来源','记账账户','转入账户','金额（元）','内部转账（元）','凭证','登记日'],...matching().map(x=>[x.id,x.date,typeText(x),rowLabel(x),name(x.account),name(x.other),x.other&&!ui.account?0:x.value/100,x.other?-x.amount/100:0,x.note||x.ref,x.at])],'资金流水')
    if(cmd==='baseCsv')csv([['日期','类别','来源','期初参考（元）'],...s.base.map(x=>[x.date,typeText(x),x.title,x.amount/100])],'期初参考')
    if(cmd==='checkCsv')csv([['日期','账户','日末账面','实点金额','差异','状态','说明'],...s.accounts.map(a=>{
      const d=reconcileDay(s,a.id,ui.day)
      return [ui.day,a.name,d.balance/100,d.last?d.last.actual/100:'',d.diff==null?'':d.diff/100,d.status,d.last?.note||'']
    })],'每日对账-'+ui.day)
  }
  view.onclick=tools.onclick=handle
  render()
}
