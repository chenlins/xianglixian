import {sharesOf,owedBy,payers} from './liability.js'
import {purchaseStats} from './purchases.js'
import {countable} from './packs.js'
import {post} from './session.js'
import {previewLossBatch} from './domain.js'
import {wishes,groupOf,lossTotals,parties,stages,reasons,remedies,recovered,outstanding,lossOptions,lossAction,unsettled} from './loss.js'
import {bindLoss,lossArgs,lossFields} from './lossform.js'
import {eligibleLots} from './after.js'
import {localStock} from './network.js'
import {warehouseOf} from './bins.js'
import {charges} from './motor.js'

const by=(xs,id)=>xs?.find(x=>x.id===id)
const button=(k,t,c='link')=>`<button type="button" class="${c}" data-loss="${k}">${t}</button>`
const small=s=>`<small class="scSub">${s}</small>`
const source={customer:'顾客',store:'门店',driver:'司机',admin:'后台'}
const tabs={all:'全部记录',active:'待核实与处理',sent:'补送跟踪',debt:'待赔偿',end:'已结束'}
const filters={all:()=>true,active:x=>['open','review'].includes(x.state),sent:x=>['sent','delivered'].includes(x.state),debt:x=>outstanding(x)>0,end:x=>!unsettled(x)}
const note=(t='处理说明')=>`<label class="field full">${t}<textarea name="note" rows="3" required maxlength="160"></textarea></label>`
const amount=(k,t,v,max=1000000,min=0)=>`<label class="field">${t}（元）<input type="number" min="${min}" max="${max}" step=".01" required name="${k}" value="${v}"></label>`
const sum=(xs,fn)=>xs.reduce((s,x)=>s+fn(x),0)
export function mountLoss({db,book,esc:h,money,fen,commit,panel,drawer,table,warn,fundPicker,online}){
  const view=document.querySelector('#view'),head=document.querySelector('#lossActions')
  const rows=db.losses||[],m=x=>money(x||0,true)
  const store=x=>by(db.stores,x.store)?.name||'—',driver=id=>by(db.motor?.drivers,id)?.name||'—'
  let tab='all',query=''
  const responsibility=x=>sharesOf(x).map(s=>parties[s.party]+(s.rate?' '+s.rate/100+'%':'')+(x.shares?' '+m(s.amount):'')).join('、')
  function groupSummary(xs,estimate=false){
    const t=lossTotals(xs)
    return `<div class="hdTotals">${[[estimate?'进价估损':'实际报损',t[estimate?'estimate':'damage']],['顾客退款',t.refund],['补送运费',t.freight],['应赔合计',t.due],['已收及抵扣',t.received],['尚待赔偿',t.balance]].map(([s,n])=>`<div>${small(s)}<b>${m(n)}</b></div>`).join('')}</div>`
  }
  const grouped=new Map()
  for(const x of rows){
    const id=groupOf(x)
    if(!grouped.has(id))grouped.set(id,[])
    grouped.get(id).push(x)
  }
  const matches=(xs,k)=>k==='end'?xs.every(filters.end):xs.some(filters[k])
  const cases=()=>[...grouped.values()].filter(xs=>matches(xs,tab)&&xs.some(x=>['HD'+x.id,x.order,x.product,x.vehicle,x.key,x.note,store(x),driver(x.driver),reasons[x.reason]].join(' ').toLowerCase().includes(query.toLowerCase())))
  function groupRow(xs){
    const x=xs[0],t=lossTotals(xs),open=x.state==='open'
    const responsible=[...new Set(xs.flatMap(r=>sharesOf(r).map(s=>parties[s.party])).filter(Boolean))].join('、')
    return `<tr>
      <td><b>HD${x.batchId}</b>　<span class="hdCount">${t.count} 项</span>${small(h(x.events[0].at.replace('T',' ')))}</td>
      <td>${xs.slice(0,3).map(r=>`<div>${h(r.product)} × ${r.qty}${h(r.unit)} · ${reasons[r.reason]}</div>`).join('')}${xs.length>3?small('另有 '+(xs.length-3)+' 项'):''}</td>
      <td>${h(store(x))}${small('#'+x.order+' · '+source[x.source]+'上报')}</td>
      <td>${m(open?t.estimate:t.damage)}${small(open?'待核实':'退款 '+m(t.refund))}</td>
      <td>${responsible||'逐项定责'}${small(t.balance?'待赔 '+m(t.balance):t.due?'赔偿已结清':'—')}</td>
      <td><b class="${t.pending?'amber':''}">${open?'待核实':t.pending?'已处理 '+t.closed+'/'+t.count:'全部办结'}</b>${small(t.resend?'补送 '+t.resend+' 项':'同单处理')}</td>
      <td>${button('group:'+x.batchId,open?'联合处理':'查看汇总',open?'primary':'link')}</td></tr>`
  }
  function openGroup(id){
    const xs=grouped.get(id),x=xs[0],order=by(db.orders,x.order)
    const open=x.state==='open',title='货损 HD'+id+' · 原上报 '+xs.length+' 项'
    const intro=`<div class="hdIntro"><b>订单 #${x.order}　${h(store(x))}</b><span>${source[x.source]}上报 · ${h(x.events[0].at.replace('T',' '))}</span></div>`
    const outcome=r=>r.state==='rejected'?'未认定':r.scrap?wishes[r.refund?'scrap':'discard']:remedies[r.remedy]||stages[r.state]
    function results(lines,final){
      const liabilities=payers.map(party=>{
        const balance=sum(lines,r=>owedBy(r,party))
        const due=sum(lines,r=>sharesOf(r).find(s=>s.party===party)?.amount||0)
        return due?`<div><b>${parties[party]}</b><strong>${m(due)}</strong>${small('待收 '+m(balance))}</div>`:''
      }).join('')
      return groupSummary(lines)+(liabilities?`<h3>各方应赔</h3><div class="hdPayers">${liabilities}</div>`:'')+
        lines.map(r=>`<article class="hdResult">
          <div class="hdIntro"><b>${h(r.product)} × ${r.qty}${h(r.unit)}　<span class="hdCount">${outcome(r)}</span></b>
          ${final?button('view:'+r.id,r.state==='closed'&&outstanding(r)?'处理收赔':'详情'):'<b>应赔 '+m(r.due)+'</b>'}</div>
          <div>报损 ${m(r.written?r.amount:0)}　退款 ${m(r.refund)}${r.remedy==='resend'?'　补送运费 '+m(r.fee)+' · '+h(driver(r.courier))+' · '+stages[r.state]:''}</div>
          ${r.party?`<div class="hdParts">${sharesOf(r).map(s=>`<span>${parties[s.party]} ${s.rate?s.rate/100+'% ':''}<b>${m(s.amount)}</b>${final&&s.amount?' · 待收 '+m(owedBy(r,s.party)):''}</span>`).join('')}</div>`:''}
        </article>`).join('')
    }
    if(!open){
      panel(title,intro+results(xs,true)+'<p>补送签收和赔偿分别跟踪。点击商品明细可查看现场凭证、核减应赔或登记收款。</p>',null,'','',true)
      drawer.querySelector('.inner').onclick=click
      return
    }
    const local=localStock(db).filter(l=>!l.material&&l.wh===warehouseOf(order))
    const drivers=(db.motor?.drivers||[]).filter(d=>d.active)
    const opts=(dict,selected)=>Object.entries(dict).map(([k,v])=>`<option value="${k}" ${selected===k?'selected':''}>${h(v)}</option>`).join('')
    const card=(r,i)=>{
      const line=order.lines[r.line]
      const lots=eligibleLots(db,line).filter(l=>local.some(v=>v.lot===l.id&&v.free>0))
      const methods={...wishes,reject:'不予认定'}
      if(!['short','wrong'].includes(r.reason))delete methods.back
      const preferred=methods[r.wish]?r.wish:r.reason==='quality'?'scrap':r.reason==='damage'?'resend':'refund'
      const roles={shared:'多方分摊',...parties}
      if(!r.driver)delete roles.driver
      return `<article class="hdLine" data-row="${r.id}">
        <div class="hdIntro"><b><span data-number></span>${h(r.product)} · 原报 ${r.qty}${h(r.unit)}　<span class="hdCount">${reasons[r.reason]}</span></b><strong data-amount>估损 ${m(r.amount)}</strong></div>
        ${small('HD'+r.id+'　'+h(r.key||'未关联车次')+'　'+h(driver(r.driver))+'　'+h(r.note)+(r.wish?' · 期望'+wishes[r.wish]:''))}
        ${r.photo?`<details data-proof="${r.id}"><summary>查看现场照片</summary><img alt="现场照片"></details>`:''}
        <div class="hdCut">
          <label>本项数量（${h(r.unit)}）<input type="number" name="qty" required value="${r.qty}" min="${countable(r.unit)?1:.001}" step="${countable(r.unit)?1:.001}" max="${r.qty}"></label>
          <span data-count></span><button class="link" type="button" data-split>＋ 拆分处理</button><button class="link" type="button" data-remove>合并移除</button>
        </div>
        <div class="hdGrid">
          <label class="field">处理方式<select name="method">${opts(methods,preferred)}</select></label>
          <label class="field">责任方<select name="party" required><option value="">请选择</option>${opts(roles)}</select></label>
          ${amount('due','应赔',0,r.amount/100)}
        </div>
        <div class="hdShares" hidden>
          <div class="hdIntro"><select name="splitMode" aria-label="赔偿分摊方式"><option value="percent">按比例（%）</option><option value="amount">按金额（元）</option></select><output></output></div>
          <div class="hdGrid">${payers.filter(k=>roles[k]).map(k=>`<label class="field">${roles[k]}<input name="share_${k}" type="number" min="0" step=".01" placeholder="不参与"></label>`).join('')}</div>
          ${small('填写参与赔偿的两方或多方，未追偿部分由公司承担。')}
        </div>
        <div class="hdGrid" data-for="resend">
          <label class="field">出库批次<select name="lot" required>${line.lot?lots.map(l=>`<option value="${l.id}">#${l.id} ${h(l.batch)}　${m(l.cost)}</option>`).join('')||'<option value="">库存不足</option>':'<option value="0">原进价 · 未跟踪批次</option>'}</select></label>
          <label class="field">补送司机<select name="courier" required><option value="">${drivers.length?'请选择':'请先登记司机'}</option>${drivers.map(d=>`<option value="${d.id}">${h(d.name)}</option>`).join('')}</select></label>
          ${amount('fee','额外运费',0)}
          ${line.pack?'<label class="check"><input type="checkbox" name="packed">按整包装领用耗材</label>':''}
        </div>
        <div data-for="scrap discard">
          <label class="field">退回实物处理记录<input name="disposal" required maxlength="160" placeholder="记录回收时间、经手人和报损去向"></label>
          <label class="check"><input type="checkbox" name="scrap" required>已收回并隔离实物，不回可售库存</label>
        </div>
        <div data-for="discard"><label class="check"><input type="checkbox" name="agreed" required>已与顾客确认不退款</label></div>
        <div data-for="back"><label class="check"><input type="checkbox" name="back" required>已收回原批次完整商品并验收合格</label></div>
        <label class="field">核实说明<input name="note" maxlength="160" required placeholder="定责依据或不予认定原因"></label>
      </article>`
    }
    let command=null
    const read=row=>{
      const field=k=>row.querySelector('[name='+k+']'),val=k=>field(k)?.value
      const method=val('method'),reject=method==='reject'
      const p={lossId:+row.dataset.row,qty:+val('qty'),method,note:val('note'),party:reject?'':val('party'),due:fen(val('due')||0)}
      if(p.party==='shared'){
        p.splitMode=val('splitMode')
        const key=p.splitMode==='percent'?'rate':'amount'
        p.shares=payers.map(party=>({party,[key]:fen(val('share_'+party)||0)})).filter(s=>s[key])
      }
      if(method==='resend')Object.assign(p,{lot:+val('lot'),courier:+val('courier'),fee:fen(val('fee')),packed:!!field('packed')?.checked})
      if(method==='back')p.checked=field('back').checked
      if(['scrap','discard'].includes(method))Object.assign(p,{checked:field('scrap').checked,disposal:val('disposal'),agreed:field('agreed').checked})
      return p
    }
    const body=intro+`<div id="hdEdit"><p>预计进价损失 <b>${m(lossTotals(xs).estimate)}</b>。先填本项数量，再点「拆分处理」分配余量。同趟补送只填一次运费，其余填 0。</p>${xs.map(card).join('')}</div><div id="hdCheck" hidden></div>`
    panel(title,body,()=>{
      if(command)return commit(command,'联合货损处理已登记')
      try{
        const p={op:'lossBatch',batchId:id,id:order.id,lines:cards().map(read)}
        const {rows,totals}=previewLossBatch(db,p)
        const wx=online(db,order.id)
        confirmBox.innerHTML=results(rows,false)+`<p>实际报损已包含在原订单成本内。补送 ${totals.resend} 项，额外运费 ${m(totals.freight)}。应赔金额在实际收回或抵扣后才计入利润。</p>`+
          (totals.refund?(wx?'<p>将合并原路退款。等待微信确认期间请勿线下重复退款，成功后整单生效。</p>':fundPicker(db,h,'refund')+'<label class="check"><input type="checkbox" required>确认已向顾客线下退款 '+m(totals.refund)+'</label>'):'')+
          '<button type="button" id="hdBack">返回修改</button>'
        command={...p,amount:totals.refund}
        showCheck(true)
        confirmBox.querySelector('#hdBack').onclick=()=>{command=null;confirmBox.replaceChildren();showCheck(false)}
      }catch(e){warn(e.message)}
    },'核对整单','',true)
    const edit=drawer.querySelector('#hdEdit'),confirmBox=drawer.querySelector('#hdCheck'),cards=()=>[...edit.querySelectorAll('.hdLine')]
    function showCheck(on){
      edit.hidden=on;confirmBox.hidden=!on
      drawer.querySelector('.err').textContent=''
      drawer.querySelector('.inner').scrollTop=0
      drawer.querySelector('[type=submit]').textContent=on?'确认整单处理':'核对整单'
    }
    const siblings=row=>cards().filter(v=>v.dataset.row===row.dataset.row)
    function refresh(){
      for(const [i,row] of cards().entries()){
        const r=by(xs,+row.dataset.row),list=siblings(row)
        const field=k=>row.querySelector('[name='+k+']')
        const method=field('method').value,party=field('party'),due=field('due')
        const step=+field('qty').step,n=+field('qty').value
        const used=list.reduce((s,v)=>s+Math.round(+v.querySelector('[name=qty]').value*1000),0)/1000
        row.querySelector('[data-number]').textContent=(i+1)+'. '
        const status=row.querySelector('[data-count]')
        status.textContent='已分 '+used+' / '+r.qty+r.unit
        status.classList.toggle('neg',used!==r.qty)
        row.querySelector('[data-remove]').hidden=list.length===1
        row.querySelector('[data-split]').disabled=cards().length>=20||r.qty<step*(list.length+1)
        party.disabled=method==='reject'
        const shared=party.value==='shared'&&!party.disabled&&method!=='back'
        const split=row.querySelector('.hdShares'),mode=field('splitMode').value
        split.hidden=!shared
        for(const el of split.querySelectorAll('input,select'))el.disabled=!shared
        const pct=mode==='percent'
        const total=sum([...split.querySelectorAll('input')],el=>fen(el.value))
        const hint=split.querySelector('output')
        hint.textContent=pct?'已分 '+total/100+'% / 100%':'应赔合计 '+m(total)
        hint.classList.toggle('neg',pct&&total!==10000)
        const prior=list.slice(0,list.indexOf(row)).reduce((s,v)=>s+Math.round(+v.querySelector('[name=qty]').value*1000),0)
        const cost=Math.round(r.cost*(prior+Math.round(n*1000))/1000)-Math.round(r.cost*prior/1000)
        row.querySelector('[data-amount]').textContent='本项估损 '+m(cost)
        due.max=cost/100;due.readOnly=shared&&!pct
        due.disabled=party.disabled||!party.value||party.value==='company'||method==='back'
        if(due.disabled)due.value=0
        if(due.readOnly)due.value=(total/100).toFixed(2)
        row.querySelectorAll('[data-for]').forEach(box=>{
          const active=box.dataset.for.split(' ').includes(method)
          box.hidden=!active
          for(const el of box.querySelectorAll('input,select'))el.disabled=!active
        })
        const packed=field('packed')
        if(packed){
          packed.disabled=method!=='resend'||!Number.isInteger(n/order.lines[r.line].pack.size)
          if(packed.disabled)packed.checked=false
          packed.closest('label').hidden=packed.disabled
        }
      }
    }
    function bind(row){
      const r=by(xs,+row.dataset.row),input=k=>row.querySelector('[name='+k+']')
      input('splitMode').onchange=()=>{for(const el of row.querySelectorAll('.hdShares input'))el.value='';refresh()}
      row.querySelector('[data-split]').onclick=()=>{
        const qty=input('qty'),step=+qty.step
        let remain=Math.round(1000*r.qty)-sum(siblings(row),v=>Math.round(+v.querySelector('[name=qty]').value*1000))
        if(remain<step*1000){
          const first=Math.floor(+qty.value/(step*2))*step
          if(!first)return warn('请先调小本项数量，留出可拆分的余量')
          remain=Math.round((+qty.value-first)*1000)
          qty.value=Math.round(first*1000)/1000
        }
        row.insertAdjacentHTML('afterend',card(r,0))
        const next=row.nextElementSibling
        next.querySelector('[name=qty]').value=remain/1000
        next.querySelector('[name=method]').value=input('method').value==='refund'?'resend':'refund'
        bind(next);refresh()
        next.scrollIntoView({block:'nearest'})
      }
      row.querySelector('[data-remove]').onclick=()=>{
        const other=siblings(row).find(v=>v!==row)
        if(!other)return
        const qty=other.querySelector('[name=qty]')
        qty.value=Math.round((+qty.value + +input('qty').value)*1000)/1000
        row.remove();refresh()
      }
      const proof=row.querySelector('[data-proof]')
      if(proof)proof.ontoggle=async()=>{
        const img=proof.querySelector('img')
        if(proof.open&&!img.src)try{img.src=(await post('/lossPhoto/'+book,{id:+proof.dataset.proof})).image}catch(e){warn(e.message)}
      }
    }
    edit.oninput=refresh;edit.onchange=refresh
    cards().forEach(bind);refresh()
  }
  const summary=x=>`<div class="scPlan"><div class="scBar"><b>${reasons[x.reason]} · ${h(x.product)} × ${x.qty}${h(x.unit)}</b><span></span><strong>${m(x.amount)}</strong></div>
    ${small('HD'+x.id+'　订单 #'+x.order+'　'+h(store(x))+'　'+stages[x.state])}
    ${small((x.trip?'车次 #'+x.trip+'　'+h(x.vehicle)+'　'+h(driver(x.driver)):'未关联承运车次')+'　'+h(x.key||'')+'　'+(x.lot?'库存批次 #'+x.lot:''))}
    <p>${source[x.source]}上报　${h(x.note)}</p></div>`
  function list(){
    const xs=cases()
    view.querySelector('#lossList').innerHTML=table(['货损单 / 时间','异常商品','门店 / 车次','进价损失','责任 / 待赔','处理进度','操作'],xs.map(lines=>lines[0].batchId?groupRow(lines):singleRow(lines[0])))
  }
  function singleRow(x){return `<tr>
      <td><b>HD${x.id}</b>${small(h(x.events[0].at.replace('T',' ')))}</td>
      <td><b>${h(x.product)} × ${x.qty}${h(x.unit)}</b>${small(source[x.source]+' · '+reasons[x.reason]+(x.photo?' · 有照片':''))}</td>
      <td>${h(store(x))}${small('#'+x.order+' · '+h(x.vehicle||'未派车'))}</td>
      <td>${m(x.amount)}${small(x.remedy==='back'?'验收回库':x.written?'已报损':'预估')}</td>
      <td>${responsibility(x)||'待认定'}${small(outstanding(x)?'待赔 '+m(outstanding(x)):x.due?'已结清':'—')}</td>
      <td><b class="${unsettled(x)?'amber':''}">${stages[x.state]}</b>${small(remedies[x.remedy]||'')}</td>
      <td>${button('view:'+x.id,'详情')} ${x.state==='open'?button('group:'+x.id,'拆分 / 多方定责','primary')+button('review:'+x.id,'定责'):x.state==='review'?button('resend:'+x.id,'补送')+button('refund:'+x.id,'退款'):x.state==='closed'&&outstanding(x)?button('collect:'+x.id,'收赔偿'):''}</td></tr>`
  }
  function render(){
    const stats=[['待核实与处理',[...grouped.values()].filter(xs=>matches(xs,'active')).length+' 单'],['补送待交付或签收',rows.filter(filters.sent).length+' 项'],['累计报损 · 进价',m(sum(rows,x=>x.written?x.amount:0))],['待收赔偿',m(sum(rows,outstanding))]]
    head.innerHTML=button('report','登记异常','primary')
    view.innerHTML=`<div class="scStats">${stats.map(([s,v])=>`<div><small>${s}</small><strong>${v}</strong></div>`).join('')}</div>
      <section class="scDesk"><div class="scTabs">${Object.entries(tabs).map(([k,t])=>button('tab:'+k,t+' '+[...grouped.values()].filter(xs=>matches(xs,k)).length,tab===k?'chosen':'')).join('')}<span></span>
      <input id="lossSearch" type="search" value="${h(query)}" placeholder="单号、商品、门店或车牌"></div>
      <div class="scBar"><b>配送异常记录</b><span></span><small>累计退款 ${m(sum(rows,x=>x.refund||0))}　补送运费 ${m(sum(rows,x=>x.fee||0))}　已收回 ${m(sum(rows,recovered))}</small></div>
      <div id="lossList"></div>
      <p class="scHelp">按商品实际进价估算损失。已出库货物报损保留原成本，补送另计商品、耗材与运费。退款按原订单实收分摊。</p></section>`
    view.querySelector('#lossSearch').oninput=e=>{query=e.target.value.trim();list()}
    list()
    view.querySelector('.scDesk').onclick=click
  }
  async function act(k,id){
    if(k==='tab'){tab=id;return render()}
    const safe=f=>v=>Promise.resolve().then(()=>f(v)).catch(e=>warn(e.message))
    if(k==='group')return openGroup(+id)
    if(k==='report'){
      const opts=db.orders.flatMap(o=>lossOptions(db,o).map(p=>({...p,order:o.id,label:'#'+o.id+' · '+store(o)+' · '+p.label})))
      panel('登记配送异常',lossFields(opts,h),safe(async v=>commit({op:'loss',action:k,...await lossArgs(opts,v)})),'提交核实')
      return bindLoss(drawer,opts)
    }
    const x=by(rows,+id),o=by(db.orders,x.order)
    const title='HD'+id+' · ',s=summary(x)
    const cmd=p=>commit({op:'loss',action:k,id:x.id,...p})
    const form=(t,body,submit,label)=>panel(title+t,s+'<div class="formgrid">'+body+'</div>',safe(submit),label||t)
    const due=outstanding(x)
    if(k==='view'){
      const btn=(key,text,c='')=>button(key+':'+id,text,c)
      const actions=[
        x.batchId&&button('group:'+x.batchId,'返回联合单',''),
        !x.batchId&&x.state==='open'&&btn('group','拆分 / 多方定责'),!x.batchId&&x.state==='open'&&btn('review','确认责任','primary'),!x.batchId&&x.state==='open'&&btn('reject','不予认定'),
        x.state==='review'&&btn('resend','补送','primary'),x.state==='review'&&btn('refund','退款不回库'),
        x.state==='review'&&!x.written&&['wrong','short'].includes(x.reason)&&btn('back','退货回库退款'),
        x.state==='review'&&!x.written&&btn('write','登记报损'),x.state==='review'&&x.written&&o.arrived&&btn('accept','协商办结'),
        x.state==='sent'&&btn('deliver','代记司机交货'),
        due>0&&x.state==='closed'&&btn('collect','登记赔偿','primary'),due>0&&!x.payments.length&&btn('amend','核减赔偿')
      ]
      const info=[['责任归属',responsibility(x)],['拆分来源',x.sourceId&&'HD'+x.sourceId+' · 原上报 '+x.sourceQty+x.unit],...sharesOf(x).filter(s=>s.amount).map(s=>[parties[s.party]+'应赔 / 待赔',m(s.amount)+' / '+m(owedBy(x,s.party))]),['核实记录',x.finding],['报损说明',x.disposal],['期望处理',wishes[x.wish]],['处理结果',x.reply],
        ['实际退款',x.refund&&m(x.refund)],['补送司机与运费',x.courier&&driver(x.courier)+' · '+m(x.fee)],['交货说明',x.proof],
        ['应赔 / 已收 / 待赔',x.due&&[x.due,recovered(x),due].map(m).join(' / ')],
        ['司机反馈',x.replyDriver?(x.replyDriver==='confirm'?'已确认':'有异议')+' · '+x.driverNote:owedBy(x,'driver')?'未确认':''],['赔偿复核',x.amend]]
      panel(title+'处理详情',s+`<div class="scBar">${actions.filter(Boolean).join('')}</div>`+
        info.filter(([,v])=>v).map(([t,v])=>`<p>${t}　<b>${h(v)}</b></p>`).join('')+
        x.payments.map(p=>`<p>${h(p.date)} · ${parties[p.party||x.party]} · ${p.mode==='cash'?'实收':'抵扣'} ${m(p.amount)}　${h(p.ref)}</p>`).join('')+
        '<h3>处理记录</h3>'+x.events.map(e=>small(h(e.at.replace('T',' '))+'　'+h(e.label))).join('')+(x.photo?'<p>现场照片</p><img alt="现场照片" style="max-width:100%" id="lossPhoto">':''))
      drawer.querySelector('.inner').onclick=click
      if(x.photo){
        const img=drawer.querySelector('#lossPhoto')
        img.src=(await post('/lossPhoto/'+book,{id:x.sourceId||x.id})).image
      }
      return
    }
    if(k==='review'){
      form('确认责任',`<label class="field">责任方<select required name="party"><option value="">请选择</option>${Object.entries(parties).map(([k,t])=>`<option value="${k}">${t}</option>`).join('')}</select></label>`+amount('due','应赔',0,x.amount/100)+note('定责依据（司机责任时对本人可见）'),v=>cmd({...v,due:fen(v.due||0)}))
      const sel=drawer.querySelector('[name=party]'),input=drawer.querySelector('[name=due]')
      sel.onchange=()=>{input.disabled=!sel.value||sel.value==='company'||sel.value==='driver'&&!x.driver;if(input.disabled)input.value=0}
      return sel.onchange()
    }
    if(k==='amend'){
      if(!x.shares)return form('核减赔偿',amount('due','调整后应赔',due/100,due/100)+note('调整原因（须重新确认）'),v=>cmd({...v,due:fen(v.due)}))
      return form('核减赔偿',x.shares.map(s=>amount(s.party,parties[s.party],s.amount/100,s.amount/100)).join('')+note('按金额重新核定，司机须重新确认'),v=>{
        const shares=x.shares.map(s=>({party:s.party,amount:fen(v[s.party])})).filter(s=>s.amount)
        return cmd({shares,due:sum(shares,s=>s.amount),note:v.note})
      })
    }
    if(k==='collect'){
      const supplier=o.lines[x.line].supplier
      const free=sum(charges(db).filter(r=>r.driver===x.driver&&r.ready&&r.date<=new Date(Date.now()+28800000).toISOString().slice(0,10)),r=>r.due)
      const debt=sum(purchaseStats(db).filter(r=>r.supplier===supplier&&r.due>0),r=>r.due)
      const options=sharesOf(x).filter(s=>owedBy(x,s.party)>0)
      form('登记赔偿',`<label class="field">责任方与未收金额<select name="party">${options.map(s=>`<option value="${s.party}">${parties[s.party]} · ${m(owedBy(x,s.party))}</option>`).join('')}</select></label>
        <label class="field">收回方式<select name="mode"></select></label>`+
        amount('amount','本次收回',due/100,due/100,.01)+fundPicker(db,h,'sale')+
        '<label class="field">唯一凭证号<input name="ref" maxlength="60" required></label><p class="full" id="hdHelp"></p><label class="check full"><input type="checkbox" name="confirmed" required>已与供应商确认抵扣金额并留存凭证</label>',v=>cmd({...v,confirmed:!!v.confirmed,amount:fen(v.amount)}))
      const field=k=>drawer.querySelector('[name='+k+']')
      const sel=field('mode'),payer=field('party'),a=field('fundAccount'),confirm=field('confirmed')
      sel.onchange=()=>{
        a.disabled=sel.value!=='cash';a.closest('label').hidden=a.disabled
        confirm.checked=false;confirm.disabled=sel.value!=='supplierOffset';confirm.closest('label').hidden=confirm.disabled
        field('amount').max=field('amount').value=Math.min(owedBy(x,payer.value),sel.value==='offset'?free:sel.value==='supplierOffset'?debt:Infinity)/100
      }
      payer.onchange=()=>{
        const role=payer.value
        sel.innerHTML='<option value="cash">已实际收款</option>'+
          (role==='driver'?`<option value="offset" ${x.replyDriver!=='confirm'||!free?'disabled':''}>抵扣司机费用</option>`:
          role==='supplier'?`<option value="supplierOffset" ${!debt?'disabled':''}>抵扣供应商货款</option>`:'')
        drawer.querySelector('#hdHelp').textContent=(role==='driver'?driver(x.driver)+' · 可结 '+m(free)+'，抵扣须司机确认。':role==='supplier'?(by(db.suppliers,supplier)?.name||'供应商')+' · 已验收待付 '+m(debt)+'，按到期日先后抵扣。':'')+'仅登记真实收款或双方已确认的抵扣，抵扣不产生现金流水。'
        sel.onchange()
      }
      return payer.onchange()
    }
    if(['reject','write','accept','deliver'].includes(k)){
      const [title,help]={reject:['不予认定','说明原因，顾客和门店可见'],write:['登记报损','说明去向。已扣的库存不再扣减，仍需处理顾客权益'],accept:['协商办结','说明协商结果，顾客和门店可见。本次不补送、不退款'],deliver:['代记交货','核实交货时间与经手人，仍需门店签收']}[k]
      return form(title,note(help),cmd)
    }
    const resolve=v=>{
      const p={method:k,lossId:x.id,...v},amount=lossAction(db,p).amount||0
      return commit({op:'lossResolve',...p,amount},'已提交货损处理')
    }
    const l=o.lines[x.line]
    if(k==='resend'){
      const local=localStock(db).filter(r=>!r.material&&r.wh===warehouseOf(o)&&r.free>=x.qty)
      const lots=eligibleLots(db,l).filter(r=>local.some(v=>v.lot===r.id))
      const ds=db.motor?.drivers.filter(d=>d.active)||[]
      if(!ds.length)throw Error('请先在车辆与司机结算添加司机')
      if(l.lot&&!lots.length)throw Error('原仓没有足量合格批次，请补货后再操作')
      return form('补送出库',`<label class="field full">补送批次<select name="lot">${l.lot?lots.map(r=>`<option value="${r.id}">#${r.id} · ${h(r.batch)} · 进价 ${m(r.cost)} · 可用 ${local.find(v=>v.lot===r.id).free}${h(l.unit)}</option>`).join(''):'<option value="0">原单未跟踪批次，沿用原进价</option>'}</select></label>
        <label class="field">补送司机<select name="courier" required><option value="">请选择</option>${ds.map(d=>`<option value="${d.id}">${h(d.name)}</option>`).join('')}</select></label>`+amount('fee','额外补送运费',0)+
        (l.pack&&Number.isInteger(x.qty/l.pack.size)?'<label class="check full"><input type="checkbox" name="packed">按原整包装领用耗材</label>':'')+
        '<p class="full">立即登记原货报损并发出补送商品。门店签收后，额外运费进入补送司机的可结费用。</p>',v=>resolve({courier:+v.courier,fee:fen(v.fee),lot:+v.lot,packed:!!v.packed}),'确认出库')
    }
    const back=k==='back',total=lossAction(db,{method:k,lossId:x.id,checked:back}).amount
    form(remedies[k],`<p class="full">本次退款 <b>${m(total)}</b>。${online(db,o.id)?'按微信原支付渠道退款，到账以渠道结果为准。':'请确认已完成线下退款。'}${back?'回库后取消对应待赔偿。':'按原成本报损，商品不回库。'}</p>`+
      (online(db,o.id)?'':fundPicker(db,h,'refund'))+(back?'<label class="check full"><input type="checkbox" required>确认原批次货物已找回、完整且验收合格</label>':''),()=>resolve({checked:back}),'确认退款 '+m(total))
  }
  function click(e){
    const key=e.target.closest('[data-loss]')?.dataset.loss
    if(key)act(...key.split(':')).catch(e=>warn(e.message))
  }
  head.onclick=click
  render()
}
