import {post,stamp} from './session.js'
import {icon} from './icons.js'

let teardown=()=>{}
export const closeHA=()=>teardown()
const btn=(a,n,c='link')=>`<button data-ha="${a}" type="button" class="${c}">${n}</button>`
const tag=(t,c='')=>`<span class="moTag ${c}">${t}</span>`
const when=t=>t?stamp(t).slice(5):'—'
const age=(t,now)=>!t?'—':Math.max(0,Math.floor((now-t)/1000))+' 秒前'
const roles=['管理后台','顾客端','自提门店','微信接口']
const count=books=>(books||[]).reduce((sum,b)=>sum+b.orders,0)
const msgs={mock:'模拟送达',sent:'已受理',queued:'等待发送',failed:'发送失败',sending:'发送中',retry:'等待重试',unknown:'待核实',cancelled:'已取消'}
export function mountHA({esc:h,table,panel,drawer,msg,warn}){
  closeHA()
  const view=document.querySelector('#view'),bar=document.querySelector('#haBar')
  let d,tab='events',page=0,busy=false,ended=false,seq=0
  const sub=x=>`<small class="moSub">${h(x)}</small>`
  let repairIndex=0
  function progress(){
    const p=d.progress||{},s=d.sync
    if(!d.enabled)return ''
    const pending=Math.max(0,(p.received||0)-(p.confirmed||0))
    const status=d.ledgerLocked?'隔离核对中':d.paused?'模拟暂停':p.copying?'正在校验':pending?'待同步':'实时同步'
    const percent=p.received?Math.round(100*p.confirmed/p.received):s?100:0
    return `<section class="moPanel haProgress"><div class="haProgressHead"><b>${status}</b>${!d.ledgerLocked?tag(pending+' 批待确认',pending?'warn':'ok'):tag('微信收退款暂缓','warn')}
      <span>本次运行 · 按写入批次统计</span>${d.online&&!d.isolated?btn('pause',d.paused?'恢复实时同步':'暂停同步演练'):''}</div>
      <div class="haMeter"><span style="width:${percent}%"></span></div>
      <div class="haFacts"><span>已确认　<b>${p.confirmed||0} / ${p.received||0} 批</b></span><span>最近写入　${when(p.lastCommit)}</span><span>最近延迟　${p.latency?p.latency+' ms':'—'}</span><span>副本校验　${s?when(s.at):'—'}</span></div>
      ${d.paused?'<div class="moWarning">已暂停复制，最近写入可能留在旧机。副本超过 15 秒未校验会阻止接管，请恢复同步后再演练。</div>':''}
      ${d.ledgerLocked?'<div class="moWarning">旧机仍隔离。恢复核对完成前，演练站暂停微信支付、退款和后台自动查单，避免重复提交。</div>':''}</section>`
  }
  function difference(){
    const reports=d.repairs||[]
    repairIndex=Math.min(repairIndex,Math.max(reports.length-1,0))
    const plan=reports[repairIndex]
    if(!plan)return '<div class="moEmpty">暂无数据差异。恢复旧机时会自动核对订单、微信收退款、资金和库存变动。</div>'
    const active=!!d.isolated&&d.checked?.plan?.token===plan.token&&!plan.applied
    const allow=active&&plan.conflicts>0&&!plan.items.some(x=>x.mode==='conflict'&&x.locked)
    const heading=plan.kept?'保留现机':plan.applied?'已处理':'待人工核对'
    const result=x=>{
      if(plan.kept)return tag('保留现机')
      if(x.mode==='same')return tag('已经存在')
      if(!plan.applied)return x.mode==='conflict'?tag('有冲突','bad'):tag('等待整批确认','warn')
      if(x.decision)return tag(x.decision==='current'?'保留现机':'采用原机','ok')
      return tag('已补齐','ok')
    }
    const pages=Math.max(1,Math.ceil(plan.items.length/10))
    page=Math.min(pages-1,Math.max(0,page))
    return `<div class="haReport">
      <div class="haProgressHead">${tag(heading,plan.applied?'ok':'warn')}<b>${when(plan.at)} · ${h(plan.by||plan.who)}</b>
      <span>${plan.applied?'已补齐':'待补齐'} ${plan.filled} 项　重复 ${plan.skipped} 项　冲突 ${plan.conflicts} 项</span>
      ${reports.length>1?`<select id="haReportSelect" aria-label="查看历史核对">${reports.map((r,i)=>`<option value="${i}" ${repairIndex===i?'selected':''}>第 ${r.epoch} 代 · ${when(r.at)}</option>`).join('')}</select>`:''}</div>
      ${active?`<p>${h(plan.reason)}。整批数据尚未写入。资金、库存或渠道凭证校验失败时不能直接覆盖。</p>${btn('recover','重新核对','')} ${allow?btn('resolve','逐项确认冲突','primary'):''}`:''}
    </div>
    ${table(['业务记录','账本 / 编号','接管基线','旧主机','当前主机 · 处理前','处理结果'],plan.items.slice(page*10,page*10+10).map(x=>`<tr><td><b>${h(x.kind)}</b>${x.order?sub('订单 #'+x.order):''}</td>
      <td class="haCell">${h(x.book)}${sub(x.id)}</td><td class="haCell">${h(x.base)}</td><td class="haCell">${h(x.former)}</td><td class="haCell">${h(x.current)}</td><td>${result(x)}</td></tr>`))}
      ${pages>1?`<div class="moPages">${page?btn('prev','上一页'):''} 第 ${page+1} / ${pages} 页 ${page+1<pages?btn('next','下一页'):''}</div>`:''}`
  }
  function choose(){
    const plan=d.checked.plan
    const items=plan.items.filter(x=>x.mode==='conflict')
    panel('逐项确认数据冲突',`<p class="moNote">只调整存在冲突的业务记录。系统会再次检查数据版本、余额、库存和交易凭证，全部通过才提交。</p>
      ${items.map((x,i)=>`<label class="field">${h(x.book)} · ${h(x.kind)} #${h(x.id)}
        <span class="haChoice">接管基线　${h(x.base)}<br>旧主机　${h(x.former)}<br>当前主机　${h(x.current)}</span>
        <select name="pick${i}" required><option value="">请选择处理方式</option><option value="current">保留当前主机</option>${x.onlyCurrent?'':'<option value="former">采用旧主机记录</option>'}</select></label>`).join('')}`,
      v=>run('resolve',{token:plan.token,choices:Object.fromEntries(items.map((x,i)=>[x.key,v['pick'+i]]))},'处理结果已记录'),'校验并提交')
  }
  function checked(){
    const x=d.checked
    if(!x)return `<div class="moEmpty">${d.isolated?'原主机已隔离。请恢复节点并执行核对。':'切换后会记录接管基线、原主机和当前主机的数据。'}</div>`
    const ids=[...new Set([...x.base,...x.former,...x.current].map(b=>b.id))]
    const cell=b=>b?'版本 '+b.rev+' · '+b.orders+' 单':'无法读取'
    return `<div class="haReport">${x.ok?tag('已核对 · '+x.tables+' 张表一致','ok'):tag('暂停加入 · 待核实','bad')}　${when(x.at)} · 节点 ${x.old}
      <p>原库与接管基线差异　${h(x.diff.join('、')||'无')}</p>
      <p>原库与当前主机差异　${h(x.drift.join('、')||'无')}</p>
      <p>原库保留位置　data/.ha-lab/${h(x.retained)}　${x.manual?'店主已确认按当前主机重建':''}</p>
      </div>${table(['账本','接管基线','原主机返回时','当前主机核对时'],ids.map(id=>`<tr><td>${h(id)}</td>${[x.base,x.former,x.current].map(list=>`<td>${cell(list.find(b=>b.id===id))}</td>`).join('')}</tr>`))}
      <div class="haHint">表内容按行核对。接管后的新订单会使当前主机和旧库不同。旧库与接管基线的差异需要单独核实。</div>`
  }
  function pairPanel(){
    const c=d.commit,ok=d.writable,side=d.active
    const badge=!d.enabled?'已停止':ok?'允许接单':'暂停写入'
    const actions=!d.enabled?(!d.isolated&&!d.blocked&&!d.issue?btn('consistency','更换同步模式'):''):
      ok?btn('sync','核对双机','')+btn('switch','计划切换',''):
      d.isolated?btn('recover','补建备机并恢复接单','primary'):
      d.blocked?btn('recover','校验副本并恢复','primary'):
      d.issue==='link'?btn('reconnect','恢复复制链路','primary'):
      (d.issue==='network'?btn('reconnect','恢复主机网络',''):'')+(!d.auto&&d.failures>=3?btn('switch','手动接管','primary'):'')
    const hint=!d.enabled?'启动双机后，只有两份副本均已保存且校验一致，才会向客户端确认成功。':
      ok?'订单、收退款和库存变动等待双机确认。单机故障或复制中断时停止交易。':
      d.isolated?'节点 '+side+' 已接管确认数据。请补建第二份副本，完成核对后再继续接单。':
      d.issue==='link'?'复制链路中断。已停止交易和定时写入，恢复后将核对确认版本。':
      d.blocked?'未能取得两份一致的确认数据。系统已停止接单，请先核实副本。':
      '正在确认故障，连续 '+d.failures+' 次探测失败。旧节点退出前禁止接管。'
    return `<section class="moPanel haProgress haStrict">
      <div class="haProgressHead"><b>强一致同步</b>${tag(badge,ok?'ok':d.enabled?'bad':'')}
      <span>${d.confirming?'正在校验双份副本':d.pending?'队列中 '+d.pending+' 项':'主备双份确认'}</span>
      <span class="haVersion">${c?'确认序号 #'+c.seq:'等待首次确认'}</span></div>
      <div class="haFacts"><span>最近确认　<b>${when(c?.at)}</b></span><span>写入耗时　<b>${c?c.ms+' ms':'—'}</b></span>
      <span>双机校验　<b>${when(d.verified)}</b></span><span>内容摘要　<b>${h(c?.hash||'—')}</b></span></div>
      <div class="haBottom"><span>${h(hint)}</span><div>${actions}</div></div>
    </section>`
  }
  function pairLog(rows){
    return table(['确认时间','序号','提交节点','触发来源','账本订单','双份写入','内容摘要'],rows.map(x=>`<tr>
      <td>${when(x.at)}</td><td><b>#${x.seq}</b></td><td>${x.active} · 第 ${x.epoch} 代</td><td>${h(x.kind)}</td><td>${x.orders} 单</td>
      <td>${tag(x.ms+' ms','ok')}</td><td>${h(x.hash)}</td></tr>`))
  }
  function logs(){
    const rows=tab==='commits'?d.checks:tab==='events'?d.events:d.notices
    const pages=Math.max(1,Math.ceil(rows.length/8))
    if(tab!=='differences')page=Math.min(pages-1,Math.max(0,page))
    const slice=rows.slice(page*8,page*8+8)
    const tabs=d.strict?{events:'异常与切换',commits:'双机确认记录',notices:d.channel==='mock'?'模拟提醒':'通知记录'}:{events:'切换记录',differences:'差异明细',checked:'恢复核对',notices:d.channel==='mock'?'模拟提醒':'通知记录'}
    return `<section class="moPanel"><div class="moTabs"><div>${Object.entries(tabs).map(([k,n])=>btn(k,n,k===tab?'moSelected':'link')).join('')}</div>${btn('refresh',icon('RefreshCw',14)+' 刷新')}</div>
      ${tab==='differences'?difference():tab==='checked'?checked():!rows.length?'<div class="moEmpty">暂无记录</div>':tab==='commits'?pairLog(slice):tab==='events'?
        table(['操作时间','事件','主机','详细记录','操作人'],slice.map(e=>`<tr><td>${when(e.at)}</td><td><b>${h(e.kind)}</b></td><td>${e.active} · 第 ${e.epoch} 代</td><td class="moText">${h(e.detail)}</td><td>${h(e.who)}</td></tr>`)):
        table(['生成时间','通知方式','消息内容','发送结果'],slice.map(j=>`<tr><td>${when(j.at)}</td><td>${j.channel==='email'?'邮件':'企业微信'}</td><td class="moText">${h(j.text.split('\n')[0])}${sub(j.text.split('\n')[2])}</td><td>${tag(msgs[j.status],['mock','sent'].includes(j.status)?'ok':'warn')}</td></tr>`))}
      ${!['checked','differences'].includes(tab)&&pages>1?`<div class="moPages">${page>0?btn('prev','上一页'):''}第 ${page+1} / ${pages} 页${page+1<pages?btn('next','下一页'):''}</div>`:''}</section>`
  }
  function draw(){
    const {active:a,standby:b,enabled:on,sync:r,isolated,checked:x,lastProbe:q,phase,online,problem,port}=d
    const conflict=x?.conflict&&!x.ok
    const lag=r?d.now-r.at:Infinity
    const good=d.strict?d.writable:on&&online&&d.watching&&!problem&&!isolated&&lag<=d.maxAge
    const waiting=phase==='switching'||phase==='starting'
    const state=d.strict&&on?(d.writable?'双机正常':'写入保护'):phase==='blocked'?'已拦截':waiting?'切换中':!on?'未启动':!online?'主机失联':isolated?'单机运行':good?d.paused?'暂停演练':'双机正常':'待核查'
    const badge=tag(state,good?'ok':!on?'':waiting||isolated?'warn':'bad')
    const url='http://127.0.0.1:'+port
    const wait=busy||waiting
    bar.innerHTML=(!d.strict&&!on&&!d.isolated?btn('consistency','启用强一致',''):'')+btn('auto','接管设置','')+(on?btn('stop','停止演练','')+(good?btn('fault','模拟故障','primary'):''):btn('start','启动双机演练','primary'))
    const actions=!on?'':phase==='blocked'?'':isolated?(conflict?btn('rebuild','保留原库并重建',''):btn('recover','恢复 '+b+' 机并核对','primary')):
      d.issue==='network'&&!d.auto?btn('reconnect','恢复网络','')+(d.failures>=3?btn('switch','手动接管','primary'):''):
      !online?(!d.auto&&d.failures>=3?btn('switch','手动接管','primary'):''):btn('sync','立即同步','')+(good?btn('switch','计划切换',''):problem?btn('repair','重建备机',''):'')
    const timeline=!on?'启动后，A、B 两台模拟服务器分别使用独立数据库。首次进入演练站需创建独立测试账号。':
      phase==='blocked'?'切换已暂停。请保留两份数据库，排查原因后再恢复。':
      conflict?'存在待核实差异。请先在“差异明细”中查看并选择处理方式。':
      isolated?'旧主机 '+b+' 已隔离。恢复后先核对数据，以备机身份加入，不自动抢回主机。':
      !online?'正在确认故障。当前已连续 '+d.failures+' 次探测失败，达到 '+d.threshold+' 次后按策略处理。':
      '异步同步可能遗漏最后一次校验之后的写入。副本超过 15 秒未校验会阻止自动接管。'
    view.innerHTML=`<div class="moDesk">
      <div class="moLive"><div>${badge}<b>本机双机演练</b>　独立测试账本 · 不影响现有订单</div><span>${d.channel==='mock'?'模拟提醒 · 不外发':'已启用外部提醒'}　自动接管${d.auto?'已开启':'已关闭'}</span></div>
      ${problem?`<div class="moWarning">${h(problem)}</div>`:''}
      <section class="moPanel">
        <div class="haTop"><b>统一入口</b>${online?`<a href="${url}" target="_blank" rel="noopener">${url} ↗</a>`:`<span>${url}</span>`}
        <span>第 ${d.epoch} 代 · 探测间隔 2 秒</span></div>
        <div class="haPair">
          <div class="haNode haPrimary"><div><span>当前主机</span>${tag(!on?'已停止':d.strict&&!good?'暂停接单':online?'接单中':'不可用',online?'ok':on?'bad':'')}</div>
            <strong>节点 ${a}</strong>
            <small>探测时间　${on?when(q?.at):'—'}</small>
            <small>服务状态　${on&&q?q.rows.filter(v=>v.ok).length+' / 4 健康':'等待探测'}</small></div>
          <div class="haArrow">${icon('RefreshCw',22)}<span>${d.strict?(good?'双机一致':on?'写入保护':'未运行'):d.paused?'同步暂停':good?'同步正常':isolated?'等待核对':on?'同步待确认':'等待启动'}</span>
            <small>${r&&on?age(d.strict?d.verified:r.at,d.now):'—'}</small></div>
          <div class="haNode"><div><span>备用节点</span>${tag(!on?'已停止':isolated?'已隔离':d.strict&&!good?'待核对':good?'可接管':'待校验',good?'ok':on?'warn':'')}</div>
            <strong>节点 ${b}</strong>
            <small>${d.strict&&!good?'上次确认':'副本内容'}　${r?r.tables+' 张表 · '+count(r.books)+' 单':'—'}</small>
            <small>${d.strict&&!good?'上次写入':'写入时间'}　${when(r?.written)}</small></div>
        </div>
        <div class="haHealth">${roles.map((role,i)=>{const v=on&&(!d.strict||good)&&q?.rows[i];return `<div>${role}　${v?tag(v.ok?v.ms+' ms':'未响应',v.ok?'ok':'bad'):'—'}</div>`}).join('')}<div>数据库　${on&&q&&(!d.strict||good)?tag(q.dbOk?'可读':'异常',q.dbOk?'ok':'bad'):'—'}</div></div>
        ${d.strict?'':`<div class="haBottom"><span>${timeline}</span><div>${actions}</div></div>`}
      </section>
      ${d.strict?pairPanel():progress()}
      ${logs()}
    </div>`
    const selector=view.querySelector('#haReportSelect')
    if(selector)selector.onchange=()=>{repairIndex=Number(selector.value);page=0;draw()}
    for(const el of [...bar.querySelectorAll('button'),...view.querySelectorAll('button')])el.disabled=wait
  }
  async function run(action='list',args={},message=''){
    if(ended||busy)return
    const n=++seq
    busy=action!=='list'
    const save=drawer.querySelector('[type=submit]')
    if(busy){
      if(save)save.disabled=true
      if(d)draw()
    }
    try{
      const state=await post('/failover',{action,epoch:d?.epoch,...args})
      if(ended||seq!==n)return
      if(d?.strict!==state.strict){tab='events';page=0}
      d=state
      if(message){
        if(drawer.open)drawer.close()
        msg(d.checked?.conflict&&['recover','resolve'].includes(action)?'仍有差异，整批未写入，请查看差异明细':message)
        page=0
        if(d.strict&&['recover','switch','reconnect','sync'].includes(action))tab='commits'
        if(!d.strict&&['recover','rebuild','switch','resolve'].includes(action)){
          repairIndex=0;tab=d.checked?.plan||action==='rebuild'||action==='resolve'?'differences':'checked'
        }
        if(action==='fail')tab='events'
      }
    }catch(e){
      if(ended||seq!==n)return
      if(action==='list'){
        view.innerHTML=`<div class="moWarning">${h(e.message)}　${btn('refresh','重新连接')}</div>`
        d=null
      }else{warn(e.message);setTimeout(()=>run(),250)}
    }finally{
      if(seq===n&&!ended){busy=false;if(save)save.disabled=false;if(d)draw()}
    }
  }
  function click(e){
    const el=e.target.closest('[data-ha]')
    if(!el||busy)return
    const key=el.dataset.ha
    if(key==='refresh')return run()
    if(!d)return
    if(['events','checked','notices','differences','commits'].includes(key)){tab=key;page=0;return draw()}
    if(key==='next'||key==='prev'){page+=key==='prev'?-1:1;return draw()}
    const {active:a,standby:b}=d
    if(key==='consistency')return d.strict?
      panel('切换至异步演练',`<div class="moWarning">异步模式先响应再复制。仅用于复现未同步的订单和差异处理。返回强一致模式须先停止演练。</div>
      <label class="field">输入“切换异步演练”确认<input name="confirm" required autocomplete="off" pattern="切换异步演练"></label>`,
        v=>run('consistency',{mode:'async',confirm:v.confirm},'已改为异步演练'),'切换异步演练'):
      panel('启用强一致同步','<p>启动后每次变更都需两份副本确认。单机运行或链路中断时暂停交易。</p>',()=>run('consistency',{mode:'strict'},'已启用强一致同步'),'确认启用')
    if(key==='start')return run('start',{},'已启动双机演练，点击统一入口查看测试站')
    if(key==='resolve')return choose()
    if(key==='pause')return run('pause',{paused:!d.paused},d.paused?'实时同步已恢复':'已暂时停止复制，演练后请及时恢复')
    if(key==='sync')return run('sync',{},'已完成同步校验')
    if(key==='recover')return run('recover',{},d.strict?'两份副本已核对，可重新登录演练站':'核对完成，旧主机已作为备机重新加入')
    if(key==='reconnect')return run('reconnect',{},'网络隔离已解除')
    if(key==='auto')return panel('接管设置',`<label class="field">自动接管<select name="auto"><option value="yes" ${d.auto?'selected':''}>开启</option><option value="no" ${d.auto?'':'selected'}>关闭</option></select></label>
      <div class="moNote">备机每 2 秒检查一次，连续 3 次失败后通知店主。${d.strict?'只有旧进程已退出且备用数据与确认序号相符，才允许接管。第二份副本恢复前暂停交易。':'只有确认旧进程已退出且副本在 15 秒内通过校验，才允许接管。'}关闭后仅告警，需手动接管。</div>
      <p>告警沿用服务器监控通道。${d.channel==='mock'?'当前仅记录本地模拟通知。':'已开启外部通知。'}</p>`,v=>run('auto',{auto:v.auto==='yes'},'接管策略已更新'))
    if(key==='fault')return panel('模拟主机故障',`<div class="moNote">只中断测试节点 ${a}，本机后台及业务数据保持运行。${d.strict?'故障发生后暂停写入，最后确认的双份副本会保留。主盘故障仅模拟数据不可读，不删除文件。':'异步同步可能遗漏最近写入，建议先点击“立即同步”。'}</div>
      <label class="field">选择演练场景<select name="fault">${d.strict?'<option value="link">复制链路中断 · 阻止交易</option><option value="disk">主盘故障 · 仅使用备机确认数据</option>':''}<option value="network">断网 · 隔离业务请求和健康检查</option><option value="power">断电 · 强制结束节点进程</option><option value="crash">宕机 · 业务进程突然退出</option></select></label>
      <p>${d.strict?'复制链路中断只暂停写入。主机故障时，补建备机后才能恢复接单。':d.auto?'故障确认后将尝试自动切换到 '+b+' 机。':'自动接管已关闭，故障确认后需手动接管。'}切换后请从统一入口重新登录。</p>`,
        v=>run('fail',{confirm:a,fault:v.fault},v.fault==='link'?'已暂停写入，等待链路恢复':'故障已触发，等待独立探测结果'),'开始故障演练')
    if(key==='switch')return panel('确认切换至 '+b+' 机',`<p class="moNote">${d.online?'计划切换将短暂暂停演练站请求，完成最后一次同步后，再核对原库并反向同步。':'故障接管会首先隔离旧主机，使用最近校验通过的副本。旧主机恢复后需要单独核对。'}测试站用户需重新登录。</p>`,()=>run('switch',{confirm:a},'切换完成，请查看核对结果'),'确认切换')
    if(key==='stop')return panel('停止双机演练','<p class="moNote">演练入口会关闭，节点数据、处理记录和策略仍保留。本机管理服务继续运行。</p>',()=>run('stop',{},'双机演练已停止'),'停止演练')
    if(['rebuild','repair'].includes(key)){
      const confirm=key==='repair'?'重建备机':'保留原库并重建'
      return panel('确认重建备机',`<p class="moNote">原库将单独保留，按当前主机 ${a} 的数据重新创建 ${b} 机副本。差异记录不会自动合并，需先核对订单和款项。</p><label class="field">输入“${confirm}”确认<input name="confirm" autocomplete="off" required pattern="${confirm}"></label>`,
        v=>run(key,{confirm:v.confirm,checked:d.checked?.at},'已保留原库并验证新副本'),confirm)
    }
  }
  const timer=setInterval(()=>{if(!document.hidden&&!drawer.open&&!busy&&!view.querySelector('select:focus'))run()},1000)
  view.addEventListener('click',click);bar.addEventListener('click',click)
  teardown=()=>{ended=true;clearInterval(timer);view.removeEventListener('click',click);bar.removeEventListener('click',click)}
  run()
}
