import {shift} from './domain.js'
let stop
const picked=new Map()
const labels={scheduled:'已归档',preview:'当日预览',catchup:'历史补算',manual:'手动重算'}
const percent=(n,d)=>d?(100*n/d).toFixed(1)+'%':'—'
const stamp=t=>new Date(Date.parse(t)+28800000).toISOString().slice(0,16).replace('T',' ')
const showQty=(x,n)=>n==null?'—':n+' '+x.unit
const shortDay=d=>d.slice(5).replace('-','/')
const dayName=d=>'周'+'日一二三四五六'[new Date(d).getUTCDay()]
function closeDaily(){stop?.();stop=null}
function mountDaily({book,esc,money,icon,go,msg,saveFile,bookName}){
  const host=document.querySelector('#view'),bar=document.querySelector('#dailyActions')
  const currency=n=>money(n,true)
  let current=null,seq=0,stopped=false,busy=false,settings=false,showAll=false
  const button=(id,text,ico='',cls='',attrs='')=>`<button type="button" data-daily="${id}" class="${cls}" ${attrs}>${ico?icon(ico,16):''}${text}</button>`
  const arrow=(id,title,ico,off=false)=>button(id,'',ico,'drArrow',`aria-label="${title}" title="${title}" ${off?'disabled':''}`)
  const drawMetric=(title,value,note,negative=false)=>`<div><span>${title}</span><strong class="${negative?'drRed':''}">${value}</strong><small>${note}</small></div>`
  function graph(r){
    const points=r.trend,vals=[0,...points.flatMap(d=>[d.net,d.profit])]
    const lo=Math.min(...vals),hi=Math.max(100,...vals),y=n=>138-112*(n-lo)/(hi-lo)
    const dots=points.map((p,i)=>{
      const x=44+78*i
      const desc=`${p.date}  实收 ${currency(p.net)}  利润 ${currency(p.profit)}  ${p.count} 单`
      return `<g class="drPoint"><title>${desc}</title>
        <rect x="${x-14}" y="${y(p.net)}" rx="4" width="28" height="${Math.max(0,y(0)-y(p.net))}" fill="${i===6?'#1b9579':'#bee4d9'}"/>
        <text x="${x}" y="${y(p.net)-8}" class="drTop">${p.net?(p.net/100).toLocaleString('zh-CN',{maximumFractionDigits:2}):'0'}</text>
        <text x="${x}" y="163" fill="#687e79">${shortDay(p.date)}</text></g>`
    }).join('')
    const line=points.map((p,i)=>(i?'L':'M')+(44+78*i)+' '+y(p.profit)).join(' ')
    return `<svg role="img" aria-label="近七日实收与利润，单位元" class="drGraph" viewBox="0 0 556 177">
      <path stroke="#dce6e3" d="M6 ${y(0)} H550"/>${dots}
      <path d="${line}" stroke="#b97127" fill="none" stroke-width="2.5" stroke-linejoin="round"/>
      ${points.map((p,i)=>`<circle cx="${44+78*i}" cy="${y(p.profit)}" r="4" fill="white" stroke="#b97127" stroke-width="2"><title>${p.date} 利润 ${currency(p.profit)}</title></circle>`).join('')}
    </svg>`
  }
  const pairs=lines=>`<dl>${lines.map(([name,val])=>`<div><dt>${name}</dt><dd>${val}</dd></div>`).join('')}</dl>`
  function ledger(r){
    const s=r.sales,c=r.clients,a=r.care,o=r.orders
    return `<section class="drLedger">
    <div><h2>订单与成本</h2>${pairs([
      ['交付日订单总数',o.all+' 单'],['待收款 / 取消 / 全退',o.unpaid+' / '+o.cancel+' / '+o.refund],
      ['待分货 / 待提货 / 完成',o.paid+' / '+o.packed+' / '+o.done],
      ['商品成本',currency(s.purchase)],['包装耗材',currency(s.packaging)],['门店费用',currency(s.fee)],['其他支出与报损',currency(s.extra)]
    ])}</div>
    <div><h2>客户复购</h2>${pairs([['购买人数',c.buyers+' 人'],['首次购买',c.newBuyers+' 人'],['回头客',c.repeat+' 人'],
      ['当日复购客占比',percent(c.repeat,c.buyers)],['明日前应回访',c.due+' 人']])}
      <p>同日多单只算一人。有更早有效购买日的顾客计为回头客。应回访人数排除不打扰客户。</p></div>
    <div><h2>售后与异常</h2>${pairs([
      ['新增申请 / 门店上报',a.customers+' / '+a.stores],['当日办结申请',a.resolved+' 条'],['顾客待跟进 / 暂缓交付',a.waiting+' / '+a.held],
      ['已登记售后处理',a.processed+' 项'],['破损退款 / 补发 / 换货',a.damage+' / '+a.resend+' / '+a.exchange],['混合售后',a.mixed+' 项'],['待办 / 明日前到期',a.pending+' / '+a.due]
    ])}</div></section>`
  }
  function plan(r){
    const row=p=>`<tr>
      <td><b>${esc(p.name)}</b><small>${p.tracked?'库存商品':'按单采购'} · ${esc(p.unit)}${!p.enabled?' · 已停用':''}</small></td>
      <td class="drNeed">${p.firm||'—'}</td><td>${p.optional||'—'}</td>
      <td>${p.sold}</td><td>${p.paid} / ${p.unpaid}</td><td>${p.service}</td>
      <td>${p.tracked||p.available?p.available:'—'}${p.transit?`<small>在途 ${p.transit} · 抵扣 ${p.transitUsed}</small>`:''}${p.low?'<small class="drRed">库存预警</small>':''}${p.soon?`<small>临期 ${p.soon}</small>`:''}${p.expired?`<small class="drRed">到期排除 ${p.expired}</small>`:''}</td>
      <td>${p.estimate.value??'—'}<small>${p.estimate.value==null?'样本不足':p.estimate.method}</small></td>
      </tr>`
    const models=r.plan.filter(p=>p.estimate.value!=null)
    return `<section class="drPlan"><div class="drTitle"><h2>${shortDay(r.next)} 备货建议</h2><span>已收款 ${r.tomorrow.paid} 单　待收款 ${r.tomorrow.unpaid} 单</span></div>
      <p class="drNote">向左滑动表格查看库存和预测依据</p>
      <div class="scroll"><table><thead><tr><th>商品 / 基本单位</th><th>需落实</th><th>可选增备</th><th>当日销量</th><th>次日已付 / 未付</th><th>售后待发</th><th>次日可用</th><th>预测销量</th></tr></thead>
      <tbody>${r.plan.map(row).join('')}</tbody></table></div>${r.plan.length?'':'<p>暂无可分析的商品。</p>'}
      <div class="drMethod"><p><b>需落实</b> 为未覆盖的已付需求和到期售后缺口。已扣库存及已分货部分不重复计算。<b>可选增备</b> 仅供询量，未付款订单不算确定需求。</p>
      ${r.materials.length?`<p>耗材预警　${r.materials.map(m=>esc(m.name)+' 剩 '+esc(showQty(m,m.qty))+'（预警线 '+m.threshold+'）').join('、')}</p>`:'<p>暂无达到预警线的包装耗材。</p>'}
      <details><summary>预测依据与误差</summary>
      <p>${r.multiFactor?'采用 AI 销量预测的次日结果，使用最多 112 天成交记录。按预计到货日抵扣在途，预留已付和到期售后用量后估算可选增备。误差来自历史回测。':'本机按商品取报告日前最多 42 个自然日的有效销量。至少 14 天记录、4 个有销量的日期且最近一周有销量时才预测。相似日模型根据近期销量和星期寻找近邻，与近七日均值做滚动回测。数据缺失日按零计，预测无法识别临时停业或促销。'} <a href="#forecast" data-act="go" data-page="forecast">查看最新 7 天和 30 天预测</a></p>
      ${models.map(p=>`<p>${esc(p.name)} · ${p.estimate.method} · ${p.estimate.samples} 天样本 · 回测 ${p.estimate.checks} 天，平均绝对误差 ${p.estimate.error==null?'暂无':esc(showQty(p,p.estimate.error))}</p>`).join('')}
      <p>到期售后含逾期未发，未约定日期的待办需单独核实。库存按截至报告日的流水计算，排除次日过期批次和停用供应商。已向供应商下单但尚未入库的数量请另行扣除。</p></details></div></section>`
  }
  function contents(r){
    const s=r.sales,delta=s.net-r.trend.at(-2).net
    const tips=showAll?r.tips:r.tips.slice(0,3)
    return `<section class="drMetrics">
      ${drawMetric('实收销售额',currency(s.net),'较前日 '+(delta>0?'+':'')+currency(delta))}
      ${drawMetric('经营利润',currency(s.profit),'利润率 '+percent(s.profit,s.net),s.profit<0)}
      ${drawMetric('总成本',currency(s.cost+s.fee+s.extra),'含门店费用及其他支出')}
      ${drawMetric('有效订单',s.count+' 单','已收 '+currency(s.gross)+' · 退 '+currency(s.returned))}
    </section>
    <section class="drAnalysis"><div class="drTrend"><div class="drTitle"><h2>近七日经营走势</h2><span class="drLegend">实收 <i></i> 利润（元）</span></div>
      ${graph(r)}<p>${esc(r.summary)}</p></div>
      <div class="drSteps"><div class="drTitle"><h2>次日经营建议</h2><span>${r.next} ${dayName(r.next)}</span></div>
      ${tips.map((t,i)=>`<button class="drTip" data-daily="go" data-to="${t.page}"><span>${String(i+1).padStart(2,'0')}</span><span><b>${esc(t.title)}</b><small>${esc(t.text)}</small></span>${icon('ChevronRight',16)}</button>`).join('')}
      ${r.tips.length>3?button('more',showAll?'收起建议':'查看全部 '+r.tips.length+' 条建议','','link'):''}</div></section>
      ${plan(r)}${ledger(r)}
      <p class="drFoot">按交付日归集。实收为收款扣除退款，利润为实收减去商品、包装、门店费用和其他支出。补发成本已计入商品与耗材。售后处理按实际登记日统计，旧版整单退款按交付日计。补算使用当前账本，可能包含较晚的退款或订单状态变更。</p>`
  }
  function draw(data){
    current=data
    const {day,today,report,at,history}=data
    const isToday=day===today
    const pinned=isToday?'':day
    if(pinned)picked.set(book,day);else picked.delete(book)
    bar.innerHTML=button('settings','每日 '+at,'Clock')+button('rebuild',report?'重新分析':'生成日报','RefreshCw')+
      (report?button('download','导出日报','FileDown','primary'):'')
    host.innerHTML=`<div class="dr">
      ${settings?`<section class="drConfig"><label>每日归档时间（北京时间） <input type="time" value="${at}" id="dailyTime" required></label>
      ${button('save','保存时间','','primary')}<span>仅对${bookName}生效。服务关闭时将在下次启动后补算。</span></section>`:''}
      <div class="drDates">${arrow('prev','前一天','ChevronLeft',day==='2000-01-01')}
      <input type="date" id="dailyDate" aria-label="报告日期" value="${day}" min="2000-01-01" max="${today}"/>
      ${arrow('next','后一天','ChevronRight',isToday)}
      ${button('today','今天','','',isToday?'disabled':'')}
      <select id="dailyHistory" aria-label="历史日报"><option value="">历史日报</option>${history.map(h=>`<option value="${h.day}">${h.day} · ${labels[h.origin]}</option>`).join('')}</select>
      ${isToday&&report?.body.lastSale?button('last','最近有单 · '+shortDay(report.body.lastSale)):''}
      <span class="drMeta">${report?`<b>${labels[report.origin]}</b> ${stamp(report.generated)} 更新`:'尚未生成'} · 本机分析</span></div>
      ${report?contents(report.body):`<section class="drEmpty"><h2>${day} 暂无已存日报</h2><p>可根据当前账本补算这一天的经营情况。</p>${button('rebuild','生成这一天的日报','FileText','primary')}</section>`}
      </div>`
  }
  async function load(day,action='',quiet=false){
    if(stopped||busy)return
    const id=++seq
    if(!quiet){busy=true;host.setAttribute('aria-busy','true')}
    try{
      const url='/daily/'+book+(day?'/'+day:'')+(action?'/'+action:'')
      const res=await fetch(url,action?{method:'POST',headers:{'X-XLX-Report':'1'}}:{cache:'no-store'})
      const data=await res.json()
      if(id!==seq||stopped)return
      if(!res.ok)throw Error(data.error)
      if(quiet&&current&&current.day===data.day&&current.at===data.at&&current.report?.generated===data.report?.generated&&JSON.stringify(current.history)===JSON.stringify(data.history))return
      if(data.day!==current?.day)showAll=false
      draw(data)
      if(action)msg(action==='rebuild'?'日报已更新':'归档时间已保存')
    }catch(e){
      if(stopped||id!==seq)return
      if(!current)host.innerHTML=`<section class="drEmpty">日报读取失败。${button('today','重试')}</section>`
      else draw(current)
      msg(e.message||'读取日报失败')
    }finally{if(!quiet){busy=false;host.removeAttribute('aria-busy')}}
  }
  function download(){
    const r=current.report.body
    const rows=[`${bookName} · 经营日报 · ${r.date}`,`生成时间 ${stamp(current.report.generated)}  ${labels[current.report.origin]}`,r.summary]
    for(const node of host.querySelectorAll('.drMetrics>div'))rows.push(node.innerText.replaceAll('\n','  '))
    rows.push('','近七日趋势',...r.trend.map(p=>p.date+'  实收 '+currency(p.net)+'  利润 '+currency(p.profit)+'  '+p.count+' 单'))
    rows.push('',r.next+' 经营建议',...r.tips.map((t,i)=>`${i+1}. ${t.title}　${t.text}`),'','次日备货（基本单位）')
    for(const line of host.querySelectorAll('.drPlan tr'))rows.push([...line.cells].map(td=>td.innerText.replaceAll('\n',' ')).join(' | '))
    rows.push(host.querySelector('.drMethod').textContent.trim(),'',host.querySelector('.drLedger').innerText,host.querySelector('.drFoot').innerText)
    saveFile('\uFEFF'+rows.join('\r\n'),bookName+'-经营日报-'+r.date+'.txt','text/plain;charset=utf-8')
  }
  function click(e){
    const b=e.target.closest('[data-daily]')
    if(!b||busy)return
    const action=b.dataset.daily
    if(action==='today')return load()
    if(!current)return
    const {day,today,report}=current
    if(action==='last'&&report?.body.lastSale)return load(report.body.lastSale)
    if(action==='prev'||action==='next')return load(shift(day,action==='prev'?-1:1))
    if(action==='settings'){settings=!settings;draw(current)}
    if(action==='save'){
      const input=host.querySelector('#dailyTime')
      if(!input.reportValidity())return
      settings=false;load(day,'time/'+input.value)
    }
    if(action==='rebuild'){
      if(report&&day!==today&&!window.confirm('将用当前账本重算 '+day+' 并替换该日旧报告。需要保留旧内容请先导出。'))return
      load(day,'rebuild')
    }
    if(action==='go')go(b.dataset.to,current.day,current.report.body.next)
    if(action==='more'){showAll=!showAll;draw(current)}
    if(action==='download'&&report)download()
  }
  function change(e){if(['dailyDate','dailyHistory'].includes(e.target.id)&&e.target.value)load(e.target.value)}
  const poll=setInterval(()=>{
    if(!document.hidden&&!settings&&!host.querySelector('input:focus,select:focus')&&!host.querySelector('details[open]'))load(picked.get(book),'',true)
  },60000)
  stop=()=>{stopped=true;clearInterval(poll);bar.removeEventListener('click',click);host.removeEventListener('click',click);host.removeEventListener('change',change)}
  host.addEventListener('click',click);bar.addEventListener('click',click);host.addEventListener('change',change)
  host.innerHTML='<section class="drEmpty">正在读取经营日报…</section>'
  load(picked.get(book))
}
export {mountDaily,closeDaily}

