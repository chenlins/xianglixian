import {post,stamp} from './session.js'
import {icon} from './icons.js'

let teardown=()=>{}
export const closeCluster=()=>teardown()
const when=t=>t?stamp(t).slice(5):'—'
const label={network:'网络隔离',crash:'宕机',disk:'磁盘故障'}
const button=(key,title,cls='link')=>`<button type="button" data-cluster="${key}" class="${cls}">${title}</button>`
const badge=(name,state='')=>`<span class="moTag ${state}">${name}</span>`
export function mountCluster({esc:h,table,panel,drawer,msg,warn}){
  closeCluster()
  const view=document.querySelector('#view'),bar=document.querySelector('#clusterBar')
  let state,tab='events',page=0,busy=false,ended=false,seq=0
  function node(n){
    const lead=n.id===state.leader,active=state.enabled,ok=n.matched
    const status=!active?'未运行':n.fault?label[n.fault]:n.error?'异常':!n.up?'离线':ok?'已同步':n.busy?'同步中':'待追平'
    const percent=state.commit?Math.min(100,100*n.seq/state.commit.seq):0
    const action=n.fault?button('restore'+n.id,n.fault==='disk'?'更换磁盘并恢复':'恢复节点','primary'):button('fail'+n.id,'模拟故障','')
    return `<section class="ctNode ${lead?'ctLead':''} ${n.fault?'ctOut':''}">
      <div class="ctHead"><div><span class="ctLetter">${n.id}</span><strong>${lead?'主服务器':state.leader?'备用服务器':'集群节点'}</strong></div>
      ${badge(status,!active?'':ok?'ok':n.fault||n.error?'bad':'warn')}</div>
      <div class="ctNums"><span>${n.fault?'上次同步':'本机序号'}　<b>${n.seq?'#'+n.seq:'—'}</b></span><span>${n.lag?'落后 '+n.lag+' 个版本':ok?'已追平':n.fault?'已隔离':'待核对'}</span></div>
      <div class="haMeter"><span style="width:${percent}%"></span></div>
      <div class="ctNums"><span>最近应答　${when(n.at)}</span><span>${n.up&&n.ms?n.ms+' ms':'—'}</span></div>
      <div class="ctFoot"><span>${n.vote?'第 '+n.term+' 任期投给 '+h(n.vote):'等待投票'}</span>${active?action:''}</div>
      ${n.error&&!n.fault?`<small class="ctProblem">${h(n.error)}</small>`:''}
    </section>`
  }
  function logs(){
    const events=tab==='events',all=events?state.events:state.history
    const pages=Math.max(1,Math.ceil(all.length/8))
    page=Math.max(0,Math.min(page,pages-1))
    const rows=all.slice(page*8,page*8+8)
    return `<section class="moPanel"><div class="moTabs"><div>
      ${button('events','选举与切换记录',events?'moSelected':'link')}
      ${button('history','多数确认记录',events?'link':'moSelected')}
      </div>${button('refresh',icon('RefreshCw',14)+' 刷新')}</div>
      ${!rows.length?'<div class="moEmpty">暂无记录</div>':events?
        table(['时间','事件','任期 / 主机','确认序号','详情','操作人'],rows.map(x=>`<tr>
        <td>${when(x.at)}</td><td><b>${h(x.kind)}</b></td><td>${x.term} · ${x.leader||'—'}</td><td>${x.seq?'#'+x.seq:'—'}</td><td class="moText">${h(x.detail)}</td><td>${h(x.who)}</td></tr>`)):
        table(['确认时间','序号','主机','首两份确认','来源','订单数','确认耗时','内容摘要'],rows.map(x=>`<tr>
        <td>${when(x.at)}</td><td><b>#${x.seq}</b></td><td>${x.leader}</td><td>${badge(x.acks.join(' + '),'ok')}</td>
        <td>${h(x.kind)}</td><td>${x.orders} 单</td><td>${x.ms} ms</td><td>${h(x.hash)}</td></tr>`))}
      ${pages>1?`<div class="moPages">${page?button('prev','上一页'):''} 第 ${page+1} / ${pages} 页 ${page+1<pages?button('next','下一页'):''}</div>`:''}
    </section>`
  }
  function draw(){
    const d=state,c=d.commit,on=d.enabled,ok=d.writable,matched=d.nodes.filter(x=>x.matched).length
    const url='http://127.0.0.1:'+d.port
    const heading=!on?'未启动':ok?matched===3?'三机正常':'两机接单中':d.phase==='electing'?'选主中':'写入保护'
    bar.innerHTML=on?button('check','核对副本','')+button('stop','停止演练',''):button('start','启动三机演练','primary')
    view.innerHTML=`<div class="moDesk">
      <div class="moLive"><div>${badge(heading,ok?matched===3?'ok':'warn':on?'bad':'')}<b>本机三节点演练</b>　独立测试账本 · 模拟微信支付</div>
      <span>${on?'第 '+d.term+' 任期　·　'+(d.leader?'主机 '+d.leader:'暂无主机'):'使用独立测试账号'}</span></div>
      ${d.problem?`<div class="moWarning">${h(d.problem)}。请恢复节点后核实订单，勿重复收款或退款。</div>`:''}
      <section class="moPanel ctSummary">
        <div class="ctHead"><div><b>演练站统一入口</b>${ok?`<a target="_blank" rel="noopener" href="${url}">${url} ↗</a>`:`<span>${url}</span>`}</div>
        ${badge(ok?'允许交易':'暂停交易',ok?'ok':'warn')}</div>
        <div class="ctStats">
        <div><span>已同步节点</span><strong>${matched} / 3</strong></div>
        <div><span>最新确认序号</span><strong>${c?'#'+c.seq:'—'}</strong></div>
        <div><span>首两份确认</span><strong>${c?c.acks.join(' + '):'—'}</strong></div>
        <div><span>最近写入耗时</span><strong>${c?c.ms+' ms':'—'}</strong></div>
        <div><span>已确认账本订单</span><strong>${c?c.orders+' 单':'—'}</strong></div></div>
        <div class="haBottom"><span>至少 2 台保存成功才确认交易。切换后请从统一入口重新登录。</span><div>最近核对　${when(d.checked)}</div></div>
      </section>
      <div class="ctGrid">${d.nodes.map(node).join('')}</div>
      ${logs()}</div>`
    for(const el of [...bar.querySelectorAll('button'),...view.querySelectorAll('button')])el.disabled=busy
  }
  async function run(action='list',args={},message='',guard=state){
    if(ended||busy)return
    const id=++seq
    busy=action!=='list'
    if(busy&&state)draw()
    const submit=drawer.querySelector('[type=submit]')
    if(busy&&submit)submit.disabled=true
    try{
      const d=await post('/cluster',{action,term:guard?.term,revision:guard?.revision,...args})
      if(ended||seq!==id)return
      state=d
      if(message){
        if(drawer.open)drawer.close()
        tab='events';page=0
        msg(d.problem||message)
      }
    }catch(e){
      if(ended||seq!==id)return
      if(action==='list'){
        state=null;bar.innerHTML=''
        view.innerHTML=`<div class="moWarning">${h(e.message)}　${button('refresh','重新连接')}</div>`
      }else{warn(e.message);setTimeout(()=>run(),300)}
    }finally{
      if(!ended&&seq===id){
        busy=false
        if(submit)submit.disabled=false
        if(state)draw()
      }
    }
  }
  function click(e){
    const key=e.target.closest('[data-cluster]')?.dataset.cluster
    if(!key||busy)return
    if(key==='refresh')return run()
    if(!state)return
    if(['prev','next'].includes(key)){page+=key==='next'?1:-1;return draw()}
    if(['history','events'].includes(key)){tab=key;page=0;return draw()}
    if(key==='start')return run('start',{},'已启动三机演练')
    if(key==='check')return run('check',{},'已核对当前副本')
    const guard=state
    if(key==='stop')return panel('停止三机演练','<p>将关闭三机演练入口，保留已确认数据和故障状态。原站及双机演练继续运行。</p>',()=>run('stop',{},'演练已停止',guard),'停止演练')
    const node=key.slice(-1)
    if(key.startsWith('restore'))return run('restore',{node},'节点已恢复，系统将自动核对最新版本')
    if(key.startsWith('fail'))return panel('模拟节点 '+node+' 故障',`<p class="moNote">只影响本地三机演练。磁盘故障将隔离原目录，恢复时使用新的空白目录，不会删除文件。</p>
      <label class="field">故障类型<select name="fault"><option value="network">双向网络隔离</option><option value="crash">服务器宕机</option><option value="disk">硬盘损坏</option></select></label>
      <p>${state.nodes.filter(x=>x.matched).length<=2?'继续隔离可能导致不足两台，届时将暂停交易。':node===state.leader?'旧主机退出后，另外两台将自动选主。':'其余节点健康时可继续交易。'}</p>`,
      v=>run('fail',{node,confirm:node,fault:v.fault},'节点已隔离',guard),'确认模拟故障')
  }
  const timer=setInterval(()=>{if(!document.hidden&&!drawer.open&&!busy)run()},1300)
  for(const el of [view,bar])el.addEventListener('click',click)
  teardown=()=>{ended=true;clearInterval(timer);for(const el of [view,bar])el.removeEventListener('click',click)}
  run()
}
