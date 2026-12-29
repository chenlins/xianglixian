let stop,state
const round=n=>Math.round(n*1000)/1000
const sum=(xs,key)=>round(xs.reduce((s,r)=>s+(r[key]||0),0))
const fmt=n=>n==null?'—':n.toLocaleString('zh-CN',{maximumFractionDigits:3})
const ratio=n=>n==null?'—':n.toFixed(1)+'%'
const short=d=>d.slice(5).replace('-','/')
const stamp=t=>new Date(Date.parse(t)+28800000).toISOString().slice(0,16).replace('T',' ')
const weekday=d=>'周'+'日一二三四五六'[new Date(d).getUTCDay()]
const diff=r=>r.actual!=null&&r.predicted!=null?round(r.predicted-r.actual):null
const signed=n=>n==null?'—':(n>0?'+':'')+fmt(n)
function closeForecast(){stop?.();stop=null}
function mountForecast({book,esc,csv,panel,warn,msg,icon}){
  if(state?.book!==book)state={book,id:'',range:7,mode:'plan',by:'stores',origin:'',focus:0}
  const s=state,host=document.querySelector('#view'),actions=document.querySelector('#fcActions')
  let data,seq=0,closed=false,busy=false
  const $=q=>host.querySelector(q),product=()=>data.items.find(p=>p.id===s.id)||data.items[0]
  const btn=(act,title,ic='',cls='',attrs='')=>`<button type="button" data-fc="${act}" class="${cls}" ${attrs}>${ic?icon(ic,16):''}${title}</button>`
  const tabs=(k,opts)=>`<div class="fcSwitch">${opts.map(([id,name])=>btn(k+':'+id,name,'','',`aria-pressed="${String(s[k])===String(id)}"`)).join('')}</div>`
  const choice=(value,title,select)=>`<option value="${esc(value)}" ${value===select?'selected':''}>${esc(title)}</option>`
  const dates=()=>data.dates.slice(0,s.range)
  const period=p=>p.days.slice(0,s.range)
  const rowName=(p)=>`${esc(p.name)} <small>· ${esc(p.unit)}</small>`
  const chartRows=(p,review=false)=>review?reviewRows(p):period(p).map((d,i)=>({...d,...data.dates[i],predicted:p.stats.ready?d.predicted:null}))
  function chart(rows,review=false){
    if(!rows.length)return '<div class="fcEmpty">暂无可复盘的日期</div>'
    const max=Math.max(.001,...rows.flatMap(d=>[d.predicted||0,d.paid||0,d.actual||0]))
    const dense=rows.length>10
    return `<div class="fcChart ${dense?'dense':''}">${rows.map((d,i)=>{
      const val=d.predicted,second=review?d.actual:d.paid
      const note=[d.day,weekday(d.day),d.name,'预测 '+fmt(val),(review?'实际 ':'已付 ')+fmt(second)].filter(Boolean).join(' · ')
      const bar=(v,c)=>`<span class="${c}" style="height:${Math.max(0,v||0)*100/max}%"></span>`
      return `<button type="button" data-fc="focus:${i}" aria-label="${esc(note)}" title="${esc(note)}" aria-pressed="${s.focus===i}">
        <span class="fcValue">${fmt(val??(review||!second?null:second))}</span>
        <span class="fcBars">${bar(val,'fcPred')}${bar(second,review?'fcActual':'fcPaid')}</span>
        <span class="fcAxis">${!dense||i%5===0||i===rows.length-1&&i%5>=3?short(d.day):''}</span>
        ${dense?'':`<small class="${d.type==='holiday'?'fcWarn':''}">${esc(d.name&&d.name!=='工作日'&&d.name!=='周末'?d.name:weekday(d.day))}</small>`}</button>`
    }).join('')}</div><div class="fcReadout">${readout(rows,review)}</div>`
  }
  function readout(rows,review){
    const d=rows[s.focus]||rows[0]
    return `<b>${short(d.day)} ${weekday(d.day)}</b>${d.name?`<span>${esc(d.name)}</span>`:''} <span>预测 ${fmt(d.predicted)}</span>`+
      (review?`<span>实际 ${fmt(d.actual)}</span><span>偏差 ${signed(diff(d))}</span>`:`<span>已付 ${fmt(d.paid)}</span><span>需落实 ${fmt(d.firm)}</span><span>可选增备 ${fmt(d.optional)}</span>`)
  }
  const legend=review=>`<div class="fcLegend"><i></i>预测<i class="${review?'orange':'green'}"></i>${review?'实际':'已付'}</div>`
  function overview(){
    return `<section class="fcProducts"><div class="fcTitle"><h2>商品备货清单</h2><span>${data.dates[0].day} 至 ${dates().at(-1).day}</span></div>
      <div class="fcScroll"><table><thead><tr><th>商品 / 基本单位</th><th>预计销量</th><th>需落实</th><th>可选增备</th><th>已付 / 待付</th><th>售后待发</th><th>可用 / 在途</th><th>最早缺口</th></tr></thead>
      <tbody>${data.items.map((p,index)=>{
        const ds=period(p),paid=sum(ds,'paid'),first=ds.find(d=>d.firm+d.optional>0)
        return `<tr data-fc="select:${index}" class="${p.id===s.id?'fcSelected':''}">
        <td>${btn('select:'+index,rowName(p),'','link')}</td>
        <td><b>${p.stats.ready?fmt(sum(ds,'predicted')):paid?'≥ '+fmt(paid):'—'}</b>${!p.stats.ready?`<small>${p.enabled?'样本不足':'已停用'}</small>`:''}</td>
        <td class="${sum(ds,'firm')?'fcWarn':''}">${fmt(sum(ds,'firm'))}</td><td>${p.stats.ready?fmt(sum(ds,'optional')):'—'}</td>
        <td>${fmt(paid)} / ${fmt(sum(ds,'unpaid'))}</td><td>${fmt(sum(ds,'service'))}</td>
        <td>${p.stocked?fmt(p.available):'按单采购'} / ${fmt(p.transit)}</td><td>${first?short(first.day)+(first.firm?' 需落实':' 可选'):'—'}</td></tr>`
      }).join('')}</tbody></table></div>
      <p class="fcFoot">点商品查看每日明细。“需落实”覆盖已付和到期售后缺口。“可选增备”来自预测，待付款未计入确定需求。已扣库存、已分货和预计能按时到货的采购量均已抵扣。</p></section>`
  }
  function distribution(p){
    const end=dates().at(-1).day
    const rows=p[s.by].map(g=>{
      const ds=g.days.filter(x=>x.day<=end)
      return {name:g.name,qty:sum(ds,'qty'),paid:sum(ds,'paid'),unpaid:sum(ds,'unpaid')}
    }).filter(x=>x.qty||x.unpaid).sort((a,b)=>b.qty-a.qty||b.unpaid-a.unpaid)
    const total=sum(rows,'qty')
    return `<section class="fcAreas"><div class="fcTitle"><h2>需求分布</h2>${tabs('by',[['stores','门店'],['areas','小区']])}</div>
      ${rows.length?`<div class="fcAreaTable"><div class="fcAreaRow"><span>区域</span><span>${p.stats.ready?'预计':'已知需求'} / ${esc(p.unit)}</span><span>已付 / 待付</span></div>
      ${rows.map(g=>`<div class="fcAreaRow"><span title="${esc(g.name)}">${esc(g.name)}</span><b>${fmt(g.qty)}<i style="width:${total?g.qty*100/total:0}%"></i></b><span>${fmt(g.paid)} / ${fmt(g.unpaid)}</span></div>`).join('')}</div>`:'<p class="fcEmpty">暂无可分配需求</p>'}
      <p class="fcFoot">按${s.by==='areas'?'客户档案小区':'自提门店'}拆分同一份需求，两种口径不可相加。</p></section>`
  }
  const table=(labels,body)=>`<div class="fcScroll"><table><thead><tr>${labels.map(l=>`<th>${l}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`
  function planning(p){
    const ds=period(p),rows=chartRows(p)
    const notes=[p.late?'有 '+fmt(p.late)+p.unit+' 在途已逾期，按仍会到货估算，请先催货或关闭余量。':'',p.todayFirm?'今天另有 '+fmt(p.todayFirm)+p.unit+' 待分货缺口，已计入采购清单。':'',p.excluded?'到明天已过期或供应商停用，排除 '+fmt(p.excluded)+p.unit+'。':'',p.unscheduled?'有 '+fmt(p.unscheduled)+p.unit+' 售后未约定日期，请另行确认。':'',
      sum(ds,'expired')?'区间内预计有 '+fmt(sum(ds,'expired'))+p.unit+' 可用余量到期，请先盘点。':'',
      !p.stats.ready?'仅显示已知预订和售后，不推算新增销量。':'',
      dates().some(d=>!d.known)?'部分日期缺少年度假期安排，按平常星期处理，可在日历中调整。':''].filter(Boolean)
    const section=`<section class="fcTimeline"><div class="fcTitle"><h2>${rowName(p)}　销量走势</h2>${legend(false)}</div>${chart(rows)}
      <div class="fcFacts"><span>历史 ${p.stats.samples} 天</span><span>有销量 ${p.stats.salesDays} 天</span><span>复购周期可用 ${p.stats.repeat} 人</span></div></section>`
    return `${overview()}<div class="fcSplit">${section}${distribution(p)}</div>
      <section><div class="fcTitle"><h2>${rowName(p)}　逐日备货</h2><span>按交付日期</span></div>
      ${notes.length?`<p class="fcNotice">${esc(notes.join(' '))}</p>`:''}
      ${table(['日期','预计销量','需落实','可选增备','已付 / 待付','已扣或分货','售后待发','在途抵扣','到期未用','剩余可调配'],ds.map((d,i)=>`<tr class="${i===s.focus?'fcCurrent':''}" data-fc="focus:${i}">
        <td>${short(d.day)} ${weekday(d.day)} ${dates()[i].name!=='工作日'&&dates()[i].name!=='周末'?`<span class="fcTag">${esc(dates()[i].name)}</span>`:''}</td>
        <td>${p.stats.ready?fmt(d.predicted):'—'}</td><td class="${d.firm?'fcWarn':''}">${fmt(d.firm)}</td><td>${p.stats.ready?fmt(d.optional):'—'}</td>
        <td>${fmt(d.paid)} / ${fmt(d.unpaid)}</td><td>${fmt(d.covered)}</td><td>${fmt(d.service)}</td><td>${fmt(d.transitUsed||0)}</td>
        <td>${p.stocked?fmt(d.expired):'—'}</td><td>${p.stocked?fmt(d.free):'—'}</td></tr>`).join(''))}
      <p class="fcFoot">先为未来 30 天已确认的需求留货，再按有效期从早到晚抵扣增量。可用库存以明日为准，剩余可调配量不含已预留部分。${s.range===30?'30 天合计用于分批询价，生鲜请按交付日安排采购。':''}在途按预计到货日抵扣，剩余可调配仅含现货。</p></section>
      ${basis(p)}`
  }

  function basis(p){
    const desc=(f,label)=>`<p>${label} · ${f.source}${f.n?' '+f.n+' 天':''}　${['近期均量','星期与节假日','区域与复购'].map((v,i)=>v+' '+ratio(f.weights[i]*100)).join('　')}</p>`
    return `<section class="fcBasis"><details><summary>预测依据与校准　${p.stats.ready?'近 90 天次日实测 '+p.measured[0].n+' 天':'未启用增量预测'}</summary>
    <p>按交付日计算已付款净销量，折算为商品基本单位。取昨天及以前最多 112 天，至少覆盖 14 天、4 个销售日，最近 14 天仍有销量才预测。已付预订是销量下限。无订单日按零计，缺货或临时停业会影响结果。</p>
    <p>复购参考同一客户该商品最近六次购买间隔。节假日样本少时参考周末。按目标日计算误差，每组满 3 个实测日后自动调整权重。</p>
    ${p.stats.ready?desc(p.short,'第 1–7 天')+desc(p.long,'第 8–30 天'):''}</details></section>`
  }
  function reviewRows(p){
    if(!s.origin)return p.backtest.slice(-s.range)
    const saved=data.review.rows.find(x=>x.id===p.id&&x.unit===p.unit)
    return saved?.days.slice(0,s.range)||[]
  }
  function actualTable(p){
    return `<section><div class="fcTitle"><h2>近 90 天实测 · ${rowName(p)}</h2><span>仅用当时留存的预测</span></div>
    ${table(['预测提前量','已对比天数','预测合计','实际合计','累计偏差','日均绝对误差','加权绝对误差'],p.measured.map(({lead,n,predicted,actual,bias,mae,wape})=>
      `<tr><td>提前 ${lead} 天</td><td>${n}</td><td>${n?fmt(predicted):'—'}</td><td>${n?fmt(actual):'—'}</td><td>${n?signed(bias):'—'}</td><td>${fmt(mae)}</td><td>${ratio(wape)}</td></tr>`).join(''))}
    <p class="fcFoot">每行只比较该提前量的单日预测与实销。目标日结束后纳入统计，连续运行满 31 天才会有首个提前 30 天的对比。</p></section>`
  }
  function reviewing(p){
    const rows=reviewRows(p),pairs=rows.filter(d=>diff(d)!=null)
    const n=pairs.length,abs=round(pairs.reduce((v,d)=>v+Math.abs(diff(d)),0))
    const actual=sum(pairs,'actual'),predicted=sum(pairs,'predicted')
    const info=s.origin?`留存于 ${stamp(data.review.created)}，取当天首次生成的预测。实际销量按最新退换货重算，今天和未来的日期暂不计分。`:
      `用历史订单模拟逐日预测，每次只用出预测日之前的销量，不含预订。展示最近 30 天中最多 ${s.range} 个有效日，不能替代真实留存记录。`
    return `<section><div class="fcTitle"><h2>预测与实际销量</h2><div class="actions">
      <select aria-label="复盘商品" id="fcProduct">${data.items.map(x=>choice(x.id,x.name+' · '+x.unit,p.id)).join('')}</select>
      <select aria-label="复盘来源" id="fcOrigin">${choice('','历史滚动回测',s.origin)}${data.origins.map(d=>choice(d,'留存 · '+d,s.origin)).join('')}</select>
      </div></div><p class="fcNotice">${info}</p>
      <div class="fcStats">${[['已对比天数',n],['预测合计',n?fmt(predicted):'—'],['实际合计',n?fmt(actual):'—'],['累计偏差',n?signed(round(predicted-actual)):'—'],['日均绝对误差',n?fmt(abs/n):'—'],['加权绝对误差',actual?ratio(abs/actual*100):'—']].map(([k,v])=>`<div>${k}<b>${v}</b></div>`).join('')}</div>
      <div class="fcTitle"><h2>${rowName(p)}　逐日对比</h2>${legend(true)}</div>
      ${chart(rows,true)}
      <p class="fcFoot">偏差为预测减实际，正值表示高估。加权绝对误差（WAPE）为逐日绝对误差之和除以实际总销量，越低越好。实际总量为零时不计算比例。</p>
      ${table(['交付日期','提前量','预测销量','实际销量','偏差','绝对误差','状态'],rows.map((d,i)=>{
        const v=diff(d)
        return `<tr data-fc="focus:${i}" class="${i===s.focus?'fcCurrent':''}"><td>${d.day} ${weekday(d.day)}</td><td>${d.lead||1} 天</td><td>${fmt(d.predicted)}</td><td>${fmt(d.actual)}</td><td>${signed(v)}</td><td>${fmt(v==null?null:Math.abs(v))}</td><td>${d.predicted==null?'无有效预测':d.actual==null?'待结算':s.origin?'已对比':'回测'}</td></tr>`
      }).join(''))}</section>${actualTable(p)}${basis(p)}`
  }
  function render(){
    const p=product(),review=s.mode==='review'
    if(p)s.id=p.id
    if(!p||s.focus>=chartRows(p,review).length)s.focus=0
    actions.innerHTML='<button type="button" data-act="go" data-page="purchase">采购管理</button>'+btn('calendar','日历设置','CalendarDays')+btn('export',review?'导出对比':'导出备货','Download','primary')
    host.innerHTML=`<div class="fc"><div class="fcBar">${tabs('mode',[['plan','采购备货'],['review','预测复盘']])}
      <div class="actions"><small>更新于 ${stamp(data.generated)}</small>${tabs('range',[[7,'7 天'],[30,'30 天']])}</div>
      </div>${p?(review?reviewing(p):planning(p)):'<section class="fcEmpty">请先添加商品</section>'}</div>`
  }
  function download(){
    if(s.mode==='review'){
      const p=product(),rows=p&&reviewRows(p)
      if(!rows?.length)return msg('暂无对比数据')
      return csv([['来源','商品','单位','交付日','提前天数','预测','实际','偏差'],...rows.map(d=>[s.origin||'历史回测',p.name,p.unit,d.day,d.lead||1,d.predicted??'',d.actual??'',diff(d)??''])],'预测复盘-'+s.range+'天')
    }
    const rows=[['商品','单位','交付日','日历','预估销量','已付','待付','已扣或分货','售后待发','明日可用库存','在途抵扣','到期未用','需落实','可选增备','剩余可调配','预测状态']]
    for(const p of data.items)for(const [i,d] of period(p).entries())rows.push([p.name,p.unit,d.day,dates()[i].name,p.stats.ready?d.predicted:'',d.paid,d.unpaid,d.covered,d.service,p.stocked?p.available:'按单采购',d.transitUsed||0,d.expired,d.firm,p.stats.ready?d.optional:'',p.stocked?d.free:'',p.stats.ready?'已预测':p.enabled?'样本不足':'已停用'])
    csv(rows,'逐日备货-'+s.range+'天')
  }
  async function api(path='',body){
    const r=await fetch('/forecast/'+book+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'})
    const value=await r.json()
    if(!r.ok)throw Object.assign(Error(value.error||'预测读取失败'),{status:r.status})
    return value
  }
  function settings(){
    const version=data.version,initial=data.dates[0].day
    panel('设置预测日历',`<div class="formgrid">
      <label class="field wide">调整日期<input id="fcDay" name="day" required value="${initial}" type="date" min="2000-01-01" max="2099-12-31"></label>
      <label class="field">按哪类日期预测<select name="type" id="fcType"><option value="default">恢复系统日历</option><option value="work">工作日</option><option value="weekend">周末</option><option value="holiday">节假日</option></select></label>
      <label class="field">日期说明<input id="fcName" name="name" maxlength="20" placeholder="选填，如赶集日"></label>
      <p class="wide">已内置 2026、2027 年放假与调休安排。其他年份按通常的星期处理。修改仅对当前账本生效，已有留存预测保持原样。</p>
      ${data.custom.length?`<label class="field wide">已调整的日期<select id="fcRules"><option value="">选择日期进行修改</option>${data.custom.map(r=>choice(r.day,r.day+' '+r.name,'')).join('')}</select></label>`:''}</div>`,async(v,form)=>{
        const submit=form.querySelector('[type=submit]')
        submit.disabled=true
        try{
          await api('/calendar',{...v,version})
          if(closed)return
          document.getElementById('drawer').close()
          msg('日历已更新')
          await loadPage()
        }catch(e){warn(e.message)}finally{submit.disabled=false}
      },'保存日历')
    const day=document.getElementById('fcDay'),rules=document.getElementById('fcRules')
    day.onchange=()=>{
      const r=data.custom.find(x=>x.day===day.value)
      document.getElementById('fcType').value=r?.type||'default'
      document.getElementById('fcName').value=r?.name||''
      if(rules)rules.value=r?.day||''
    }
    if(rules)rules.onchange=()=>{day.value=rules.value||initial;day.onchange()}
    day.onchange()
  }
  async function loadPage(poll=false){
    if(closed||poll&&(busy||document.hidden||document.querySelector('dialog[open]')))return
    const tag=++seq
    busy=true
    try{
      const next=await api(s.origin?'/'+s.origin:'')
      if(closed||tag!==seq||poll&&data?.generated===next.generated)return
      if(!data&&s.initialized!==true){
        s.initialized=true
        if(next.items.some(p=>p.measured[0].n))s.origin=next.review.origin
      }
      data=next
      render()
    }catch(e){
      if(closed||tag!==seq)return
      if(e.status===404&&s.origin){s.origin='';return loadPage()}
      if(poll)return msg('刷新失败，请重新载入销量预测')
      actions.innerHTML=''
      host.innerHTML=`<section class="fcEmpty">${esc(e.message)} ${btn('reload','重试')}</section>`
    }finally{if(tag===seq)busy=false}
  }
  function click(e){
    const el=e.target.closest('[data-fc]')
    if(!el)return
    const [k,value]=el.dataset.fc.split(':')
    if(k==='reload')return loadPage()
    if(!data)return
    if(k==='calendar')return settings()
    if(k==='export')return download()
    if(k==='focus'){
      s.focus=Number(value)
      for(const b of host.querySelectorAll('.fcChart button'))b.setAttribute('aria-pressed',b.dataset.fc===el.dataset.fc)
      for(const tr of host.querySelectorAll('tr[data-fc^="focus:"]'))tr.classList.toggle('fcCurrent',tr.dataset.fc===el.dataset.fc)
      const review=s.mode==='review'
      $('.fcReadout').innerHTML=readout(chartRows(product(),review),review)
      return
    }
    if(k==='select')s.id=data.items[Number(value)].id
    if(k==='mode'||k==='by')s[k]=value
    if(k==='range')s.range=Number(value)
    if(k!=='by')s.focus=0
    render()
  }
  function change(e){
    if(e.target.id==='fcProduct'){s.id=e.target.value;s.focus=0;render()}
    if(e.target.id==='fcOrigin'){
      s.origin=e.target.value;s.focus=0
      actions.innerHTML='';host.innerHTML='<section class="fcEmpty">读取留存预测…</section>'
      loadPage()
    }
  }
  host.addEventListener('click',click)
  host.addEventListener('change',change)
  actions.addEventListener('click',click)
  const timer=setInterval(()=>loadPage(true),60000)
  stop=()=>{
    closed=true;clearInterval(timer)
    host.removeEventListener('click',click)
    host.removeEventListener('change',change)
    actions.removeEventListener('click',click)
  }
  loadPage()
}
export {mountForecast,closeForecast}

