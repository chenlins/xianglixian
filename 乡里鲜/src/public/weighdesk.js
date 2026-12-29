import {scaleInfo,weighPreview,blockedWeight,units} from './weight.js'
import {total} from './domain.js'
import {online} from './wxpay.js'
import {fundPicker} from './cashdesk.js'
const m=n=>'¥'+(n/100).toFixed(2)
const time=s=>new Date(Date.parse(s)+28800000).toISOString().slice(0,16).replace('T',' ')
const act=(key,id,title,cls='link')=>`<button type="button" class="${cls}" data-act="${key}" data-id="${id}">${title}</button>`
const tag=w=>`<span class="badge ${w.state==='settled'?'done':w.state==='back'?'refund':'unpaid'}">${w.label}</span>`
export function scaleFields(p,enable){
  const unit=p.scale?.unit||(units.includes(p.unit)?p.unit:'斤')
  const each=p.scale?.each||(unit===p.unit?1:5)
  return `<div class="wide wgConfig">
    <label class="check"><input type="checkbox" name="useScale" ${p.scale||enable?'checked':''}>称重销售 · 先按预估价收款</label>
    <div id="wgRule" hidden><div class="formgrid">
      <label class="field">称重单位<select name="scaleUnit">${units.map(u=>'<option '+(u===unit?'selected':'')+'>'+u+'</option>').join('')}</select></label>
      <label class="field">每基础单位预估重量<input name="scaleEach" type="number" min="0.001" step="0.001" max="99999" value="${each}"></label>
      <label class="field wide">每称重单位售价（元）<input name="scaleRate" type="number" min="0.01" step="0.01" placeholder="输入后自动换算上方散卖价"></label>
    </div><output id="wgRate"></output>
    <small>仅散卖生效，固定包装仍按原价。按只进货保留每只成本，按斤进货按实重出库。最终按散卖价和预估重量的比例核算。</small></div>
  </div>`
}
export function bindScale(drawer){
  const f=drawer.querySelector('form').elements
  const note=drawer.querySelector('#wgRate'),box=drawer.querySelector('#wgRule')
  const refresh=e=>{
    const on=f.useScale.checked,unit=f.unit.value.trim()
    box.hidden=!on
    for(const x of [f.scaleEach,f.scaleUnit,f.scaleRate])x.disabled=!on
    if(!on)return
    const byWeight=units.includes(unit)
    if(byWeight){f.scaleUnit.value=unit;f.scaleEach.value=1}
    f.scaleEach.readOnly=byWeight
    const each=Number(f.scaleEach.value),u=f.scaleUnit.value,rate=f.scaleRate
    if(e?.target===rate&&+rate.value>0&&each)f.price.value=(Math.round(Math.round(+rate.value*100)*Math.round(each*1000)/1000)/100).toFixed(2)
    else if(e?.target!==rate)rate.value=each&&+f.price.value?(+f.price.value/each).toFixed(2):''
    note.textContent=each&&+f.price.value?'每'+(unit||'份')+'预收 '+m(Math.round(+f.price.value*100))+' · '+each+u+' · 折合约 '+m(+f.price.value*100/each)+'/'+u:'请填写预估重量和散卖价'
  }
  for(const x of [f.unit,f.useScale,f.price,f.scaleEach,f.scaleUnit,f.scaleRate])x.addEventListener('input',refresh)
  refresh()
}
export function weightDetail(o,h){
  const w=scaleInfo(o)
  if(!w)return ''
  return `<div class="wgNote"><div class="between"><b>称重结算　${w.label}</b> ${w.delta?m(Math.abs(w.delta)):''}</div>
  ${w.rows.map(r=>`<p>${h(r.name)} · 预估 ${r.estimate}${r.unit} ${m(r.before)}${r.actual?' → 实称 '+r.actual+r.unit+' '+m(r.after):''}</p>`).join('')}
  ${w.at?'<small>'+time(w.at)+'　'+h(o.weigh.note)+'</small>':''}
  ${o.status==='paid'&&blockedWeight(o)?act('weightForm',o.id,w.state==='new'?'录入实重':'查看差额'):''}</div>`
}
let filter='all',query='',store=''
export function mountWeigh({db,h,no,storeName,table,book}){
  const section=document.querySelector('#view')
  const all=db.orders.filter(o=>['paid','packed','done','refund'].includes(o.status)&&o.lines.some(l=>l.scale))
    .map(o=>({o,w:scaleInfo(o)})).map(x=>({...x,tab:x.o.status==='refund'?'closed':x.w.state}))
  all.sort((a,b)=>Number(blockedWeight(b.o)&&b.tab!=='closed')-Number(blockedWeight(a.o)&&a.tab!=='closed')||b.o.id-a.o.id)
  const amount=state=>m(Math.abs(all.reduce((s,x)=>s+(x.tab===state?x.w.delta:0),0)))
  const enabled=db.products.filter(p=>p.enabled&&p.scale)
  const actions=`<button type="button" data-act="go" data-page="products">商品设置</button>`
  if(store&&!db.stores.some(s=>s.id===+store))store=''
  const setup=`<div class="wgStart"><h2>先设置称重商品</h2><p>在商品编辑页启用称重。比如每只预估 5 斤、每斤 30 元，顾客先支付 150 元。已提交的旧订单保留原价。</p>
    ${db.products.some(p=>p.id==='chicken')?act('weighChicken',0,'设置土鸡称重','primary'):actions}</div>`
  section.innerHTML=`<section class="wgPage">
    <div class="wgTotals"><div><small>待称重</small><strong>${all.filter(x=>x.tab==='new').length} 单</strong></div>
    <div><small>待补款</small><strong>${amount('due')}</strong></div><div><small>待退差价</small><strong>${amount('back')}</strong></div>
    <div><small>已启用称重</small><strong>${enabled.length} 款</strong></div></div>
    ${!enabled.length?setup:''}
    <div class="bar"><div id="wgTabs" class="tabs"></div>
    <select id="wgStore" aria-label="自提门店"><option value="">全部门店</option>${db.stores.map(x=>`<option value="${x.id}" ${+store===x.id?'selected':''}>${h(x.name)}</option>`).join('')}</select>
    <input id="wgSearch" aria-label="搜索称重订单" type="search" value="${h(query)}" placeholder="订单号、客户或商品"></div>
    <div id="wgList"></div></section><p class="footnote">仅显示已收款的称重订单。每行填写该行商品的总净重。补退完成后再分货、发车。${book.startsWith('demo')?'当前为演示账本，不涉及真实扣款。':''}</p>`
  const tabs=section.querySelector('#wgTabs'),list=section.querySelector('#wgList')
  let page=0
  function paint(){
    tabs.innerHTML=[['all','全部'],['new','待称重'],['due','待补款'],['back','待退款'],['settled','已结清'],['closed','已全退']].map(([k,l])=>`<button type="button" data-wtab="${k}" class="${k===filter?'chosen':''}">${l}</button>`).join('')
    const filtered=all.filter(({o,tab})=>(filter==='all'||tab===filter)&&(!store||o.store===+store)&&[no(o),o.customer,...o.lines.map(l=>l.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
    const limit=20
    const lines=filtered.slice(page*limit,page*limit+limit).map(({o,w,tab})=>{
      const channel=online(db,o.id)?'微信原单':'线下收付'
      const action=tab==='new'?'录入实重':tab==='settled'||tab==='closed'?'订单详情':online(db,o.id)?'查看进度':'登记差额'
      const cell=f=>w.rows.map(r=>'<div>'+f(r)+'</div>').join('')
      return `<tr><td>${act('detail',o.id,no(o))}<small class="block">${o.date}</small></td>
      <td>${h(o.customer)}<small class="block">${storeName(o.store)}</small></td>
      <td>${cell(r=>h(r.name)+' × '+r.base+h(r.baseUnit))}</td><td class="num">${cell(r=>r.estimate+r.unit)}</td>
      <td class="num">${cell(r=>r.actual?r.actual+r.unit:'—')}</td>
      <td>${tag(w)}${w.delta?' <b>'+m(Math.abs(w.delta))+'</b>':''}<small class="block">${channel}</small></td>
      <td>${act(action==='订单详情'?'detail':'weightForm',o.id,action,tab==='new'?'primary':'link')}</td></tr>`
    })
    list.innerHTML=(lines.length?table(['订单 / 交付日','客户 / 门店','商品','预估','实称','差额进度','操作'],lines,'wgTable'):'<div class="wgEmpty">'+(all.length?'没有符合条件的订单':'新称重订单收款后会出现在这里')+'</div>')+
      (filtered.length>limit?`<div class="pagination">共 ${filtered.length} 单 <button data-wpage="-1" ${page?'':'disabled'}>上一页</button> ${page+1} / ${Math.ceil(filtered.length/limit)} <button data-wpage="1" ${(page+1)*limit<filtered.length?'':'disabled'}>下一页</button></div>`:'')
  }
  tabs.onclick=e=>{if(e.target.dataset.wtab){filter=e.target.dataset.wtab;page=0;paint()}}
  list.onclick=e=>{if(e.target.dataset.wpage){page+=+e.target.dataset.wpage;paint()}}
  section.querySelector('#wgStore').onchange=e=>{store=e.target.value;page=0;paint()}
  section.querySelector('#wgSearch').oninput=e=>{query=e.target.value;page=0;paint()}
  paint()
}
export function weightForm(o,{db,h,no,panel,drawer,confirmBox,commit,warn,book}){
  const w=scaleInfo(o),wx=online(db,o.id),t=total(o)
  if(!w||o.status!=='paid'||w.state==='settled')return warn('请刷新后核对订单状态')
  const header=`<div class="wgWho"><b>${no(o)}　${h(o.customer)}</b><span>${wx?'微信原单':'线下收付'}</span></div>`
  if(w.state!=='new'){
    const due=w.state==='due',args={id:o.id,delta:w.delta,at:w.at}
    const tip=wx?due?'请顾客在微信小程序订单详情补付差额。若已生成补款单，撤销称重前须先查单并关闭未支付的补款交易。':'已提交微信原路退款，请到微信支付查看进度，切勿另行退款。':'请在线下实际'+(due?'收到补款':'退回差额')+'后再登记。'
    const undo=!wx||due
    const body=header+weightDetail({...o,status:'packed'},h)+'<p>'+tip+'</p>'+(wx?'<button type="button" data-act="go" data-page="wxpay">查看微信支付</button>':fundPicker(db,h,due?'sale':'refund'))
    return panel('称重差额 · '+w.label,body,wx?null:()=>confirmBox('确认差额已结清',h(o.customer)+' · '+(due?'已收到 ':'已退回 ')+m(Math.abs(w.delta)),()=>commit({op:'settleWeight',...args},'称重差价已结清'),'确认登记'),'核对差额',undo?act('undoWeight',o.id,'撤销并重新称重','link danger'):'')
  }
  if(o.campaign&&(!db.campaigns.find(g=>g.id===o.campaign)?.result||o.lines.some(l=>!l.lot)))return warn('请先成团、验收入库并匹配本单全部批次')
  const collect=()=>w.rows.map(r=>({index:r.index,actual:Number(drawer.querySelector('[name=mass'+r.index+']').value)}))
  panel('录入实重',header+w.rows.map(r=>`<div class="wgLine">
    <b>${h(r.name)} × ${r.base}${h(r.baseUnit)}</b><small>预估 ${r.estimate}${r.unit} · ${m(r.before)}　约 ${m(r.price/r.each)}/${r.unit}</small>
    <label class="field">实际总净重（${r.unit}）<input type="number" inputmode="decimal" required min="0.001" max="99999" step="0.001" name="mass${r.index}" placeholder="去除包装后填写"></label>
    <output id="wgLine${r.index}"></output></div>`).join('')+
    `<div id="wgResult" class="wgNote" aria-live="polite"></div>
    <label class="field">备注（选填）<input name="note" maxlength="100" placeholder="如复秤结果"></label>`,v=>{
      const items=collect()
      let delta
      try{delta=weighPreview(o,items).delta}catch(e){return warn(e.message)}
      const action=delta===0?'无差额':delta>0?'需补款 '+m(delta):'需退款 '+m(-delta)
      const note=wx&&delta<0?'确认后立即申请原路退款。':wx&&delta>0?'请顾客在小程序订单详情补款。':delta?'收退后还须登记线下差额。':'可继续分货。'
      confirmBox('确认实称金额',`${h(o.customer)}　实称后应收 <b>${m(t.net+delta)}</b><br>${action}。${note}${wx&&book.startsWith('demo')?' 本次为演示。':''}`,()=>commit({op:'weigh',id:o.id,items,delta,note:v.note},note),wx&&delta<0?'确认并原路退差':'确认称重',delta<0)
    },'核对称重')
  const result=drawer.querySelector('#wgResult')
  const update=()=>{
    try{
      const {rows,delta}=weighPreview(o,collect())
      for(const r of rows)drawer.querySelector('#wgLine'+r.index).textContent='实称金额 '+m(r.after)
      result.innerHTML=`<div class="wgWho"><span>已收 ${m(t.net)}</span><span>应收 ${m(t.net+delta)}</span></div>
        <strong>${delta>0?'待补收 '+m(delta):delta<0?'应退回 '+m(-delta):'无需补退'}</strong>
        <small>${wx?delta<0?'确认后自动原路退款':delta>0?'顾客在小程序补付差额':'金额一致':'线下收退后请登记差额'}</small>`
    }catch(e){
      for(const r of w.rows)drawer.querySelector('#wgLine'+r.index).textContent=''
      result.textContent='已收 '+m(t.net)+' · 请填齐实际净重后核对差额'
    }
  }
  for(const x of drawer.querySelectorAll('[name^=mass]'))x.addEventListener('input',update)
  update()
}
