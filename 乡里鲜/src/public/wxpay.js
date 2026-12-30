import {post} from './session.js'
import {dateStr,shift} from './domain.js'
export const online=(b,id)=>b.paidOnline?.includes('sale:'+(b.orders.find(o=>o.id===id)?.family?.bill||id))||!!b.funds?.events?.some(e=>e.key==='sale:'+(b.orders.find(o=>o.id===id)?.family?.bill||id)&&e.method==='微信'&&/^P[0-9a-f]{28}$/.test(e.ref))
const labels={posted:'已入账',wait:'待支付',pending:'退款处理中',queued:'待提交退款',closed:'已关闭',review:'异常待查',reverse:'正在冲退',reversed:'已冲退'}
const title=t=>t.kind==='pay'?(t.parent?'称重补款':'收款'):'退款'
const time=t=>new Date(Date.parse(t)+28800000).toISOString().slice(0,19).replace('T',' ')
let close=()=>{},memory={}
export const closePay=()=>close()
export function mountPay({book,rev,esc:h,money,table,panel,drawer,confirmBox,commit,msg,warn,icon:I,checkUpdates}){
  close()
  const target=document.querySelector('#view'),bar=document.querySelector('#wxPayActions'),api='/wxpay/'+book
  const now=dateStr(),test=book.startsWith('demo')
  const s=memory[book]??={tab:'all',q:'',day:test?now:shift(now,-1),page:0}
  let data,ended=false,loading=false,last=''
  const m=n=>money(n,true)
  const btn=(action,label,cls='link')=>`<button type="button" data-wp="${action}" class="${cls}">${label}</button>`
  const explain=t=>t.err||(t.status==='wait'?'等待付款，可主动查单':t.status==='queued'?'申请已保存，等待微信受理':t.status==='pending'?'微信已受理，等待确认':labels[t.status])
  const issue=t=>!!t.err||['reverse','review'].includes(t.status)
  const pick=()=>data.rows.filter(t=>(s.tab==='all'||s.tab==='issues'&&issue(t)||s.tab==='pending'&&['wait','pending','queued'].includes(t.status)||s.tab===t.kind)&&[t.label,t.number,t.channel,t.parent,t.oid].join(' ').toLowerCase().includes(s.q.trim().toLowerCase()))
  const badge=t=>`<span class="badge ${issue(t)?'refund':t.status==='posted'?'done':t.status==='closed'?'cancel':'unpaid'}">${h(labels[t.status])}</span>`
  function rows(){
    const items=pick()
    if(s.page*25>=items.length)s.page=0
    const view=target.querySelector('#wpRows')
    view.innerHTML=table(['创建时间','订单号 / 操作','商户单号','交易金额','状态','操作'],items.slice(s.page*25,s.page*25+25).map(t=>`<tr>
      <td>${time(t.created)}</td><td><b>${h(t.label)}</b><small class="block">${title(t)}${t.subscription?' · <button type="button" class="link" data-act="go" data-page="family">订购收退</button>':''}</small></td>
      <td>${btn('info:'+t.number,h(t.number),'numberlink')}</td>
      <td class="num ${t.kind==='refund'?'neg':''}">${t.kind==='refund'?'−':''}${m(t.amount)}</td>
      <td>${badge(t)}${t.err?'<small class="block neg wpProblem">'+h(t.err)+'</small>':''}</td>
      <td>${btn('info:'+t.number,'明细')}${t.remaining?btn('refund:'+t.number,'原路退款','link danger'):['posted','closed','reversed'].includes(t.status)?'':btn('query:'+t.number,'查单')}</td></tr>`))+
      `<div class="bar"><small>共 ${items.length} 笔　·　第 ${s.page+1} 页</small><div class="actions">${s.page?btn('prev','上一页',''):''}${items.length>(s.page+1)*25?btn('next','下一页',''):''}</div></div>`
  }
  function render(){
    const all=data.rows,success=all.filter(t=>['posted','reverse','reversed'].includes(t.status))
    const sum=k=>success.filter(t=>t.kind===k).reduce((n,x)=>n+x.amount,0)
    const report=data.reports.find(r=>r.day===s.day)
    const alertCount=all.filter(issue).length
    const tags=[['all','全部交易'],['pay','收款'],['refund','退款'],['pending','处理中'],['issues','异常 '+alertCount]]
    bar.innerHTML=btn('refresh',I('RefreshCw',16)+'刷新','')+btn('bill','核对账单','primary')
    const live=data.mode==='wechat'
    target.innerHTML=`<section class="wpBoard"><div class="wpHead"><h2>${live?'微信支付 · 正式通道':data.mode==='off'?'尚未启用微信支付':'微信支付 · 模拟通道'}</h2>
      <small>${live?'只以验签通知或查单结果确认':data.mode==='off'?'仅保留线下收付，请勿使用测试凭证':'仅限演示账本，模拟扣款与退款均不涉及真钱'}</small></div>
      <div class="wpTotals">${[['累计已收',m(sum('pay'))],['累计已退',m(sum('refund'))],['收退净额',m(sum('pay')-sum('refund'))],['待处理退款',all.filter(t=>t.kind==='refund'&&['pending','review','queued'].includes(t.status)).length+' 笔']].map(([key,value])=>'<div><small>'+key+'</small><strong>'+value+'</strong></div>').join('')}</div>
      <div class="wpBill"><b>交易对账</b><input id="wpDate" aria-label="交易账单日期" type="date" max="${test?now:shift(now,-1)}" value="${h(s.day)}">
      ${report?`<span class="${report.diff.length?'neg':'wpOk'}">${report.diff.length?report.diff.length+' 项差异':'已核平'} · ${report.count} 笔</span><span>渠道净额 ${m(report.paid-report.refunded)}</span><small>${time(report.at)} 核对</small>`:'<small>所选日期暂无结果，点击“核对账单”查询。</small>'}
      ${btn('reports','对账记录')}</div>
      ${report?.diff.length?'<div class="wpAlert">'+report.diff.map(e=>h(e.number)+'　'+h(e.reason)).join('<br>')+'</div>':''}
      </section><section class="wpBoard"><div class="bar"><div class="tabs">${tags.map(([k,l])=>btn('tab:'+k,l,s.tab===k?'chosen':'')).join('')}</div>
      <input id="wpQuery" aria-label="查询支付单" type="search" value="${h(s.q)}" placeholder="订单号、支付单号或微信单号"></div><div id="wpRows"></div></section>
      <p class="footnote">${test?'在小程序演示账本提交预订，打开订单详情模拟支付。可在交易明细中重放通知，检查是否重复入账。':'实际支付确认后才记账。退款受理期间请勿另行转账。'} 自动对账只核对渠道交易和本地流水，银行到账、手续费及提现仍需核对。</p>`
    rows()
    target.querySelector('#wpQuery').oninput=e=>{s.q=e.target.value;s.page=0;rows()}
    target.querySelector('#wpDate').onchange=e=>{if(e.target.value){s.day=e.target.value;render()}}
  }
  async function reload(action='list',number='',quiet=false){
    if(loading||ended)return
    loading=true
    try{
      const value=await post(api,{action,number,day:s.day})
      if(ended||!target.isConnected)return
      const key=JSON.stringify(value)
      if(quiet&&(last===key||drawer.open||target.contains(document.activeElement)))return
      data=value;last=key
      if(action!=='list')msg(action==='bill'?'对账检查已完成':action==='replay'?'已重放通知，请核对流水':'已核对渠道状态')
      render()
      if(value.rev!==rev)checkUpdates()
    }catch(e){if(!ended&&!quiet)warn(e.message)}
    finally{loading=false}
  }
  function info(t){
    panel(title(t)+'明细',`<div class="wpDetails">${badge(t)}<h2>${m(t.amount)}</h2><p>${h(explain(t))}</p>
      ${[['订单',t.label],['商户单号',t.number],['原支付单',t.parent],['微信单号',t.channel],['创建时间',time(t.created)],['最近处理',time(t.updated)],['异常重试次数',t.tries]].filter(x=>x[1]!=null).map(([k,v])=>'<div><small>'+k+'</small><div>'+h(v)+'</div></div>').join('')}
      <div class="actions">${t.remaining?btn('refund:'+t.number,'原路退款','danger'):''}
      ${t.status==='wait'?btn('close:'+t.number,'查单并关闭未付交易',''):''}
      ${!['posted','reversed','closed'].includes(t.status)?btn('query:'+t.number,'主动查单',''):''}
      ${test&&t.status==='posted'?btn('replay:'+t.number,'重放测试通知',''):''}</div></div>`,null)
  }
  function refund(t){
    if(!t.remaining||data.rev!==rev){warn('账本已更新，请刷新后再操作');return checkUpdates()}
    panel('微信原路退款',`<div class="wpDetails"><b>${h(t.label)}</b><p>剩余可退 ${m(t.remaining)}。${test?'本次为模拟退款。':'将请求微信原路退款，请勿再向顾客手工转账。'}</p>
    <label class="field">本次退款（元）<input required name="amount" type="number" min="0.01" step="0.01" max="${t.remaining/100}"></label>
    <small>小于余额时按退差价处理。退指定商品和数量请在订单管理使用“退货退款”。退清余额默认回库。</small>
    <label><input name="lost" type="checkbox"> 全退时商品报损，不回库</label><label><input name="materialsLost" type="checkbox"> 全退时耗材不回库</label></div>`,v=>{
      const amount=Math.round(+v.amount*100)
      if(amount<t.remaining&&(v.lost||v.materialsLost))return warn('部分退差价不调整库存，请取消报损勾选')
      confirmBox('确认原路退款',h(t.label)+'　'+m(amount)+'<br>提交后请等待微信确认。',()=>commit({op:'refund',id:t.oid,amount,lost:!!v.lost,materialsLost:!!v.materialsLost}),'确认提交',true)
    },'核对退款')
  }
  function click(e){
    const button=e.target.closest('[data-wp]')
    if(!button||ended)return
    const [k,id]=button.dataset.wp.split(':'),t=data?.rows.find(x=>x.number===id)
    if(k==='refresh')return reload()
    if(k==='bill')return reload('bill')
    if(k==='tab'){s.tab=id;s.page=0;return render()}
    if(['prev','next'].includes(k)){s.page+=k==='prev'?-1:1;return rows()}
    if(k==='reports')return panel('交易对账记录',table(['账单日','笔数','收款','退款','差异'],data.reports.map(x=>`<tr><td>${btn('day:'+x.day,h(x.day))}</td><td>${x.count}</td><td>${m(x.paid)}</td><td>${m(x.refunded)}</td><td>${x.diff.length}</td></tr>`)),null,'','',true)
    if(k==='day'){drawer.close();s.day=id;return render()}
    if(k==='info')return info(t)
    if(k==='refund')return refund(t)
    if(['close','query','replay'].includes(k)){drawer.close();return reload(k,id)}
  }
  const timer=setInterval(()=>{if(!document.hidden&&!drawer.open&&!document.querySelector('#ask').open)reload('list','',true)},5000)
  document.addEventListener('click',click)
  close=()=>{ended=true;clearInterval(timer);document.removeEventListener('click',click)}
  target.innerHTML='<section class="blank">正在读取微信交易…</section>'
  reload()
}
