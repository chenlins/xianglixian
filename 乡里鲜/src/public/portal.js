import {icon as I} from './icons.js'
const $=s=>document.querySelector(s)
const app=$('#app'),panel=$('#panel')
const book=/^\/(demo|live)\d*$/.test(location.pathname)?location.pathname.slice(1):'demo'
const mode=book.startsWith('live')?'live':'demo'
const regional=['31187','31188','32187','32188'].includes(location.port)
const cities={a:'成都',b:'上海',c:'深圳'}
const zones=new Map()
let lastEdge=''
function routing(){
  if(!regional)return ''
  const pick=sessionStorage.xlxZone
  return '<div class="wrap" style="display:flex;align-items:center;gap:8px;padding:6px 0;font-size:13px">模拟位置<select data-zone aria-label="模拟位置" style="width:auto;padding:4px 8px"><option value="">自动</option>'+
    Object.entries(cities).map(([k,v])=>'<option value="'+k+'" '+(k===pick?'selected':'')+'>'+v+'</option>').join('')+
    '</select><span data-site style="margin-left:auto">'+lastEdge+'</span></div>'
}
if(regional)document.addEventListener('change',e=>{
  if(!e.target.matches('[data-zone]'))return
  sessionStorage.xlxZone=e.target.value
  const text=document.querySelector('[data-site]')
  if(text)text.textContent='下次请求自动调度'
})
let companies=[]
function companyMenu(){
  if(!companies.length||companies.length===1&&companies[0].name==='乡里鲜')return ''
  return '<div class="wrap" style="display:flex;gap:12px;align-items:center;padding:8px 0"><small>当前公司</small><select aria-label="切换公司" data-company style="width:auto;max-width:72%;padding:4px 10px">'+companies.map(c=>'<option value="'+h(c.id)+'" '+(c.id===book?'selected':'')+'>'+h(c.name)+'</option>').join('')+'</select></div>'
}
if(/^\/(?:live\d*|demo\d+)?$/.test(location.pathname)){
  fetch('/companies/'+mode).then(r=>r.json()).then(data=>{
    companies=data.rows||[]
    const header=document.querySelector('#app header')
    if(header&&!header.querySelector('[data-company]'))header.insertAdjacentHTML('beforeend',companyMenu())
  }).catch(()=>{})
  document.addEventListener('change',e=>{
    if(e.target.matches('[data-company]')&&companies.some(c=>c.id===e.target.value))location.assign(e.target.value==='demo'?'/':'/'+e.target.value)
  })
}
const h=v=>String(v??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]))
const money=v=>'¥'+(v/100).toFixed(2)
const day=d=>d.slice(5).replace('-','月')+'日'
const time=d=>new Date(d).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
const state={unpaid:'待确认收款',paid:'待分货',packed:'待到店',ready:'待提货',done:'已提货',cancel:'已取消',refund:'已退款'}
const badge=k=>`<span class="status ${k}">${state[k]}</span>`
const btn=(act,txt,kind='',attr='')=>`<button type="button" class="${kind}" data-do="${act}" ${attr}>${txt}</button>`
const iconButton=(act,i,title,cls='')=>btn(act,I(i,20),'square '+cls,`aria-label="${title}" title="${title}"`)
const brand=(title='',actions='')=>`<header><div class="wrap line">
  <div class="logo"><img src="/logo.svg" alt="">乡里鲜${title?`<span>${title}</span>`:''}</div>
  <div class="tools">${title==='本机入口'?'':`<small class="edition ${mode}">${mode==='demo'?'演示':'正式'}</small>`}${actions}</div>
</div>${title==='本机入口'?'':companyMenu()+routing()}</header>`
const blank=(icon,title,text='',extra='')=>`<div class="empty">${I(icon,38)}<h3>${h(title)}</h3><p>${h(text)}</p>${extra}</div>`
let timeout
function toast(txt){
  const t=$('#toast')
  t.textContent=txt;t.classList.add('on')
  clearTimeout(timeout);timeout=setTimeout(()=>t.classList.remove('on'),3000)
}
function show(title,body,footer='',form=''){
  panel.innerHTML=`<form data-form="${form}"><div class="line panelHead"><h2 id="panelTitle">${title}</h2>${iconButton('close','X','关闭')}</div><div class="scroll">${body}</div><div class="bottom"><div id="error" role="alert"></div>${footer}</div></form>`
  if(!panel.open)panel.showModal()
  panel.querySelector('.scroll').scrollTop=0
}
panel.addEventListener('close',()=>{if(!panel.open)panel.replaceChildren()})
function close(){panel.close()}
function warn(e){
  const msg=e.message==='Failed to fetch'?'连接中断，请检查乡里鲜服务是否启动':e.message
  if(panel.open)$('#error').textContent=msg
  else if($('.loading'))app.innerHTML=blank('WifiOff','暂时无法连接',msg,btn('reload','重新连接','solid'))
  else toast(msg)
}
let busy=false
async function run(fn){
  if(busy)return
  busy=true
  if(panel.open)$('#error').textContent=''
  try{await fn()}catch(e){warn(e)}finally{busy=false}
}
async function api(op,p={}){
  const zone=regional&&(sessionStorage.xlxZone||zones.get(p.store||p.point))
  const headers={'Content-Type':'application/json'}
  if(zone&&Object.hasOwn(cities,zone))headers['X-XLX-Zone']=zone
  const r=await fetch('/api/'+book,{method:'POST',headers,body:JSON.stringify({...p,op}),signal:AbortSignal.timeout(regional&&op==='submit'?34000:12000)})
  const result=await r.json()
  if(regional){
    for(const point of result.stores||[])if(point.zone)zones.set(point.id,point.zone)
    const site=r.headers.get('x-xlx-site')
    if(Object.hasOwn(cities,site))lastEdge='最近接入 · '+cities[site]
    const text=document.querySelector('[data-site]')
    if(text)text.textContent=lastEdge
  }
  if(!r.ok)throw Object.assign(Error(result.error||'请刷新后重试'),{status:r.status})
  return result
}
function listen(click,submit,refresh){
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-do]')
    if(!b)return
    const [act,...args]=b.dataset.do.split(':')
    if(act==='close')return close()
    if(act==='reload')return location.reload()
    run(()=>click(act,...args))
  })
  document.addEventListener('submit',e=>{
    e.preventDefault()
    const f=e.target
    run(()=>submit(f.dataset.form,Object.fromEntries(new FormData(f))))
  })
  const auto=()=>{
    if(!document.hidden&&!busy&&(!panel.open||panel.querySelector('[data-form^="detail:"]'))&&!document.activeElement.matches('input,select,textarea'))run(refresh)
  }
  window.addEventListener('focus',auto)
  setInterval(auto,6000)
}
export {supportBox,issueForm,issueArgs,withdrawBox}
import {lossFields,bindLoss,lossArgs} from './lossform.js'
export function lossForm(o){
  const list=o.lossOptions.map(p=>({...p,order:o.id}))
  show('上报配送货损',lossFields(list,h)+'<p class="notice">同一商品可分开报补送和退款，各项数量请勿重复填写。核实期间暂停提货。</p>','<button class="solid wide">提交上报</button>','lossReport')
  bindLoss(panel,list)
  panel.lossList=list
}
export const submitLoss=f=>lossArgs(panel.lossList,f)
function supportBox(o,store=false){
  const entries=o.requests||[]
  const current=entries.find(r=>r.active)
  const action=current?'':o.options?.length?btn('issue:'+o.id,store?'其他到货问题':'申请售后','outline wide'):''
  return `<div class="supportBox">${o.qualityNotice?`<div class="warning">${h(o.qualityNotice)}</div>`:o.blocked&&!o.pickup?.late&&!o.pickup?.transfer?'<div class="warning">门店正在核对异常，暂缓交付。</div>':''}
   ${(o.lossGroups||[]).map(g=>`<p class="notice"><b>${h(g.text)}</b></p>`).join('')}
   ${(o.losses||[]).map(r=>`<div class="caseCard"><b>${r.batchId?'联合单 HD'+r.batchId+' · ':''}${h(r.text)}</b><p>${h(r.at)}　${h(r.reply)}</p>${r.canReceive?btn('lossSign:'+r.id,'核对并签收补送','solid wide'):''}</div>`).join('')}
   ${o.lossOptions?.length?btn('lossReport:'+o.id,'上报配送货损','outline wide'):''}
   ${o.trace?.length?`<h3>商品溯源</h3>${o.trace.map(v=>`<p class="notice">${h(v)}</p>`).join('')}`:''}
   ${entries.map(r=>`<div class="caseCard">
    <div class="line"><b>${r.kind} #${r.id}</b><span class="status ${r.active?'packed':'done'}">${r.label}</span></div>
    <small>${h(r.product)}</small>
    ${r.events.map(e=>`<div class="caseLine"><small>${time(e.created)} · ${e.label}</small><div>${h(e.note)}</div></div>`).join('')}
    ${r.state==='open'?btn('withdraw:'+o.id,'撤回申请','text'):''}</div>`).join('')}${action}</div>`
}
function issueForm(o,store=false){
  const reasons=store?[['missing','数量不足'],['damage','商品破损'],['wrong','货品不符'],['delay','配送延误']]:[['refund','退货退款'],['replace','补发'],['exchange','换货'],['other','其他售后']]
  show(store?'其他到货问题':'申请售后',`<input type="hidden" name="id" value="${o.id}">
    <div class="fields"><label>商品<select name="line" required>${o.options.map(x=>`<option value="${x.index}">${h(x.title)}</option>`).join('')}</select></label>
    <label>类型<select name="reason">${reasons.map(([key,t])=>`<option value="${key}">${t}</option>`).join('')}</select></label>
    <label>涉及数量 <span id="countHelp"></span><input name="qty" type="number" required></label>
    <label>情况说明<input name="note" maxlength="200" required placeholder="${store?'说明实际收到的货物和差异':'说明问题和处理期望'}"></label></div>
    <p class="notice">${store?'该单将暂停交付，后台处理后请重新清点。':'提交仅登记申请，商家核实后办理。请在订单详情查看进度。'}</p>`,
    '<button class="solid wide">确认提交</button>','issue')
  const sel=panel.querySelector('[name=line]'),q=panel.querySelector('[name=qty]')
  const reset=()=>{
    const item=o.options.find(x=>x.index===+sel.value)
    q.min=q.step=item.whole?1:.001;q.max=item.max;q.value=Math.min(1,item.max)
    $('#countHelp').textContent='（'+item.unit+'，最多 '+item.max+'）'
  }
  sel.onchange=reset;reset()
}
function issueArgs(f){return {...f,id:+f.id,line:+f.line,qty:+f.qty}}
function withdrawBox(o){
  show('撤回这次申请？','<p>撤回后仍会保留记录，尚未处理的申请可以重新提交。</p>',btn('undoIssue:'+o.id,'确认撤回','solid wide'))
}
function ticket(o){
  return `<ul class="items">${o.lines.map(l=>`<li class="line"><b>${h(l.name)}</b><span>${h(l.description)}</span></li>`).join('')}</ul>`
}
export function pin(p){
  const loc=p?.location
  if(!loc)return ''
  const label=p.store||p.name||'自提门店'
  const href='https://uri.amap.com/marker?position='+loc.lng+','+loc.lat+'&coordinate=gaode&name='+encodeURIComponent(label)+'&callnative=1'
  return '　<a style="color:#087b60" href="'+h(href)+'" target="_blank" rel="noopener noreferrer">高德地图 ↗</a>'
}
export {I,$,app,panel,book,h,money,day,time,state,badge,btn,iconButton,brand,blank,toast,show,close,warn,run,api,listen,ticket}

