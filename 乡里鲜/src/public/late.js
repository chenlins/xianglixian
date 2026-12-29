import {online} from './wxpay.js'
import {fundPicker} from './cashdesk.js'
import {actionLabels,contactLabels,pickupRows,sources,timeText,localMinute} from './pickup.js'
import {lookup,total} from './domain.js'
import {lotsOf,problem} from './quality.js'

const btn=(key,label,cls='link')=>`<button type="button" data-late="${key}" class="${cls}">${label}</button>`
const tabs={todo:'待处理',late:'超时联系',ask:'申请改约',moved:'已改约',return:'退仓中',cash:'待退款',ready:'待提货',history:'已结束',all:'全部'}
let ui={}
export function mountLate({db,book,esc:h,panel,drawer,commit,table,confirmBox,csv,no,money,linesPlain}){
  if(ui.book!==book)ui={book,tab:'todo',query:'',store:''}
  const rows=pickupRows(db),view=document.querySelector('#view'),actions=document.querySelector('#lateActions')
  const rules=db.pickup?.rules||[]
  const store=o=>lookup(db.stores,o.store).name
  const order=o=>`<button type="button" class="link" data-act="detail" data-id="${o.id}">${no(o)}</button>`
  const filtered=()=>rows.filter(({o})=>(!ui.store||o.store===+ui.store)&&[o.customer,o.phone,no(o),store(o),linesPlain(o)].join(' ').toLowerCase().includes(ui.query.trim().toLowerCase()))
  const fits=(x,k)=>k==='all'||(k==='todo'?['late','ask','return','cash'].includes(x.tab):k==='late'?x.late:x.tab===k)
  const logText=a=>[sources[a.source],actionLabels[a.kind],a.until&&timeText(a.until),a.result&&contactLabels[a.result],a.note,a.amount&&money(a.amount,true)].filter(Boolean).join(' · ')
  const memo=label=>`<label class="field wide">${label}<textarea rows="3" maxlength="200" name="note" required></textarea></label>`
  function paint(){
    const list=filtered(),selected=list.filter(x=>fits(x,ui.tab))
    document.querySelector('#ltTabs').innerHTML=Object.entries(tabs).map(([key,label])=>btn('tab:'+key,label+' '+list.filter(x=>fits(x,key)).length,key===ui.tab?'chosen':'')).join('')
    document.querySelector('#ltRows').innerHTML=table(['订单 / 顾客','门店 / 商品','最晚提货','状态','最近跟进','操作'],selected.map(x=>{
      const {o,r}=x,i=rows.indexOf(x),a=r.actions.at(-1)
      const status=x.late?'refund':x.tab==='history'?'done':'paid'
      return `<tr><td>${order(o)}<small class="block">${h(o.customer)}　${h(o.phone)}</small></td>
        <td class="wrapCell">${h(store(o))}<small class="block">${h(linesPlain(o))}</small></td>
        <td class="${x.late?'neg':''}">${timeText(x.due)}<small class="block">${x.ask?'申请 '+timeText(x.ask.until):'到店 '+timeText(localMinute(Date.parse(r.arrival)))}</small></td>
        <td><span class="badge ${status}">${x.status}</span>${x.tab==='cash'?`<small class="block neg">${money(x.closed.amount,true)}</small>`:''}</td>
        <td class="wrapCell">${a?h(logText(a)):'—'}<small class="block">${a?timeText(a.at):''}</small></td>
        <td>${btn('info:'+i,'明细')} ${x.late?btn('contact:'+i,'联系')+btn('schedule:'+i,'改约')+btn('returning:'+i,'退仓')+btn('resolve:'+i,'退款 / 报损','link danger'):x.tab==='cash'?online(db,x.o.id)?'微信退款处理中':btn('paid:'+i,'登记退款'):x.transfer?btn('resolve:'+i,'确认收货'):''}</td></tr>`
    }))
  }
  function init(){
    actions.innerHTML=btn('csv','导出清单','')+btn('rules','商品提货时限','primary')
    view.innerHTML=`<section id="ltDesk"><div class="bar"><input type="search" id="ltSearch" value="${h(ui.query)}" aria-label="查询超时订单" placeholder="姓名、电话、单号、商品"><select id="ltStore" aria-label="自提门店"><option value="">全部门店</option>${db.stores.map(s=>`<option value="${s.id}" ${String(s.id)===ui.store?'selected':''}>${h(s.name)}</option>`).join('')}</select>
      <span>已设置 ${rules.length} 种商品</span></div><div id="ltTabs" class="tabs"></div>
      ${rules.length?'':`<div class="ltNote">先设置每种商品的最晚提货时间。门店到货后按整单最早期限提醒。 ${btn('rules','设置时限')}</div>`}
      <div id="ltRows"></div><p class="footnote">跨日期跟进，按北京时间排序。超时自动提醒，联系、改约和退款需人工核实。改约不修改原订单交付日。</p></section>`
    document.querySelector('#ltSearch').oninput=e=>{ui.query=e.target.value;paint()}
    document.querySelector('#ltStore').onchange=e=>{ui.store=e.target.value;paint()}
    paint()
  }
  function settings(){
    panel('商品提货时限',`<p class="hint">从订单交付日算，0 表示当天。只对勾选商品生效。首次设置会补入尚未设置时限的到店订单，已生成的截止时间和改约保持不变。</p>
      <div class="ltRule"><b>启用商品</b><b>延后天数</b><b>截止时刻</b></div>${db.products.map((p,i)=>{
        const r=rules.find(x=>x.kind===p.id)
        return `<div class="ltRule" data-rule="${i}"><label><input type="checkbox" name="enable${i}" ${r?'checked':''}>${h(p.name)}</label>
         <input aria-label="${h(p.name)} 延后天数" type="number" min="0" max="365" name="days${i}" value="${r?.days??0}">
         <input aria-label="${h(p.name)} 最晚时间" type="time" name="time${i}" value="${r?.time||'20:00'}"></div>`
      }).join('')}<p class="hint">同单按最早期限，到期日更早时以批次到期日 23:59 为上限。超时后暂停核销，请预留送达和提货时间。</p>`,v=>{
        const list=db.products.flatMap((p,i)=>v['enable'+i]?[{kind:p.id,days:v['days'+i]===''?-1:+v['days'+i],time:v['time'+i]}]:[])
        return commit({op:'pickupManage',action:'rules',rules:list},'提货规则已保存')
      },'保存提货时限')
  }
  function operate(kind,i){
    const x=rows[i],{o,r}=x,id=o.id,t=total(o)
    const title=`<p>${h(o.customer)}　${h(o.phone)} · ${h(store(o))}</p><p>${h(linesPlain(o))}</p><p>最晚提货 ${timeText(x.due)} · ${x.status}</p>`
    const save=(p,notice)=>commit({op:'pickupManage',action:kind,id,...p},notice)
    if(kind==='info'){
      panel('提货跟进 · '+no(o),title+`<p>初始期限 ${timeText(r.limit)}　${order(o)}</p>
        ${problem(db,o)?`<p class="qtAlert">${h(problem(db,o))}</p>`:''}
        ${x.late?`<div class="ltOps">${btn('contact:'+i,'记录联系','')+btn('schedule:'+i,'改约提货','')+btn('returning:'+i,'登记退仓','')+btn('resolve:'+i,'退货退款 / 报损','danger')}</div>`:''}
        ${x.transfer?btn('resolve:'+i,'确认退仓 / 报损','primary')+btn('resume:'+i,'取消退仓'):''}
        ${x.tab==='cash'?online(db,x.o.id)?'微信退款处理中':btn('paid:'+i,'确认线下退款','primary'):''}
        <h3>跟进记录</h3>${[...r.actions].reverse().map(a=>`<p class="ltEvent"><small>${timeText(a.at)}</small><br>${h(logText(a))}</p>`).join('')||'暂无跟进'}`,null)
      drawer.querySelector('form').onclick=click
      return
    }
    if(kind==='contact')return panel('记录联系',title+`<label>联系结果<select name="result">${Object.entries(contactLabels).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>`+memo('联系情况和后续安排'),v=>save(v,'已记录联系情况'))
    if(kind==='schedule'){
      const lots=[...lotsOf(o)].map(id=>lookup(db.lots,id))
      const unknown=lots.some(l=>!l.expiry)
      return panel('改约提货',title+`<p>${h(lots.map(l=>l.batch+' · '+(l.expiry?'到期 '+l.expiry:'到期日未填')).join('，')||'缺少库存批次')}</p>
        <label class="field">新的最晚提货时间<input type="datetime-local" name="until" required value="${x.ask?.until||''}"></label>
        ${unknown?'<label class="qtCheck"><input type="checkbox" name="verified" required> 已人工核对缺少到期日的批次并确认可延至新时间</label>':''}`+memo('改约原因及核验依据'),v=>save({...v,verified:!!v.verified},'改约已生效，顾客端已同步'),'确认改约')
    }
    if(kind==='returning'||kind==='resume')return panel(kind==='returning'?'登记退仓':'取消退仓',title+'<p class="hint">本次只更新退仓进度，不改变库存和金额。</p>'+memo('交接记录或取消原因'),v=>save(v,'退仓状态已更新'))
    if(kind==='paid')return panel('确认实际退款',title+`<p>应退 ${money(x.closed.amount,true)}。仅在已把款项退给顾客后登记。</p>`+fundPicker(db,h,'refund')+memo('退款方式及凭证号'),v=>save({...v,amount:x.closed.amount},'已记录实际退款'),'已退给顾客')
    if(kind==='resolve')return panel('退货退款与报损',title+`<div class="ltNote">本单剩余应退 <b>${money(t.net,true)}</b>。确认后整单终止，生成待退款记录。实际退钱后再登记凭证。仅退部分商品请先取消退仓并从原单办理部分售后。</div>
      <label class="field">实物处理<select name="mode" required><option value="">请选择</option><option value="stock">仓库已实收 · 按原批次回库并冲回商品成本</option><option value="loss">商品报损 · 不回库，保留商品成本</option></select></label>
      <p class="hint">按单采购且没有入库批次的商品，仅在已收回进价时选择退仓。受限批次回库后继续停售。</p>
      <label class="qtCheck"><input type="checkbox" name="materials"> 已回收可复用的剩余原单包装耗材，按原批次回库</label>`+memo('实收、退供或报损依据'),v=>confirmBox('确认终止交付并登记全退？',h(no(o))+' · '+(v.mode==='stock'?'商品回库':'商品报损')+' · 应退 '+money(t.net,true)+'。本操作不能重复执行。',()=>{ui.tab='todo';return save({...v,amount:t.net,materials:!!v.materials},'已同步库存与成本，请在待退款中登记实际退款')},'确认处理',true),'核对退款')
  }
  function click(e){
    const b=e.target.closest('[data-late]')
    if(!b)return
    const [kind,key]=b.dataset.late.split(':')
    if(kind==='tab'){ui.tab=key;return paint()}
    if(kind==='rules')return settings()
    if(kind==='csv')return csv([['订单号','门店','顾客','电话','商品','初始提货期限','当前期限','状态','待退款金额','跟进记录'],...filtered().filter(x=>fits(x,ui.tab)).map(x=>[no(x.o),store(x.o),x.o.customer,x.o.phone,linesPlain(x.o),timeText(x.r.limit),timeText(x.due),x.status,x.tab==='cash'?x.closed.amount/100:0,x.r.actions.map(a=>timeText(a.at)+' '+logText(a)).join(' / ')])],'提货跟进')
    return operate(kind,+key)
  }
  actions.onclick=view.onclick=click
  init()
}
