import {buildLedger,compareRows,previousRange,dimensions,fields,routeKey,summarize,groupRows} from './profit.js'
import {valid} from './domain.js'
import {tripNo,methods,keys,tripTotal} from './delivery.js'

const modes={actual:'实际 · 已核销及退款',all:'预估 · 含未提货'}
const sorting={profit:'净利润从高到低',worst:'亏损优先',margin:'利润率最高',net:'净销售额最高',loss:'损失最多',delta:'净利润增加最多'}
const costCols=['damage','recovery','gross','refund','net','purchase','packaging','delivery','tripDelivery','sharedDelivery','commission','pickup','writeOff','other','retained','shared','direct','loss']
const names={...fields,margin:'净利率',perOrder:'单均利润',perTrip:'趟均利润',orders:'计入订单',pending:'未核销',trips:'发车数',stores:'门店数',qty:'净销量'}
const dayText=d=>d?d[0]===d[1]?d[0]:d.join(' 至 '):'不对比'
const pct=v=>v==null?'—':(100*v).toFixed(1)+'%'
const q=s=>document.querySelector(s)
const tint=n=>n==null||!n?'':n<0?'pfNeg':'pfPlus'
const byId=xs=>new Map((xs||[]).map(x=>[x.id,x]))
const click=(key,title,cls='link')=>`<button type="button" class="${cls}" data-pf="${key}">${title}</button>`
let ui={},jump
export function focusProfit(dim,id){jump={dim,id}}
export function mountProfit({db,book,from,to,esc:h,money,panel,drawer,csv,no,icon}){
  if(ui.book!==book)ui={book,dim:'store',basis:'actual',mode:'prev',sort:'profit',view:'rank',term:'',page:1,only:null}
  const target=jump
  jump=null
  if(target)Object.assign(ui,{dim:target.dim,only:null,term:'',page:1,view:'rank',basis:'actual',mode:'prev'})
  const view=q('#view'),actions=q('#pfActions')
  const m=n=>n==null?'—':money(n,true)
  const diff=(x,y)=>x==null||y==null?'—':`<span class="${tint(x-y)}">${x>y?'+':''}${m(x-y)}</span>`
  const opts=(items,value)=>Object.entries(items).map(([k,v])=>`<option value="${k}" ${k===value?'selected':''}>${h(v)}</option>`).join('')
  const stores=byId(db.stores),goods=byId(db.products),groups=byId(db.campaigns),trips=byId(db.trips)
  const shop=id=>stores.get(id)?.name||'未归属门店'
  const label=(dim,id)=>{
    if(!id)return {campaign:'普通订单及无团支出',trip:'未关联车次',route:'未关联线路',store:'未归属门店',product:'未归属商品'}[dim]
    if(dim==='store')return shop(id)
    if(dim==='product')return goods.get(id)?.name||id
    if(dim==='campaign')return (groups.get(id)?.title||'团购')+' #'+id
    if(dim==='trip')return tripNo(trips.get(id))
    const [start,ids,back]=JSON.parse(id)
    return [start,...ids.map(shop),...(back?[start]:[])].join(' → ')
  }
  const current=[from,to],limit=20
  let ledger,report,period,visible
  const unit=(dim,id)=>dim==='product'&&id?goods.get(id)?.unit||'':''
  const number=(a,key,suffix='')=>{
    const val=a?.[key]
    if(val==null)return '—'
    if(key==='margin')return pct(val)
    if(key==='qty')return val+' '+h(suffix)
    if(['orders','pending','trips','stores'].includes(key))return val
    return m(val)
  }
  function render(reload=false){
    if(!ledger||reload){
      try{ledger=buildLedger(db,ui.basis==='all')}
      catch(err){actions.innerHTML='';view.innerHTML=`<section class="blank">${h(err.message)}，请核对原始记录后刷新。</section>`;return}
    }
    period=ui.mode==='prev'?previousRange(from,to):ui.mode==='custom'?ui.period:null
    if(!period&&ui.sort==='delta')ui.sort='profit'
    report=compareRows(ledger,ui.dim,current,period,ui.only)
    const {now:s,before:b}=report
    actions.innerHTML=click('rules','计算说明')+click('export',icon('Download',16)+' 导出分析','primary')
    const metrics=[['profit',ui.basis==='actual'?'实际净利润':'预估净利润'],['net','净销售额'],['margin','净利率'],['loss','报损及损失']]
    const sub={net:'退款 '+m(s.refund),loss:'含成本内损失 '+m(s.retained),margin:'单均利润 '+m(s.perOrder)}
    const gap=period?(b.lines.length?diff(s.profit,b.profit):'暂无记录'): '计入 '+s.orders+' 单'
    view.innerHTML=`<section id="pfTop">
      <div class="pfTools"><select id="pfBasis" aria-label="利润口径">${opts(modes,ui.basis)}</select>
      <span>本期 ${dayText(current)}</span><button type="button" class="pfCompare" data-pf="compare">${icon('CalendarDays',16)} ${period?'对比 '+dayText(period):'选择对比期'} ${icon('ChevronDown',13)}</button>
      ${ui.only?click('reset','仅看 '+h(label(ui.only.dim,ui.only.id))+' ×','pfOnly'):''}</div>
      <div class="pfMetrics">${metrics.map(([k,n])=>`<div><span>${n}</span><strong class="${k==='profit'?tint(s.profit):''}">${number(s,k)}</strong><small>${k==='profit'?(period?'较对比期 ':'')+gap:sub[k]}</small></div>`).join('')}</div>
      <div class="pfLedger">${s.orders} 笔计入 · ${s.pending} 笔未核销${ui.basis==='actual'?'，未计入其销售和销货成本，已发生支出保留':'，含预计门店费'}<span>分摊前利润 ${m(s.direct)} − 公摊 ${m(s.shared)} = <b>${m(s.profit)}</b></span></div>
    </section>
    <section id="pfArea"><div class="pfTools pfTabs"><div class="tabs">${Object.entries(dimensions).map(([k,n])=>click('dim:'+k,n,k===ui.dim?'chosen':'')).join('')}</div>
    <div class="pfPair">${click('view:rank','利润排行',ui.view==='rank'?'on':'')+click('view:cost','成本构成',ui.view==='cost'?'on':'')}</div></div>
    <div class="pfControls"><input type="search" id="pfTerm" value="${h(ui.term)}" placeholder="搜索${dimensions[ui.dim]}名称或编号" aria-label="搜索经营对象"><select id="pfSort" aria-label="排序">${opts(period?sorting:Object.fromEntries(Object.entries(sorting).filter(([k])=>k!=='delta')),ui.sort)}</select><span id="pfCount"></span></div>
    <div id="pfGrid"></div></section>`
    q('#pfBasis').onchange=e=>{ui.basis=e.target.value;ui.page=1;render(true)}
    q('#pfSort').onchange=e=>{ui.sort=e.target.value;ui.page=1;paint()}
    q('#pfTerm').oninput=e=>{ui.term=e.target.value;ui.page=1;paint()}
    paint()
  }
  function subtitle(dim,r,s){
    if(!r.id)return '单列核对 · 计入合计'
    if(dim==='trip'){
      const t=trips.get(r.id)
      return t.vehicle+' · '+t.stops.length+' 站'
    }
    if(dim==='route')return s.trips+' 趟 · 趟均 '+m(s.perTrip)
    if(dim==='campaign')return groups.get(r.id)?.pickup.slice(0,10)+' 提货'
    if(dim==='product')return '净售 '+s.qty+' '+unit(dim,r.id)
    return s.orders+' 单 · '+s.pending+' 单未核销'
  }
  function paint(){
    const dim=ui.dim
    const sortValue=x=>ui.sort==='delta'?x.delta:!x.a?-Infinity:ui.sort==='worst'?-x.a.profit:x.a[ui.sort]??-Infinity
    visible=report.list.filter(r=>[label(dim,r.id),r.id,subtitle(dim,r,r.a||r.b)].join(' ').toLowerCase().includes(ui.term.trim().toLowerCase()))
      .sort((a,b)=>Number(!a.id)-Number(!b.id)||sortValue(b)-sortValue(a)||label(dim,a.id).localeCompare(label(dim,b.id),'zh-CN'))
    const max=Math.max(1,Math.ceil(visible.length/limit))
    ui.page=Math.min(ui.page,max)
    const begin=(ui.page-1)*limit
    const top=visible.reduce((n,r)=>Math.max(n,Math.abs(r.a?.profit||0)),1)
    const count=visible.filter(x=>x.id&&x.a),losers=count.filter(x=>x.a.profit<0)
    const linked=summarize(count.flatMap(x=>x.a.lines))
    q('#pfCount').textContent='本期 '+count.length+' 个'+dimensions[dim]+' · '+losers.length+' 个亏损'
    const cols=ui.view==='rank'?['margin','net',...(period?['previous','delta']:[]),dim==='route'?'perTrip':'perOrder','loss']:costCols
    const labels={...names,previous:'对比期利润',delta:'利润变化'}
    const item=(r,i)=>{
      const {a,b,id}=r,amt=a?.profit||0,sub=subtitle(dim,r,a||b)
      const name=label(dim,id)
      return `<tr class="${id?'':'pfMisc'}"><td title="${h(name)}">${click('open:'+(begin+i),h(name),'link pfTitle')}<small>${!a?'仅对比期 · ':''}${h(sub)}</small></td>
        <td class="pfAmount"><b class="${tint(amt)}">${m(a?.profit)}</b><div class="pfTrack"><i class="${amt<0?'loss':''}" style="width:${Math.abs(amt)/top*50}%"></i></div></td>
        ${cols.map(k=>`<td>${k==='previous'?m(b?.profit):k==='delta'?(!a?'本期无记录':!b?'本期新增':diff(a.profit,b.profit)):number(a,k)}</td>`).join('')}
        <td>${click('open:'+(begin+i),'明细')}</td></tr>`
    }
    const needsTrip=['route','trip'].includes(dim)
    const scoped=(report.now.groups.has(dim==='route'||dim==='product'?'':0)||ui.term)&&count.length
      ?`<div class="pfScope"><b>${ui.term?'匹配的'+dimensions[dim]:'已关联'+dimensions[dim]} · 本期小计</b><span>净销售额 ${m(linked.net)}</span><span>配送费用 ${m(linked.delivery)}${linked.sharedDelivery?'（含公摊 '+m(linked.sharedDelivery)+'）':''}</span><span>净利润 <strong class="${tint(linked.profit)}">${m(linked.profit)}</strong></span></div>`:''
    const help=!ui.term&&!count.length&&(needsTrip||dim==='campaign')?`<div class="pfNote">${needsTrip?'本期没有已发车记录，排车计划不计利润。':'本期没有已入账的团购订单。'}<button type="button" class="link" data-act="go" data-page="${needsTrip?'fleet':'groups'}">${needsTrip?'查看配送管理':'查看团购预售'}</button></div>`:''
    q('#pfGrid').innerHTML=help+scoped+(visible.length?`<div class="pfScroll" tabindex="0" aria-label="利润明细表"><table><thead><tr><th>${dimensions[dim]} / 明细</th><th>净利润</th>${cols.map(k=>`<th>${labels[k]}</th>`).join('')}<th>追溯</th></tr></thead>
    <tbody>${visible.slice(begin,begin+limit).map(item).join('')}</tbody></table></div>
    <div class="pfFoot"><span>共 ${visible.length} 项 · 点名称看来源和横向对比</span>${max>1?`<div>${click('prev','上一页')}　${ui.page} / ${max}　${click('next','下一页')}</div>`:''}</div>`:'<p class="blank">暂无匹配记录，请调整日期或筛选条件。</p>')+
    `<p class="footnote">${dim==='route'?'线路按出发点、门店停靠顺序和返程设置合并。':''} 搜索只过滤排名。成本内损失已包含在采购或包装中，报损合计不再扣减。</p>`
  }
  function rules(){
    panel('利润怎样计算',`<div class="pfExplain">
      <h3>净利润 = 净销售额 − 全部记账成本</h3>
      <p>销售原额含换货补收，减退款得净销售额。再扣采购、包装、配送、佣金、提货费、独立报损及其他支出。已发生的损失在采购或包装内列示一次。未记账的费用不会自动估算。</p>
      <h3>时间和口径</h3><p>按原订单交付日统计，售后回写原期。独立支出按登记日统计。实际口径只计核销和全退订单，已支出的费用全部保留。发车后尚未核销时可能暂时亏损。切到含未提货预估，可与“成本利润”的经营利润核对。</p>
      <h3>直接成本</h3><p>用商品出库成本或原单进价，计入补发、换货并扣除回库，按包装实际领用及回收计价。佣金按净销售额、提货费按计费份数分配。采购单付款、预付款和门店打款不再扣减。</p>
      <h3>配送与公共费用</h3><p>按发车时选定的方式分到每单，保留退款订单已发生的运费。车次生成的支出只算一次。配送费用包含车次分摊和单独录入的运输冷藏费用。同一笔费用请勿再手工录入。其余无专属对象的费用按当日已收款订单商品销售原额分摊，含后续退款及未核销单。库存报损仅分给同日同商品，无匹配时单列。旧团专属费用只在本团分配。金额按分计算，先分摊再筛选。</p>
      <h3>如何选品和选线</h3><p>比较分摊前利润和净利润，可分辨亏损来自直接成本还是公摊。查看单均和趟均利润时同时看订单量与未核销数。不同维度是同一账本的不同拆分，不能相加。单均按计入的订单数计算，含全退单。</p></div>`)
  }
  function compare(){
    const base=period||current
    panel('选择对比期',`<div class="pfTools">${click('prevPeriod','上一个等长周期','')}${click('none','关闭对比','')}</div>
      <div class="formgrid"><label class="field">对比开始<input type="date" name="start" required value="${base[0]}"></label><label class="field">对比结束<input type="date" name="end" required value="${base[1]}"></label></div>
      <p>本期为 ${dayText(current)}。自定义对比期保留所选日期，按各期总额对比。</p>`,v=>{
      if(!valid(v.start)||!valid(v.end)||v.start>v.end){q('#drawer .err').textContent='请核对起止日期';return}
      ui.mode='custom';ui.period=[v.start,v.end];ui.page=1;drawer.close();render()
    },'应用对比')
    q('#drawer [data-pf=prevPeriod]').onclick=()=>{
      if(!previousRange(from,to)){q('#drawer .err').textContent='没有可用的等长前期，请选择自定义日期';return}
      ui.mode='prev';ui.page=1;drawer.close();render()
    }
    q('#drawer [data-pf=none]').onclick=()=>{ui.mode='off';if(ui.sort==='delta')ui.sort='profit';ui.page=1;drawer.close();render()}
  }
  function ledgerData(lines){
    const ids=new Map(),items=new Map()
    for(const x of lines){
      if(x.order){
        const k=x.order.id
        if(!ids.has(k))ids.set(k,[])
        ids.get(k).push(x)
      }
      for(const v of x.entries){
        if(!items.has(v.e.id))items.set(v.e.id,{...v,amount:0})
        items.get(v.e.id).amount+=v.amount
      }
    }
    return {orders:Array.from(ids.values(),xs=>({o:xs[0].order,s:summarize(xs)})),fees:[...items.values()]}
  }
  function table(head,rows,cls=''){
    return `<div class="pfScroll ${cls}"><table><thead><tr>${head.map(c=>`<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map(cells=>'<tr>'+cells.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')}</tbody></table></div>`
  }
  function tripInfo(t){
    return `<p class="pfNote">${h(t.vehicle)} · ${h(label('route',routeKey(t)))}<br>${methods[t.method]} · 整车合计 ${m(tripTotal(t))} · ${Object.entries(keys).map(([k,n])=>n+' '+m(t.costs[k])).join(' · ')}${t.km>0?' · '+(t.road?'路程':'估算')+t.km+' km':''}</p>`
  }
  function open(i){
    const row=visible[i],dim=ui.dim,id=row.id,name=label(dim,id)
    const lines=row.a?.lines||row.b.lines,periodLabel=row.a?'本期':'对比期'
    const {orders,fees}=ledgerData(lines)
    const peers=report.list.filter(x=>x.id!==id&&x.a)
    const keys=['profit','margin','perOrder',...(['trip','route'].includes(dim)?['perTrip','trips']:[]),'orders','pending',...(dim==='product'?['qty']:[]),...costCols]
    const select=`<label class="pfPick">对比对象<select id="pfPeer"><option value="">${period?'同一对象 · 对比期':'仅看本期'}</option>${peers.map((r,i)=>`<option value="${i}">本期 · ${h(label(dim,r.id))}</option>`).join('')}</select></label>`
    const drill=dim==='product'?'store':dim==='route'?'trip':dim==='trip'?'store':'product'
    const parts=Array.from(groupRows(lines,drill).values()).sort((a,b)=>b.profit-a.profit)
    const obj=row.a||row.b
    const unpaid=obj.pending&&ui.basis==='actual'
    const overview=unpaid?'还有 '+obj.pending+' 笔未核销，建议同时查看含未提货预估。':obj.direct<0?'分摊公共费用前已亏损 '+m(-obj.direct)+'，优先核对采购、退款和直接配送费。':obj.profit<0?'分摊前结余 '+m(obj.direct)+'，公摊 '+m(obj.shared)+' 后亏损 '+m(-obj.profit)+'。':''
    const tripNote=id&&['route','trip'].includes(dim)?`<p>${periodLabel}共 ${obj.trips} 趟，扣除配送前结余 ${m(obj.profit+obj.delivery)}，配送费用合计 ${m(obj.delivery)}（其中车次 ${m(obj.tripDelivery)}，公摊配送 ${m(obj.sharedDelivery)}），趟均净利润 ${m(obj.perTrip)}。</p>`:''
    const title=`<div class="pfInspect"><h3>${h(name)}</h3><p>${modes[ui.basis]} · ${dayText(current)}${period?'　对比 '+dayText(period):''}</p>
      ${dim==='trip'&&id?tripInfo(trips.get(id)):''}
      ${tripNote}${overview?'<p class="pfNote">'+overview+'</p>':''}${select}<div id="pfCompareTable"></div><p>报损合计与公摊均在上面各项成本中。未核销的单据仍可能有已发生的配送费用。</p>
      <h3>${periodLabel} · 按${dimensions[drill]}拆分</h3>
      ${table([dimensions[drill],'净销售额','配送费','公摊','净利润'],parts.map(r=>[h(label(drill,r.id)),m(r.net),m(r.delivery),m(r.shared),m(r.profit)]))}
      <h3>${periodLabel} · 原单追溯 · ${orders.length} 单</h3>
      ${orders.length?table(['原订单','提货状态','净销售额','采购','包装','门店费','配送','净利润'],orders.slice(0,60).map(({o,s})=>[`<button type="button" class="link" data-act="detail" data-id="${o.id}">${no(o)}</button>`,o.status==='done'?'已核销':o.status==='refund'?'全退':'未核销',...[s.net,s.purchase,s.packaging,s.commission+s.pickup,s.delivery,s.profit].map(m)])):'<p>无关联订单。</p>'}
      <h3>${periodLabel} · 费用来源 · ${fees.length} 笔</h3>
      ${fees.length?table(['凭证及来源','分配依据','原金额','分到本项'],fees.slice(0,60).map(v=>[`#${v.e.id} · ${h(v.e.category)}<small>${v.e.date} ${h(v.e.note)}</small>`,h(v.reason),m(v.e.amount),m(v.amount)])):'<p>本项没有单独登记的支出。</p>'}
      <p>原单和费用各显示前 60 条，可导出全部明细。费用来源只说明分摊依据，不再扣款。</p></div>`
    panel('利润明细',title,null,'',click('download','导出明细','')+click('focus','仅看此项','primary'),true)
    const draw=()=>{
      const pos=q('#pfPeer').value,peer=pos===''?null:peers[+pos],v=peer?peer.a:row.b
      const a=row.a,bName=peer?label(dim,peer.id):'对比期'
      const compare=!!peer||!!period
      q('#pfCompareTable').innerHTML=table(['指标','本期',...(compare?[h(bName),'本期减对照']:[])],keys.map(k=>{
        const change=a&&v?a[k]-v[k]:0
        const delta=a?.[k]==null||v?.[k]==null?'—':k==='margin'?(change*100).toFixed(1)+' 个百分点':k==='qty'&&unit(dim,id)!==unit(dim,peer?.id??id)?'—':['qty','orders','trips','pending'].includes(k)?+change.toFixed(3):m(change)
        return [names[k],number(a,k,unit(dim,id)),...(compare?[number(v,k,unit(dim,peer?.id??id)),delta]:[])]
      }),'pfSummary')
    }
    q('#pfPeer').onchange=draw;draw()
    q('#drawer [data-pf=focus]').onclick=()=>{
      ui.only={dim,id};ui.dim=drill;ui.term='';ui.page=1;drawer.close();render()
    }
    q('#drawer [data-pf=download]').onclick=()=>downloadLines(lines,name)
  }
  const csvFields=['orders','pending','trips',...Object.keys(fields),'margin','perOrder','perTrip']
  const value=(s,k)=>s?.[k]==null?'':['orders','pending','trips'].includes(k)?s[k]:k==='margin'?pct(s.margin):s[k]/100
  function downloadLines(lines,title){
    const {fees}=ledgerData(lines)
    csv([[title,modes[ui.basis],'金额单位为元'],['日期','单号','门店','商品','团购','车次','线路','参与销售统计','净销量','单位',...Object.values(fields)],
      ...lines.map(x=>[x.date,x.order?no(x.order):'',...Object.keys(dimensions).map(k=>label(k,x[k])),x.included?'是':'否',x.qty,unit('product',x.product),...Object.keys(fields).map(k=>value(x,k))]),
      [],['支出来源，仅用于核对','日期','分类','备注','分配依据','原金额','分到本项'],...fees.map(v=>[v.e.id,v.e.date,v.e.category,v.e.note,v.reason,v.e.amount/100,v.amount/100])],'利润来源')
  }
  function download(){
    const cols=['期间','日期','对象',...csvFields.map(k=>names[k]),'净销量','单位','本期利润减对比期']
    const records=[['利润分析',dimensions[ui.dim],modes[ui.basis],ui.only?label(ui.only.dim,ui.only.id):'全部','按元计，损失合计和公摊已在成本中'],cols]
    for(const r of visible)for(const [key,title,d] of [['a','本期',current],['b','对比期',period]]){
      const a=r[key]
      if(a)records.push([title,dayText(d),label(ui.dim,r.id),...csvFields.map(k=>value(a,k)),ui.dim==='product'?a.qty:'',unit(ui.dim,r.id),key==='a'&&r.b?r.delta/100:''])
    }
    csv(records,dimensions[ui.dim]+'利润对比')
  }
  function handle(e){
    const btn=e.target.closest('[data-pf]')
    if(!btn)return
    const [key,arg]=btn.dataset.pf.split(':')
    if(key==='dim'){ui.dim=arg;ui.term='';ui.page=1;return render()}
    if(key==='view'){ui.view=arg;return render()}
    if(key==='rules')return rules()
    if(key==='compare')return compare()
    if(key==='export')return download()
    if(key==='reset'){ui.only=null;ui.page=1;ui.term='';return render()}
    if(key==='open')return open(+arg)
    if(key==='next'||key==='prev'){ui.page=Math.max(1,ui.page+(key==='next'?1:-1));paint()}
  }
  view.onclick=actions.onclick=handle
  render()
  if(target&&visible){
    const i=visible.findIndex(r=>r.id===target.id&&r.a)
    if(i>=0){ui.page=1+Math.floor(i/limit);paint();open(i)}
  }
}
