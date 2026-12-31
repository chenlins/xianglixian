import {post,stamp,state} from './session.js'
import {icon} from './icons.js'
let teardown=()=>{}
export const closeMesh=()=>teardown()
const label=id=>['a','b','c'].includes(id)?id.toUpperCase():'—'
const time=t=>t?stamp(t).slice(5):'—'
const badge=(name,style)=>`<span class="moTag ${style}">${name}</span>`
export function mountMesh({esc:h,table,vm=false,regional=false}){
  closeMesh()
  const view=document.querySelector('#view'),bar=document.querySelector('#meshBar')
  const url=state.mesh?location.origin:regional?'http://127.0.0.1:31186':vm?'http://127.0.0.1:29186':'http://127.0.0.1:27186'
  let busy=false,ended=false,page=0,last=null,tab=regional?'race':'gateway'
  function size(value){
    const n=Number(value||0)
    return n>=1073741824?(n/1073741824).toFixed(2)+' GiB':n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(2)+' MiB'
  }
  function replication(d){
    const f=d.feed
    const shards=f?.shards||Array.from({length:16},()=>({bytes:0,items:0}))
    const max=Math.max(1,...shards.map(x=>x.bytes))
    return `<section class="moPanel shardPanel">
      <div class="ctHead"><div><b>增量同步</b> · 16 个逻辑分片</div><span>累计 ${size(f?.bytes)}</span></div>
      <div class="shardRow">${shards.map((x,i)=>`<div title="分片 ${i} · ${h(x.items)} 条写入 · ${size(x.bytes)}">
        <span style="height:${Math.max(2,Math.round(40*x.bytes/max))}px"></span><small>${String(i).padStart(2,'0')}</small></div>`).join('')}</div>
      <div class="shardNote"><span>${f?'最近提交涉及 '+h(f.changed)+' 个分片 · '+h(f.blocks)+' 个数据块 · '+size(f.recent):'等待第一笔增量，原账本可正常使用'}</span>
      <span>分片柱高按累计压缩量显示，汇总含清单</span></div>
      <div class="shardNote">请求按最近 60 秒统计，P95 含排队和冲突重算。传输量为本次启动后确认的压缩内容，不含网络协议与副本开销。</div>
    </section>`
  }
  function storagePanel(d){
    const a=d.archive||{},f=d.feed||{},rows=a.history||[],seq=a.cleaned||0
    const hot=Math.max(0,(f.bytes||0)-(a.bytes||0))
    const nodes=d.nodes.map(n=>{
      const c=n.cold||{},s=n.storage||{}
      const pct=c.quota?Math.min(100,100*n.bytes/c.quota):0
      return `<div class="xlDisk">
        <div class="ctHead"><b>${h(siteName(d,n.id))}</b>${!n.up?badge('上次读数','warn'):c.error?badge('归档异常','bad'):pct>=75?badge('容量预警','warn'):badge('正常','ok')}</div>
        <div class="ctNums"><span>数据库 · 使用 / 分配</span><b>${size(s.used)} / ${size(s.allocated)}</b></div>
        <div class="ctNums"><span>当前记录 / 订单</span><b>${h(s.rows||0)} / ${h(s.orders||0)}</b></div>
        <div class="ctNums"><span>etcd · 分配 / 配额</span><b>${size(n.bytes)} / ${size(c.quota)}</b></div>
        <div class="xlSpace"><i style="width:${pct.toFixed(2)}%"></i></div>
        <div class="ctNums"><span>etcd 在用</span><b>${size(n.inUse)}</b></div>
        <div class="ctNums"><span>冷日志 / 恢复副本</span><b>${size(c.archives)} / ${size(c.snapshots)}</b></div>
        <div class="ctNums"><span>本地基线 / 最近恢复</span><b>${c.latest?'#'+h(c.latest):'—'} / ${c.restored?'#'+h(c.restored):'—'}</b></div>
        ${c.error?'<div class="xlFault">'+h(c.error)+'</div>':''}
      </div>`
    }).join('')
    return `<section class="moPanel shardPanel xlArchive">
      <div class="ctHead"><b>数据库容量与日志归档</b>${badge(f.rowStore?'行级存储':'等待迁移',f.rowStore?'ok':'warn')}</div>
      <div class="shardNote">未清理增量 ${size(hot)}　累计清理 ${size(a.bytes)}　归档 ${h(a.count||0)} 次　清理至 ${seq?'#'+h(seq):'—'}</div>
      <div class="xlDisks">${nodes}</div>
      <div class="shardNote">每 24 个版本、累计 8 MiB 或空闲 5 分钟生成恢复基线。两地校验一致后清理对应热日志，已分配空间可复用。增量按压缩载荷统计。</div>
      <details class="xlHistory" ${view.querySelector('.xlHistory')&&!view.querySelector('.xlHistory').open?'':'open'}><summary>归档记录 · 最近 24 次</summary>
      ${rows.length?rows.map(r=>`<div class="xlEvent"><span>${time(r.at)}</span><b>#${h(r.from)} – #${h(r.seq)}</b><span>${size(r.bytes)}</span><span>${r.sites.map(k=>h(siteName(d,k))).join('、')} 已核验</span><strong>${seq>=r.seq?'已清理':'清理中'}</strong></div>`).join(''):'<div class="shardNote">暂无记录。未核验的日志会保留在集群中。</div>'}</details></section>`
  }
  function writerStats(n,d){
    const w=n.writes||{},p=n.performance
    const speed=m=>n.up&&m?.n?h(m.rps)+' 次/秒 · '+h(m.p95)+' ms':'—'
    const delay=!n.up?'离线':n.lag?'落后 '+h(n.lag)+' 版 · '+Math.max(0,d.now-d.at)+' ms':p?.applied?h(p.delay)+' ms':'—'
    return `<div class="writerStats">
      <div class="ctNums"><span>最近同步延迟</span><b>${delay}</b></div>
      <div class="ctNums"><span>发出 / 接收</span><b>${size(p?.sent)} / ${size(p?.received)}</b></div>
      <div class="ctNums"><span>读 · 速率 / P95</span><b>${speed(p?.read)}</b></div>
      <div class="ctNums"><span>写 · 速率 / P95</span><b>${speed(p?.write)}</b></div>
      <div class="ctNums"><span>合并请求 / 批次</span><b>${h(p?.joined||0)} / ${h(p?.batches||0)}</b></div>
      <div class="ctNums"><span>本次启动 · 只读 / 拒绝</span><b>${h(n.readCount||0)} / ${h(n.rejectedCount||0)}</b></div>
      <div class="ctNums"><span>累计提交 / 冲突</span><b>${h(w.total||0)} / ${h(n.conflicts||0)}</b></div>
      <div class="ctNums"><span>最后提交</span><b>${w.seq?h(w.action)+' · #'+h(w.seq):'暂无'}</b></div>
    </div>`
  }
  function node(n,d){
    const live=n.up,lead=d.active&&n.id===d.leader,ok=n.matched
    const m=n.machine
    const percent=live?Math.min(100,100*(n.seq||0)/d.seq):0
    return `<section class="ctNode ${lead?'ctLead':''} ${live?'':'ctOut'}">
      <div class="ctHead"><div><span class="ctLetter">${label(n.id)}</span><strong>${regional?h(siteName(d,n.id))+' · ':''}${!live?'节点离线':regional?(!n.serving?'追平中':lead?'可写 · 协调':'可读写'):lead?'主服务器':'备用服务器'}</strong></div>
      ${badge(!live?'心跳超时':ok?'已同步':'同步中',!live?'bad':ok?'ok':'warn')}</div>
      <div class="ctNums"><span>${live?'本机':'上次'}版本　<b>${n.seq?'#'+h(n.seq):'—'}</b></span><span>${ok?'已追平':live?'落后 '+h(n.lag)+' 版':'待恢复'}</span></div>
      <div class="haMeter"><span style="width:${percent}%"></span></div>
      <div class="ctNums"><span>最近心跳</span><b>${time(n.at)}</b></div>
      <div class="ctNums"><span>SQLite 摘要</span><code>${h(n.hash||'—')}</code></div>
      ${regional?writerStats(n,d)+guardStatus(n,d):''}
      ${m?hostDetails(m,live):''}
      <div class="ctFoot"><span>${live?(regional&&!n.serving?'监督进程在线 · 暂停接单':'监督进程 · 业务服务在线'):'监督进程失联'}</span><span>${live?'Raft #'+h(n.index||0):'—'}</span></div>
    </section>`
  }
  function guardStatus(n,d){
    if(!n.guard)return ''
    const channel=d.regions?.rows.find(x=>x.id===n.id)?.gateway
    const g=d.gateway?.rows.find(x=>x.id===channel)
    const last=g?.lastRoute
    const state=!n.up?'等待心跳':n.serving?'接单中':'暂停接单'
    const tail=n.guard.lagMs?' · 落后 '+Math.ceil(n.guard.lagMs/1000)+' 秒':''
    return `<div class="ctNums"><span>自动保护 · 核验 ${h(n.guard.checks)}/2</span><b>${state}${tail}</b></div>
      <div class="ctNums"><span>网关转交 · 本次启动</span><b>${h(g?.rerouted||0)} 次</b></div>
      ${last?`<div class="ctNums"><span>最近转交至 ${h(siteName(d,last.to))}</span><b>${time(last.at)}</b></div>`:''}
      ${(n.guard.events||[]).slice(0,4).map(e=>`<div class="ctNums" title="${h(e.reason)}">
        <span>${time(e.at)}</span><b>${h(e.kind)} ${e.seq?'#'+h(e.seq):''}</b></div>
        ${e.kind==='核账通过'?'':`<small>${h(e.reason)}</small>`}`).join('')}`
  }
  function hostDetails(m,up){
    const details=[['节点 IP',m.ip],['Docker 引擎',m.version+' · '+m.engine],['系统启动标识',m.boot],['内核',m.kernel],['数据盘可用',up?m.free+' MiB':'—']]
    return details.map(([k,v])=>`<div class="ctNums machineStat"><span>${k}</span><code>${h(v)}</code></div>`).join('')
  }
  const gateName=id=>['g1','g2','g3'].includes(id)?id.toUpperCase():'—'
  const siteName=(d,id)=>d.regions?.rows.find(x=>x.gateway===id||x.id===id)?.name||'—'
  function regions(d){
    const r=d.regions,stats=r.traffic
    if(!stats)return '<section class="moPanel meshGate">暂时无法读取入口流量，正在重试。</section>'
    const online=stats.rows.filter(x=>x.ready).length
    const sum=stats.rows.reduce((a,x)=>a+x.total,0)
    return `<section class="moPanel meshGate regionGate">
      <div class="ctHead"><div><b>智能流量调度</b>${badge(online+' / 3 接入',online===3?'ok':online?'warn':'bad')}</div>
      <code>${h(r.domain)} · DNS ${h(r.confirmed)}/3 一致</code></div>
      <div class="gateList gateTriple">${r.rows.map(x=>{
        const p=stats.rows.find(y=>y.id===x.id)
        const share=sum?100*p.total/sum:0
        const metric=(k,v)=>`<div class="ctNums"><span>${k}</span><b>${h(v)}</b></div>`
        return `<div class="siteStats ${p.ready?'siteLive':'siteDown'}">
          <div class="ctHead"><div><span class="ctLetter">${label(x.id)}</span><strong>${h(x.name)}</strong></div>
          ${badge(p.ready?'接入中':'暂停接入',p.ready?'ok':'bad')}</div>
          <div class="siteTotal"><strong>${h(p.total.toLocaleString())}</strong> 次访问 <b>${share.toFixed(1)}%</b></div>
          <div class="haMeter"><span style="width:${share}%"></span></div>
          ${metric('近 1 分钟 / 累计失败',p.minute+' / '+p.errors)}
          ${metric('链路往返 / 响应 P95',p.ready?p.rtt+' ms / '+(p.p95==null?'—':p.p95+' ms'):'—')}
          ${metric('CPU / 处理中 / 排队',p.ready?p.cpu+'% / '+p.inflight+' / '+p.pending:'—')}
          ${metric('顾客 / 门店 / 微信',p.kinds.slice(1).join(' / '))}
          ${metric('后台 / DNS 查询',p.kinds[0]+' / '+(x.ok?x.ms+' ms':'—'))}
        </div>`
      }).join('')}</div>
      <div class="gateNote"><span>按位置、往返延迟和负载调度 · 访问量含页面资源，不含内部探测</span>
      <span>响应 P95 取最近 100 次请求</span></div></section>`
  }
  function gateways(g){
    if(!g)return ''
    const up=g.rows.filter(x=>x.up).length
    const mode=!g.active?'等待接管':up===g.rows.length?vm?'三网关就绪':'双网关就绪':up+' 台可用'
    return `<section class="moPanel meshGate"><div class="ctHead">
      <div><b>入口网关</b>${badge(mode,!g.active?'bad':up===g.rows.length?'ok':'warn')}</div>
      <span>虚拟 IP　<code>${h(g.vip)}</code></span></div>
      <div class="gateList ${vm?'gateTriple':''}">${g.rows.map(x=>`<div data-gateway="${gateName(x.id)}" class="gateRow ${x.holder?'gateOwner':x.up?'':'gateOff'}">
        <span class="ctLetter">${gateName(x.id)}</span>
        <div><b>${vm?'服务器 '+({g1:'A',g2:'B',g3:'C'})[x.id]+' · ':''}${x.holder?'当前网关':x.up?'备用网关':'网关不可用'}</b>
        <small>最近心跳　${time(x.at)}</small></div>
        ${badge(x.holder?'持有虚拟 IP':!x.up?'离线':x.state==='claiming'?'接管中':'待命',x.holder?'ok':x.up?'':'bad')}</div>`).join('')}</div>
      <div class="gateNote"><span>${g.active?'入口任期 '+h(g.epoch)+'　·　'+gateName(g.active)+' 正在转发':'网关尚未确认接管，请等待入口恢复'}</span>
      <span>${g.events.length?'最近接管　'+time(g.events[0].at):'暂无接管记录'}</span></div>
    </section>`
  }
  function events(d,showGate,list){
    if(regional&&tab==='race'){
      if(!list.length)return '<div class="moEmpty">暂无冲突。并发提交时，这里会显示重算结果和业务拒绝原因。</div>'
      return table(['处理时间','机房','业务','起始版本','处理版本','重算冲突','处理结果'],list.map(x=>`<tr>
        <td>${time(x.at)}</td><td>${h(siteName(d,x.id))}</td><td>${h(x.action)}</td>
        <td>#${h(x.base)}</td><td>#${h(x.latest)}</td><td>${h(x.attempts)} 次</td>
        <td>${badge(h(x.outcome)+(x.status>=400?' · '+h(x.status):''),x.status<400?'ok':'warn')}</td></tr>`))
    }
    if(showGate&&d.regions){
      const names=keys=>h([...keys].map(x=>siteName(d,x)).join('、')||'—')
      return table(['时间','调度原因','来源区域','客户端','原机房','新机房'],list.map(x=>`<tr>
        <td>${time(x.at)}</td><td>${h(x.reason)}</td><td>${h(siteName(d,x.origin))}</td>
        <td>${h(['后台','顾客','门店','微信'][x.kind]||'全部')}</td>
        <td>${names(x.from)}</td><td><b>${names(x.to)}</b></td></tr>`))
    }
    return showGate?table(['接管时间','事件','原网关','新网关','入口任期','虚拟 IP'],list.map(x=>`<tr>
      <td>${time(x.at)}</td><td>${!x.from?'入口初始化':x.from===x.to?'重新取得租约':'自动接管'}</td><td>${gateName(x.from)}</td>
      <td><b>${gateName(x.to)}</b></td><td>${h(x.epoch)}</td><td>${h(d.gateway.vip)}</td></tr>`)):
    table(['切换时间','切换类型',regional?'原协调节点':'原主机',regional?'新协调节点':'新主机','任期','接管版本'],list.map(x=>`<tr><td>${time(x.at)}</td><td>${!x.from?'集群初始化':x.from===x.to?'本机重新当选':regional?'协调节点切换':'主机切换'}</td><td>${label(x.from)}</td><td><b>${label(x.to)}</b></td><td>${h(x.term)}</td><td>${x.seq?'#'+h(x.seq):'首次启动'}</td></tr>`))
  }
  function draw(d){
    if(ended)return
    last=d
    if(d.offline||regional&&!d.regions){
      view.innerHTML=`<div class="moDesk"><section class="moPanel"><div class="moEmpty"><b>暂时无法读取集群状态</b><p>${h(d.reason)}</p>每 3 秒自动重试，交易结果请以恢复后的订单为准。</div></section></div>`
      return
    }
    const n=d.nodes.filter(x=>x.up).length,matched=d.nodes.filter(x=>x.matched).length
    const active=d.active&&n>=2&&(!regional||d.regions.confirmed>=2&&d.regions.traffic?.rows.some(x=>x.ready)),ok=active&&matched===3&&(!regional||d.regions.traffic.rows.every(x=>x.ready)&&d.nodes.every(x=>x.serving))
    const showGate=tab==='gateway'&&!!d.gateway
    const history=regional&&tab==='race'?(d.races||[]):showGate?(regional?(d.regions.traffic?.events||[]):d.gateway.events):d.events
    const pages=Math.ceil(history.length/6)
    page=Math.max(0,Math.min(pages-1,page))
    const list=history.slice(page*6,page*6+6)
    const scroll=view.querySelector('.meshEvents .tableWrap')?.scrollLeft||0
    view.innerHTML=`<div class="moDesk">
      <div class="moLive"><div>${badge(ok?'三节点正常':active?n===2?'两机接单中':'正在同步':'等待选主',ok?'ok':'warn')}<b>${regional?'跨机房多点写入':vm?'三台独立服务器':'独立容器集群'}</b>　测试账本 · 模拟微信支付</div><span>第 ${h(d.term)} 任期　·　${active?(regional?'协调节点 ':'主机 ')+label(d.leader):'等待确认'}</span></div>
      <section class="moPanel ctSummary">
        <div class="ctHead"><div><b>统一入口</b><a target="_blank" rel="noopener" href="${h(url)}">${h(url)} ↗</a></div>${badge(active?regional?d.nodes.filter(x=>x.up&&x.serving).length+' 地可写':'主机已就绪':'暂停交易',active?'ok':'warn')}</div>
        <div class="ctStats">
          <div><span>在线节点</span><strong>${n} / 3</strong></div>
          <div><span>已同步节点</span><strong>${matched} / 3</strong></div>
          <div><span>确认版本</span><strong>#${h(d.seq)}</strong></div>
          <div><span>账本订单</span><strong>${h(d.orders)} 单</strong></div>
          <div><span>${regional?'最近增量':'压缩快照'}</span><strong>${size(regional?d.feed?.recent:d.bytes)}</strong></div>
        </div>
        <div class="haBottom"><span>${regional?'优先由本地处理，故障时转交健康机房，两地确认后生效。只读含未改账的拒绝请求，提交按账本版本计。':'每笔写入至少由两台确认。切换期间请先核对原订单，避免重复付款。'}</span><div>更新于　${time(d.now)}</div></div>
      </section>
      ${regional?regions(d):gateways(d.gateway)}
      ${regional?replication(d)+storagePanel(d):''}
      <div class="ctGrid">${d.nodes.map(x=>node(x,d)).join('')}</div>
      <section class="moPanel meshEvents"><div class="moTabs"><div>
        ${regional?`<button type="button" class="${tab==='race'?'moSelected':'link'}" data-mesh-tab="race">冲突处理记录</button>`:''}
        <button type="button" class="${showGate?'moSelected':'link'}" data-mesh-tab="gateway">${regional?'流量切换记录':'网关切换记录'}</button>
        <button type="button" class="${tab==='node'?'moSelected':'link'}" data-mesh-tab="node">${regional?'协调节点选举':'主机选举记录'}</button>
      </div><span>最近 ${history.length} 次</span></div>
      ${events(d,showGate,list)}
      ${pages>1?`<div class="moPages"><button data-mesh="-1" ${!page?'disabled':''}>上一页</button> ${page+1} / ${pages} <button data-mesh="1" ${page+1>=pages?'disabled':''}>下一页</button></div>`:''}
      </section></div>`
    const el=view.querySelector('.meshEvents .tableWrap')
    if(el)el.scrollLeft=scroll
  }
  async function refresh(){
    if(ended||busy)return
    busy=true
    try{draw(await post(regional?'/regions':vm?'/vm':'/mesh',{}))}
    catch{draw({offline:true,reason:'入口或主机暂时不可用，请等待自动切换。'})}
    finally{busy=false}
  }
  function click(e){
    const pick=e.target.closest('[data-mesh-tab]')?.dataset.meshTab
    if(pick&&last){tab=pick;page=0;draw(last);return}
    const step=e.target.closest('[data-mesh]')?.dataset.mesh
    if(step&&last){page+=Number(step);draw(last)}
  }
  bar.innerHTML=`<button type="button">${icon('RefreshCw',14)} 刷新</button>`
  bar.querySelector('button').onclick=refresh
  view.innerHTML='<div class="moEmpty">正在核对各节点状态…</div>'
  view.addEventListener('click',click)
  const timer=setInterval(()=>{if(!document.hidden)refresh()},3000)
  teardown=()=>{ended=true;clearInterval(timer);view.removeEventListener('click',click)}
  refresh()
}
