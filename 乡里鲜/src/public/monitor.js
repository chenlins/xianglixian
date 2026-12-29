import {post,me,stamp} from './session.js'
import {icon} from './icons.js'

const roles={admin:'管理后台',customer:'顾客端',store:'自提门店',wechat:'微信接口'}
const channels={wecom:'企业微信',email:'邮件'}
const states={open:'待处理',ack:'跟进中',resolved:'已恢复'}
const delivery={mock:'模拟送达',sent:'已受理',failed:'发送失败',retry:'等待重试',queued:'待发送',sending:'发送中',unknown:'需核实',cancelled:'已取消'}
const button=(act,label,css='link',id='')=>`<button type="button" class="${css}" data-mon="${act}" data-id="${id}">${label}</button>`
const size=n=>n>=1073741824?(n/1073741824).toFixed(1)+' GB':(n/1048576).toFixed(1)+' MB'
const pill=(s,css='')=>`<span class="moTag ${css}">${s}</span>`
const tag=x=>pill(states[x.status],{open:'bad',ack:'warn',resolved:'ok'}[x.status])
const time=t=>stamp(t).slice(5)
const since=sec=>sec>=86400?Math.floor(sec/86400)+' 天 '+Math.floor(sec%86400/3600)+' 小时':sec>=3600?Math.floor(sec/3600)+' 小时 '+Math.floor(sec%3600/60)+' 分钟':sec>=60?Math.floor(sec/60)+' 分钟':Math.max(0,Math.floor(sec))+' 秒'
let teardown=()=>{},badgeTimer
export const closeMonitor=()=>teardown()
export function monitorBadge(){
  clearInterval(badgeTimer)
  const el=document.querySelector('#monitorAlert')
  if(!me?.owner||!el)return
  const refresh=async()=>{
    try{
      const {count}=await post('/monitor',{action:'badge'})
      el.hidden=!count
      el.textContent='系统告警 '+count
    }catch{el.hidden=false;el.textContent='监控连接异常'}
  }
  refresh()
  badgeTimer=setInterval(refresh,15000)
}
function spark(samples,key,c){
  const n=samples.length
  const pts=samples.map((m,i)=>[n===1?0:Math.round(i*200/(n-1)),40-0.38*(m[key]??0)])
  if(!n)return ''
  if(n===1)pts.push([200,pts[0][1]])
  return `<svg class="moSpark" viewBox="0 0 200 42" preserveAspectRatio="none" aria-hidden="true" style="color:${c}">
    <path d="M0 42 L${pts.join(' L')} L200 42 Z" fill="currentColor" opacity=".10"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`
}
export function mountMonitor({esc:h,table,panel,drawer,msg,warn}){
  closeMonitor()
  const view=document.querySelector('#view'),bar=document.querySelector('#monitorBar')
  let tab='issues',page=0,filter='all',data,ended=false,working=false,seq=0
  const sub=s=>`<small class="moSub">${h(s)}</small>`
  const item=x=>`<b>${h(x.title)}</b>${sub(x.detail)}`
  const field=(name,label,val,min,max)=>`<label class="field">${label}<input type="number" name="${name}" min="${min}" max="${max}" value="${val}" required></label>`
  const toggle=(name,label,checked)=>`<label class="field">${label}<select name="${name}"><option value="on" ${checked?'selected':''}>开启</option><option value="off" ${checked?'':'selected'}>关闭</option></select></label>`
  function stats(){
    const {current:m,history,settings:s,requests:r}=data
    if(!m)return '<section class="moPanel">正在探测服务和数据盘…</section>'
    const card=(key,title,v,note,color)=>`<div class="moCard"><div>${title}<small>阈值 ${s[key]}%</small></div>
      <strong class="${v>=s[key]?'moHot':''}">${v==null?'—':v+'%'}</strong>${sub(note)}
      ${spark(history,key,color)}</div>`
    const db=m.db
    const total=m.services.filter(x=>x.ok).length
    return `<div class="moGrid">
      ${card('cpu','CPU 使用率',m.cpu,'系统运行 '+since(m.uptime),'#148468')}
      ${card('memory','内存使用率',m.memory.used,'可用 '+size(m.memory.free)+' / '+size(m.memory.total),'#5277bc')}
      ${card('disk','数据盘使用率',m.disk?.used,m.disk?'可用 '+size(m.disk.free)+' / '+size(m.disk.total):'读取失败','#cc8936')}
      <div class="moCard moDb"><div>SQLite 数据库 ${pill(db.ok?'可读':'异常',db.ok?'ok':'bad')}</div>
        <strong>${size(db.size)}</strong>${sub('含 WAL · 账本查询 '+db.ms+' ms')}<div class="moFoot">进程运行 ${since((data.now-data.service.since)/1000)}</div></div>
    </div>
    <section class="moPanel">
      <div class="moTitle"><b>服务健康　${total} / 4</b><span>自动重启${s.auto?'已开启':'已关闭'}</span></div>
      <div class="moServices">${m.services.map(x=>`<div><i class="${x.ok?'':'fail'}"></i>${roles[x.role]}<span>${x.ok?x.ms+' ms':'不可用'}</span></div>`).join('')}</div>
      <div class="moCounters"><span>监控启动以来</span><span>请求 <b>${r.all}</b></span><span>接口异常 <b>${r.failed}</b></span><span>慢请求 <b>${r.slow}</b></span><span>支付与退款回调失败 <b>${r.callbacks}</b></span></div>
    </section>`
  }
  function draw(){
    const {incidents,events,outbox,current:m,channels:ch}=data
    const count=incidents.filter(x=>x.status!=='resolved').length
    const tabs={issues:'异常日志'+(count?' · '+count:''),actions:'处理记录',outbox:ch.mode==='mock'?'模拟收件箱':'通知记录'}
    const stale=!m||data.now-m.at>20000
    const rows=tab==='issues'?incidents.filter(x=>filter==='all'||filter===x.status):tab==='actions'?events:outbox
    const pages=Math.max(1,Math.ceil(rows.length/8))
    page=Math.min(pages-1,Math.max(0,page))
    const slice=rows.slice(page*8,page*8+8)
    bar.innerHTML=button('test','测试提醒','')+button('settings','监控设置','primary')
    view.innerHTML=`<div class="moDesk">
      <div class="moLive"><div>${pill(stale?'等待采样':count?count+' 项待跟进':'运行正常',stale||count?'warn':'ok')}<span>${m?'更新于 '+stamp(m.at).slice(11):'启动中'} · 每 5 秒采样 · 最近 10 分钟</span></div>
        <div>${ch.mode==='mock'?'本地模拟 · 不外发':'已开启外部投递'}　${button('refresh',icon('RefreshCw',14)+' 刷新')}</div></div>
        ${data.storageFailed?'<div class="moWarning">监控记录无法写入，请立即检查磁盘空间与权限。</div>':''}
        ${stats()}
      <section class="moPanel">
        <div class="moTabs"><div>${Object.entries(tabs).map(([k,t])=>button(k,t,tab===k?'moSelected':'link')).join('')}</div>
        ${tab==='issues'?`<select aria-label="异常状态" id="moFilter">${Object.entries({all:'全部状态',...states}).map(([k,n])=>`<option value="${k}" ${filter===k?'selected':''}>${n}</option>`).join('')}</select>`:''}</div>
        ${!rows.length?`<div class="moEmpty">${tab==='issues'?'当前没有符合条件的异常':tab==='outbox'?'还没有提醒，点击“测试提醒”验证通道。':'暂无处理记录'}</div>`:tab==='issues'?
        table(['最近发生','异常内容','累计次数','状态','操作'],slice.map(x=>`<tr><td>${time(x.last)}</td><td class="moText">${item(x)}</td><td>${x.count}</td><td>${tag(x)}</td><td>${button('detail',x.status==='resolved'?'查看详情':'查看与处理','link',x.id)}</td></tr>`)):
        tab==='actions'?table(['时间','动作','处理说明','操作人'],slice.map(e=>`<tr><td>${time(e.at)}</td><td>${h(e.action)}</td><td class="moText">${h(e.detail)}</td><td>${h(e.who)}</td></tr>`)):
        table(['生成时间','通道','提醒内容','投递状态','尝试'],slice.map(j=>`<tr><td>${time(j.at)}</td><td>${channels[j.channel]}</td><td class="moText">${h(j.text.split('\n')[0])}${sub(j.text.split('\n')[2])}</td><td class="moText">${pill(delivery[j.status],['mock','sent'].includes(j.status)?'ok':['queued','retry','sending'].includes(j.status)?'warn':'bad')}${j.error?sub(j.error):''}${j.status==='retry'?sub('下次 '+time(j.next)):''}</td><td>${j.attempts} 次 ${j.status==='failed'?button('retry','重试','link',j.id):''}</td></tr>`))}
        ${pages>1?`<div class="moPages">${page?button('prev','上一页'):''} 第 ${page+1} / ${pages} 页 ${page<pages-1?button('next','下一页'):''}</div>`:''}
      </section>
    </div>`
    const select=view.querySelector('#moFilter')
    if(select)select.onchange=()=>{filter=select.value;page=0;draw()}
  }
  async function run(action='list',args={},notice=''){
    if(ended||working)return
    const n=++seq
    working=action!=='list'
    try{
      const result=await post('/monitor',{action,...args})
      if(n!==seq||ended)return
      data=result
      if(notice){
        if(drawer.open)drawer.close()
        msg(notice);monitorBadge()
      }
      draw()
      if(['test','retry'].includes(action))setTimeout(()=>run(),400)
    }catch(e){
      if(ended||n!==seq)return
      if(working)warn(e.message)
      else view.innerHTML=`<div class="moWarning">监控暂时不可用 · ${h(e.message)}　${button('refresh','重新连接')}</div>`
    }finally{if(n===seq)working=false}
  }
  function click(e){
    const el=e.target.closest('[data-mon]')
    if(!el||working)return
    const {mon:key,id}=el.dataset
    if(key==='refresh')return run()
    if(['issues','outbox','actions'].includes(key)){tab=key;page=0;return draw()}
    if(['prev','next'].includes(key)){page+=key==='prev'?-1:1;return draw()}
    const {settings:s,channels:ch}=data
    if(key==='settings'){
      const status=k=>ch.mode==='mock'?'模拟':ch.ready[k]?'已配置':'未配置'
      panel('监控设置',`<h3>资源与接口</h3><div class="grid2">
        ${field('cpu','CPU 使用率 %',s.cpu,10,100)}${field('memory','内存使用率 %',s.memory,10,100)}
        ${field('disk','数据盘使用率 %',s.disk,10,100)}${field('slow','慢请求阈值 · 毫秒',s.slow,100,60000)}
        </div><div class="moNote">连续 3 次资源超限才提醒。服务连续 2 次探测失败会告警，连续 3 次失败时按设置重启。业务进程退出会立即告警。自动重启会短暂中断四项服务，需重新登录。</div>
        ${toggle('auto','服务异常自动重启',s.auto)}
        <h3>通知方式</h3><div class="grid2">
        ${toggle('wecom','企业微信群 · '+status('wecom'),s.wecom)}${toggle('email','邮件 · '+status('email'),s.email)}</div>
        <p class="moNote">${ch.mode==='mock'?'当前使用本地模拟收件箱，不向外部发送消息。':'已启用外部投递，请确认接收人。'}通道凭据只在服务器配置。失败后分别等待 1 分钟和 5 分钟重试。</p>`,v=>{
          const settings={rev:s.rev}
          for(const k of ['cpu','memory','disk','slow'])settings[k]=Number(v[k])
          for(const k of ['email','wecom','auto'])settings[k]=v[k]==='on'
          run('settings',{settings},'监控设置已保存')
        })
    }
    if(key==='test'){
      const send=()=>{tab='outbox';page=0;run('test',{confirm:true},'测试提醒已加入队列')}
      if(ch.mode==='mock')return send()
      return panel('确认发送测试提醒','<p>将向服务端配置的接收人发送真实测试消息。请确认通知方式与接收人。</p>',send,'确认发送')
    }
    if(key==='retry')return run('retry',{id},'已加入重试队列')
    if(key==='detail'){
      const x=data.incidents.find(x=>x.id===id)
      if(!x)return
      const info=`<div class="moNote">${tag(x)}　<b>${h(x.title)}</b><p>${h(x.detail)}</p>首次发生　${stamp(x.at)}<br>最近发生　${stamp(x.last)}　共 ${x.count} 次</div>`
      const logs=data.events.filter(y=>y.id===x.id).slice(0,15).map(y=>`<p class="moTrack">${h(y.action)} · ${h(y.who)}　${time(y.at)}${sub(y.detail)}</p>`).join('')
      const done=x.status==='resolved'
      const edit=`<label class="field">处理方式<select name="action"><option value="ack">记录跟进</option><option value="resolve">确认已处理</option></select></label>
        <label class="field">处理说明<textarea name="note" rows="3" placeholder="记录排查过程或处理结果" maxlength="180" required></textarea></label>`
      panel('异常详情',info+(done?'':edit)+'<h3>处理记录</h3>'+logs,done?null:v=>run(v.action,{id,note:v.note},'处理记录已保存'),'提交记录')
    }
  }
  const poll=setInterval(()=>{if(!document.hidden&&!drawer.open&&!working&&!view.querySelector('select:focus'))run()},5000)
  view.addEventListener('click',click);bar.addEventListener('click',click)
  teardown=()=>{ended=true;clearInterval(poll);view.removeEventListener('click',click);bar.removeEventListener('click',click)}
  run()
}
