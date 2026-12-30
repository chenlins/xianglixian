import {h,tag,stamp} from './session.js'
const book=location.hash.slice(7),root=document.getElementById('app')
const styles=document.createElement('link')
styles.href='/quick.css';styles.rel='stylesheet';document.head.append(styles)
const money=n=>'¥'+(n/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})
const states={unpaid:'待收款',paid:'待分货',packed:'待提货',done:'已提货',cancel:'已取消',refund:'已退款'}
const cashStates={wait:'待支付',queued:'排队中',pending:'处理中',posted:'已入账',review:'待核实',closed:'已关闭',reverse:'冲退中',reversed:'已冲退'}
const option=([v,t])=>`<option value="${h(v)}">${h(t)}</option>`
let kind='orders',previous=[],cursor,rev,next,query={},busy=false,stores=[]
const $=q=>root.querySelector(q)
const tabs={orders:'订单明细',stock:'批次库存',cash:'微信收退款'}
root.innerHTML=`<section class="fast">
<div class="fastTop"><a href="/" class="fastBack">‹　返回后台</a><b>${h(tag(book))}</b></div>
<div class="fastHead"><div><h1>经营快查</h1><p>按需获取数据　·　金额单位为元</p></div><button class="sync">刷新数据</button></div>
<div class="fastTabs">${Object.entries(tabs).map(([v,t])=>`<button data-tab="${v}">${t}</button>`).join('')}</div>
<form><label>订单编号<input name="id" placeholder="XL 单号或数字" maxlength="24"></label><label>自提门店<select name="store"><option value="">全部门店</option></select></label>
<label>订单状态<select name="state"><option value="">全部状态</option>${Object.entries(states).map(option).join('')}</select></label>
<label>提货日期从<input name="from" type="date"></label><label>至<input name="to" type="date"></label>
<button class="go">查询</button><button type="reset">清空</button></form>
<div class="fastInfo"><span role="status"></span><button class="sum">汇总筛选结果</button></div>
<div class="numbers"></div><div class="fastTable"></div>
<div class="fastFoot"><label>每页 <select class="size"><option>20</option><option>50</option><option>100</option></select> 条</label>
<div><button class="prev">上一页</button><b class="page"></b><button class="next">下一页</button></div></div></section>`
const info=$('[role=status]'),form=$('form')
function buttons(){
  for(const b of root.querySelectorAll('button,select,input'))b.disabled=busy
  $('.prev').disabled=busy||!previous.length
  $('.next').disabled=busy||next==null
  $('.sum').disabled=busy||rev==null
}
async function read(values){
  const r=await fetch('/query/'+book+'?'+new URLSearchParams(values),{cache:'no-store'})
  const data=await r.json()
  if(!r.ok)throw Error(data.error||'查询失败')
  return data
}
function draw(rows){
  const heads={orders:['订单 / 提货日期','顾客 / 门店','商品','状态','订单金额','退款','净销售额','订单利润'],
    stock:['商品','批次','入库日期','有效期至','账面库存','预占','可用量','单位成本','状态'],
    cash:['业务单号','微信业务流水号','类型','金额','状态','创建时间','最后更新','异常说明']}
  const body=rows.map(x=>{
    const cells=kind==='orders'?[[x.no,x.date],[x.customer,stores.find(s=>s.id===x.store)?.name],x.lines,states[x.status],money(x.amount),money(x.returned),money(x.net),money(x.profit)]:
      kind==='stock'?[x.name,x.batch,x.date,x.expiry||'未设置',x.qty+x.unit,x.reserved+x.unit,x.free+x.unit,money(x.cost),x.state]:
      [x.label,x.number,x.kind==='pay'?'收款':'退款',money(x.amount),cashStates[x.status]||x.status,stamp(x.created),stamp(x.updated),x.err||'—']
    return '<tr>'+cells.map(c=>'<td>'+(Array.isArray(c)?c.map(h).join('<br>'):h(c))+'</td>').join('')+'</tr>'
  }).join('')
  $('.fastTable').innerHTML=rows.length?'<table><thead><tr>'+heads[kind].map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table>':'<div class="emptyFast">暂无符合条件的记录</div>'
  $('.page').textContent='第 '+(previous.length+1)+' 页'
}
async function load(reset=true,direction=0){
  if(busy)return
  busy=true
  if(reset){
    previous=[];rev=cursor=next=undefined
    query=kind==='orders'?Object.fromEntries(new FormData(form)):{}
    $('.numbers').replaceChildren()
    $('.fastTable').replaceChildren()
    $('.page').textContent=''
  }
  const target=direction===1?next:direction===-1?previous.at(-1):cursor
  buttons()
  info.textContent='读取中…'
  try{
    const data=await read({...query,kind,limit:$('.size').value,...(rev==null?{}:{rev}),...(target==null?{}:{after:target})})
    stores=data.stores
    const s=form.elements.store,chosen=s.value
    s.innerHTML='<option value="">全部门店</option>'+stores.map(x=>option([x.id,x.name])).join('')
    s.value=chosen
    if(direction===1)previous.push(cursor)
    else if(direction===-1)previous.pop()
    rev=data.rev;next=data.next;cursor=target
    draw(data.rows)
    info.textContent='版本 '+rev+'　·　本页 '+data.rows.length+' 条'+(data.cached?'　·　缓存命中':'')+(kind==='stock'?'　·　合计各仓，已扣预占并排除隔离和过期批次':'')
  }catch(e){info.textContent=e.message}
  finally{busy=false;buttons()}
}
function openTab(t){
  kind=t
  for(const b of root.querySelectorAll('[data-tab]'))b.setAttribute('aria-pressed',String(b.dataset.tab===kind))
  form.hidden=$('.sum').hidden=t!=='orders'
  load()
}
$('.sum').onclick=async()=>{
  busy=true;buttons();info.textContent='正在统计全部匹配订单…'
  try{
    const {summary:s,cached}=await read({...query,rev,kind:'summary'})
    info.textContent='共 '+s.orders+' 笔，含 '+s.active+' 笔有效订单。订单利润未扣日常开支和独立配送费用。'+(cached?'（缓存命中）':'')
    $('.numbers').innerHTML=Object.entries({销售额:s.gross,退款:s.returned,净销售额:s.net,采购成本:s.purchase,包装成本:s.packaging,门店佣金:s.fee,订单利润:s.profit}).map(([k,v])=>`<div>${k}<strong>${money(v)}</strong></div>`).join('')
  }catch(e){info.textContent=e.message}finally{busy=false;buttons()}
}
form.onsubmit=e=>{e.preventDefault();load()}
form.onreset=()=>setTimeout(()=>load(),0)
for(const b of root.querySelectorAll('[data-tab]'))b.onclick=()=>openTab(b.dataset.tab)
$('.prev').onclick=()=>load(false,-1)
$('.next').onclick=()=>load(false,1)
$('.sync').onclick=$('.size').onchange=()=>load()
window.addEventListener('hashchange',()=>location.reload())
openTab(kind)
