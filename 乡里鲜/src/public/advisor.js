import {dateStr,shift} from './domain.js'
import {minute} from './campaigns.js'
const tabs={prices:'智能定价',sites:'自提点选址',buys:'采购优化',inputs:'行情与报价'}
const btn=(k,t,c='link')=>`<button type="button" data-ai="${k}" class="${c}">${t}</button>`
const sm=(t,amber=false)=>`<small class="ptNote${amber?' amber':''}">${t}</small>`
const pct=n=>n==null?'样本不足':(100*n).toFixed(1)+'%'
const chip=(t,status='')=>`<span class="adChip ${status}">${t}</span>`
const stat=rows=>`<div class="adStats">${rows.map(([a,b])=>`<div>${a}<strong>${b}</strong></div>`).join('')}</div>`
const choice=(k,t,values,current)=>`<label class="field">${t}<select name="${k}" required>${values.map(([v,label])=>`<option value="${v}" ${String(v)===String(current)?'selected':''}>${label}</option>`).join('')}</select></label>`
const grid=t=>'<div class="formgrid">'+t+'</div>'
const field=(k,t,v,attrs)=>`<label class="field">${t}<input name="${k}" value="${v}" ${attrs}></label>`
const num=(k,t,v,min,max,step=1)=>field(k,t,v,`type="number" min="${min}" max="${max}" step="${step}" required`)
const yuan=(k,t,v='',min=.01,max=10000)=>num(k,t,v,min,max,.01)
let ui={}
export async function mountAdvisor({db,book,rev,esc:h,money,fen,panel,drawer,table,csv,icon,commit,warn,go,checkUpdates,newStore}){
  if(ui.book!==book)ui={book,tab:'prices',days:90,depth:7}
  const bar=document.querySelector('#adActions'),view=document.querySelector('#view')
  const loading=document.createElement('div')
  loading.className='blank';loading.textContent='正在核对订单、库存和成本…';view.replaceChildren(loading)
  const m=n=>n==null?'—':money(n,true),amt=n=>n==null?'—':n/100
  const goods=db.products.filter(p=>p.enabled),vendors=db.suppliers.filter(v=>v.enabled)
  const stores=db.stores.filter(s=>s.enabled).map(s=>[s.id,h(s.name)])
  const product=id=>db.products.find(p=>p.id===id)
  let d
  try{
    const response=await fetch('/advisor/'+book+'?days='+ui.days+'&depth='+ui.depth,{cache:'no-store'})
    d=await response.json()
    if(!response.ok)throw Error(d.error)
    if(!loading.isConnected||!bar.isConnected)return
    if(d.rev!==rev){checkUpdates();throw Error('账本已更新，请刷新后查看')}
  }catch(e){
    if(loading.isConnected)loading.innerHTML=h(e.message)+'　'+btn('reload','重新计算')
    loading.onclick=()=>mountAdvisor({db,book,rev,esc:h,money,fen,panel,drawer,table,csv,icon,commit,warn,go,checkUpdates,newStore})
    return
  }
  const {prices,sites,buys,config,day}=d
  const {policy,markets,terms}=config
  const base={op:'adopt',day,version:d.version,days:d.days,depth:d.depth}
  const save=(action,p)=>commit({op:'strategy',action,p},'资料已保存，建议已重算')
  const specName=r=>h(r.name)+' · '+h(r.label)
  const productOptions=goods.map(x=>[x.id,h(x.name)+' / '+h(x.unit)])
  const priceControls=(r,i)=>r.recommended&&r.recommended!==r.price?btn('price:'+i,'确认调价','primary'):''
  const summary=()=>{
    const basic=prices.filter(p=>!p.index)
    const metrics=[['可调整售价',prices.filter(x=>x.recommended&&x.price!==x.recommended).length+' 个规格','目标净利率 '+policy.margin+'%'],
      ['7 天临期余量风险',basic.filter(r=>r.risk>0).length+' 种','已剔除过期及隔离批次'],
      ['建议走访或试运营',sites.filter(r=>['优先走访','可试运营'].includes(r.reason)).length+' 个小区','已登记 '+sites.length+' 个小区'],
      ['今天建议下单',buys.filter(r=>r.canBuy&&r.candidates[0].place===day).length+' 批',buys.filter(r=>r.target&&(!r.canBuy||r.candidates[0].urgent)).length+' 批需协调或复核']]
    return '<div class="ptTotal">'+metrics.map(([t,n,s])=>`<div>${t}<strong>${n}</strong>${sm(s)}</div>`).join('')+'</div>'
  }
  function priceRows(){
    return table(['商品 / 销售规格','历史销量 / 复购','库存 / 临期风险','现价 / 市场参考','建议价 / 预计单份净利','经营建议','操作'],prices.map((r,i)=>`<tr>
      <td>${btn('p:'+i,specName(r),'link adName')}${sm(r.index?'每'+h(r.label)+'含 '+r.size+h(r.unit):'基础单位')}</td>
      <td>${r.qty}${h(r.unit)}${sm(pct(r.repeat))}</td><td>${r.available}${h(r.unit)}${sm(r.risk?'可能余 '+r.risk+h(r.unit):r.undated?'未填效期 '+r.undated+h(r.unit):'暂无临期积余',!!(r.risk||r.undated))}</td>
      <td>${m(r.price)}${sm(r.market?m(r.market):btn('market:'+i,'录入行情'))}</td>
      <td><b class="adPrice">${m(r.recommended)}</b>${sm(r.recommended?m(r.netAtNew):'需核对成本')}</td>
      <td>${chip(r.note,r.promo?'warn':'')}${sm(r.ready?'未来 7 天 '+r.week+h(r.unit):'预测样本不足')}</td>
      <td>${btn('p:'+i,'测算明细')}${r.promo?'　'+btn('promo:'+i,'发起促销'):''}</td></tr>`))
  }
  function siteRows(){
    return table(['候选小区','客户 / 已购人数','完结订单 / 复购率','净销售 / 净利润','已分摊配送费','试点月增益上限','建议 / 潜力分','操作'],sites.map((s,i)=>`<tr>
      <td><span class="ptIndex">${i+1}</span>${btn('s:'+i,h(s.area),'link adName')}${sm(h(s.covered||s.entry?.address||s.served[0]?.name||'未登记地址'))}</td>
      <td>${s.profiles} / ${s.buyers}</td><td>${s.orders} 单${sm(pct(s.repeat))}</td><td>${m(s.net)}${sm(m(s.profit),s.profit<0)}</td><td>${m(s.delivery)}</td>
      <td>${s.covered?'—':s.entry?m(s.delta):btn('site:'+i,'录入试点成本')}</td>
      <td>${chip(s.reason,s.reason==='可试运营'?'ok':s.reason==='重谈成本'?'warn':'')}${sm(s.score+' / 100')}</td>
      <td>${btn('s:'+i,'选址分析')}</td></tr>`))
  }
  function buyRows(){
    return table(['商品 / 需求来源','预测 / 已在途','总缺口 / 刚需','推荐供应商','本批数量 / 货款','下单 → 到货','建议','操作'],buys.map((r,i)=>{
      const v=r.candidates.find(x=>!x.blocked),best=r.target?v:null,u=h(r.unit)
      return `<tr><td>${btn('b:'+i,h(r.name),'link adName')}${sm(h(r.title))}</td>
      <td>${r.group?'专项配货':r.ready?r.forecast+u:'样本不足'}${sm(r.group?'独立核算':'在途 '+r.transit+u)}</td>
      <td>${r.total}${u}${sm('其中刚需 '+r.firm+u)}</td>
      <td>${best?h(best.name):'—'}${best?sm(m(best.cost)+' / '+u):''}</td>
      <td>${best?best.qty+u+sm(m(Math.round(best.qty*best.cost))):'—'}</td>
      <td>${best?best.place+sm('到货 '+best.eta):'—'}</td>
      <td>${chip(r.warning,!r.target?'':r.canBuy&&!v.urgent?'ok':'warn')}${best?.urgent?sm('另需加急 '+best.urgent+u,true):''}</td>
      <td>${btn('b:'+i,'供应商对比')}${r.canBuy?'　'+btn('buy:'+i,'生成采购单'):''}</td></tr>`}))
  }
  function inputs(){
    return `<div class="adSection"><b>零售行情</b>${btn('market','录入行情','')}${btn('batch','批量录入','')}</div>`+
      table(['商品','采价来源','采价日期','基础单位价','状态','操作'],markets.map((x,i)=>`<tr><td>${h(product(x.kind).name)}</td><td>${h(x.source)}</td><td>${x.date}</td><td>${m(x.price)} / ${h(x.unit)}</td><td>${prices.some(p=>p.kind===x.kind&&p.sources.some(y=>y.source===x.source&&y.date===x.date))?'计入参考':'过期、停用或已更新'}</td><td>${btn('remove:markets:'+i,'移除')}</td></tr>`))+
      `<div class="adSection"><b>供应商报价与交付条件</b>${btn('terms','登记报价','')}${btn('go:suppliers','供应商管理')}</div>`+
      table(['供货方 / 商品','登记价 / 档案价','报价日期 / 有效至','交期 / 到货剩余保质期','起订量','操作'],terms.map((x,i)=>{
        const v=db.suppliers.find(t=>t.id===x.supplier)
        return `<tr><td>${h(v.name)}${sm(h(product(x.kind).name))}</td><td>${m(x.cost)} / ${m(v.quotes[x.kind])}${sm(x.until<day?'报价已过期':x.cost!==v.quotes[x.kind]?'报价已变':'')}</td><td>${x.date}${sm(x.until)}</td><td>${x.lead} 天 / ${x.life} 天</td><td>${x.minimum}${h(x.unit)}</td><td>${btn('terms:'+i,'更新')}　${btn('remove:terms:'+i,'清除条件')}</td></tr>`
      }))
  }
  function render(){
    bar.innerHTML=btn('export',icon('Download',16)+'导出建议','')+btn('policy','分析设置','')+btn('market','录入行情','primary')
    const note={prices:'历史销量和库存按商品基础单位统计，各规格共用。行情按近 '+policy.marketDays+' 天各来源最新零售价取中位数。点测算明细核对后再调价。',sites:'按客户档案小区归集完结订单。未登记小区净销售 '+m(d.missing)+'。月增益按原配送费用可节省的上限估算，须实地确认。',buys:'报价来自供应商档案。按确定订单优先，普通补货含已付未出单订购。团购及已出单订购单独补货，先核实加急和逾期项。',inputs:'行情需自行采集，统一换算为每个基础单位的零售价。供应商交付条件可选，未登记的档案报价无有效期，生成采购单前请询价。'}
    view.innerHTML=`<section class="ptDesk adDesk">${summary()}<div class="ptTabs">${Object.entries(tabs).map(([k,t])=>btn('tab:'+k,t,ui.tab===k?'ptActive':'')).join('')}</div>
      <div class="adFilter"><label>历史 <select id="adDays">${[30,90].map(n=>`<option value="${n}" ${ui.days===n?'selected':''}>近 ${n} 天</option>`).join('')}</select></label>
      <label>采购 <select id="adDepth">${[7,30].map(n=>`<option value="${n}" ${ui.depth===n?'selected':''}>未来 ${n} 天</option>`).join('')}</select></label>
      <span>${day} · 本地测算</span>${btn('reload','刷新建议')}</div>
      <p class="adHint">${note[ui.tab]}</p>${({prices:priceRows,buys:buyRows,sites:siteRows,inputs})[ui.tab]()}</section>`
    const box=view.querySelector('.adDesk')
    box.onclick=click
    box.onchange=e=>{
      if(e.target.id==='adDays')ui.days=+e.target.value
      if(e.target.id==='adDepth')ui.depth=+e.target.value
      reload()
    }
  }
  function detail(title,html){
    panel(title,'<div class="adDetail">'+html+'</div>',null,'','',true)
    drawer.querySelector('.adDetail').onclick=click
  }
  function pricing(r,i){
    const u=h(r.unit)
    detail('定价测算 · '+specName(r),stat([['当前售价',m(r.price)],['估算保本价',m(r.floor)],['目标净利价',m(r.target)],['建议售价',m(r.recommended)]])+
      `<h3>每${h(r.label)}的预计支出</h3>
      ${r.anchor!==r.price?'<p>今日已调价。继续按首次调整前的 '+m(r.anchor)+' 作为定价参考。</p>':''}
      <p>货品 ${m(Math.ceil(r.raw*r.size))}　包装 ${m(r.packaging)}　配送、报损等 ${m(r.extra)}　提货费 ${m(r.fee)}　销售佣金 ${pct(r.commission)}</p>
      <p>每${u}成本依据取较高值。档案进价 ${m(product(r.kind).cost)}，在库均价 ${m(r.stockCost)}，历史单位采购成本 ${m(r.recentCost)}，供应商报价中位数 ${m(r.replace)}。</p>
      <h3>建议依据</h3>
      <p>近 ${ui.days} 天实销 ${r.qty}${u}，实际净利润 ${m(r.profit)}。购买 ${r.buyers} 人，跨日复购率 ${pct(r.repeat)}。近两周销量较前两周 ${pct(r.trend)}。</p>
      <p>可用 ${r.available}${u}，其中未登记效期 ${r.undated}${u}，7 天内到期 ${r.near}${u}，预计到期剩余 ${r.risk}${u}${r.expires?'，最近到期 '+r.expires:''}。${r.ready?'未来 7 天预计 '+r.week+u:'预测样本不足，按已知需求估算'}。</p>
      <p>${r.sources.length?r.sources.map(s=>h(s.source)+' · '+s.date+' · '+m(s.price)+' / '+u).join('<br>'):'暂无有效行情，测算不使用外部价格。'}</p>
      <p>${r.note}。目标净利率 ${policy.margin}%，预计每${h(r.label)}净利由 ${m(r.netAtPrice)} 调整至 ${m(r.netAtNew)}。${!r.qty?'缺少实际成交成本，需另行核实配送与损耗。':''}</p>
      ${r.promo?`<p>限时自提建议 ${m(r.promo.price)} / ${h(r.label)}，最多 ${r.promo.cap}${h(r.label)}，最迟 ${r.promo.last} 提货。</p>`:''}
      <div class="actions">${priceControls(r,i)}${r.promo?btn('promo:'+i,'发起促销',''):''}${btn('market:'+i,'录入行情','')}${btn('go:inventory','查看库存')}${btn('go:profit','利润分析')}</div>`)
  }
  function siteDetail(s,i){
    detail('选址分析 · '+h(s.area),stat([['已购客户',s.buyers+' 人'],['完结订单',s.orders+' 单'],['实际净利润',m(s.profit)],['单均净利润',m(s.per)]])+
      `<h3>${s.reason} · 潜力 ${s.score} 分</h3><p>至少 ${policy.minBuyers} 名顾客、${policy.minOrders} 笔完结订单且净利润为正才建议走访。潜力分综合客量、订单、复购、净利率和配送费占比。</p>
      <p>${s.covered?'已由 '+h(s.covered)+' 覆盖，优先改善现有服务。':h(s.entry?.address||'先在该小区出入口附近走访可合作的生鲜店、便利店，再登记实际地址和线路成本。')}</p>
      ${s.entry?`<p>假设承接 ${s.entry.share}% 现有订单，每月最多节省原配送费 ${m(s.freight)}，新增加的费用 ${m(s.added)}，月增益上限 ${m(s.delta)}。迁入订单的月净利润上限 ${m(s.trial)}。</p><p>按 30 天折算，原线路费用可能无法全部节省，佣金沿用历史水平。未计新增客流。</p>`:''}
      <h3>现有服务门店</h3>${table(['门店','本区订单','本区配送费','本区利润','全店净利','经营建议'],s.served.map(r=>`<tr><td>${h(r.name)}</td><td>${r.orders}</td><td>${m(r.delivery)}</td><td>${m(r.profit)}</td><td>${m(r.storeProfit)}</td><td>${h(r.grade)}</td></tr>`))}
      <div class="actions">${btn('site:'+i,'试算与覆盖设置','primary')}${s.covered?'':btn('new:'+i,'填写新门店资料','')}${btn('go:partners','门店经营')}${btn('go:fleet','配送管理')}</div>`)
  }
  function comparison(r,i){
    const u=h(r.unit)
    detail('供货对比 · '+h(r.name),stat([['首个缺口',r.target||'无'],['总缺口',r.total+u],['其中刚需',r.firm+u],['已付待出单',r.group?'—':r.subscriptions+u]])+
      `<h3>${h(r.title)} · ${r.warning}</h3>
      <p>近 90 天按数量统计。价格占 45 分，验收与质检 30 分，准时到货 20 分，交期 5 分。优先覆盖较早缺口。没有质量或到货样本时该项按 75% 估分。</p>
      ${table(['供应商 / 交期','报价 / 有效至','质量可用率','准时率','得分 / 限制','本批建议','操作'],r.candidates.map((v,j)=>`<tr>
      <td>${h(v.name)}${sm(v.source+' '+v.lead+' 天')}</td>
      <td>${m(v.cost)}${sm(v.until||'待确认有效期')}</td>
      <td>${pct(v.quality)}${sm('拒收 '+v.rejected+' · 退供 '+v.returns)}${sm('到货 '+v.delivered+' · 待检 '+v.pending)}</td>
      <td>${pct(v.timely)}</td><td>${v.blocked||v.score+' 分'}${sm('起订 '+(v.minimum||'未填')+' · 保质 '+(v.life?v.life+' 天':'待核'))}</td>
      <td>${v.blocked||!r.target?'—':v.qty+u+sm(v.place+' 下单')+sm(v.eta+' 到货')+(v.urgent?sm('另需加急 '+v.urgent+u,true):'')}</td>
      <td>${r.canBuy&&!v.blocked?btn('buy:'+i+':'+j,'选用')+'　':''}${btn('vendor:'+i+':'+j,'交付条件')}</td></tr>`))}
      <div class="actions">${btn('offer:'+i,'补充报价','')}${btn('go:purchase','采购管理')}${btn('go:trace','质检记录')}${btn('go:forecast','销量预测')}</div>
      <h3>逐日缺口 · ${u}</h3>${table(['日期','含已付需求','其中待出订购','售后','刚需缺口','总缺口'],r.days.map(x=>`<tr><td>${x.day}</td><td>${x.predicted??'—'}</td><td>${x.subscription??'—'}</td><td>${x.service??'—'}</td><td>${x.firm}</td><td>${x.gap}</td></tr>`))}
      <p>到货剩余保质期未登记时，仅建议单日用量。采购单按到货时间抵扣，未覆盖的加急需求须另外协调。${r.late?'逾期在途 '+r.late+u+'，请先核实收货或关闭采购单。':''}</p>`)
  }
  function settings(){
    panel('分析设置',grid(num('margin','目标净利率（%）',policy.margin,0,60)+num('marketDays','行情有效天数',policy.marketDays,1,90)+
      num('lead','默认采购提前天数',policy.lead,0,30)+num('batch','单批最多覆盖天数',policy.batch,1,30)+
      num('minBuyers','选址最低已购人数',policy.minBuyers,1,10000)+num('minOrders','选址最低完结单数',policy.minOrders,1,100000))+
      '<p class="hint">只影响此账本的建议。调价、发起团购和采购均需单独确认。</p>',v=>save('policy',Object.fromEntries(Object.keys(policy).map(k=>[k,+v[k]]))))
  }
  function market(r){
    if(!goods.length)return warn('请先启用商品')
    panel('录入市场零售价',grid(choice('kind','商品 / 基础单位',productOptions,r?.kind)+yuan('price','每基础单位价格（元）')+
      field('date','采价日期',day,`type="date" required max="${day}"`)+field('source','来源或采价地点','','required maxlength="60" placeholder="如 走访门店名称"'))+
      '<p class="hint">请换算成同一基础单位。同日同商品、同一来源的新报价将替换原值。不会修改商品售价。</p>',
      v=>save('markets',[{...v,price:fen(v.price),unit:product(v.kind).unit}]))
  }
  function batch(){
    panel('批量录入行情',`<p>从表格粘贴，每行依次填写商品编号、零售价（元）、采价日期、来源。使用制表符或逗号分隔，最多 200 行。</p>
      <p class="hint">${goods.map(p=>h(p.id)+' '+h(p.name)+' / '+h(p.unit)).join('　')}</p>
      <textarea class="ptText" required rows="8" name="rows" placeholder="商品编号,零售价,YYYY-MM-DD,来源"></textarea>`,v=>{
      const rows=[]
      for(const [i,line] of v.rows.trim().split(/\r?\n/).entries()){
        const [kind,price,date,source,...extra]=line.split(/[\t,，]/).map(x=>x.trim())
        if(!goods.some(p=>p.id===kind)||extra.length||!/^\d+(\.\d{1,2})?$/.test(price)||!source)return warn('请核对第 '+(i+1)+' 行')
        rows.push({kind,unit:product(kind).unit,price:fen(price),date,source})
      }
      return save('markets',rows)
    },'确认导入')
  }
  function offer(kind,id){
    if(!vendors.length||!goods.length)return warn('请先启用供应商和商品')
    const vs=vendors.map(v=>[v.id,h(v.name)])
    panel('供应商报价与交付条件',grid(choice('kind','商品 / 基础单位',productOptions,kind)+choice('supplier','供应商',vs,id)+
      yuan('cost','每基础单位报价（元）')+num('minimum','最小起订量（基础单位）',1,1,99999)+
      field('date','报价日期',day,`type="date" max="${day}" required`)+field('until','有效至',shift(day,7),`type="date" min="${day}" required`)+
      num('lead','下单至到货（天）',policy.lead,0,30)+num('life','含到货日在内剩余保质天数','',1,3650))+
      '<p class="hint">保存时同步更新供应商档案报价。保质期用于控制单批采购量，验收入库仍须填写实际到期日。</p>',
      v=>save('terms',{...v,supplier:+v.supplier,unit:product(v.kind).unit,cost:fen(v.cost),minimum:+v.minimum,life:+v.life,lead:+v.lead}),'保存并同步报价')
    const f=drawer.querySelector('form').elements
    function load(){
      const v=vendors.find(x=>x.id===+f.supplier.value),k=f.kind.value
      const t=terms.find(x=>x.supplier===v.id&&x.kind===k)
      f.cost.value=(v.quotes[k]||0)/100||''
      f.minimum.value=t?.minimum||1;f.lead.value=t?.lead??policy.lead;f.life.value=t?.life||''
      f.date.value=day;f.until.value=shift(day,7)
    }
    f.kind.onchange=f.supplier.onchange=load;load()
  }
  function site(s){
    const x=s.entry||{}
    panel('候选自提点 · '+h(s.area),grid(field('address','候选位置',h(x.address||''),'maxlength="100" placeholder="小区门口的具体门店或地址"')+
      choice('store','已覆盖门店',[[0,'尚无本小区自提点'],...stores],x.store??db.stores.find(t=>t.name===s.covered)?.id)+
      num('share','预计承接原订单（%）',x.share??40,1,100)+yuan('fixed','每月固定增量费用（元）',amt(x.fixed)??'',0,1000000)+
      yuan('trip','每次绕行增量成本（元）',amt(x.trip)??'',0,100000)+num('frequency','每月配送次数',x.frequency??4,0,100))+
      '<p class="hint">按现有配送费可节约的上限估算，不计新客增长。只记录试点方案，不会自动开店或产生支出。</p>',
      v=>save('sites',{area:s.area,store:+v.store,address:v.address,share:+v.share,fixed:fen(v.fixed),trip:fen(v.trip),frequency:+v.frequency}),'保存并测算')
  }
  function buy(r,j){
    const v=r.candidates[j||0],u=h(r.unit)
    panel('确认采购 · '+h(r.name),`<p>${h(v.name)}　${m(v.cost)} / ${u}　${h(r.title)}</p>
      <p>建议 ${v.place} 下单，${v.eta} 到货，覆盖至 ${v.through}。${v.urgent?'另有 '+v.urgent+u+' 需加急协调。':''}</p>`+
      grid(num('qty','采购数量（'+u+'）',v.qty,Math.max(.001,v.minimum),v.qty,.001)+field('eta','预计到货',v.eta,`type="date" min="${shift(day,v.lead)}" max="${v.eta}" required`))+
      `<p class="hint">保存即创建采购单，建议下单日仅供安排。请确认报价、起订量和实际交期。不会向供应商发送消息或付款。</p>`,
      v2=>commit({...base,action:'buy',kind:r.kind,group:r.group,supplier:v.id,qty:+v2.qty,eta:v2.eta,cost:v.cost},'采购单已生成，已更新在途数量'),'生成采购单')
  }
  function promo(r){
    if(!stores.length)return warn('请先启用自提门店')
    const p=r.promo,last=p.last
    const pickup=last+'T18:00',end=last+'T12:00'
    panel('发起限时自提团 · '+specName(r),`<p>每${h(r.label)} ${m(p.price)}，原价 ${m(r.price)}。立即开团，1 份成团，每人最多 3 份，预占 15 分钟。</p>`+
      grid(choice('store','参与门店',stores.filter(([id])=>p.stores.includes(id)))+num('cap','活动限量',p.cap,1,p.cap)+field('end','截单时间',end>minute()?end:'','type="datetime-local" required')+
        field('pickup','提货时间',pickup>minute()?pickup:'',`type="datetime-local" max="${last}T23:59" required`))+
      `<p class="hint">请核对活动时段、营业时间、配送和批次有效期。最晚 ${last} 自提，发布后顾客可见。仅列出预计能覆盖费用的门店，保持商品日常售价不变。</p>`,
      v=>commit({...base,action:'promo',kind:r.kind,index:r.index,old:r.price,price:p.price,cap:+v.cap,store:+v.store,end:v.end,pickup:v.pickup},'已创建限时自提团'),'确认发布')
  }
  function download(){
    const data={
      prices:[['商品','规格','原价','市场参考','保本价','建议售价','预计单份净利','促销价','方案'],...prices.map(r=>[r.name,r.label,amt(r.price),amt(r.market),amt(r.floor),amt(r.recommended),amt(r.netAtNew),amt(r.promo?.price),r.note])],
      sites:[['小区','客户数','已购人数','订单','复购率','配送费','净利润','潜力分','候选地址','试点月增益上限','建议'],...sites.map(s=>[s.area,s.profiles,s.buyers,s.orders,pct(s.repeat),amt(s.delivery),amt(s.profit),s.score,s.entry?.address,amt(s.delta),s.reason])],
      buys:[['商品','需求来源','单位','总缺口','供应商','报价','建议数量','下单日','到货日','另需加急','建议'],...buys.map(r=>{
        const v=r.target?r.candidates.find(x=>!x.blocked):null
        return [r.name,r.title,r.unit,r.total,v?.name,amt(v?.cost),v?.qty,v?.place,v?.eta,v?.urgent,r.warning]
      })],
      inputs:[['商品编号','零售价','采价日期','来源'],...markets.map(x=>[x.kind,amt(x.price),x.date,x.source])]
    }
    csv(data[ui.tab],tabs[ui.tab])
  }
  function click(e){
    const key=e.target.closest('[data-ai]')?.dataset.ai
    if(!key)return
    const [action,x,y]=key.split(':'),i=+x,j=+y,r=prices[i],s=sites[i],b=buys[i]
    if(action==='tab'){ui.tab=x;return render()}
    if(action==='reload')return reload()
    if(action==='export')return download()
    if(action==='policy')return settings()
    if(action==='go'||action==='new'){
      if(drawer.open)drawer.close()
      return action==='go'?go(x):newStore(s)
    }
    if(action==='p')return pricing(r,i)
    if(action==='s')return siteDetail(s,i)
    if(action==='site')return site(s)
    if(action==='b')return comparison(b,i)
    if(action==='buy')return buy(b,j)
    if(action==='promo')return promo(r)
    if(action==='market')return market(r)
    if(action==='batch')return batch()
    if(action==='terms')return offer(terms[i]?.kind,terms[i]?.supplier)
    if(action==='vendor'||action==='offer')return offer(b.kind,b.candidates[j]?.id)
    if(action==='remove')return panel('确认清除资料','<p>将重新计算建议。清除交付条件后，供应商档案报价仍然保留，按未核实有效期处理。</p>',()=>save('remove',{table:x,index:j}),'确认移除')
    if(action==='price')return panel('确认修改售价 · '+specName(r),stat([['当前售价',m(r.price)],['新售价',m(r.recommended)]])+
      '<p>保存后同步商品档案和新订单报价。既有订单、已订套餐及团购仍按原成交价执行。请检查在售优惠活动和其他规格定价。</p>',
      ()=>commit({...base,action:'price',kind:r.kind,index:r.index,old:r.price,price:r.recommended},'商品售价已更新'),'确认修改售价')
  }
  const reload=()=>mountAdvisor({db,book,rev,esc:h,money,fen,panel,drawer,table,csv,icon,commit,warn,go,checkUpdates,newStore})
  bar.onclick=click
  render()
}

