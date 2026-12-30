import {matched,motorRun,modes} from './motor.js'
import {itinerary} from './mapdesk.js'
import {mapActive,planRoute,pickupNodes,etaFor} from './routing.js'
import {warehouseName} from './network.js'
import {dispatchText} from './network.js'
import {fundPicker} from './cashdesk.js'
import {problem} from './quality.js'
import {total,lookup} from './domain.js'
import {rowKey,passed,plannedEnd,latestRoute} from './batches.js'
import {tripState,tripNo,tripTotal,docsFor,pack,shares,keys,methods,stopName,measure,optimize} from './delivery.js'

const sum=(xs,f)=>xs.reduce((s,x)=>s+f(x),0)
const unique=xs=>[...new Set(xs)]
const when=s=>s.replace('T',' ')
const btn=(key,label,cls='link')=>`<button type="button" class="${cls}" data-fleet="${key}">${label}</button>`
const orderButton=id=>`<button type="button" class="link" data-act="detail" data-id="${id}">订单 #${id}</button>`
const mark=s=>`<span class="badge ${s==='已签收'?'done':s==='有异常'?'refund':s==='待发车'?'paid':'packed'}">${s}</span>`
const distance=r=>r.km===null?'里程待补':(r.road?'路程 ':'估算 ')+r.km.toFixed(2)+' km'
let state={}
export const routeQuery=book=>state.book===book?{routePage:state.number||1,routeFocus:state.focus||'',routeDay:state.day||''}:{}
export function focusFleet(book,key){
  state={book,tab:'docs',day:'',checked:new Set([key]),focus:key}
}
export function mountFleet(ctx){
  const {db,book,esc:h,money,fen,table,commit,panel,drawer,confirmBox,warn,msg,csv}=ctx
  const view=document.querySelector('#view'),actions=document.querySelector('#fleetActions')
  if(state.book!==book)state={book,tab:'docs',day:'',checked:new Set()}
  const s=state,all=docsFor(db),trips=db.trips||[]
  const doc=key=>all.find(d=>d.key===key)||docsFor(db,true).find(d=>d.key===key),trip=id=>lookup(trips,+id)
  const blocked=new Set((db.requests||[]).filter(x=>x.source==='store'&&x.active).map(x=>x.orderId))
  for(const x of db.losses||[])if(!['closed','rejected'].includes(x.state))blocked.add(x.order)
  for(const o of db.orders)if(problem(db,o))blocked.add(o.id)
  const status=t=>tripState(db,t,blocked)
  const name=id=>h(stopName(db,id))
  const num=v=>money(v,true)
  const run=(action,args,notice)=>commit({op:'trip',action,...args},notice)
  const summary=t=>[h(t.depot),...(t.journey?.warehouses.slice(1).map(id=>h(warehouseName(db,-id)))||[]),...t.stops.map(name),...(t.back?[h(t.depot)]:[])].join(' → ')
  const route=d=>d.trip?btn('info:'+d.trip.id,tripNo(d.trip)):'—'
  const legCosts=t=>{
    const totals=new Map()
    for(const l of shares(t))totals.set(rowKey(l),(totals.get(rowKey(l))||0)+l.cost)
    return totals
  }
  const pending=all.filter(d=>d.available)
  if(s.focus){
    const d=doc(s.focus)
    if(d)s.day=d.day
    if(d?.trip)s.tab='trips'
    s.focus=''
  }
  function paint(){
    const list=all.filter(x=>!s.day||x.day===s.day)
    const history=db.routePage
    const routes=trips.filter(t=>(!history||history.ids.includes(t.id))&&(!s.day||t.start.slice(0,10)===s.day))
    for(const k of s.checked)if(!list.find(r=>r.available&&r.key===k))s.checked.delete(k)
    const docMode=s.tab==='docs'
    actions.innerHTML='<button data-act="go" data-page="schedule">智能排车</button><button data-act="go" data-page="motor">车辆与结算</button><button data-act="go" data-page="drivers">司机与轨迹</button>'+btn('map','地图与路线','')+btn('locations','手工里程','')+btn('export','导出明细','')+btn('new','合并排车','primary')
    const rows=!all.length?`<div class="blank"><b>还没有配送单</b><p>先发布团购，收款并截单成团后，系统将按门店生成配送单。</p><button type="button" data-act="go" data-page="groups">前往团购预售</button></div>`:docMode?table(['选择','配送单 / 团购','自提门店','提货时间','分货明细','到店 / 订单','状态','操作'],list.map(d=>{
      const held=d.live.filter(o=>blocked.has(o.id)).length
      const text=d.reserved?'交接中':!d.live.length?'已终止':held?'有异常':d.received===d.live.length?'已签收':d.waiting.length?d.received?'部分签收':'配送中':d.trip?'待发车':d.ready?'待排车':'待配货'
      return `<tr><td>${d.available?`<input type="checkbox" class="fdSelect" value="${d.key}" aria-label="选择 ${d.key}" ${s.checked.has(d.key)?'checked':''}>`:'—'}</td>
        <td>${btn('doc:'+d.key,d.key)}<small class="block">${h(d.g.title)}</small></td>
        <td>${name(d.store)}<small class="block">${route(d)}</small></td><td>${when(d.g.pickup)}</td>
        <td class="wrapCell">${h(d.goods)||'—'}${db.network?'<small class="block">发货 · '+h([...new Set(d.live.map(o=>dispatchText(db,o)))].join('、'))+'</small>':''}</td><td>${d.received} / ${d.live.length}</td><td>${mark(text)}</td>
        <td>${d.available?btn('single:'+d.key,'排车'):btn('doc:'+d.key,'明细')}</td></tr>`
    })):table(['车次 / 状态','车辆 / 配送人员','计划出发','配送路线','签收门店','费用','操作'],routes.map(t=>{
      const docs=t.docs.map(doc)
      const stops=t.stops.filter(id=>docs.some(d=>!passed(db,t,d.key)&&d.store===id&&d.received>0)&&docs.filter(d=>d.store===id).every(d=>d.live.length===d.received))
      return `<tr><td>${btn('info:'+t.id,tripNo(t))}<small class="block">${mark(status(t))}</small></td>
      <td>${h(t.vehicle)}<small class="block">${h([t.driver,t.crew].filter(Boolean).join('、'))}</small></td><td>${when(t.start)}</td>
      <td class="wrapCell">${summary(t)}<small class="block">${distance(t)} · ${t.docs.length} 张配送单</small></td><td>${t.sent?stops.length:0} / ${t.stops.length}</td>
      <td>${num(tripTotal(t))}<small class="block">${t.sent?'已入账':'预计'} · ${methods[t.method]}</small></td>
      <td>${t.cancelled?'—':t.sent?btn('cost:'+t.id,'更正费用'):btn('depart:'+t.id,'确认发车')+btn('edit:'+t.id,'修改')+btn('cancel:'+t.id,'取消','link danger')}</td></tr>`
    }))
    view.innerHTML=`<section class="fleetDesk"><div class="bar"><div class="tabs">${btn('docs','配送单 '+list.length,docMode?'chosen':'')}${btn('trips','配送车次 '+routes.length,docMode?'':'chosen')}</div>
      <label class="fdDate">提货日<input type="date" value="${s.day}" id="fdDay"></label>${btn('all','全部日期')}
      ${docMode?btn('select','全选同日待排','right')+'<b id="fdPicked"></b>':''}</div>
      ${docMode?`<div class="fdStrip">待排车 <b>${list.filter(d=>d.available).length} 单</b>　配送中 <b>${list.filter(d=>d.waiting.length).length} 单</b>　异常订单 <b>${sum(list,d=>d.live.filter(o=>blocked.has(o.id)).length)}</b></div>`:`<div class="fdStrip">待发车 <b>${routes.filter(t=>status(t)==='待发车').length} 趟</b>　${history?'本页已入账':'已入账'} <b>${num(sum(routes.filter(t=>t.sent),tripTotal))}</b></div>`}
      ${rows}
      ${history?`<div class="fdStrip">历史车次共 ${history.count} 趟 · 第 ${history.number} / ${history.pages} 页　${history.number>1?btn('history:'+(history.number-1),'上一页'):''} ${history.number<history.pages?btn('history:'+(history.number+1),'下一页'):''}　待排、在途和关联单据另行载入</div>`:''}
      <p class="footnote">${docMode?'团购按门店生成配送单，开启地图后普通已收款订单也能排车。选同一提货日的单据合并排车，未配齐可先排车。':'发车后计入运输冷藏支出。点击车次查看装车清单、签收、异常与分摊。'}</p></section>`
    const picked=()=>{const n=document.querySelector('#fdPicked');if(n)n.textContent='已选 '+s.checked.size+' 单'}
    picked()
    view.onchange=e=>{
      const el=e.target
      if(el.id==='fdDay'){s.day=el.value;s.checked.clear();s.number=1;if(db.routePage)return ctx.refreshWindow();paint()}
      if(el.classList.contains('fdSelect')){
        if(el.checked&&s.checked.size&&doc([...s.checked][0]).day!==doc(el.value).day){el.checked=false;return warn('同趟车请选择同一提货日')}
        if(el.checked)s.checked.add(el.value)
        else s.checked.delete(el.value)
        picked()
      }
    }
  }
  function locations(){
    const book=db.routeBook||{depot:'出发点',points:[],roads:[]}
    const points=[{id:0,name:'出发点'},...db.stores]
    const input=(value,key,max)=>`<input type="number" step="any" name="${key}" min="-${max}" max="${max}" placeholder="选填" aria-label="${key==='lat'?'纬度':'经度'}" value="${value??''}">`
    const select=(id,key)=>`<select name="${key}" aria-label="路段端点">${points.map(p=>`<option value="${p.id}" ${p.id===id?'selected':''}>${h(p.name)}</option>`).join('')}</select>`
    const pair=(p={a:0,b:points[1]?.id})=>`<div class="fdRoad">${select(p.a,'a')}${select(p.b,'b')}<input name="km" type="number" min="0" step="0.001" placeholder="公里" required value="${p.km??''}"><button type="button" data-remove>移除</button></div>`
    panel('站点与里程',`<label>出发点名称<input name="depot" value="${h(book.depot)}" maxlength="40" required></label>
      <h3>站点坐标</h3><p class="hint">可填写同一坐标系的经纬度估算直线距离，或直接在下方录入各路段公里数。更换出发点后请同步更新坐标及路段。</p>
      <div class="fdPoint"><b>站点</b><b>纬度</b><b>经度</b></div>
      ${points.map(p=>{const pt=lookup(book.points,p.id);return `<div class="fdPoint" data-point="${p.id}"><span>${h(p.name)}</span>${input(pt?.lat,'lat',90)}${input(pt?.lng,'lng',180)}</div>`}).join('')}
      <h3>道路里程 · 双向共用</h3><div id="fdRoads">${book.roads.map(pair).join('')}</div><button type="button" id="addRoad" class="link">＋ 添加路段</button>`,(v,f)=>{
        const points=[]
        for(const r of f.querySelectorAll('[data-point]')){
          const [lat,lng]=Array.from(r.querySelectorAll('input'),x=>x.value)
          if(!lat&&!lng)continue
          if(!lat||!lng)return warn('同一站点的经纬度请填写完整')
          points.push({id:+r.dataset.point,lat:+lat,lng:+lng})
        }
        const roads=Array.from(f.querySelectorAll('.fdRoad'),r=>({a:+r.querySelector('[name=a]').value,b:+r.querySelector('[name=b]').value,km:+r.querySelector('input').value}))
        run('routeBook',{p:{depot:v.depot,points,roads}},'站点与里程已保存')
      },'保存站点','',true)
    const box=drawer.querySelector('#fdRoads')
    drawer.querySelector('#addRoad').onclick=()=>box.insertAdjacentHTML('beforeend',pair())
    box.onclick=e=>{if(e.target.matches('[data-remove]'))e.target.parentNode.remove()}
  }
  function pricing(t){
    const {driver,vehicle}=matched(db,t)
    return [vehicle?'车辆已建档，油费按实际凭证登记。':'',driver?'司机'+modes[driver.mode]+' '+num(driver.rate)+'，人工费转入应付。':''].filter(Boolean).join(' ')
  }
  const lock=(t,k)=>t?.sent&&(k==='fuel'&&motorRun(db,t.id)?.vehicle||k==='labor'&&motorRun(db,t.id)?.driver)
  const costFields=t=>`<div class="fdCosts">${Object.entries(keys).map(([k,v])=>`<label>${v}（元）<input type="number" ${lock(t,k)?'readonly':''} required name="${k}" value="${(t?.costs[k]||0)/100}" min="0" max="1000000" step="0.01"></label>`).join('')}</div>`
  const amounts=f=>Object.fromEntries(Object.keys(keys).map(k=>[k,fen(f.elements[k].value)]))
  const hints=(key,max,placeholder,t)=>`<input name="${key}" list="fd${key}" maxlength="${max}" placeholder="${placeholder}" value="${h(t?.[key])}" ${key==='crew'?'':'required'}><datalist id="fd${key}">${unique([...(db.motor?.[key+'s']||[]).filter(x=>x.active).map(x=>x.name),...trips.map(x=>x[key]).filter(Boolean)]).map(v=>`<option value="${h(v)}"></option>`).join('')}</datalist>`
  function editor(selected,t){
    if(!selected.length)return warn('请先勾选待排车的配送单')
    const day=selected[0].day
    const choices=all.filter(d=>d.day===day&&d.live.length&&(d.available||t&&d.trip===t))
    const active=mapActive(db)
    let journey,adopted
    let stops=t?[...t.stops]:unique(selected.slice().sort((a,b)=>a.g.pickup.localeCompare(b.g.pickup)).map(d=>d.store))
    panel(t?'调整车次':'合并排车',`<div class="fdForm">
      <div class="fdFields"><label>车辆 / 车牌${hints('vehicle',32,'如 博越 L 或车牌',t)}</label><label>配送司机${hints('driver',32,'姓名',t)}</label>
      <label>随车人员${hints('crew',60,'多人用顿号分隔',t)}</label></div>
      <h3>配送单 · ${day}</h3><div class="fdChoices">${choices.map(d=>`<label><input type="checkbox" name="doc" value="${d.key}" ${selected.includes(d)?'checked':''}><span><b>${name(d.store)} · ${h(d.g.title)}</b><small>${d.key}　${d.live.length} 笔订单 · ${d.g.pickup.slice(11)} 提货 · ${d.ready?'已配齐':'待配货'}</small></span></label>`).join('')}</div>
      <div class="fdFields"><label>计划出发<input name="start" type="time" required value="${t?.start.slice(11)||'08:00'}"></label><label>预计结束<input name="end" type="time" required value="${t?.end.slice(11)||'11:00'}"></label><label class="fdCheck"><input type="checkbox" name="back" ${t?.back?'checked':''}>返回出发点</label></div>
      ${active?`<div class="mapControls"><label class="fdCheck"><input id="fdSmart" type="checkbox" checked ${db.routing.rules.mode==='strict'?'disabled':''}>智能规划</label><span>装货出发仓</span><select aria-label="装货出发仓" id="fdWarehouse"></select></div>`:''}
      <div class="fdHead"><h3>配送顺序</h3><button id="fdOptimize" type="button">优化路线</button></div>
      <div id="fdRoute"></div><p class="hint" id="fdMeasure"></p>
      <div id="fdJourney"></div><h3>发车入账费用</h3><p class="hint">未建档项目按实际填写。已建档车辆油费和司机人工费仅作预估，实际费用由车辆与结算管理。</p>${costFields(t)}
      <label>分摊方式<select name="method">${Object.entries(methods).map(([k,v])=>`<option value="${k}" ${t?.method===k?'selected':''}>${v}</option>`).join('')}</select></label>
      <div class="fdPreview" id="fdPreview"></div>
      <label>备注<input name="note" maxlength="120" value="${h(t?.note)}" placeholder="装卸、冷藏要求或其他事项"></label>
    </div>`,(v,f)=>{
      const docs=new FormData(f).getAll('doc')
      const p={docs,vehicle:v.vehicle,driver:v.driver,crew:v.crew,note:v.note,back:!!v.back,start:day+'T'+v.start,end:day+'T'+v.end,stops,method:v.method,costs:amounts(f)}
      if(active&&f.querySelector('#fdSmart').checked){
        if(!journey)return warn('请先补齐路段并完成规划')
        Object.assign(p,{smart:true,origin:journey.warehouses[0],end:journey.end,meters:journey.meters,forecast:journey.amount})
      }
      s.tab='trips';s.day=day
      run('plan',{p,id:t?.id},'已排车，核对装车单后确认发车')
    },'保存车次','',true)
    const f=drawer.querySelector('form'),q=k=>f.querySelector(k)
    const rows=()=>new FormData(f).getAll('doc').map(doc)
    const measureNow=()=>measure(db.routeBook,stops,f.elements.back.checked)
    const preview=()=>{
      const docs=rows()
      if(!docs.length){q('#fdPreview').textContent='请选择配送单';return}
      const sample={load:pack(docs,total),method:f.elements.method.value,costs:amounts(f)}
      if(Object.values(sample.costs).some(v=>!Number.isSafeInteger(v)||v<0)||tripTotal(sample)>1e8){q('#fdPreview').textContent='请核对本趟费用';return}
      const costs=legCosts(sample)
      q('#fdPreview').innerHTML=`<b>本趟预计 ${num(tripTotal(sample))}</b> · ${pricing({driver:f.elements.driver.value,vehicle:f.elements.vehicle.value})||'发车时入账'}${docs.map(d=>`<div><span>${name(d.store)} · ${h(d.g.title)}</span><b>${num(costs.get(d.key))}</b></div>`).join('')}`
    }
    const smart=()=>active&&q('#fdSmart').checked
    function setCosts(x){
      for(const key of Object.keys(keys))f.elements[key].value=(x[key]/100).toFixed(2)
      preview()
    }
    const draw=(note='',opt=false)=>{
      if(adopted){setCosts(adopted);adopted=null}
      journey=null
      q('#fdJourney').innerHTML=''
      f.elements.end.readOnly=!!smart()
      const docs=rows(),ids=unique(docs.map(d=>d.store))
      stops=unique([...stops.filter(v=>ids.includes(v)),...ids])
      if(active){
        const select=q('#fdWarehouse'),warehouses=pickupNodes(docs)
        const before=Number(select.value)||t?.journey?.warehouses[0]
        select.innerHTML=warehouses.map(id=>`<option value="${id}" ${id===before?'selected':''}>${h(warehouseName(db,-id))}</option>`).join('')
        select.disabled=!smart()
        if(smart())try{
          journey=planRoute(db,docs,{origin:+select.value,start:day+'T'+f.elements.start.value,back:f.elements.back.checked,stops},opt)
          stops=journey.stops.slice()
          f.elements.end.value=journey.end.slice(11)
          q('#fdJourney').innerHTML=itinerary(journey,db,h,money)+'<button type="button" id="fdEstimate">采用预估费用</button>'
          q('#fdEstimate').onclick=()=>{adopted??=amounts(f);setCosts(journey.costs);q('#fdEstimate').textContent='已填入，请核实'}
        }catch(e){q('#fdJourney').innerHTML='<p class="nwFoot neg">'+h(e.message)+'。可在地图与路线中补充资料。</p>'}
      }
      q('#fdRoute').innerHTML=`<b>${smart()?pickupNodes(docs).sort((a,b)=>(journey?.warehouses.indexOf(a)??0)-(journey?.warehouses.indexOf(b)??0)).map(id=>h(warehouseName(db,-id))).join(" → "):name(0)}</b>${stops.map((id,i)=>`<div class="fdStop"><b>${i+1}</b><span>${name(id)} · ${docs.filter(x=>x.store===id).map(x=>x.g.pickup.slice(11)).sort()[0]} 前送达<small>${h(lookup(db.stores,id).address)}</small></span><button type="button" data-i="${i}" data-n="-1" ${i?'':'disabled'}>上移</button><button type="button" data-i="${i}" data-n="1" ${i===stops.length-1?'disabled':''}>下移</button></div>`).join('')}${f.elements.back.checked?'返回 '+name(0):''}`
      const dist=measureNow()
      const late=docs.some(x=>x.g.pickup.slice(11)<=f.elements.start.value)
      q('#fdMeasure').textContent=smart()?(journey?'已按装货仓、门店送达目标和车辆参数计算。可手动调序后复核。':'智能路线尚不可用。'):note+distance(dist)+(dist.km===null?' · 可手动调整或先维护站点与里程':dist.road?' · 采用已录入的道路里程':' · 含直线估算')+'。请核对路况和提货时间。'+(late?'注意，计划出发已晚于或等于最早提货时间。':'')
      preview()
    }
    f.onchange=e=>{if(['method','driver','vehicle'].includes(e.target.name))preview();else if(['back','doc','start'].includes(e.target.name)||['fdSmart','fdWarehouse'].includes(e.target.id))draw('',smart())}
    f.oninput=e=>{if(Object.hasOwn(keys,e.target.name)){adopted=null;preview()}}
    q('#fdRoute').onclick=e=>{
      if(!e.target.dataset.n)return
      const i=+e.target.dataset.i,j=i+Number(e.target.dataset.n)
      ;[stops[i],stops[j]]=[stops[j],stops[i]]
      draw()
    }
    q('#fdOptimize').onclick=()=>{
      try{
        if(smart())return draw('',true)
        const before=measureNow()
        stops=optimize(db.routeBook,stops,f.elements.back.checked)
        draw('较原顺序节省 '+(before.km-measureNow().km).toFixed(2)+' km · ')
        drawer.querySelector('.err').textContent=''
      }catch(e){warn(e.message)}
    }
    draw('',!t&&active)
  }
  const tasks=d=>table(['订单','实际商品','状态','异常'],d.all.map(o=>{
    const state=problem(db,o)||(o.status==='refund'?'已退款':o.status==='done'?'已核销':d.batch?.at||o.arrived?'已签收':d.trip?.sent?'配送中':'待发车')
    const loss=db.losses?.find(x=>x.order===o.id&&!['closed','rejected'].includes(x.state))
    const request=db.requests?.find(r=>r.source==='store'&&r.orderId===o.id&&r.active)
    return `<tr><td>${orderButton(o.id)}</td><td class="wrapCell">${o.status==='refund'?'—':d.batch?h(d.goods):ctx.linesText(o)}</td><td>${state}${o.arrived?'<small class="block">'+new Date(o.arrived).toLocaleString('zh-CN')+'</small>':''}</td><td>${loss?`<button type="button" class="link danger" data-act="go" data-page="losses">货损 HD${loss.id} · 处理</button>`:request?`<button type="button" class="link danger" data-act="requestView" data-id="${request.id}">${h(request.kind)} · 处理</button>`:'—'}</td></tr>`
  }))
  function info(t){
    const docs=t.docs.map(doc)
    const rows=t.sent?shares(t):[]
    const parts=t.sent?legCosts(t):new Map()
    const updated=latestRoute(db,t.id)
    const card=`<div class="fdForm"><h3>${summary(t)}</h3>
      ${updated?`<p class="scNotice">调度后预计 · ${updated.arrivals.map(r=>name(r.id)+' '+r.at.slice(11)).join(' → ')}　余程 ${(updated.meters/1000).toFixed(2)} km</p>`:''}
      <p>${h(t.vehicle)}　${h(t.driver)} ${h(t.crew)}　${distance(t)}　${mark(status(t))}</p>
      ${t.journey&&!updated?itinerary(t.journey,db,h,money):''}<p>计划 ${when(t.start)} 至 ${plannedEnd(db,t).slice(11)}　${t.sent?'实际发车 '+when(t.sent):''}</p><p>${h(t.note)}</p>
      <div class="fdPreview"><b>${t.sent?'已入账':'预计'} ${num(tripTotal(t))} · ${methods[t.method]}</b><p>${Object.entries(keys).map(([k,v])=>v+' '+num(t.costs[k])).join('　')}</p>
      ${t.sent?`<button type="button" class="link" data-act="profitFor" data-dim="trip" data-id="${t.id}">查看本趟净利润与门店贡献 →</button>`:''}
      ${t.changes?.map(r=>`<p>${when(r.at)} 更正前 ${num(tripTotal(r))} · ${h(r.reason)}</p>`).join('')||''}</div>
      ${t.stops.map((id,i)=>`<h3>${i+1}　${name(id)}　${t.sent?num(sum(rows.filter(r=>r.store===id),r=>r.cost)):''}</h3><p>${h(lookup(db.stores,id).address)}</p>
        ${docs.filter(d=>d.store===id).map(d=>`<p><b>${d.key} · ${h(d.g.title)}　${t.sent?num(parts.get(d.key)||0):''}</b>　${passed(db,t,d.key)?'已交接给其他车次':'签收 '+d.received+'/'+d.live.length+' 单'}</p>${tasks(d)}`).join('')}`).join('')}
      ${t.sent?'<h3>发车时装车明细与分摊</h3>'+table(['订单','装车明细','销售额','配送分摊'],rows.map(r=>`<tr><td>${orderButton(r.id)}</td><td class="wrapCell">${h(r.goods)}</td><td>${num(r.sales)}</td><td>${num(r.cost)}</td></tr>`)):''}
    </div>`
    panel('车次 '+tripNo(t),card,null,'','<button type="button" id="fdDriver">司机与轨迹</button><button type="button" id="fdList">导出随车清单</button>',true)
    drawer.querySelector('#fdDriver').onclick=()=>{drawer.close();sessionStorage.setItem('driverTrip.'+book,t.id);ctx.go('drivers')}
    drawer.querySelector('#fdList').onclick=()=>csv([['车次','顺序','门店','地址','配送单','团购','最早提货','预计到店','订单号','装车商品','当前状态'],...t.stops.flatMap((id,i)=>docs.filter(d=>d.store===id).flatMap(d=>d.all.filter(o=>t.sent?rows.some(l=>l.id===o.id):o.status!=='refund').map(o=>[tripNo(t),i+1,stopName(db,id),lookup(db.stores,id).address,d.key,d.g.title,when(d.g.pickup),etaFor(t,id),ctx.no(o),t.sent?rows.find(l=>l.id===o.id).goods:d.batch?d.goods:ctx.linesPlain(o),passed(db,t,d.key)?'已交接':d.batch?.at?'已签收':o.status==='refund'?'已退款':blocked.has(o.id)?'异常':o.arrived?'已签收':'待签收'])))],tripNo(t)+'随车清单')
  }
  function click(e){
    const el=e.target.closest('[data-fleet]')
    if(!el)return
    const [act,key]=el.dataset.fleet.split(':'),t=trip(key)
    if(act==='map')return ctx.go('maps')
    if(act==='locations')return locations()
    if(act==='history'){s.number=+key;return ctx.refreshWindow()}
    if(act==='all'){s.day='';s.number=1;s.checked.clear();return db.routePage?ctx.refreshWindow():paint()}
    if(['docs','trips'].includes(act)){s.tab=act;return paint()}
    if(act==='select'){
      const day=s.day||doc([...s.checked][0])?.day||pending.map(d=>d.day).sort()[0]
      s.checked=new Set(pending.filter(d=>d.day===day).map(d=>d.key))
      return paint()
    }
    if(act==='new'){
      if(!s.checked.size){
        const day=s.day||pending.map(d=>d.day).sort()[0]
        if(!pending.some(d=>d.day===day))return warn('当前没有待排车的配送单，请核对已成团订单和日期')
        return editor(pending.filter(d=>d.day===day))
      }
      return editor([...s.checked].map(doc))
    }
    if(act==='single')return editor([doc(key)])
    if(act==='edit'&&db.schedule?.jobs.some(x=>x.id===t.id)){
      sessionStorage.setItem('scheduleFocus.'+book,t.id)
      return ctx.go('schedule')
    }
    if(act==='edit')return editor(t.docs.map(doc),t)
    if(act==='doc'){
      const d=doc(key)
      return panel(d.key+' · '+name(d.store),`<p>${h(d.g.title)} · ${when(d.g.pickup)} 起提货</p><p>${h(d.goods)}</p>${tasks(d)}`,null,'','',true)
    }
    if(act==='info')return info(t)
    if(act==='cancel')return confirmBox('取消当前车次？','配送单将回到待排车列表，订单和已配货库存保留。',()=>run('cancel',{id:t.id},'已取消车次'),'确认取消',true)
    if(act==='depart'){
      const docs=t.docs.map(doc)
      if(docs.some(d=>!d.live.length))return warn('部分配送单已全退，请修改或取消排车')
      if(docs.some(d=>d.live.some(o=>problem(db,o))))return warn('该车次含暂缓交付批次，请先核对质检溯源')
      if(docs.some(d=>!d.ready))return warn('请先完成采购验收和配货')
      return confirmBox('核对装车并发车',`${summary(t)}<br>${h(t.vehicle)} · ${h(t.driver)} · ${sum(docs,d=>d.live.length)} 笔订单<br>${docs.map(d=>name(d.store)+' · '+h(d.goods)).join('<br>')}<br>${t.journey?'路线预估 '+num(t.journey.amount)+' · 本次费用如下<br>':''}计划费用 ${num(tripTotal(t))}，${methods[t.method]}。${pricing(t)}请在实际出发时确认。发车后可更正费用。`,()=>run('depart',{id:t.id},'已发车，等待门店签收'),'确认发车',false,tripTotal(t)?fundPicker(db,h,'trip'):'')
    }
    if(act==='cost')return panel('更正配送费用',`<p>${tripNo(t)} · 当前 ${num(tripTotal(t))} · ${methods[t.method]}</p>${costFields(t)}<label>更正说明<input name="reason" required maxlength="100"></label><p class="hint">${pricing(t)}其他费用请包含已分摊的车辆凭证，原分摊将被更新。发车之后的售后不改变分摊依据。</p>`,(v,f)=>run('cost',{id:t.id,costs:amounts(f),reason:v.reason},'费用及各店分摊已更新'),'更新费用')
    if(act==='export'){
      const list=all.filter(d=>!s.day||d.day===s.day)
      if(s.tab==='docs')return csv([['配送单','门店','团购','提货时间','实际商品','签收数','有效订单数','车次','分摊金额（元）'],...list.map(d=>[d.key,stopName(db,d.store),d.g.title,when(d.g.pickup),d.goods,d.received,d.live.length,d.trip?tripNo(d.trip):'',d.trip?.sent?legCosts(d.trip).get(d.key)/100:''])],'配送单')
      return csv([['车次','计划出发','实际发车','状态','车辆','司机','随车人员','路线','里程','油费','过路费','人工费','其他','总费用','分摊'],...trips.filter(t=>!s.day||t.start.slice(0,10)===s.day).map(t=>[tripNo(t),when(t.start),t.sent?when(t.sent):'',status(t),t.vehicle,t.driver,t.crew,[t.depot,...t.stops.map(id=>stopName(db,id)),...(t.back?[t.depot]:[])].join(' → '),distance(t),...Object.keys(keys).map(k=>t.costs[k]/100),tripTotal(t)/100,methods[t.method]])],'车次')
    }
  }
  view.onclick=actions.onclick=click
  paint()
}
