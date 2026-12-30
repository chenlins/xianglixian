import {online} from './wxpay.js'
import {tripFor,docNo,tripNo} from './delivery.js'
import {dateStr,lookup,stats,total,stages} from './domain.js'
import {whField} from './networkdesk.js'
import {fundPicker} from './cashdesk.js'
import {phase,phases,progress,minute,groupStatus,manifests,buyList,counts} from './campaigns.js'
import {storeLedger} from './storefees.js'
import {poNo,purchaseStats} from './purchases.js'
import {quote,product} from './stock.js'

let groupPage=1
export const groupQuery=book=>lastBook===book?{groupPage,groupID:selected||0}:{}
let selected,mode='orders',lastBook
export function openPeriodBuy(book,id){lastBook=book;selected=id;mode='buy'}
const when=x=>x.replace('T',' ')
const button=(key,label,cls='link')=>`<button type="button" class="${cls}" data-g="${key}">${label}</button>`
const link=(k,label)=>`<button class="link" data-act="go" data-page="${k}">${label} →</button>`
const sum=(a,f)=>a.reduce((n,x)=>n+f(x),0)
const qty=(k,label,v,max=99999,min=1)=>`<label>${label}<input required name="${k}" type="number" min="${min}" max="${max}" step="1" value="${v}"></label>`
const price=(v,key='cost',min=.01)=>`<input required name="${key}" aria-label="金额（元）" type="number" min="${min}" step="0.01" max="10000" value="${v/100}">`
const datetime=(k,label,v)=>`<label>${label}<input required name="${k}" type="datetime-local" value="${v}"></label>`
const datetimeAt=hours=>minute(Date.now()+hours*3600000)
const orderLink=o=>`<button class="link" data-act="detail" data-id="${o.id}">订单 #${o.id}</button>`
export function mountGroups({refreshWindow,db,book,esc:h,money,fen,table,commit,panel,confirmBox,warn,csv,drawer,linesText}){
  const $=s=>document.querySelector(s)
  const view=$('#view'),actions=$('#groupActions')
  if(lastBook!==book){lastBook=book;selected=0;groupPage=1}
  const list=db.campaigns||[],g=lookup(list,selected)
  const m=n=>money(n,true)
  const stores=db.stores.filter(s=>s.enabled),vendors=db.suppliers.filter(s=>s.enabled)
  const store=id=>h(lookup(db.stores,id).name)
  const label=x=>product(db,x.kind).name+' · '+(x.size?x.size+product(db,x.kind).unit+'/':'')+x.label
  const send=(action,args={},msg='团购已更新')=>commit({op:'campaign',action,id:g?.id,...args},msg)
  const metrics=r=>`<div class="gMetrics">${r.map(([label,v])=>`<div>${label}<b>${v}</b></div>`).join('')}</div>`
  function editor(old){
    const specs=db.products.filter(p=>p.enabled).flatMap(p=>[{label:p.unit,size:0,price:p.price},...p.packs].map(({label,size,price})=>({kind:p.id,label,size,price})))
    if(!specs.length||!stores.length||!vendors.length)return warn('请先启用商品、供应商和门店')
    const row=x=>`<div class="gRow"><select aria-label="团购规格">${specs.map((s,i)=>`<option value="${i}" ${x&&x.kind===s.kind&&x.size===s.size&&x.label===s.label?'selected':''}>${h(label(s))} · ${product(db,s.kind).tracked?'现货':'预售'}</option>`).join('')}</select>
      ${price(x?.price||specs[0].price,'price')}${qty('cap','',x?.cap||30)}<label class="gPre"><input type="checkbox" name="presale" ${x?.preorder||!product(db,x?.kind||specs[0].kind).tracked?'checked':''} ${!product(db,x?.kind||specs[0].kind).tracked?'disabled':''}><span>预售</span></label><button type="button" class="danger" data-remove>移除</button></div>`
    panel(old?'编辑团购':'新建团购',`<label>团购名称<input name="title" placeholder="如 周六黄舣鲜蛋团" maxlength="40" required value="${h(old?.title)}"></label>
      <h3>团购商品</h3><div class="gRow gHead"><span>商品与销售单位</span><span>团价 / 元</span><span>供应上限</span><span>缺口预售</span></div>
      <div id="gRows">${(old?.items||[null]).map(row).join('')}</div><button type="button" id="gAdd" class="link">＋ 添加规格</button>
      <p class="hint">现货优先预占有效批次。勾选后允许超出现货按供应上限预售，请先确认货源。按单采购商品默认预售。</p>
      <h3>参与门店</h3><div class="gStores">${stores.map(x=>`<label><input type="checkbox" name="point" value="${x.id}" ${!old||old.stores.includes(x.id)?'checked':''}>${h(x.name)}</label>`).join('')}</div>
      <h3>时间与规则 · 北京时间</h3><div class="gFields">
      ${datetime('start','开团时间',old?.start||minute())}${datetime('end','截单时间',old?.end||datetimeAt(24))}${datetime('pickup','提货时间',old?.pickup||datetimeAt(48))}
      ${qty('min','最低成团（份）',old?.min||10)}${qty('limit','每人限购（份）',old?.limit||5)}${qty('hold','预占（分钟）',old?.hold||30,1440)}</div>
      <p class="hint">一盒、一盘或一只均算一份。全团跨店累计，截单只计已收款份数。超时或截单未收款自动取消，未成团的微信订单自动申请退款，其余按原方式办理。</p>`,(f,form)=>{
      const items=Array.from(form.querySelectorAll('#gRows .gRow'),r=>({...specs[+r.querySelector('select').value],price:fen(r.querySelector('[name=price]').value),cap:+r.querySelector('[name=cap]').value,preorder:r.querySelector('[name=presale]').checked}))
      const p={...f,items,stores:new FormData(form).getAll('point').map(Number),min:+f.min,limit:+f.limit,hold:+f.hold}
      if(!old)selected=0
      send(old?'edit':'create',{p},old?'已更新规则':'团购已发布')
    },old?'保存':'发布团购','',true)
    $('#gAdd').onclick=()=>$('#gRows').insertAdjacentHTML('beforeend',row())
    $('#gRows').onclick=e=>{if(e.target.hasAttribute('data-remove'))e.target.closest('.gRow').remove()}
    $('#gRows').onchange=e=>{if(e.target.matches('select')){
      const r=e.target.closest('.gRow'),s=specs[+e.target.value],input=r.querySelector('[name=presale]')
      r.querySelector('[name=price]').value=s.price/100
      input.checked=input.disabled=!product(db,s.kind).tracked
    }}
  }
  function overview(){
    actions.innerHTML=button('create','＋ 新建团购','primary')
    const pg=db.groupPage
    const rows=list.map(x=>{
      const {paid,held}=progress(db,x),refunds=x.refunds.filter(r=>!r.at)
      return `<tr><td>${button('open:'+x.id,h(x.title))}<small class="block">#${x.id} · ${x.items.length} 种规格 · ${x.stores.length} 店</small></td><td>${phases[phase(x)]}${refunds.length?'<small class="block neg">待退款 '+refunds.length+' 单</small>':''}</td>
      <td><b>${paid}</b> / ${x.min} 份<progress max="${x.min}" value="${paid}"></progress></td><td>${held} 份</td>
      <td>${when(x.end)}</td><td>${when(x.pickup)}</td><td>${button('open:'+x.id,'管理 →')}</td></tr>`
    })
    view.innerHTML=`<section class="groupDesk"><div class="bar"><h2>全部团购 · ${pg?.count??rows.length}</h2>${pg?`${pg.number>1?button('page:'+(pg.number-1),'上一页'):''} 第 ${pg.number} / ${pg.pages} 页 ${pg.number<pg.pages?button('page:'+(pg.number+1),'下一页'):''}`:''}<span class="right">成团进度按收款份数计算</span></div>
    ${rows.length?table(['团购','状态','成团进度','待收款预占','截单时间','提货时间','操作'],rows):'<div class="blank"><b>还没有团购</b><p>选定商品、价格和自提门店，发布第一场预售。</p></div>'}</section>`
  }
  function detail(){
    const {orders,paid,held,live}=progress(db,g),pending=g.refunds.filter(x=>!x.at)
    const fees=db.expenses.filter(x=>g.expenses.includes(x.id)),s=stats(orders,fees)
    const lines=buyList(db,g),points=manifests(db,g)
    const won=g.result==='won',used=counts(g,g.joined?orders.filter(o=>g.joined.includes(o.id)):live)
    const tabs={orders:'参团订单',...(won?{buy:'采购清单',ship:'门店分货与配送'}:{}),...(g.refunds.length?{refund:'退款清单'}:{}),profit:'单团利润'}
    if(!tabs[mode])mode='orders'
    actions.innerHTML=button('back','全部团购')+(!g.result?(!orders.length?button('edit','编辑规则',''):'')+button('void','取消团购','danger')+(phase(g)==='open'?button('close','提前截单','primary'):''):'')
    view.innerHTML=`<section class="groupDesk"><div class="bar"><h2>${h(g.title)}</h2><strong>${phases[phase(g)]}</strong><span class="right">#${g.id}</span></div>
      <p>开团 ${when(g.start)}　截单 ${when(g.closed||g.end)}　提货 ${when(g.pickup)}</p>
      <p>${g.stores.map(store).join('、')}　·　每人限购 ${g.limit} 份　·　待收款保留 ${g.hold} 分钟</p>
      ${metrics([['已收款份数 / 成团线',paid+' / '+g.min],['待收款预占',held+' 份'],['待退款',m(sum(pending,x=>x.amount))],['公摊前结余',m(s.profit)]])}
      <div class="bar tabs">${Object.entries(tabs).map(([k,v])=>button('tab:'+k,v,k===mode?'chosen':'')).join('')}</div><div id="gTab"></div></section>`
    const target=$('#gTab')
    if(mode==='orders'){
      target.innerHTML=`<p>${g.items.map((x,i)=>h(label(x))+(x.preorder?'（预售）':'')+'　'+m(x.price)+'　'+used[i]+'/'+x.cap+' 份').join('　｜　')}</p>`+
        table(['订单','提货人 / 门店','商品','订单金额','状态','操作'],orders.map(o=>`<tr><td>${orderLink(o)}</td><td>${h(o.customer)}<small class="block">${store(o.store)}</small></td><td class="wrapCell">${linesText(o)}</td><td>${m(total(o).sum)}</td><td>${groupStatus(db,o)||stages[o.status]}${o.status==='unpaid'?'<small class="block">'+when(o.holdUntil)+' 到期</small>':''}</td><td>${o.status==='unpaid'?button('paid:'+o.id,'登记收款'):'—'}</td></tr>`))
    }else if(mode==='refund'){
      target.innerHTML='<p>已冲销销售收入、释放库存。微信支付自动申请原路退款，请勿手工重复转账。其他付款核对凭证后确认。</p>'+table(['订单','提货人','应退','状态','凭证'],g.refunds.map(r=>`<tr><td>${orderLink(r)}</td><td>${h(lookup(orders,r.id).customer)}</td><td>${m(r.amount)}</td><td>${r.at?'已退 · '+when(r.at):online(db,r.id)?'微信退款处理中':button('confirm:'+r.id,'确认已退款')}</td><td>${h(r.note)}</td></tr>`))
    }else if(mode==='profit'){
      const ids=new Set(orders.map(o=>o.id))
      const bills=storeLedger(db,total).flatMap(x=>x.rows.filter(r=>ids.has(r.id)).map(r=>({...r,store:x.id})))
      const actual=sum(orders.filter(o=>o.status==='done'),o=>total(o).fee)
      const rows=[['收款总额',s.gross],['退款（含待退）',-s.returned],['商品成本',-s.purchase],['包装耗材',-s.packaging],['核销门店费用',-actual],['未核销预计费用',actual-s.fee],['配送支出',-s.extra],['公摊前结余（含未核销）',s.profit]]
      target.innerHTML=table(['项目','金额'],rows.map(([k,n])=>`<tr><td>${k}</td><td><b>${m(n)}</b></td></tr>`))+`<p>未匹配入库的商品先按报价估算，到货后按实际批次更新。结算付款不重复扣费。${link('payout','门店结算')}　${s.gross?`<button type="button" class="link" data-act="profitFor" data-dim="campaign" data-id="${g.id}">查看本团净利润与费用来源 →</button>`:''}</p>`+fees.map(e=>`<p>${h(e.note)} · ${m(e.amount)}</p>`).join('')
      if(bills.length)target.innerHTML+=table(['门店','核销单','佣金','提货费','已结净额','待结 / 负数待扣'],bills.map(r=>`<tr><td>${store(r.store)}</td><td>${r.no}</td><td>${m(r.commission)}</td><td>${m(r.pickup)}</td><td>${m(r.paid)}</td><td>${m(r.remaining)}</td></tr>`))
    }else if(mode==='buy'){
      const rows=lines.map(r=>[r.name,r.unit,r.qty,r.filled,r.open,r.waiting,r.need])
      const orders=purchaseStats(db).filter(o=>g.purchases.includes(o.id))
      target.innerHTML=`<div class="bar">${button('csv','导出采购清单','')}<button class="link" data-act="groupPO" data-id="${g.id}">本团采购单与验收 →</button>${lines.some(x=>x.need>0)?button('buy','按缺口下采购单','primary right'):''}</div>`+
        table(['商品','单位','需求','已配货','在途','入库待匹配','还需采购'],rows.map(row=>'<tr>'+row.map(v=>'<td>'+h(v)+'</td>').join('')+'</tr>'))+
        orders.map(o=>`<p>${poNo(o)}　${h(lookup(db.suppliers,o.supplier).name)}　${o.status} · 验收 ${m(o.actual)}</p>`).join('')+'<p>在采购管理中验收并匹配订单。入库待匹配时请先检查批次是否够配整盒。</p>'
    }else{
      target.innerHTML=`<div class="bar">${button('csv','导出分货清单','')}${link('dispatch','门店分货')}${link('fleet','配送管理')}</div>`+
      table(['自提门店','分货明细','待发','配送中','待提','已提','操作'],points.map(x=>`<tr><td>${store(x.id)}</td><td class="wrapCell">${h(x.lines.map(l=>l.label+' × '+l.count).join('，'))}</td><td>${x.paid}</td><td>${x.road}</td><td>${x.ready}</td><td>${x.done}</td><td>${x.orders.length?`<button type="button" class="link" data-act="schedule" data-key="${docNo(g.id,x.id)}">${tripFor(db,docNo(g.id,x.id))?tripNo(tripFor(db,docNo(g.id,x.id))):x.paid?'安排配送':'查看'}</button>`:''}</td></tr>`))+
      table(['订单','门店','配送记录','交付进度'],points.flatMap(x=>x.orders.map(o=>`<tr><td>${orderLink(o)}</td><td>${store(x.id)}</td><td>${o.delivery?when(o.delivery.at)+' · '+h(o.delivery.note):'—'}</td><td>${o.arrived&&o.status==='packed'?'已到店':groupStatus(db,o)||stages[o.status]}</td></tr>`)))
    }
  }
  function orderForm(){
    const rows=buyList(db,g).filter(r=>r.need)
    panel('按缺口下采购单',`${whField(db,h,db.orders.find(o=>o.campaign===g.id&&o.status==='paid')?.wh)}<label>预计到货<input name="eta" type="date" required min="${dateStr()}" max="${g.pickup.slice(0,10)}" value="${g.pickup.slice(0,10)}"></label>
      ${rows.map((r,i)=>`<h3>${h(r.name)} · 缺 ${r.need}${h(r.unit)}</h3><div class="gFields"><label>供应商<select name="s${i}">${vendors.map(s=>`<option value="${s.id}" ${s.id===r.supplier?'selected':''}>${h(s.name)}</option>`).join('')}</select></label><label>数量<input type="number" name="q${i}" min="0" max="${r.need}" step="0.001" required value="${r.need}"></label><label>进价 / 元${price(r.cost,'c'+i)}</label></div>`).join('')}
      <p>数量可调至 0 跳过。按供应商分别建单，后续请在采购管理验收入库。</p>`,f=>send('buy',{wh:+f.wh||1,eta:f.eta,lines:rows.map((r,i)=>({kind:r.id,supplier:+f['s'+i],qty:+f['q'+i],cost:fen(f['c'+i])})).filter(l=>l.qty)},'已生成采购单'),'确认采购','',true)
    rows.forEach((r,i)=>{const form=drawer.querySelector('form');form['s'+i].onchange=()=>{form['c'+i].value=quote(product(db,r.id),lookup(vendors,+form['s'+i].value))/100}})
  }
  function click(e){
    const b=e.target.closest('[data-g]')
    if(!b)return
    const [act,k]=b.dataset.g.split(':'),id=+k
    if(act==='page'){groupPage=id;selected=0;return refreshWindow()}
    if(act==='create')return editor()
    if(act==='back'||act==='open'||act==='tab'){
      if(act!=='tab')selected=id||0
      mode=act==='tab'?k:'orders'
      if(db.groupPage&&act!=='tab')return refreshWindow()
      return mountGroups({refreshWindow,db,book,esc:h,money,fen,table,commit,panel,confirmBox,warn,csv,drawer,linesText})
    }
    if(act==='edit')return editor(g)
    if(act==='buy')return orderForm()
    if(act==='close'||act==='void'){
      const {held,paid}=progress(db,g)
      const outcome=act==='void'||paid<g.min?'将释放库存并为已收款订单生成待退款清单。':'将成团并生成采购和分货清单。'
      return confirmBox(act==='void'?'取消整个团购？':'提前截单？',`已收款 ${paid} 份，成团线 ${g.min} 份。待收款 ${held} 份将取消。${outcome}操作不可撤销。`,()=>send(act),'确认',true)
    }
    if(act==='paid'){
      const o=lookup(db.orders,id)
      return confirmBox('登记收款',h(o.customer)+' · 请确认已收到 '+m(total(o).sum)+'。',()=>commit({op:'move',ids:[id],to:'paid'},'已登记收款'),'确认收款',false,fundPicker(db,h,'sale'))
    }
    if(act==='confirm'){
      const amount=lookup(g.refunds,id).amount
      return panel('确认已退款',`<p>请确认已向 ${h(lookup(db.orders,id).customer)} 退回 ${m(amount)}。此操作仅登记，不会转账。</p>${fundPicker(db,h,'refund')}<label>退款凭证或说明<input name="note" required maxlength="100"></label>`,f=>send('confirm',{order:id,amount,note:f.note}),'已实际退回')
    }
    if(act==='csv'){
      if(mode==='buy')return csv([['商品','单位','需求','已配货','在途','入库待匹配','还需采购'],...buyList(db,g).map(x=>[x.name,x.unit,x.qty,x.filled,x.open,x.waiting,x.need])],'团购'+g.id+'采购')
      return csv([['门店','提货时间','规格','份数'],...manifests(db,g).flatMap(x=>x.lines.map(l=>[lookup(db.stores,x.id).name,when(g.pickup),l.label,l.count]))],'团购'+g.id+'分货')
    }
  }
  actions.onclick=view.onclick=click
  if(g)detail()
  else overview()
}
