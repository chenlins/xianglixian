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
  function logs(){
    const rows=tab==='events'?d.events:d.notices
    const pages=Math.max(1,Math.ceil(rows.length/8))
    page=Math.min(pages-1,Math.max(0,page))
    const slice=rows.slice(page*8,page*8+8)
    const tabs={events:'切换记录',checked:'恢复核对',notices:d.channel==='mock'?'模拟提醒':'通知记录'}
    return `<section class="moPanel"><div class="moTabs"><div>${Object.entries(tabs).map(([k,n])=>btn(k,n,k===tab?'moSelected':'link')).join('')}</div>${btn('refresh',icon('RefreshCw',14)+' 刷新')}</div>
      ${tab==='checked'?checked():!rows.length?'<div class="moEmpty">暂无记录</div>':tab==='events'?
        table(['操作时间','事件','主机','详细记录','操作人'],slice.map(e=>`<tr><td>${when(e.at)}</td><td><b>${h(e.kind)}</b></td><td>${e.active} · 第 ${e.epoch} 代</td><td class="moText">${h(e.detail)}</td><td>${h(e.who)}</td></tr>`)):
        table(['生成时间','通知方式','消息内容','发送结果'],slice.map(j=>`<tr><td>${when(j.at)}</td><td>${j.channel==='email'?'邮件':'企业微信'}</td><td class="moText">${h(j.text.split('\n')[0])}${sub(j.text.split('\n')[2])}</td><td>${tag(msgs[j.status],['mock','sent'].includes(j.status)?'ok':'warn')}</td></tr>`))}
      ${tab!=='checked'&&pages>1?`<div class="moPages">${page>0?btn('prev','上一页'):''}第 ${page+1} / ${pages} 页${page+1<pages?btn('next','下一页'):''}</div>`:''}</section>`
  }
  function draw(){
    const {active:a,standby:b,enabled:on,sync:r,isolated,checked:x,lastProbe:q,phase,online,problem,port}=d
    const conflict=x?.conflict&&!x.ok
    const lag=r?d.now-r.at:Infinity
    const good=on&&online&&d.watching&&!problem&&!isolated&&lag<=d.maxAge
    const waiting=phase==='switching'||phase==='starting'
    const state=phase==='blocked'?'已拦截':waiting?'切换中':!on?'未启动':!online?'主机失联':isolated?'单机运行':good?'双机正常':'待核查'
    const badge=tag(state,good?'ok':!on?'':waiting||isolated?'warn':'bad')
    const url='http://127.0.0.1:'+port
    const wait=busy||waiting
    bar.innerHTML=btn('auto','接管设置','')+(on?btn('stop','停止演练','')+(good?btn('fault','模拟故障','primary'):''):btn('start','启动双机演练','primary'))
    const actions=!on?'':phase==='blocked'?'':isolated?(conflict?btn('rebuild','保留原库并重建',''):btn('recover','恢复 '+b+' 机并核对','primary')):
      d.issue==='network'&&!d.auto?btn('reconnect','恢复网络','')+(d.failures>=3?btn('switch','手动接管','primary'):''):
      !online?(!d.auto&&d.failures>=3?btn('switch','手动接管','primary'):''):btn('sync','立即同步','')+(good?btn('switch','计划切换',''):problem?btn('repair','重建备机',''):'')
    const timeline=!on?'启动后，A、B 两台模拟服务器分别使用独立数据库。首次进入演练站需创建独立测试账号。':
      phase==='blocked'?'切换已暂停。请保留两份数据库，排查原因后再恢复。':
      conflict?'旧库与接管基线不一致。请先查看恢复核对，确认未同步订单如何处理。':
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
          <div class="haNode haPrimary"><div><span>当前主机</span>${tag(!on?'已停止':online?'接单中':'不可用',online?'ok':on?'bad':'')}</div>
            <strong>节点 ${a}</strong>
            <small>探测时间　${on?when(q?.at):'—'}</small>
            <small>服务状态　${on&&q?q.rows.filter(v=>v.ok).length+' / 4 健康':'等待探测'}</small></div>
          <div class="haArrow">${icon('RefreshCw',22)}<span>${good?'同步正常':isolated?'等待核对':on?'同步待确认':'等待启动'}</span>
            <small>${r&&on?age(r.at,d.now):'—'}</small></div>
          <div class="haNode"><div><span>备用节点</span>${tag(!on?'已停止':isolated?'已隔离':good?'可接管':'待校验',good?'ok':on?'warn':'')}</div>
            <strong>节点 ${b}</strong>
            <small>副本内容　${r?r.tables+' 张表 · '+count(r.books)+' 单':'—'}</small>
            <small>写入时间　${when(r?.written)}</small></div>
        </div>
        <div class="haHealth">${roles.map((role,i)=>{const v=on&&q?.rows[i];return `<div>${role}　${v?tag(v.ok?v.ms+' ms':'未响应',v.ok?'ok':'bad'):'—'}</div>`}).join('')}<div>数据库　${on&&q?tag(q.dbOk?'可读':'异常',q.dbOk?'ok':'bad'):'—'}</div></div>
        <div class="haBottom"><span>${timeline}</span><div>${actions}</div></div>
      </section>
      ${logs()}
    </div>`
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
      d=state
      if(message){
        if(drawer.open)drawer.close()
        msg(d.checked?.conflict&&action==='recover'?'发现旧库差异，请查看恢复核对':message)
        page=0
        if(['recover','rebuild','switch'].includes(action))tab='checked'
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
    if(['events','checked','notices'].includes(key)){tab=key;page=0;return draw()}
    if(key==='next'||key==='prev'){page+=key==='prev'?-1:1;return draw()}
    const {active:a,standby:b}=d
    if(key==='start')return run('start',{},'已启动双机演练，点击统一入口查看测试站')
    if(key==='sync')return run('sync',{},'已完成同步校验')
    if(key==='recover')return run('recover',{},'核对完成，旧主机已作为备机重新加入')
    if(key==='reconnect')return run('reconnect',{},'网络隔离已解除')
    if(key==='auto')return panel('接管设置',`<label class="field">自动接管<select name="auto"><option value="yes" ${d.auto?'selected':''}>开启</option><option value="no" ${d.auto?'':'selected'}>关闭</option></select></label>
      <div class="moNote">备机每 2 秒检查一次，连续 3 次失败后通知店主。只有确认旧进程已退出且副本在 15 秒内通过校验，才允许接管。关闭后仅告警，需手动接管。</div>
      <p>告警沿用服务器监控通道。${d.channel==='mock'?'当前仅记录本地模拟通知。':'已开启外部通知。'}</p>`,v=>run('auto',{auto:v.auto==='yes'},'接管策略已更新'))
    if(key==='fault')return panel('模拟主机故障',`<div class="moNote">只中断测试节点 ${a}，本机后台及业务数据保持运行。异步同步可能遗漏最近写入，建议先点击“立即同步”。</div>
      <label class="field">选择演练场景<select name="fault"><option value="network">断网 · 隔离业务请求和健康检查</option><option value="power">断电 · 强制结束节点进程</option><option value="crash">宕机 · 业务进程突然退出</option></select></label>
      <p>${d.auto?'故障确认后将尝试自动切换到 '+b+' 机。':'自动接管已关闭，故障确认后需手动接管。'}切换后请从统一入口重新登录。</p>`,
        v=>run('fail',{confirm:a,fault:v.fault},'故障已触发，等待独立探测结果'),'开始故障演练')
    if(key==='switch')return panel('确认切换至 '+b+' 机',`<p class="moNote">${d.online?'计划切换将短暂暂停演练站请求，完成最后一次同步后，再核对原库并反向同步。':'故障接管会首先隔离旧主机，使用最近校验通过的副本。旧主机恢复后需要单独核对。'}测试站用户需重新登录。</p>`,()=>run('switch',{confirm:a},'切换完成，请查看核对结果'),'确认切换')
    if(key==='stop')return panel('停止双机演练','<p class="moNote">演练入口会关闭，节点数据、处理记录和策略仍保留。本机管理服务继续运行。</p>',()=>run('stop',{},'双机演练已停止'),'停止演练')
    if(['rebuild','repair'].includes(key)){
      const confirm=key==='repair'?'重建备机':'保留原库并重建'
      return panel('确认重建备机',`<p class="moNote">原库将单独保留，按当前主机 ${a} 的数据重新创建 ${b} 机副本。差异记录不会自动合并，需先核对订单和款项。</p><label class="field">输入“${confirm}”确认<input name="confirm" autocomplete="off" required pattern="${confirm}"></label>`,
        v=>run(key,{confirm:v.confirm,checked:d.checked?.at},'已保留原库并验证新副本'),confirm)
    }
  }
  const timer=setInterval(()=>{if(!document.hidden&&!drawer.open&&!busy)run()},2000)
  view.addEventListener('click',click);bar.addEventListener('click',click)
  teardown=()=>{ended=true;clearInterval(timer);view.removeEventListener('click',click);bar.removeEventListener('click',click)}
  run()
}
