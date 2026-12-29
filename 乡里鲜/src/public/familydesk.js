import {dateStr,shift,lookup} from './domain.js'
import {emptyFamily,prep,cycleText,goodsText,billFor,billDue,openSlots,slotStatus,subStatus} from './family.js'
import {fundPicker} from './cashdesk.js'
import {online} from './wxpay.js'
import {docNo} from './delivery.js'
const btn=(a,t,cls='link')=>`<button type="button" data-sub="${a}" class="${cls}">${t}</button>`
const sm=t=>`<small class="block">${t}</small>`
const num=(name,t,v,min,max,step=1)=>`<label class="field">${t}<input type="number" name="${name}" required min="${min}" max="${max}" value="${v}" step="${step}"></label>`
const amt=(xs,f)=>xs.reduce((a,x)=>a+f(x),0)
const tabs={clients:'订购记录',plans:'家庭套餐',prep:'每期备货',funds:'收款与退款'}
let ui={}
export function mountFamily({db,book,panel,drawer,commit,esc:h,fen,money,table,csv,icon,warn,go,buy}){
  if(ui.book!==book)ui={book,tab:'clients',point:0,day:'',query:''}
  const view=document.querySelector('#view'),bar=document.querySelector('#familyActions')
  const {plans,subs,bills}=db.family||emptyFamily(),fmt=n=>money(n,true),today=dateStr()
  const store=s=>h(lookup(db.stores,s.store)?.name)
  const inStore=s=>(!ui.point||ui.point===s.store)
  const selected=subs.filter(s=>inStore(s)&&[s.name,s.phone,s.id].join(' ').includes(ui.query))
  const ids=new Set(selected.map(s=>s.id))
  const invoices=bills.filter(b=>ids.has(b.sub)&&b.status!=='cancel')
  const supply=prep(db).filter(r=>ids.has(r.sub)&&(!ui.day||ui.day===r.date))
  const paid=invoices.filter(b=>b.status==='paid')
  const unused=s=>amt(openSlots(s),x=>billFor(db,x.bill)?.status==='paid'?x.offer.price:0)
  const person=s=>btn('detail:'+s.id,h(s.name)+' · #'+s.id)+sm(store(s)+' · '+h(s.phone))
  const send=(action,id,extra={},notice='已更新')=>commit({op:'family',action,id,...extra},notice)
  const filter=()=>`<div class="bar"><select aria-label="自提门店" id="subPoint"><option value="0">全部门店</option>${db.stores.map(s=>`<option value="${s.id}" ${ui.point===s.id?'selected':''}>${h(s.name)}</option>`).join('')}</select>
    <input id="subQuery" placeholder="称呼、手机或订购编号" value="${h(ui.query)}">
    ${ui.tab==='prep'?`<input type="date" aria-label="备货日期" id="subDate" value="${ui.day}">`:''}
    ${btn('filter','查询','')}${btn('reset','重置')}</div>`
  const info=()=>`<div class="ptTotal">${[['有效订购',selected.filter(s=>openSlots(s).length&&!s.paused).length+' 份','已暂停 '+selected.filter(s=>s.paused).length+' 份'],['未来 7 天备货',supply.filter(x=>x.date>=today&&x.date<=shift(today,6)).length+' 期','已付款 · 不含已提货'],['未出单预收',fmt(amt(selected,unused)),'不提前计入利润'],['取消 / 调整待退',fmt(amt(paid,billDue)),'按原收款单核对']].map(([k,v,t])=>`<div>${k}<strong>${v}</strong>${sm(t)}</div>`).join('')}</div>`
  function clients(){
    return filter()+table(['顾客 / 自提点','套餐与周期','进度','下次出单计划','未出单已付','操作'],selected.map(s=>{
      const x=openSlots(s)[0],pack=(x||s.slots.at(-1)).offer
      return `<tr><td>${person(s)}</td><td>${h(pack.title)} × ${pack.copies}${sm(cycleText(s)+' · '+fmt(pack.price)+'/期 · '+(s.mode==='once'?'一次付清':'逐期付'))}</td>
      <td>${subStatus(s)}${sm('已出单 '+s.slots.filter(x=>x.order).length+' / '+s.count+' 期')}</td>
      <td>${x&&!s.paused?shift(x.date,-x.lead)+sm(x.date+' 自提 · '+slotStatus(db,s,x)):'—'}</td><td>${fmt(unused(s))}</td>
      <td>${btn('detail:'+s.id,'管理')} ${x?btn((s.paused?'resume:':'pause:')+s.id,s.paused?'恢复':'暂停'):''}</td></tr>`
    }))
  }
  function plansView(){
    return table(['套餐','商品与规格','每期价格','默认周期','状态','操作'],plans.map(p=>`<tr><td><b>${h(p.title)}</b></td><td class="wrapCell">${h(goodsText(p.items))}</td><td>${fmt(p.price)}${sm('原价 '+fmt(amt(p.items,x=>x.count*x.price)))}</td><td>${cycleText(p)} · ${p.count} 期${sm('提前 '+p.lead+' 天备货')}</td>
      <td>${p.active?'在售':'停售'}</td><td>${btn('toggle:'+p.id,p.active?'停售':'启用')}　${btn('copy:'+p.id,'复制新建')}</td></tr>`))
  }
  function prepView(){
    const summary=new Map()
    for(const r of supply)for(const i of r.items){
      const k=i.kind,q=summary.get(k)||{name:i.name,unit:i.unit,qty:0,need:0}
      q.qty+=i.count*(i.size||1);summary.set(k,q)
    }
    for(const r of supply)for(const i of r.needs)if(summary.has(i.id))summary.get(i.id).need+=i.need
    return filter()+`<div class="subTotals">${[...summary.values()].map(r=>`<span>${h(r.name)} <b>${+r.qty.toFixed(3)}${h(r.unit)}</b> · 缺 ${+r.need.toFixed(3)}</span>`).join('')}</div>`+
      table(['自提日 / 门店','订购','商品与包装','履约状态','已出单采购缺口','操作'],supply.map(r=>`<tr><td>${r.date}${sm(store(r))}</td><td>${btn('detail:'+r.sub,'#'+r.sub+' · 第'+r.no+'期')}</td>
        <td class="wrapCell">${h(r.goods)}</td><td>${r.status}${r.error?sm(h(r.error)):''}</td>
        <td>${r.group?h(r.needs.filter(x=>x.need).map(x=>x.name+' '+x.need+x.unit).join('，'))||'无缺口':'出单时核算'}</td>
        <td>${r.group?btn('buy:'+r.group,'采购清单')+`　<button type="button" class="link" data-act="schedule" data-key="${docNo(r.group,r.store)}">配送</button>`:r.error?btn('retry:'+r.sub+':'+r.no,'重试出单'):'待出单'}</td></tr>`))
  }
  const payLink=b=>b.status==='unpaid'?btn('collect:'+b.id,'登记收款'):billDue(b)?btn('repay:'+b.id,online(db,b.id)?'原路退款':'确认已退','link neg'):'已收款'
  function funds(){
    return filter()+table(['顾客 / 门店','订购收款单','期次','金额','已退未履约款','待退','操作'],invoices.slice().sort((a,b)=>billDue(b)-billDue(a)||a.sub-b.sub||a.id-b.id).map(b=>{
      const s=lookup(subs,b.sub),xs=s.slots.filter(x=>x.bill===b.id)
      return `<tr><td>${person(s)}</td><td>#${b.id}${sm(online(db,b.id)?'微信支付':b.paid||'待确认')}</td><td>${s.mode==='once'?'一次付清':'第 '+(xs[0]?.no||'—')+' 期'}</td><td>${fmt(b.amount)}</td><td>${fmt(b.back)}</td><td>${fmt(billDue(b))}</td><td>${s.paused&&b.status==='unpaid'?'暂停中':payLink(b)}</td></tr>`
    }))
  }
  function render(){
    bar.innerHTML=btn('export',icon('Download',16)+'导出备货','')+btn('new',icon('Plus',16)+'新建套餐','primary')
    view.innerHTML=`<section class="ptDesk subDesk">${info()}<div class="ptTabs">${Object.entries(tabs).map(([k,v])=>btn('tab:'+k,v,ui.tab===k?'ptActive':'')).join('')}</div>
      ${({clients,plans:plansView,prep:prepView,funds})[ui.tab]()}
      <div class="ptFoot">${({clients:'顾客可在网页或小程序订购。点击顾客查看各期、跳期、取消和变更记录。',plans:'售价按每期一份设置。停售后已订期次继续按原约定履行。',prep:'合计为筛选内的已付需求。仅已出单期次计算缺口，已在途与可用库存不会重复采购。',funds:'未履约退款在此确认。已出单退款走订单售后，微信收退款请等待渠道结果。'})[ui.tab]}</div></section>`
    view.querySelector('.subDesk').onclick=click
  }
  function detail(s){
    const open=openSlots(s),title='定期订购 #'+s.id
    panel(title,`<div class="subDetail"><h3>${h(s.name)} · ${h(s.phone)}　${store(s)}</h3>
      <p>${cycleText(s)} · ${s.count} 期 · ${s.mode==='once'?'一次付清':'逐期付款'}　未出单已付 ${fmt(unused(s))}</p>
      <div class="actions">${open.length?btn((s.paused?'resume:':'pause:')+s.id,s.paused?'恢复订购':'暂停订购','')+btn('cancel:'+s.id,'取消后续期次','danger'):''}</div>
      ${table(['期次','自提日','商品','金额 / 状态','操作'],s.slots.map(x=>{
        const b=billFor(db,x.bill)
        return `<tr><td>${x.no}</td><td>${x.date}</td><td class="wrapCell">${h(goodsText(x.offer.items))}</td>
          <td>${fmt(x.offer.price)}${sm(slotStatus(db,s,x))}${x.error?sm(h(x.error)):''}</td>
          <td>${x.order?`<button class="link" data-act="detail" type="button" data-id="${x.order}">订单 #${x.order}</button>`:x.cancelled?'—':(b.status==='unpaid'&&!s.paused?payLink(b)+'　':'')+btn('skip:'+s.id+':'+x.no,'跳过')}</td></tr>`
      }))}
      <h3>变更记录</h3>${s.history.map(t=>`<p>${t.day}　${h(t.kind)}　${h(t.detail)}</p>`).join('')}</div>`,null,'','',true)
    drawer.querySelector('.subDetail').onclick=click
  }
  function editor(p={}){
    const list=db.products.filter(x=>x.enabled).flatMap(x=>[...x.scale?[]:[{size:0,label:x.unit,price:x.price}],...x.packs].map(l=>({kind:x.id,label:l.label,size:l.size,price:l.price,name:x.name})))
    if(!list.length)return warn('请先添加固定价商品或包装规格')
    const line=(l={})=>`<div class="subSku"><select aria-label="商品规格" required>${list.map((x,i)=>`<option value="${i}" ${l.kind===x.kind&&l.label===x.label&&l.size===x.size?'selected':''}>${h(x.name)} · ${h(x.label)} ${fmt(x.price)}</option>`).join('')}</select>
      <input type="number" aria-label="数量" min="1" max="999" step="1" value="${l.count||1}" required><button type="button" class="link" data-drop>移除</button></div>`
    panel('新建家庭套餐',`<div class="formgrid">
      <label class="field wide">套餐名称<input name="title" value="${h(p.title||'')}" placeholder="例如 每周鲜蛋" required maxlength="24"></label>
      <div class="wide"><div class="subLines">${(p.items||[{}]).map(line).join('')}</div><button class="link" type="button" id="addSubLine">＋ 添加商品</button>　<b id="subBase"></b></div>
      ${num('price','每期优惠价（元）',p.price?p.price/100:'',.01,1000000,.01)}
      ${num('lead','提前几天出单备货',p.lead??3,0,14)}
      <label class="field">周期单位<select name="cycle"><option value="week">周</option><option value="month" ${p.cycle==='month'?'selected':''}>月</option></select></label>
      ${num('step','默认间隔',p.step||1,1,12)}${num('count','默认期数',p.count||4,1,52)}
      <small class="wide">默认周期和期数可由顾客调整。每期按一份套餐定价，整份销售。实称商品可选固定价包装。</small>
      </div>`,v=>send('plan',null,{p:{title:v.title,price:fen(v.price),lead:+v.lead,cycle:v.cycle,step:+v.step,count:+v.count,items:get()}},'套餐已发布'),'发布套餐')
    const box=drawer.querySelector('.subLines')
    const get=()=>Array.from(box.children,x=>({...list[+x.querySelector('select').value],count:+x.querySelector('input').value}))
    const render=()=>{drawer.querySelector('#subBase').textContent='每期原价 '+fmt(amt(get(),x=>x.count*x.price))}
    drawer.querySelector('#addSubLine').onclick=()=>{if(box.children.length<10){box.insertAdjacentHTML('beforeend',line());render()}}
    box.onclick=e=>{if(e.target.hasAttribute('data-drop')&&box.children.length>1){e.target.parentNode.remove();render()}}
    box.oninput=render;render()
  }
  function click(e){
    const key=e.target.closest('[data-sub]')?.dataset.sub
    if(!key)return
    const [act,k,part]=key.split(':'),id=+k,s=lookup(subs,id),p=lookup(plans,id)
    if(act==='filter'){
      ui.point=+view.querySelector('#subPoint').value
      ui.day=view.querySelector('#subDate')?.value||''
      ui.query=view.querySelector('#subQuery').value.trim()
    }
    if(act==='reset')Object.assign(ui,{point:0,day:'',query:''})
    if(act==='tab')Object.assign(ui,{tab:k,day:'',point:0,query:''})
    if(act==='detail')return detail(s)
    if(act==='new'||act==='copy')return editor(p)
    if(act==='toggle')return send('toggle',id,{active:!p.active})
    if(act==='buy')return buy(id)
    if(act==='retry')return send('retry',id,{no:+part},'已提交重试，请刷新查看')
    if(act==='export')return csv([['日期','门店','订购号','期次','订购明细','状态','已出单采购缺口','订单编号'],...supply.map(r=>[r.date,lookup(db.stores,r.store).name,r.sub,r.no,r.goods,r.status,r.needs.map(x=>x.name+' '+x.need+x.unit).join('，'),r.order||''])],'定期订购备货')
    if(act==='collect'||act==='repay'){
      const b=billFor(db,id),r=lookup(subs,b.sub),pay=act==='collect',wx=online(db,id),amount=pay?b.amount:billDue(b)
      const label=pay?'登记已收款':wx?'提交原路退款':'登记已退款'
      return panel(label,`<p>${h(r.name)}　订购 #${r.id} · 收款单 #${b.id}</p><h3>${fmt(amount)}</h3>${wx?'<p>将通过原微信交易退回，请等待到账确认，切勿另行转账。</p>':'<p>仅在已实际收到或退还这笔款项后登记。系统不会代为转账。</p>'+fundPicker(db,h,pay?'sale':'refund')}`,()=>send(act,id,{amount},label+'成功'),label)
    }
    if(['pause','resume','cancel','skip'].includes(act)){
      const label={pause:'暂停订购',resume:'恢复订购',cancel:'取消后续期次',skip:'跳过并顺延'}[act],next=openSlots(s)[0]
      return panel(label,`<p>${h(s.name)} · #${s.id}　已出单期次继续履约。</p>${act==='resume'?`<label class="field">恢复后首次提货<input name="start" type="date" required min="${today}" value="${next.date<today?today:next.date}"></label>`:act==='cancel'?'取消后待退 '+fmt(unused(s))+'，请到收款与退款核对。':act==='skip'?'第 '+part+' 期起顺延一个周期，保留已付次数。':'暂停期间不再出单，恢复时重新选择日期。'}`,v=>send(act,id,{p:{...v,no:+part||0}}),label)
    }
    mountFamily({db,book,panel,drawer,commit,esc:h,fen,money,table,csv,icon,warn,go,buy})
  }
  bar.onclick=click;render()
}

