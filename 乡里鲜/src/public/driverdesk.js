import {post,stamp} from './session.js'
import {mapLink} from './routing.js'

const btn=(key,label,cls='')=>`<button type="button" data-driver="${key}" class="${cls}">${label}</button>`
const km=m=>(m/1000).toFixed(2)+' km'
const state=(t,now)=>t.finished?'已结束':!t.sent?'待发车':!t.fix?'等待定位':t.binding!=='已绑定'?'定位已停':now-t.fix.at>=120000?'信号中断':'定位正常'
function plot(t,h){
  const sites=[...t.depots,...t.stops].filter(s=>s.location)
  const all=[...sites.map(s=>s.location),...t.path]
  if(!all.length)return '<div class="drvEmpty">尚无定位点，配置站点坐标后可预览路线</div>'
  let left=180,right=-180,top=-90,bottom=90
  for(const {lat,lng} of all){
    left=Math.min(left,lng);right=Math.max(right,lng);top=Math.max(top,lat);bottom=Math.min(bottom,lat)
  }
  const cos=Math.max(.01,Math.cos((top+bottom)*Math.PI/360)),scale=Math.min(596/Math.max(.001,(right-left)*cos),198/Math.max(.001,top-bottom))
  const xy=p=>[+(340+(p.lng-(left+right)/2)*cos*scale).toFixed(2),+(135-(p.lat-(top+bottom)/2)*scale).toFixed(2)]
  const path=t.path.map(p=>(p.cut?'M':'L')+xy(p)).join(' ')
  const stop=s=>{
    const [x,y]=xy(s.location)
    return `<g transform="translate(${x} ${y})"><title>${h(s.name)}</title>
      <circle r="13" stroke="#fff" stroke-width="2" fill="${s.index?s.received?'#047856':'#273e45':'#9c6720'}"/>
      <text text-anchor="middle" y="4" fill="white" font-size="12">${s.index||'仓'}</text></g>`
  }
  return `<svg viewBox="0 0 680 270" role="img" aria-label="仓库、门店与行驶轨迹">
    <polyline fill="none" stroke-width="2" stroke="#889d96" stroke-dasharray="6 5" points="${sites.map(s=>xy(s.location)).join(' ')}"/>
    <path d="${path}" stroke="#07836b" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    ${sites.map(stop).join('')}
    ${t.fix?`<g transform="translate(${xy(t.fix).join(' ')})"><circle r="18" fill="#2563eb" opacity=".18"/><circle r="8" fill="#2563eb" stroke="white" stroke-width="3"/><title>最近上报 · ${stamp(t.fix.at)}</title></g>`:''}
  </svg>`
}
export function mountDrivers({db,book,rev,esc:h,money,commit,panel,drawer,warn,msg,go,checkUpdates}){
  const view=document.querySelector('#view'),key='driverTrip.'+book
  let id=Number(sessionStorage.getItem(key))||db.trips?.find(t=>!t.cancelled)?.id,task,at,loading=0
  let history=1
  const call=(op,x={})=>post('/driver/'+book,{op,rev,id,routePage:history,...x})
  const fee=v=>money(v,true)
  view.innerHTML=`<div class="drvDesk">
    <div class="drvBar"><div class="drvHeading">车次监控 <small id="drvTime">正在同步</small></div>
      <div class="row"><span id="drvPager"></span><select aria-label="选择车次" id="drvChoice"></select>${btn('reload','刷新')}</div></div>
    <div id="drvContent"></div></div>`
  const root=view.querySelector('.drvDesk'),el=root.querySelector('#drvContent'),choice=root.querySelector('select')
  const current=()=>root.isConnected
  const guarded=fn=>async(...args)=>{try{if(current())await fn(...args)}catch(e){if(current())warn(e.message)}}
  function render(d){
    const pg=d.page
    document.querySelector('#drvPager').innerHTML=pg?`${pg.number>1?btn('page:'+(pg.number-1),'上一页'):''} ${pg.number}/${pg.pages} 页 ${pg.number<pg.pages?btn('page:'+(pg.number+1),'下一页'):''}`:''
    task=d.tasks.find(t=>t.id===id)||d.tasks[0]
    at=d.at
    const t=task
    root.querySelector('#drvTime').textContent='每 5 秒刷新 · '+stamp(at).slice(11)
    choice.hidden=!t
    if(!t){
      el.innerHTML=`<div class="drvEmpty"><h3>还没有配送车次</h3><p>先在配送管理勾选配送单并合并排车，再分发司机口令。</p>${btn('fleet','前往排车','primary')}</div>`
      return
    }
    id=t.id;sessionStorage.setItem(key,id)
    const html=d.tasks.map(r=>`<option value="${r.id}">${h(r.no+' · '+r.vehicle+' · '+r.driver+' · '+r.state+(r.open?' · 异常 '+r.open:''))}</option>`).join('')
    if(html!==choice.innerHTML&&document.activeElement!==choice)choice.innerHTML=html
    choice.value=id
    const n=t.stops.filter(s=>s.received&&!s.handed).length,old=t.costs||db.trips.find(q=>q.id===t.id)?.costs
    const unresolved=d.tasks.filter(x=>x.open&&x.id!==id)
    const status=state(t,at)
    const fix=t.fix
    const ms=fix?Math.max(0,Math.floor((at-fix.at)/1000)):0
    const ongoing=d.tasks.filter(q=>q.canTrack&&q.id!==id)
    el.innerHTML=`
      ${unresolved.length?`<div class="drvAlert">其他车次待处理 ${unresolved.map(r=>btn('switch:'+r.id,h(r.vehicle)+' · '+r.open+' 条','link')).join(' ')}</div>`:''}
      ${ongoing.length?`<div class="drvMore">其他在途车辆 ${ongoing.map(r=>btn('switch:'+r.id,h(r.vehicle)+' · '+state(r,at),'link')).join(' ')}</div>`:''}
      <div class="drvBody">
      <div>
        <article>
          <div class="drvBar"><div><h2>${h(t.vehicle)} <small>${h(t.driver)} · ${t.no}</small></h2>
            <small>${t.sent?'发车':'计划'} ${(t.sent||t.start).replace('T',' ')}　${t.binding}</small></div>
            <div class="row">${t.binding==='已绑定'||t.binding==='待领取'?btn('revoke','撤回授权','link'):''}
            ${t.finished?'':btn('issue',t.binding==='已绑定'||t.binding==='待领取'?'重发口令':'生成司机口令','primary')}</div>
          </div>
          <div class="drvMap"><div class="drvLegend"><b class="${status==='定位正常'?'ok':''}">● ${status}</b> <span>虚线为站序　绿线为轨迹　蓝点为末次定位</span></div>${plot(t,h)}</div>
          <div class="drvFoot">${fix?`<span>${stamp(fix.at)} · ${ms<60?ms+' 秒前':Math.floor(ms/60)+' 分钟前'} · 精度约 ${fix.accuracy} m</span>
            <a target="_blank" rel="noopener noreferrer" href="${h(mapLink(fix,t.vehicle))}">${fix.lng}, ${fix.lat}　高德查看 ↗</a>`:'仅在司机授权后采集，未收到定位时显示站序示意。'}</div>
        </article>
        <article>
          <div class="drvBar"><h2>里程与油费</h2>${fix?btn('points','查看 '+t.path.length+' 个定位点','link'):''}</div>
          <div class="drvMetrics">${[['轨迹里程',km(t.distance)],['计划里程',t.km===null?'—':km(t.km*1000)],['已记油费',t.sent?fee(old?.fuel||0):'—'],['里程估算油费',fix?fee(t.fuel):'—']].map(([a,b])=>`<div><small>${a}</small><b>${b}</b></div>`).join('')}</div>
          ${t.gaps?`<p class="drvAlert">有 ${t.gaps} 段定位中断，未计入里程。请用车辆里程表核实。</p>`:''}
          <div class="drvFoot"><span>${t.rate.fuel100} L / 百公里 · ¥${t.rate.price} / L · ${db.motor?.runs.some(r=>r.id===t.id&&r.vehicle)?'估算仅供对照':t.finished?'确认后替换油费':'结束配送后可核对入账'}</span>
            ${db.motor?.runs.some(r=>r.id===t.id&&r.vehicle)?btn('motor','按车辆凭证记油费','link'):t.finished&&t.distance&&old?.fuel!==t.fuel?btn('cost','核对油费','link'):''}</div>
        </article>
      </div>
      <div>
        <article>
          <div class="drvBar"><h2>配送进度</h2><b>${n} / ${t.stops.filter(s=>!s.handed).length} 站签收${t.stops.some(s=>s.handed)?' · '+t.stops.filter(s=>s.handed).length+' 站已转交':''}</b></div>
          <progress value="${n}" max="${t.stops.length}"></progress>
          <div class="drvRow"><i>仓</i><div><strong>${t.depots.map(s=>h(s.name)).join(' → ')}</strong><small>${t.sent?'已发车':'待核对装车'}</small></div></div>
          ${t.stops.map(s=>{
            const proof=t.events.find(e=>e.kind==='proof'&&e.store===s.id)
            const hit=t.events.find(e=>e.kind==='check'&&e.store===s.id)
            return `<div class="drvRow"><i class="${s.received?'signed':''}">${s.index}</i>
              <div><strong>${h(s.name)}</strong><small>${s.handed?'已转交其他司机':s.received?'门店已签收':h(s.eta||'等待发车')}</small>
              ${hit?`<small>${stamp(hit.at).slice(11)} 打卡 · ${h(hit.note)}</small>`:''}
              ${proof?btn('photo:'+proof.id,'查看交货凭证','link'):''}</div></div>`
          }).join('')}
          ${t.back?'<small>计划含返仓</small>':''}
        </article>
        <article>
          <div class="drvBar"><h2>司机异常</h2><b>${t.open} 条待处理</b></div>
          ${t.events.filter(e=>e.kind==='issue').reverse().map(e=>`<div class="drvIssue"><small>${h(t.stops.find(s=>s.id===e.store)?.name)} · ${stamp(e.at)}</small><p>${h(e.note)}</p>
          ${e.resolution?`<small>已处理 · ${h(e.resolution)}</small>`:btn('resolve:'+e.id,'记录处理结果','link')}</div>`).join('')||'<small>本车次暂无上报</small>'}
        </article>
      </div>
      </div>`
  }
  async function refresh(){
    const seq=++loading,d=await call('list')
    if(!current()||seq!==loading)return
    if(d.rev!==rev){await checkUpdates();return}
    render(d)
  }
  const switchTo=n=>{id=n;task=null;el.innerHTML='正在切换车次…';return refresh()}
  choice.onchange=guarded(()=>{choice.blur();return switchTo(+choice.value)})
  root.onclick=guarded(async e=>{
    const key=e.target.closest('[data-driver]')?.dataset.driver
    if(!key)return
    const [cmd,index]=key.split(':'),t=task
    if(cmd==='page'){history=+index;id=0;return refresh()}
    if(cmd==='reload')return refresh()
    if(cmd==='motor')return go('motor')
    if(cmd==='fleet')return go('fleet')
    if(cmd==='switch')return switchTo(+index)
    if(!t)return
    const title=h(t.driver)+' · '+t.no
    if(cmd==='points')return panel('行驶轨迹 · '+t.no,`<div class="drvTrail">${t.path.slice().reverse().map(p=>`<p>${stamp(p.at)}　${p.lng}, ${p.lat}　±${p.accuracy} m　${km(p.distance)} ${p.cut?' · 分段':''}</p>`).join('')}</div>`,null,'','',true)
    if(cmd==='photo'){
      const r=await call('photo',{event:+index})
      if(current())panel('交货凭证 · '+title,`<img style="width:100%" alt="交货凭证" src="${r.image}">`)
      return
    }
    if(cmd==='cost'){
      const old=t.costs||db.trips.find(q=>q.id===id).costs
      return panel('核对油费 · '+title,`<p>轨迹 ${km(t.distance)}，定位中断 ${t.gaps} 段。请对照里程表与加油记录。</p><p>将油费从 ${fee(old.fuel)} 调整为 ${fee(t.fuel)}，其余费用保持原值。同步更正资金流水和订单利润分摊。如需按票据录入，请使用配送管理的费用更正。</p>`,()=>commit({op:'trip',action:'cost',id:t.id,costs:{...old,fuel:t.fuel},reason:'GPS 轨迹 '+km(t.distance)+' · 店主核对油费'},'油费与利润分摊已更新'),'确认更正')
    }
    const issue=cmd==='issue',resolve=cmd==='resolve'
    const body=resolve?'<label class="field">处理结果<textarea name="note" required maxlength="180"></textarea></label><p>如涉及短缺、报损或退款，请在订单与售后中核实处理。</p>':`<p>${issue?'一次性口令有效期为 24 小时。请私下交给本车司机。':'将停止接收此司机的位置和操作。'}原口令及绑定会立即失效。</p>`
    panel(title,body,guarded(async data=>{
      const r=await call(cmd,{id:t.id,...(resolve?{event:+index,note:data.note}:{})})
      if(!current())return
      if(issue)panel('司机口令 · '+title,`<p>请在小程序「门店 → 司机工作台」领取。</p><h2 style="letter-spacing:2px;user-select:all">${r.code}</h2><p>有效至 ${stamp(r.expires)}，关闭后不再显示。</p>`)
      else{drawer.close();msg('已更新')}
      await refresh()
    }),issue?'生成一次性口令':resolve?'完成处理':'撤回授权')
  })
  async function poll(){
    if(!current())return
    try{if(!document.hidden&&!drawer.open)await refresh()}
    catch{root.querySelector('#drvTime').textContent='同步失败，定位可能已过期'}
    if(current())setTimeout(poll,5000)
  }
  poll()
}

