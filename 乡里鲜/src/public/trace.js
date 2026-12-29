import {labels,outcomes,lotsOf,events,lastReview,latestContact,unfinished} from './quality.js'
import {balanceRows} from './stock.js'
import {receiptMap,poNo} from './purchases.js'
import {shipped,tripNo} from './delivery.js'
import {dateStr,shift,stages,lookup} from './domain.js'

const btn=(key,label,cls='link')=>`<button type="button" class="${cls}" data-q="${key}">${label}</button>`
const time=s=>new Date(s).toLocaleString('zh-CN',{hour12:false})
const badge=s=>`<span class="badge ${s==='pass'?'done':s==='hold'||s==='recall'?'refund':s==='pending'?'paid':'cancel'}">${labels[s]}</span>`
let ui={},focus
export function focusTrace(id){focus=id}
export function mountTrace({db,book,esc:h,table,panel,drawer,confirmBox,commit,csv,no}){
  if(ui.book!==book)ui={book,tab:'all',query:''}
  const today=dateStr(),soon=shift(today,3),gate=!!db.quality?.gate
  const view=document.querySelector('#view'),actions=document.querySelector('#traceActions')
  const byLot=new Map(),purchases=receiptMap(db)
  for(const o of db.orders)if(o.status!=='cancel')for(const id of lotsOf(o,true)){
    if(!byLot.has(id))byLot.set(id,[])
    byLot.get(id).push(o)
  }
  const rows=balanceRows(db).map(l=>{
    const p=lookup(db.products,l.kind),supplier=lookup(db.suppliers,l.supplier),po=purchases.get(l.id)
    const receipt=po?.receipts.find(r=>r.items.some(x=>x.lot===l.id))
    const review=lastReview(db,l.id),state=review?.state||'none',orders=byLot.get(l.id)||[]
    const due=l.qty>0&&l.expiry&&l.expiry<=soon
    const todo=unfinished(db,review).length
    const rank={recall:0,hold:1,pending:2,none:4,pass:5}[state]
    return {...l,p,supplier,po,receipt,review,state,orders,due,todo,rank:due?Math.min(3,rank):rank}
  }).sort((a,b)=>a.rank-b.rank||(a.expiry||'9999').localeCompare(b.expiry||'9999')||b.id-a.id)
  const filtered=()=>rows.filter(l=>(ui.tab==='all'||ui.tab===l.state||ui.tab==='due'&&l.due)&&
    [l.batch,l.p.name,l.supplier.name,l.review?.source,l.review?.proof,l.review?.origin,l.po&&poNo(l.po),...l.orders.map(no)].join(' ').toLowerCase().includes(ui.query.trim().toLowerCase()))
  const flow=o=>o.status==='packed'?(o.arrived?'已到店':'待到店'):stages[o.status]
  const association=o=>[lookup(db.stores,o.store).name,lookup(db.campaigns||[],o.campaign)?.title,shipped(db,o.id)&&tripNo(shipped(db,o.id))].filter(Boolean).join(' · ')
  const contact=(l,o)=>l.review?.orders?.includes(o.id)?outcomes[latestContact(db,l.review.id,o.id)?.result]||'待联系':''
  const button=o=>`<button type="button" class="link" data-act="detail" data-id="${o.id}">${no(o)}</button>`
  const note=l=>l.expiry&&l.expiry<today?'已过期':l.due?'3 天内到期':''
  function list(){
    document.querySelector('#qtBody').innerHTML=table(['商品 / 入库批次','供应商 / 来源','到期日','实物余量','质检状态','关联订单','操作'],filtered().map(l=>`<tr>
      <td><b>${h(l.p.name)}</b><small class="block">${h(l.batch)}</small></td>
      <td>${h(l.supplier.name)}<small class="block">${h(l.review?.origin||l.review?.source||(l.po?poNo(l.po):'手工入库'))}</small></td>
      <td>${l.expiry||'未填'}<small class="block neg">${note(l)}</small></td>
      <td>${l.qty} ${h(l.p.unit)}</td><td>${badge(l.state)}${l.todo?`<small class="block neg">待跟进 ${l.todo} 单</small>`:''}</td>
      <td>${btn('detail:'+l.id,l.orders.length+' 单 · 追溯')}</td>
      <td>${btn('review:'+l.id,l.state==='recall'?'复核':'登记质检')} ${l.state==='recall'?btn('detail:'+l.id,'召回跟进','link danger'):btn('recall:'+l.id,'召回','link danger')}</td></tr>`))
  }
  function paint(){
    const tabs=[['all','全部'],['pending','待检'],['hold','隔离'],['recall','召回'],['due','临期 / 过期'],['none','未登记'],['pass','已放行']]
    const loose=db.orders.filter(o=>['paid','packed'].includes(o.status)&&o.lines.some(l=>!l.lot))
    actions.innerHTML=btn('export','导出批次','')+btn('gate','新入库先待检 · '+(gate?'已开':'未开'),gate?'':'primary')
    view.innerHTML=`<section id="qtDesk"><div class="bar">
      <div class="tabs">${tabs.map(([k,label])=>btn('tab:'+k,label+' '+rows.filter(l=>k==='all'||l.state===k||k==='due'&&l.due).length,ui.tab===k?'chosen':'')).join('')}</div>
      <input type="search" id="qtSearch" aria-label="搜索批次" placeholder="商品、批次、产地、供应商、凭证或订单号" value="${h(ui.query)}"></div>
      <div id="qtBody"></div><p class="footnote">临期按未来 3 天计算。待检、隔离和召回批次暂停销售和交付，实物余量保留。未登记不表示已通过质检。</p></section>
      ${loose.length?`<details class="qtLoose"><summary>有 ${loose.length} 笔待交付订单缺少库存批次</summary><p>按单采购请先验收，再在采购管理匹配待分货订单。手写批号不能自动关联库存批次。</p>
      ${table(['订单','交付日','未关联商品','门店'],loose.map(o=>`<tr><td>${button(o)}</td><td>${o.date}</td><td>${h(o.lines.filter(l=>!l.lot).map(l=>l.name).join('、'))}</td><td>${h(association(o))}</td></tr>`))}</details>`:''}`
    document.querySelector('#qtSearch').oninput=e=>{ui.query=e.target.value;list()}
    list()
  }
  const field=(name,label,value='',attrs='maxlength="60"')=>`<label class="field">${label}<input name="${name}" value="${h(value)}" ${attrs}></label>`
  const person=()=>field('actor','经办人','','required maxlength="30"')
  const reason=label=>`<label class="field wide">${label}<textarea name="note" required maxlength="240" rows="3"></textarea></label>`
  const send=(p,notice)=>commit({op:'quality',p},notice)
  function settings(){
    const audit=events(db).filter(x=>x.type==='gate').reverse()
    panel('新入库先待检',`<p>${gate?'关闭后允许未绑定批次的普通单交付，新入库恢复原流程。已经待检、隔离或召回的库存仍不可出库。':'开启后，新入库批次待检，历史批次状态保持原样。所有未交付订单（含按单采购）分货、核销以及售后发货都需要绑定库存批次。请先核对缺少批次的旧单。'}</p>
      ${person()}<h3>设置记录</h3>${audit.map(x=>`<p>${time(x.at)} · ${h(x.actor)} · ${x.enabled?'开启':'关闭'}</p>`).join('')||'<p>尚未调整</p>'}`,
      v=>send({...v,type:'gate',enabled:!gate},'新入库质检规则已更新'),gate?'关闭待检':'开启待检')
  }
  const title=l=>h(l.p.name)+' · '+h(l.batch)
  function review(l,recall){
    const r=l.review||{}
    const need=['hold','recall'].includes(l.state)
    const count=l.orders.filter(o=>o.status!=='unpaid').length
    panel((recall?'发起召回':'登记质检')+' · '+title(l),`<p>${badge(l.state)}　供应商 ${h(l.supplier.name)}　实物余量 ${l.qty} ${h(l.p.unit)}</p>
      ${recall?`<p class="qtAlert">将暂停该批次销售和交付，生成 ${count} 笔订单的跟进清单，含已退款订单。请自行联系顾客及门店，系统不会代发消息或退款。</p>`:''}
      <div class="formgrid">${person()}
      ${recall?'':`<label class="field">此次结论<select name="state" required><option value="">请选择</option><option value="hold">隔离停售</option><option value="pass">核验放行</option></select></label>`}
      ${field('origin','产地（顾客可见）',r.origin)}
      ${field('made','生产日期（顾客可见）',r.made,'type="date" max="'+l.date+'"')}
      ${field('source','供货方批号',r.source)}
      ${field('proof','检验或随货凭证编号',r.proof,'maxlength="100"')}
      ${field('temp','实测温度（℃）','','type="number" step="0.01"')}
      ${reason(recall?'召回原因及处置安排':'检查情况及判定依据')}
      ${need&&!recall?'<label class="wide qtCheck"><input type="checkbox" name="recheck"> 已复核本批次并确认放行依据（解除限制时必选）</label>':''}</div>
      <p class="hint">内部说明和凭证编号仅后台可见。放行后如有未分货预售单，请到采购管理匹配。</p>`,(v)=>{
        const state=recall?'recall':v.state
        const save=()=>send({...v,state,type:'review',lot:l.id,recheck:!!v.recheck},'已记录 · '+labels[state])
        if(recall||need&&state==='pass')return confirmBox(recall?'确认发起召回？':'确认解除批次限制？',title(l)+(recall?' 将暂停交付。请逐单跟进并记录结果。':' 将重新允许销售、配货与核销。请核对复查结果。'),save,recall?'确认召回':'确认放行',true)
        return save()
      },recall?'发起召回':'保存质检','',true)
  }
  function follow(l,id){
    const o=lookup(db.orders,id)
    panel('召回跟进 · '+no(o),`<p>${title(l)} · ${h(association(o))}</p><p>${h(o.customer)}　${h(o.phone)||'无电话'}</p>
      <div class="formgrid">${person()}<label class="field">处理进度<select name="result" required><option value="">请选择</option>${Object.entries(outcomes).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>
      ${reason('联系情况与处理结果')}</div><p class="hint">仅记录跟进。退款、补发、报损、退供应商请在对应业务中办理。</p>`,
      v=>send({...v,type:'contact',event:l.review.id,lot:l.id,order:id},'已保存召回跟进'),'保存跟进')
  }
  function detail(l){
    const r=l.review||{},p=l.po,s=l.supplier
    const history=events(db).filter(x=>x.lot===l.id).reverse()
    const moves=db.movements.filter(m=>m.lot===l.id)
    const orders=l.orders.slice().sort((a,b)=>Number(!!contact(l,b)&&contact(l,b)!=='已处理')-Number(!!contact(l,a)&&contact(l,a)!=='已处理'))
    panel('批次追溯 · '+title(l),`<div class="qtDetail"><p>${badge(l.state)}　实物余量 ${l.qty} ${h(l.p.unit)} · ${l.date} 入库 · ${l.expiry||'未填'} 到期</p>
      ${r.state==='recall'?`<p class="qtAlert">召回 ${r.orders.length} 单 · 待跟进 ${l.todo} 单。完成跟进后仍暂停销售，需另行复核放行。</p>`:''}
      <h3>来源与验收</h3><p>${h(s.name)} · ${h([s.contact,s.phone].filter(Boolean).join(' '))}　${p?poNo(p)+' · 验收人 '+h(l.receipt.inspector||'未填'):'手工入库'} · 入库 ${moves.find(x=>x.type==='receive')?.qty} ${h(l.p.unit)}</p>
      <p>产地 ${h(r.origin)||'未填'}　供货批号 ${h(r.source)||'未填'}　生产日期 ${r.made||'未填'}</p>
      <p>凭证 ${h(r.proof)||'未填'}　最近实测 ${r.temp?h(r.temp)+' ℃':'未填'}</p>
      <h3>订单流向 · ${orders.length} 单</h3><p class="hint">包括补发、换入和已退款记录。待收款订单只作预订参考。</p>
      ${table(['订单 / 状态','门店 / 团购 / 车次','顾客 / 电话','跟进'],orders.map(o=>`<tr><td>${button(o)}<small class="block">${flow(o)}</small></td><td class="wrapCell">${h(association(o))}</td><td>${h(o.customer)}<small class="block">${h(o.phone)}</small></td><td>${contact(l,o)?btn('follow:'+l.id+':'+o.id,contact(l,o)):'—'}</td></tr>`))}
      <h3>质检与跟进记录</h3>${history.map(x=>`<div class="qtEvent"><b>${x.type==='contact'?no(lookup(db.orders,x.order))+' · '+outcomes[x.result]:labels[x.state]}</b> · ${time(x.at)} · ${h(x.actor||'自动待检')}<p>${h([x.origin,x.source,x.made,x.proof,x.temp&&x.temp+' ℃',x.note].filter(Boolean).join(' · '))}</p></div>`).join('')||'<p>尚无质检记录</p>'}</div>`,null,'',
      btn('sheet:'+l.id,'导出流向','')+btn('review:'+l.id,'登记质检','')+(l.state!=='recall'?btn('recall:'+l.id,'发起召回','danger'):''),true)
    drawer.querySelector('form').onclick=click
  }
  function click(e){
    const target=e.target.closest('[data-q]')
    if(!target)return
    const [act,key,id]=target.dataset.q.split(':'),l=lookup(rows,+key)
    if(act==='tab'){ui.tab=key;return paint()}
    if(act==='gate')return settings()
    if(act==='detail')return detail(l)
    if(act==='review'||act==='recall')return review(l,act==='recall')
    if(act==='follow')return follow(l,+id)
    if(act==='sheet')return csv([['商品','批次','供应商','供货批号','状态','订单','交付日','流向','顾客','电话','进度','最近跟进','说明'],...l.orders.map(o=>[l.p.name,l.batch,l.supplier.name,l.review?.source||'',labels[l.state],no(o),o.date,association(o),o.customer,o.phone||'',flow(o),contact(l,o),latestContact(db,l.review?.id,o.id)?.note||''])],'批次流向-'+l.id)
    if(act==='export')return csv([['商品','批次','供应商','供货批号','产地','凭证编号','入库日','生产日期','到期日','余量','单位','状态','关联订单','待跟进'],...filtered().map(l=>[l.p.name,l.batch,l.supplier.name,l.review?.source||'',l.review?.origin||'',l.review?.proof||'',l.date,l.review?.made||'',l.expiry,l.qty,l.p.unit,labels[l.state],l.orders.length,l.todo])],'质检批次')
  }
  actions.onclick=view.onclick=click
  paint()
  if(focus){const l=lookup(rows,focus);focus=0;if(l)detail(l)}
}
