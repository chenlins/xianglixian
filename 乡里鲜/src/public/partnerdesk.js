import {shift,stages} from './domain.js'
import {contractState,standard,grades,decisions} from './partnership.js'
import {storeReport,policyText,targetsText,percent} from './storestats.js'

const metrics={profit:'实际净利润',net:'净销售额',orders:'收款订单',newPeople:'新增客户',repeatRate:'复购率',pickupRate:'提货率',afterRate:'售后率',delivery:'配送成本',commission:'佣金',pickup:'提货费',margin:'净利率'}
const all={...metrics,avg:'客单价',deliveryRate:'配送占净销售额',feeRate:'佣金及提货费占比',done:'完成订单',buyers:'购买人数',repeat:'复购人数',eligible:'应提订单',picked:'已提订单',after:'售后订单',gross:'销售原额',refund:'退款',purchase:'采购成本',packaging:'包装耗材',writeOff:'独立报损',other:'其他支出'}
const rates=['deliveryRate','feeRate','margin','repeatRate','pickupRate','afterRate']
const cash=['avg','net','profit','delivery','commission','pickup','purchase','packaging','gross','refund','writeOff','other']
const views={rank:'经营排名',compare:'门店对比',contracts:'合作协议',reviews:'考核跟进'}
const button=(key,label,cls='link')=>`<button type="button" data-pt="${key}" class="${cls}">${label}</button>`
const note=(s,kind='')=>`<small class="ptNote ${kind}">${s}</small>`
const linkProfit=id=>`<button type="button" data-act="profitFor" data-id="${id}" data-dim="store" class="link">利润明细</button>`
const grade=x=>`<span class="ptGrade ptG${grades.indexOf(x)}">${x}</span>`
const plus=v=>v>0?'+':''
const alert=(c,d)=>c&&!c.closed&&['即将到期','已到期'].includes(contractState(c,d))
export function partnerAlerts(db,day){
  const data=db.partners
  if(!data)return 0
  const active=new Set(db.stores.filter(s=>s.enabled).map(s=>s.id))
  const latest=new Map()
  for(const c of data.contracts)if(!c.closed&&(!latest.has(c.store)||latest.get(c.store).end<c.end))latest.set(c.store,c)
  const ids=new Set(data.reviews.filter(x=>!x.completed&&x.next&&x.next<=day).map(x=>x.store))
  for(const [id,c] of latest)if(active.has(id)&&alert(c,day))ids.add(id)
  return ids.size
}
let ui={}
export function mountPartners({db,book,from,to,panel,drawer,commit,esc:h,fen,money,table,no,csv,icon,warn,settlementFields,bindTerms,go}){
  const root=document.querySelector('#view'),actions=document.querySelector('#partnerActions')
  const {rows,prev,day,unassigned}=db.storeReport||storeReport(db,from,to)
  if(ui.book!==book)ui={book,tab:'rank',sort:'profit',grade:'',pair:[],reverse:false}
  const find=id=>rows.find(x=>x.id===+id)
  const fmt=v=>money(v,true)
  const val=(k,v)=>v==null?'—':rates.includes(k)?percent(v):cash.includes(k)?fmt(v):String(v)
  const delta=(k,a,b)=>a==null||b==null?'—':plus(a-b)+(rates.includes(k)?((a-b)*100).toFixed(1)+' 个百分点':val(k,a-b))
  const opts=(list,id)=>Object.entries(list).map(([v,t])=>`<option value="${v}" ${String(id)===v?'selected':''}>${h(t)}</option>`).join('')
  const options=Object.fromEntries(rows.map(r=>[r.id,r.name]))
  const chip=(r)=>grade(r.grade)+note(r.state+(r.tasks.length?' · 待复查 '+r.tasks.length+' 项':''),!r.future&&alert(r.last,day)||r.tasks[0]?.next<=day?'amber':'')
  const value=(k,a)=>`<b class="${a[k]<0?'neg':''}">${val(k,a[k])}</b>`
  const link=r=>button('view:'+r.id,h(r.name),'link ptName')
  const sorted=()=>{
    const k=ui.sort,sign=(['afterRate','delivery'].includes(k)?1:-1)*(ui.reverse?-1:1)
    return rows.filter(r=>!ui.grade||r.grade===ui.grade).sort((a,b)=>{
      const x=a.now[k],y=b.now[k]
      return x==null&&y!=null?1:y==null&&x!=null?-1:(x-y)*sign||a.id-b.id
    })
  }
  const total=k=>rows.reduce((s,r)=>s+r.now[k],0)
  const pair=()=>{
    const a=find(ui.pair[0])||sorted()[0]||rows[0]
    const b=find(ui.pair[1])
    return [a,b&&b!==a?b:sorted().find(r=>r!==a)||rows.find(r=>r!==a)]
  }
  const overview=()=>`<div class="ptTotal">${[['门店净利润',fmt(total('profit')),'已分摊配送与公共支出'],['净销售额',fmt(total('net')),total('orders')+' 单收款 · '+total('done')+' 单完成'],['新增客户',total('newPeople')+' 人','按全店首次完成购买'],['待跟进门店',partnerAlerts(db,day)+' 家','协议临期、到期或待复查']].map(([k,v,t])=>`<div>${k}<strong>${v}</strong>${note(t)}</div>`).join('')}</div>`
  const hint=()=>`<div class="ptFoot">${from} 至 ${to}${prev?'　上期 '+prev.join(' 至 '):'　无可比上期'}。${unassigned?'另有未归属门店的利润 '+fmt(unassigned)+'，未计入排名。':''}
    <details><summary>查看指标与建议规则</summary>
      <p>收款订单按交付日计，含已退款，排除未付款、已取消、未成团。收入、佣金与利润按「利润分析 · 实际」计算，未核销不计销售，已发生的费用照计。结算付款不重复扣费。</p>
      <p>全店首笔完成单计新增，同日按订单编号归属。复购率为本期购买者中，截至期末在本店跨日购买的人数占比。提货率为已核销占已核销、到期未提和超时退仓报损订单的比例。售后按有退款、退换或补发的收款订单去重，称重退差除外。</p>
      <p>采用期末有效的协议目标，未来区间按今天。样本不足或过半未完结先观察，达标且盈利建议长期合作，连续两期样本充足且亏损才建议评估退出。可在门店详情查看原因。所有建议均需人工决定。</p>
    </details></div>`
  function rank(){
    const list=sorted(),k=ui.sort,peak=Math.max(1e-8,...list.map(r=>Math.abs(r.now[k]||0)))
    const keys=['orders','net','newPeople','repeatRate','pickupRate','afterRate','delivery','commission','pickup','profit'].filter(x=>x!==k)
    return `<div class="bar ptBar"><b>${list.length} 家门店</b><select aria-label="按指标排名" id="ptSort">${opts(metrics,k)}</select>
      ${button('reverse',(['afterRate','delivery'].includes(k)!==ui.reverse?'从低到高 ↑':'从高到低 ↓'),'')}
      <select id="ptFilter" aria-label="筛选建议"><option value="">全部建议</option>${opts(Object.fromEntries(grades.map(x=>[x,x])),ui.grade)}</select>
      <small>点击店名查看原因与明细</small></div>`+
      table(['排名 / 门店',metrics[k]+' · 较上期','合作建议',...keys.map(x=>metrics[x]),'操作'],list.map((r,i)=>{
        const v=r.now[k],d=r.before?delta(k,v,r.before[k]):'—'
        return `<tr><td><span class="ptIndex">${v==null?'—':i+1}</span>${link(r)}</td>
          <td><div class="ptBarLine">${value(k,r.now)}<small>${d}</small></div><div class="ptTrack"><i class="${v<0?'ptLoss':''}" style="width:${Math.abs(v||0)*100/peak}%"></i></div></td>
          <td>${chip(r)}</td>${keys.map(x=>`<td>${val(x,r.now[x])}</td>`).join('')}
          <td>${button('compare:'+r.id,'对比')}　${button('review:'+r.id,'考核')}</td></tr>`
      }),'ptRank')
  }
  function compare(){
    const [a,b]=pair()
    if(!b)return '<p class="ptFoot">至少需要两家门店，单店可点店名查看上期对比。</p>'
    const select=(r,i)=>`<select aria-label="对比门店${i+1}" id="ptPick${i}">${opts(options,r.id)}</select>`
    return `<div class="bar ptBar">${select(a,0)} 与 ${select(b,1)} ${button('swap','交换位置')}<small>差值按左店减右店计算</small></div>`+
      table(['经营指标',link(a),link(b),'两店差值',h(a.name)+' · 较上期',h(b.name)+' · 较上期'],[
        `<tr><td>合作建议</td><td>${grade(a.grade)}</td><td>${grade(b.grade)}</td><td colspan="3"></td></tr>`,
        ...Object.entries(all).map(([k,name])=>`<tr><td>${name}</td><td>${value(k,a.now)}</td><td>${value(k,b.now)}</td><td>${delta(k,a.now[k],b.now[k])}</td>${[a,b].map(r=>`<td>${delta(k,r.now[k],r.before?.[k])}</td>`).join('')}</tr>`)
      ],'ptCompare')
  }
  function contracts(){
    return table(['门店','协议状态','协议期限','当前新单政策','当前待付','合作档案'],[...rows].sort((a,b)=>(a.last?.end||'9999').localeCompare(b.last?.end||'9999')).map(r=>{
      const c=r.last
      return `<tr><td>${link(r)}${note(r.enabled?'营业中':'已停用')}</td><td><b class="${!r.future&&alert(c,day)?'amber':''}">${r.state}</b>${note(c?h(c.ref):'默认政策')}</td><td>${c?c.start+' 至 '+c.end:'—'}${r.future&&r.active?note('下期 '+r.future.start+' 生效'):''}</td>
        <td>${policyText(r.currentPolicy).replace(' · ','<br>')}</td><td>${fmt(r.account.netDue)}</td>
        <td>${button('sign:'+r.id,r.contracts.length?'续约':'登记协议')}　${button('file:'+r.id,'档案')}</td></tr>`
    }),'ptRank')
  }
  function reviews(){
    const tasks=rows.flatMap(r=>r.reviews.map(x=>({x,r,due:x.next&&!x.completed?x.next:'9999'}))).sort((a,b)=>a.due.localeCompare(b.due)||b.x.id-a.x.id)
    return `<div class="bar ptBar"><b>${tasks.filter(x=>x.due<=day).length} 项到期复查</b>${button('startReview','登记考核','primary')}</div>`+
      table(['门店 / 登记日','考核区间','存档建议 / 净利润','决定 / 内部记录','复查时间','操作'],tasks.map(({r,x,due})=>`<tr>
       <td>${link(r)}${note(x.created)}</td><td>${x.from} 至 ${x.to}</td><td>${grade(x.snapshot.grade)}${note(fmt(x.snapshot.profit))}</td>
       <td>${x.decision}${note(h(x.note))}</td><td class="${due<=day?'amber':''}">${x.completed?'已复查 '+x.completed:x.next||'未安排'}</td><td>${button('file:'+r.id,'档案')} ${due!=='9999'?button('finish:'+x.id,'复查'):''}</td></tr>`),'ptRank')
  }
  function render(){
    actions.innerHTML=button('export',icon('Download',16)+'经营明细','')+button('startSign',icon('Plus',16)+'登记协议','primary')
    root.innerHTML=`<section class="ptDesk">${overview()}<div class="ptTabs">${Object.entries(views).map(([k,t])=>button('tab:'+k,t,k===ui.tab?'ptActive':'')).join('')}</div>
      ${rows.length?({rank,compare,contracts,reviews})[ui.tab]():'<div class="ptFoot">请先在门店管理中建立自提点。 '+button('stores','门店管理')+'</div>'}
      ${hint()}</section>`
    root.querySelector('.ptDesk').onclick=click
    const bind=(id,fn)=>{const el=root.querySelector('#'+id);if(el)el.onchange=()=>{fn(el.value);render()}}
    bind('ptSort',k=>{ui.sort=k;ui.reverse=false})
    bind('ptFilter',k=>{ui.grade=k})
    for(let i=0;i<2;i++)bind('ptPick'+i,v=>{
      const ids=pair().map(r=>r.id)
      if(+v===ids[1-i])ids.reverse()
      else ids[i]=+v
      ui.pair=ids
    })
  }
  const pressure=r=>{
    const s=r.now,b=r.before
    if(!s.net||!s.done)return ''
    const cost=s.delivery+s.commission+s.pickup
    const amount=Math.round(cost/s.done)
    const lift=b?.net?(cost/s.net-(b.delivery+b.commission+b.pickup)/b.net)*100:null
    const tip=lift>=3?'，比上期增加 '+lift.toFixed(1)+' 个百分点。'+(s.deliveryRate-b.deliveryRate>s.feeRate-b.feeRate?'先看同线拼车和单趟装载量。':'先看佣金比例和每件提货费。'):'。'
    return '<p>本期每笔完成订单分担配送与门店费用 '+fmt(amount)+'，两项合计占净销售额 '+percent(cost/s.net)+tip+'</p>'
  }
  const summary=r=>`<div class="ptWhy">${grade(r.grade)}　${from} 至 ${to}
    ${r.reasons.map(t=>`<p>${h(t)}</p>`).join('')}${pressure(r)}
    ${note('目标 · 至少 '+r.targets.sample+' 单完结 · 净利率 ≥ '+r.targets.margin+'% · '+targetsText(r.targets))}</div>`
  function detail(r){
    const s=r.now,a=r.account
    panel(h(r.name)+' · 经营明细',`<div class="ptPanel">
      ${summary(r)}
      <div class="actions">${button('review:'+r.id,'登记考核','primary')}${button('file:'+r.id,'合作档案','')}${button('compare:'+r.id,'对比门店','')}${linkProfit(r.id)}</div>
      <h3>当前结算</h3><p>${policyText(r.currentPolicy)}</p>
      <p>抵扣后待付 ${fmt(a.netDue)} · 待扣回 ${fmt(a.credit)} · 到期应付 ${fmt(a.urgent)}　${button('payout','门店结算')}</p>
      ${table(['指标','本期','上期','变化'],Object.entries(all).map(([k,t])=>`<tr><td>${t}</td><td>${value(k,s)}</td><td>${val(k,r.before?.[k])}</td><td>${delta(k,s[k],r.before?.[k])}</td></tr>`))}
      <h3>收款订单 · ${s.orders} 单${s.details.length<s.orders?"（预览 "+s.details.length+" 单，完整明细见订单页）":""}</h3>
      ${table(['订单','交付日','状态','提货','售后'],s.details.map(({o,after,eligible,picked})=>`<tr><td><button type="button" data-act="detail" class="link" data-id="${o.id}">${no(o)}</button></td><td>${o.date}</td><td>${stages[o.status]}</td><td>${picked?'已提':eligible?'未提':'—'}</td><td>${after?'有':'—'}</td></tr>`))}
    </div>`,null,'','',true)
    drawer.querySelector('.ptPanel').onclick=click
  }
  const snapshot=s=>`<p>净利润 ${fmt(s.profit)}　净销售额 ${fmt(s.net)}　配送 ${fmt(s.delivery)}　佣金 ${fmt(s.commission)}　提货费 ${fmt(s.pickup)}</p>
    <p>收款 ${s.orders} 单 · 完成 ${s.done} 单 · 新客 ${s.newPeople} 人 · 复购 ${s.repeat}/${s.buyers} 人 · 提货 ${s.picked}/${s.eligible} 单 · 售后 ${s.after}/${s.orders} 单</p>`
  function file(r){
    panel(h(r.name)+' · 合作档案',`<div class="ptPanel">
      <div class="actions">${button('sign:'+r.id,r.contracts.length?'续签协议':'登记协议','primary')}${button('review:'+r.id,'登记考核','')}${button('view:'+r.id,'经营明细')}</div>
      <p>默认政策 · ${policyText(db.stores.find(s=>s.id===r.id))}</p>
      <h3>合作协议 · ${r.contracts.length} 份</h3>
      ${[...r.contracts].reverse().map(c=>`<div class="ptRecord"><b>${h(c.ref)}　${contractState(c,day)}</b>
        <p>${c.start} 至 ${c.end}　${policyText(c)}</p>
        <p>${h(c.terms)}</p>${note(targetsText(c.targets)+' · 净利率 ≥ '+c.targets.margin+'% · 最少 '+c.targets.sample+' 单')}
        ${c.note?note('内部备注 · '+h(c.note)):''}
        ${c.closed?note(c.closed+' · '+h(c.reason)):c.end>=day?button('end:'+c.id,c.start>day?'撤销协议':'提前终止','link neg'):''}</div>`).join('')||'当前未登记，按门店默认政策执行。'}
      <h3>考核记录 · ${r.reviews.length} 次</h3>
      ${r.reviews.map(x=>`<div class="ptRecord">
        <b>${x.from} 至 ${x.to}　${x.decision}</b>　${grade(x.snapshot.grade)}
        ${snapshot(x.snapshot)}
        ${note('存档目标 · '+targetsText(x.snapshot.targets)+' · 净利率 ≥ '+x.snapshot.targets.margin+'% · 最少 '+x.snapshot.targets.sample+' 单')}
        <p>${x.created} · 内部记录　${h(x.note)}</p>
        ${x.message?note('门店可见 · '+h(x.message)):''}
        ${x.completed?note(x.completed+' 复查 · '+h(x.result)):x.next?button('finish:'+x.id,x.next+' 复查 · 填写结果'):''}
      </div>`).join('')||'暂未登记考核。'}</div>`,null,'','',true)
    drawer.querySelector('.ptPanel').onclick=click
  }
  const input=(name,label,v,attrs)=>`<label class="field">${label}<input name="${name}" value="${h(v)}" ${attrs}></label>`
  const area=(key,label,max,required=true,v='')=>`<label class="field wide">${label}<textarea class="ptText" name="${key}" rows="3" maxlength="${max}" ${required?'required':''}>${h(v)}</textarea></label>`
  const num=(name,label,v,min=0,max=100,step=1)=>input(name,label,v,`type="number" min="${min}" max="${max}" step="${step}" required`)
  const send=(action,r,p,id,notice)=>commit({op:'partner',action,store:r.id,p,id},notice)
  function selectStore(fn){
    if(!rows.length)return warn('请先新增门店')
    panel('选择门店',`<label class="field">自提点<select name="store">${opts(options,rows[0].id)}</select></label>`,v=>fn(find(v.store)),'下一步')
  }
  function sign(r){
    const last=r.contracts.filter(x=>!x.closed).at(-1),p=last||r.currentPolicy
    const start=last&&last.end>=day?shift(last.end,1):day
    const t=last?.targets||standard
    panel(h(r.name)+' · 登记合作协议',`<div class="formgrid">
      ${input('ref','协议编号','MD-'+r.id+'-'+(db.seq+1),'required maxlength="48"')}
      ${input('note','内部备注 / 原件存放位置','','maxlength="400"')}
      ${input('start','合作开始日',start,'type="date" required')}
      ${input('end','合作结束日（含）',shift(start,364),'type="date" required min="'+day+'"')}
      ${num('rate','佣金（%）',p.rate/100,0,100,.01)}${num('piece','提货费（元 / 计费单位）',p.piece/100,0,10000,.01)}
      ${settlementFields(p)}
      ${area('terms','协议条款摘要（本店可见）',1000,true,last?.terms)}
      <b class="wide">考核目标</b>
      ${num('pickup','最低提货率（%）',t.pickup)}${num('after','最高售后率（%）',t.after)}${num('repeat','最低复购率（%）',t.repeat)}
      ${num('margin','最低净利率（内部 %）',t.margin)}${num('sample','最少完结订单（内部）',t.sample,1,10000)}
      <small class="wide">登记后按生效日执行，过期恢复默认政策。修改时请终止并重签，原订单保留原政策。协议编号、条款、日期、佣金及服务目标对本店公开。</small>
      </div>`,v=>{
        const targets=Object.fromEntries(Object.keys(standard).map(k=>[k,+v[k]]))
        const {ref,start,end,note,terms}=v
        send('sign',r,{ref,start,end,note,terms,rate:fen(v.rate),piece:fen(v.piece),targets,term:{cycle:v.termCycle,day:+v.termDay||0}},undefined,'合作协议已登记')
      },'登记协议','',true)
    bindTerms(p)
  }
  function review(r){
    if(to>day)return warn('请选择截止到今天或过去的考核区间')
    panel(h(r.name)+' · 登记考核',summary(r)+snapshot(r.now)+`<div class="formgrid">
      <label class="field">人工决定<select name="decision">${opts(Object.fromEntries(decisions.map(x=>[x,x])),'暂缓判断')}</select></label>
      ${input('next','下次复查（选填）','','type="date" min="'+day+'"')}
      ${area('note','内部意见与跟进安排',500)}
      ${area('message','反馈给门店（选填，保存后本店可见）',240,false)}
      </div>`,v=>send('review',r,{...v,from,to},undefined,'已保留考核与本期数据'),'保存考核','',true)
  }
  function click(e){
    const key=e.target.closest('[data-pt]')?.dataset.pt
    if(!key)return
    const [act,id]=key.split(':'),r=find(id)
    if(act==='view')return detail(r)
    if(act==='file')return file(r)
    if(act==='startSign')return selectStore(sign)
    if(act==='startReview')return selectStore(review)
    if(act==='sign')return sign(r)
    if(act==='review')return review(r)
    if(act==='finish'){
      const x=db.partners.reviews.find(x=>x.id===+id)
      return panel('复查 · '+h(find(x.store).name),`<p>${h(x.note)}</p>`+area('result','复查结果（内部）',300),v=>send('finish',find(x.store),v,x.id,'已记录复查结果'),'完成复查')
    }
    if(act==='end'){
      const c=db.partners.contracts.find(x=>x.id===+id)
      return panel('结束协议 · '+h(c.ref),'<p>立即结束该协议。原订单不变，未有其他生效协议时新单按默认政策计费。此操作会保留历史并且不能撤销。</p>'+area('reason','内部原因',200),v=>send('end',find(c.store),v,c.id,'协议记录已更新'),'确认结束')
    }
    if(act==='export'){
      const list=ui.tab==='compare'?pair().filter(Boolean):ui.tab==='rank'?sorted():rows
      const result=[['门店','区间','建议','当前协议','当前待付（元）',...Object.values(all)]]
      for(const r of list)for(const [s,range] of [[r.now,[from,to]],[r.before,prev]])if(s)
        result.push([r.name,range.join(' 至 '),s===r.now?r.grade:'',s===r.now?r.state:'',s===r.now?r.account.netDue/100:'',...Object.keys(all).map(k=>cash.includes(k)?s[k]/100:val(k,s[k]))])
      return csv(result,'门店经营对比')
    }
    if(drawer.open)drawer.close()
    if(['payout','stores'].includes(act))return go(act)
    if(act==='tab')ui.tab=id
    if(act==='reverse')ui.reverse=!ui.reverse
    if(act==='swap')ui.pair=pair().reverse().map(r=>r.id)
    if(act==='compare'){ui.pair=[r.id];ui.tab='compare'}
    render()
  }
  actions.onclick=click
  render()
}

