import {carried,remaining} from './relay.js'
import {occupied,plannedEnd} from './batches.js'
import {post,stamp} from './session.js'
import {emptySchedule,previewSchedule,needs,gramsPerUnit} from './scheduler.js'
import {mapActive} from './routing.js'
import {tripNo,tripState} from './delivery.js'
import {minute} from './campaigns.js'
import {areaName,warehouseName} from './network.js'
import {modes,vehicleKinds} from './motor.js'

const by=(xs,id)=>xs?.find(x=>x.id===id)
const sum=(xs,f)=>xs.reduce((n,x)=>n+f(x),0)
const btn=(id,s,c='link')=>`<button type="button" class="${c}" data-sc="${id}">${s}</button>`
const go=(page,s)=>`<button type="button" data-act="go" data-page="${page}">${s}</button>`
const tr=xs=>'<tr>'+xs.map(x=>'<td>'+x+'</td>').join('')+'</tr>'
const small=s=>'<small class="scSub">'+s+'</small>'
const distance=m=>(m/1000).toFixed(2)+' km'
const days=['一','二','三','四','五','六','日']
const tabs={plan:'每日调度',dynamic:'途中调度',vehicles:'车辆运力',drivers:'司机班次',products:'商品装载'}
const pct=(a,b)=>Math.ceil(100*a/b)
const meter=(label,n,max,s)=>`<div class="scMeter"><span>${label}　${n/1000} / ${max/1000} ${s}</span><b>${pct(n,max)}%</b><progress max="${max}" value="${n}"></progress></div>`
let state={}
export function mountSchedule({db,book,rev,esc:h,money,fen,commit,panel,drawer,table,warn,msg}){
  const view=document.querySelector('#view'),head=document.querySelector('#scheduleActions')
  const cfg=db.schedule||emptySchedule(),cs=db.motor?.vehicles||[],ds=db.motor?.drivers||[]
  const now=minute(),today=now.slice(0,10),focus='scheduleFocus.'+book
  const C=id=>by(cs,id),D=id=>by(ds,id),T=id=>by(db.trips,id),S=id=>by(db.stores,id)
  const V=id=>by(cfg.vehicles,id),W=id=>by(cfg.drivers,id)
  const drivers=ds.filter(x=>x.active&&W(x.id)),cars=cs.filter(x=>x.active&&V(x.id))
  const amount=v=>money(v,true)
  if(state.book!==book)state={book,day:today,tab:'plan',start:now.slice(11),priority:'balance',buffer:15,back:true}
  const u=state
  const focusTrip=T(Number(sessionStorage.getItem(focus)))
  sessionStorage.removeItem(focus)
  if(focusTrip){u.day=focusTrip.start.slice(0,10);u.tab='plan'}
  let checked=new Set(),draft=null,target,roster={bindings:[],tasks:[]},lastRead=0
  const opts=(xs,v,blank='')=>(blank?'<option value="0">'+blank+'</option>':'')+xs.map(x=>`<option value="${x.id}" ${x.id===v?'selected':''}>${h(x.name)}</option>`).join('')
  const input=(k,s,v,attrs)=>`<label class="field">${s}<input name="${k}" value="${h(v)}" required ${attrs}></label>`
  const num=(k,s,v,min='0.001',step='0.001')=>input(k,s,v,`type="number" step="${step}" min="${min}"`)
  const form=s=>`<div class="scForm">${s}</div>`
  const badge=(s,hot=false)=>`<span class="scBadge ${hot?'warn':''}">${s}</span>`
  const act=(action,p)=>commit({op:'schedule',action,p},'调度资料已保存')
  const api=(op,id)=>post('/driver/'+book,{op,id,rev})
  const safe=fn=>async(...args)=>{try{await fn(...args)}catch(e){if(view.isConnected)warn(e.message)}}
  const data=()=>needs(db,u.day)
  const assigned=()=>(db.trips||[]).filter(t=>!t.cancelled&&t.start.slice(0,10)===u.day).sort((a,b)=>a.start.localeCompare(b.start))
  const job=id=>by(cfg.jobs,id)
  function adjust(t){
    if(!t||t.sent||t.cancelled)return warn('只能调整待发车车次')
    target=t;u.day=t.start.slice(0,10);u.tab='plan';draft=null;checked.clear()
    render()
    view.querySelector('#scControls')?.scrollIntoView({block:'center'})
  }
  function status(){
    if(!view.isConnected)return
    for(const n of view.querySelectorAll('[data-position]')){
      const x=by(roster.tasks,+n.dataset.position)
      n.className=x?.fault?'scBadge warn':''
      n.textContent=x?.fault?x.fault+' · 请核实位置':!x?.linked?'司机未绑定':!x.atGPS?'等待定位':Date.now()-x.atGPS<120000?'定位正常 · '+stamp(x.atGPS).slice(11):'定位已过期'
    }
    for(const n of view.querySelectorAll('[data-roster]')){
      const x=roster.bindings.find(x=>x.driver===+n.dataset.roster)
      n.textContent=x?.active?'已绑定':x?.expires>Date.now()?'待领取':'未绑定'
    }
    for(const n of view.querySelectorAll('[data-ack]')){
      const x=by(roster.tasks,+n.dataset.ack)
      n.textContent=x?.at?'已确认 '+stamp(x.at).slice(11,16):x?.linked?'已派发 · 待确认':'待绑定或领单'
    }
  }
  async function update(){
    const seq=++lastRead
    const r=await api('roster')
    if(seq===lastRead){roster=r;status()}
  }
  async function poll(){
    if(!view.isConnected||!head.isConnected)return
    try{if(!document.hidden&&!drawer.open)await update()}catch{
      for(const n of view.querySelectorAll('[data-roster],[data-ack]'))n.textContent='状态待刷新'
    }
    if(head.isConnected)setTimeout(poll,7000)
  }
  function dispatch(){
    const trips=(db.trips||[]).filter(x=>x.sent?.startsWith(today)&&job(x.id)&&!['已终止','已签收'].includes(tripState(db,x)))
    const moves=db.transit?.moves||[]
    const moving=m=>m.state==='pending'
    const history=m=>`<div class="scTrip"><div><b>#${m.id}　${m.from?h(T(m.from)?.vehicle)+' → ':'回仓加单 · '}${h(m.carName)} · ${h(m.driverName)}</b>
      ${badge(moving(m)?m.from&&!m.released?'等待交出方确认':'等待接收方确认':m.state==='done'?'已接收':'已取消',moving(m))}
      ${small(m.created.replace('T',' ')+' · '+h(m.keys.join('、'))+' · '+m.grams/1000+' kg / '+m.ml/1000+' L')}
      ${small(h(m.site)+' → '+m.route.arrivals.map(r=>h(S(r.id).name)+' '+r.at.slice(11)).join(' → '))}
      ${m.note?small(h(m.note)):''}${m.reason?small('撤销原因 · '+h(m.reason)):''}</div>${moving(m)?btn('undo:'+m.id,m.released?'异常撤销':'撤销调度'):''}</div>`
    return `<div class="scBar"><b>今日在途 · ${trips.length} 辆</b><span></span>${go('drivers','查看实时轨迹')}${btn('assign:0','临时加单','primary')}</div>
      <p class="scHelp">按最近两分钟定位推荐车辆。途中加单需先回仓，故障车可转给在途车或从仓库出发的空闲车。操作前请确认已安全停车。</p>
      <div class="scProposals"><div class="scBar"><b>车辆余量</b><span></span><small>已签收和已转交的货物会从当前装载量中扣除</small></div>
      ${trips.map(t=>{
        const c=remaining(db,t),hold=occupied(db,t.id)
        return `<article class="scPlan"><div class="scBar"><b>${h(t.vehicle)} · ${h(t.driver)}</b>
          <small data-position="${t.id}">正在核对定位</small><span></span>${hold?badge('调度处理中',true):btn('assign:'+t.id,'故障 / 交接','outline')}</div>
          ${small(tripNo(t)+' · '+carried(db,t).map(d=>h(S(d.store).name)+' '+h(d.goods)).join('　'))}
          <div class="scMeters">${meter('在车重量',c.grams,c.capacity,'kg')}${meter('在车体积',c.ml,c.volume,'L')}</div>
          <p>还能装 ${(c.capacity-c.grams)/1000} kg · ${(c.volume-c.ml)/1000} L</p></article>`
      }).join('')||'<p class="scHelp">今天暂无在途调度车次。发车后请司机开启定位。</p>'}</div>
      <div class="scBar"><b>进行中 · ${moves.filter(moving).length} 项</b></div>
      ${moves.filter(moving).map(history).join('')||'<p class="scHelp">暂无待确认的交接。</p>'}
      <div class="scBar"><b>最近调度记录</b></div>${moves.filter(m=>!moving(m)).slice(0,30).map(history).join('')||'<p class="scHelp">尚无调度记录</p>'}`
  }
  function assign(from){
    const rows=from?carried(db,T(from)).filter(d=>!d.reserved&&d.waiting.length===d.live.length):needs(db,today).filter(d=>!d.reason)
    if(!rows.length)return warn(from?'没有可交接的完整配送单':'今天暂无可加单的配送单')
    const title=from?'故障交接 · '+h(T(from).vehicle):'途中加单 · 回仓装货'
    panel(title,`<p>${from?'勾选需要转交的未送达货物。交接点采用原车近期定位。':'勾选同一个发货仓的待送单。司机到仓确认后才会更新装车记录。'}</p>
      <div class="scCheck relayChoices">${rows.map(d=>`<label><input type="checkbox" name="key" value="${h(d.key)}" ${from?'checked':''}><span><b>${h(S(d.store).name)} · ${h(d.key)}</b>${small(h(d.goods)+' · '+d.g.pickup.slice(11)+' 前')}</span></label>`).join('')}</div>`,
      safe(async(v,f)=>{
        const keys=new FormData(f).getAll('key')
        if(!keys.length)throw Error('请勾选要配送的货物')
        const {options,reason}=await post('/driver/'+book,{op:'alternatives',p:{from,keys},rev})
        if(!options.length)throw Error(reason||'没有合适的接手司机，请核对绑定与车辆定位')
        if(!drawer.open||!f.isConnected)return
        panel(title,`<p>按预计费用和完成时间排序。实时位置到下一站按路网速度与绕行系数估算。空闲车按发货仓出发估计。</p>
        <div class="relayChoices">${options.map((x,i)=>`<label><input type="radio" name="choice" value="${i}" ${i?'':'checked'}>
          <span><b>${h(x.carName)} · ${h(x.driverName)}　${amount(x.quote.amount)}</b> ${badge(x.idle?'空闲车':'在途车')}
          ${small('接货 '+distance(x.access)+' · 余程合计 '+distance(x.route.meters)+' · 可再装 '+x.leftKg+' kg / '+x.leftL+' L')}
          ${small(h(x.site)+' → '+x.route.arrivals.map(a=>h(S(a.id).name)+' '+a.at.slice(11)).join(' → '))}</span></label>`).join('')}</div>
          <label class="field">交接说明<input name="note" maxlength="100" placeholder="停车位置、清点要求等"></label>`,
          v=>{
            const x=options[+v.choice]
            return commit({op:'relay',action:'offer',p:{from,keys,driver:x.driver,vehicle:x.vehicle,to:x.to,point:x.point,amount:x.quote.amount},note:v.note},'已派发，请等待司机现场确认')
          },'派发任务')
      }),'推荐车辆')
  }
  function settings(){
    if(u.tab==='dynamic')return dispatch()
    if(u.tab==='vehicles')return `<div class="scBar"><p>填可用载重与装货空间。每公里费用为车辆估算单价，留 0 使用路网油耗与磨损参数。</p>${go('motor','车辆档案')}</div>`+
      table(['车牌 / 车型','类型','载重量','容积','起步费用','每公里','操作'],cs.map(x=>{
        const v=V(x.id)
        return tr([h(x.name)+small(h(x.model)),vehicleKinds[x.kind]+(x.active?'':' · 停用'),v?v.capacity/1000+' kg':'待设',v?v.volume/1000+' L'+small(v.volume/1e6+' m³'):'—',v?amount(v.base):'—',v?.perKm?amount(v.perKm):'按路网',btn('car:'+x.id,'设置运力')])
      }))
    if(u.tab==='drivers')return `<div class="scBar"><p>每人可设置每周工作日、同日班次和配送范围。绑定派车口令后，发布方案自动同步任务。</p>${go('network','配送区域')}${go('motor','司机档案')}</div>`+
      table(['司机 / 计价','工作日','时间','覆盖区域','微信派车','操作'],ds.map(x=>{
        const d=W(x.id)
        return tr([h(x.name)+small(modes[x.mode]+' · '+amount(x.rate)+(x.active?'':' · 停用')),d?d.days.map(n=>days[n-1]).join(' '):'待设',d?d.from+' – '+d.to:'—',d?d.areas.map(n=>h(areaName(db,n))).join('、')||'全部区域':'—',`<span data-roster="${x.id}">读取中</span>`,btn('shift:'+x.id,'设置班次')+(x.active?'　'+btn('rosterCode:'+x.id,'派车口令')+'　'+btn('rosterForget:'+x.id,'解除'):'')])
      }))
    return '<p class="scHelp">按基础单位录入含包装的运输参数。10 枚一盒自动乘 10。称重商品优先用结算实重，运输体积仍按库存基础数量计算。</p>'+
      table(['商品','单位','单件重量','单件体积','包装换算参考','操作'],db.products.map(x=>{
        const p=by(cfg.products,x.id),w=gramsPerUnit(x.unit)||p?.grams
        return tr([h(x.name),h(x.unit),x.scale?'实称优先':w?w+' g':'待设',p?p.ml+' mL':'待设',p?(x.packs||[]).map(y=>h(y.label)+' · '+(p.ml*y.size/1000).toFixed(3)+' L').join('　')||'—':'—',btn('item:'+x.id,'设置装载')])
      }))
  }
  function tripCards(){
    return assigned().map(t=>{
      const x=job(t.id)
      return `<div class="scTrip"><div><b>${h(t.vehicle)} · ${h(t.driver)}</b> ${badge(tripState(db,t))} ${x&&!t.sent?`<small data-ack="${t.id}">同步中</small>`:''}
        ${small(tripNo(t)+'　'+t.start.slice(11)+' – '+plannedEnd(db,t).slice(11)+'　'+(x?x.label+' · '+x.grams/1000+' kg · '+x.ml/1000+' L':'手工车次'))}
        ${small([h(t.depot),...t.stops.map(n=>h(S(n)?.name))].join(' → '))}</div>
        <div>${x?btn('history:'+t.id,'调度记录'):''}　${t.sent?go('drivers','查看轨迹'):btn('edit:'+t.id,'加单 / 改派','')}</div></div>`
    }).join('')||'<p class="scHelp">当天尚未安排车次</p>'
  }
  function plan(){
    const rows=data(),t=target,j=t&&job(t.id)
    const vehicle=j?.vehicle||cars.find(c=>c.name===t?.vehicle)?.id,driver=j?.driver||drivers.find(d=>d.name===t?.driver)?.id
    const prior=t?`<div class="scNotice">正在调整 ${tripNo(t)} · ${h(t.vehicle)} · ${h(t.driver)}。保留原有 ${t.docs.length} 张配送单，下方仅勾选新增单。整趟通过校验后更新。 ${btn('exit','退出改派')}</div>`:''
    const missing=[!mapActive(db)&&'启用地图与路线',!cars.length&&'设置车辆运力',!drivers.length&&'设置司机班次',!cfg.products.length&&'设置商品装载'].filter(Boolean)
    return `${missing.length?`<div class="scNotice">开始前请先完成　${missing.join(' · ')}　${go('maps','地图与路线')}</div>`:''}${prior}
      <div id="scControls">
      ${input('day','配送日期',u.day,`type="date" ${t?'readonly':''}`)}
      ${input('start','最早发车',t?.start.slice(11)||u.start,'type="time"')}
      <label class="field">车辆<select name="vehicle">${opts(cars,vehicle,t?'请选择车辆':'自动安排')}</select></label>
      <label class="field">司机<select name="driver">${opts(drivers,driver,t?'请选择司机':'自动安排')}</select></label>
      <label class="field">排序策略<select name="priority">${[['balance','时间与成本均衡'],['speed','优先早送达'],['cost','优先低成本']].map(([k,s])=>`<option value="${k}" ${k===u.priority?'selected':''}>${s}</option>`).join('')}</select></label>
      ${num('buffer','返仓间隔（分）',u.buffer,0,1)}
      <label class="scBack"><input name="back" type="checkbox" ${(t?t.back:u.back)?'checked':''}>返回出发仓</label></div>
      <div class="scBar"><b>${t?'可追加':'待安排'} · ${rows.length} 张配送单</b>${btn('all','选择可排单')}${btn('none','清空选择')}<span></span><small id="scCount"></small>${btn('try',t?'试算改派':'自动排车','primary')}</div>
      ${rows.length?table(['选单','配送单 / 门店','装车内容','订单数','重量 / 体积','最晚到店','检查结果'],rows.map(d=>tr([
        `<input type="checkbox" aria-label="${d.key}" data-doc="${d.key}" ${checked.has(d.key)?'checked':''} ${d.reason?'disabled':''}>`,h(S(d.store).name)+small(d.key),h(d.goods),d.live.length,d.load.missing.length?'—':d.load.grams/1000+' kg'+small(d.load.ml/1000+' L'),d.g.pickup.slice(11),d.reason?badge(h(d.reason),true):badge('可试算')
      ]))):`<p class="scHelp">当前日期没有新配送单。请选择其他日期，或在启用地图后收款、截团。${go('orders','查看订单')}</p>`}
      <div id="scResult"></div><div class="scBar"><b>当天车次 · ${assigned().length}</b><span></span>${go('fleet','配送管理')}${go('drivers','司机与轨迹')}</div>${tripCards()}`
  }
  const selectAll=()=>{checked=new Set(data().filter(d=>!d.reason).map(d=>d.key))}
  function updateCount(){
    const n=view.querySelector('#scCount')
    if(n)n.textContent='已选 '+checked.size+' 张'
  }
  function render(){
    const rows=data(),trips=assigned()
    head.innerHTML=go('maps','地图与路线')+go('motor','车辆与结算')
    const metrics=[['当天待排订单',new Set(rows.flatMap(d=>d.live.map(o=>o.id))).size+' 笔'],['待排重量',sum(rows.filter(x=>!x.load.missing.length),x=>x.load.grams)/1000+' kg'],['待排体积',sum(rows.filter(x=>!x.load.missing.length),x=>x.load.ml)/1000+' L'],['已排车辆 / 车次',new Set(trips.map(t=>t.vehicle)).size+' / '+trips.length]]
    view.innerHTML=`<div class="scStats">${metrics.map(([s,v])=>`<div><small>${s}</small><strong>${v}</strong></div>`).join('')}</div>
      <section class="scDesk"><div class="scTabs">${Object.entries(tabs).map(([k,s])=>btn('tab:'+k,s,u.tab===k?'chosen':'')).join('')}<span></span><small>${u.day} · 重量与体积只统计资料齐全的单据</small></div>
      ${u.tab==='plan'?plan():settings()}</section>`
    const body=view.querySelector('.scDesk')
    body.onclick=safe(click)
    body.onchange=e=>{
      const el=e.target
      if(el.name==='day'&&el.value){
        u.day=el.value;u.start=u.day===today?minute().slice(11):'08:00'
        selectAll();draft=null;return render()
      }
      if(el.dataset.doc){if(el.checked)checked.add(el.dataset.doc);else checked.delete(el.dataset.doc)}
      updateCount()
      draft=null
      const output=view.querySelector('#scResult')
      if(output)output.innerHTML=''
    }
    updateCount();status()
  }
  function parameters(){
    const f=k=>view.querySelector('#scControls [name="'+k+'"]')
    return {day:u.day,start:f('start').value,priority:f('priority').value,vehicle:+f('vehicle').value,driver:+f('driver').value,id:target?.id||0,
      keys:[...checked],buffer:+f('buffer').value,back:f('back').checked}
  }
  function preview(){
    const p=parameters(),now=minute()
    const adjusted=p.day===now.slice(0,10)&&p.start&&p.start<now.slice(11)
    if(adjusted){
      p.start=now.slice(11)
      view.querySelector('#scControls [name=start]').value=p.start
    }
    const result=previewSchedule(db,p)
    if(!target)Object.assign(u,{start:p.start,priority:p.priority,back:p.back,buffer:p.buffer})
    draft={p,result}
    const {plans,skipped,splits}=result
    const box=view.querySelector('#scResult')
    box.innerHTML=`<div class="scProposals"><div class="scBar"><b>调度预览 · ${plans.length} 趟</b><span>${sum(plans,x=>x.load.ids.length)} 笔 · ${distance(sum(plans,x=>x.meters))} · 预计增量成本 ${amount(sum(plans,x=>x.quote.amount))}</span>
      ${plans.length?btn('publish',target?'确认更新车次':'确认发布 '+plans.length+' 趟','primary'):''}</div>
      ${splits.map(s=>`<div class="scNotice"><b>${h(s.base)} 超出单车运力，拆为 ${s.parts.length} 批</b>${s.parts.map(p=>`<div>${h(p.key)} · #${p.id}　${h(p.goods)}　${h(C(plans.find(x=>x.docs.includes(p.key))?.vehicle)?.name||'待排')}</div>`).join('')}</div>`).join('')}
      ${adjusted?`<div class="scNotice">原出发时间已过，已从 ${p.start} 重新安排。</div>`:''}
      ${skipped.length?`<div class="scNotice">${target?'原车次保持不变，以下单据未通过。':'以下配送单继续待排。'}${skipped.map(x=>`<div>${x.key}　${h(x.reason)}</div>`).join('')}</div>`:''}
      ${plans.map((x,i)=>{
        const v=V(x.vehicle),d=D(x.driver),q=x.quote
        return `<article class="scPlan">
          <div class="scBar"><b>${String(i+1).padStart(2,'0')}　${h(C(x.vehicle).name)} · ${h(d.name)}</b>
          ${badge(x.estimated?'含离线估算':'有效路段',x.estimated)}<span></span>${x.start.slice(11)} – ${x.end.slice(11)}　${distance(x.meters)}　<strong>${amount(q.amount)}</strong></div>
          <div class="scRoute">${x.warehouses.map(id=>'<b>'+h(warehouseName(db,-id))+'</b>').join(' → ')}${x.arrivals.map(y=>`<i>→</i><div><strong>${h(S(y.id).name)}</strong>${small(y.at.slice(11)+' 到 · '+y.due.slice(11)+' 前')}</div>`).join('')}${x.back?'<i>→</i>返仓':''}</div>
          <div class="scMeters">${meter('重量',x.load.grams,v.capacity,'kg')}${meter('体积',x.load.ml,v.volume,'L')}</div>
          <p>车辆 ${amount(q.transport)} · 路费 ${amount(q.toll)} · 司机 ${amount(q.labor)}${d.mode==='salary'?'（固定月薪另行分摊）':''}　|　${x.load.ids.length} 笔订单，${x.docs.join('、')}</p>
        </article>`
      }).join('')}
      <p>费用用于比较路线，发布只安排车次。人工费、加油和外包凭证按实际业务入账。返仓间隔用于本次试算的连续车次。</p></div>`
    box.scrollIntoView({block:'nearest'})
  }
  function car(id){
    const v=V(id)
    panel('车辆运力 · '+h(C(id).name),form(num('capacity','最大可载重量（kg）',v?v.capacity/1000:'')+num('volume','可用容积（L）',v?v.volume/1000:'')+
      num('base','每趟起步费用（元）',(v?.base||0)/100,0,.01)+num('perKm','每公里估算价（元）',(v?.perKm||0)/100,0,.01))+
      '<p>1 立方米等于 1000 升。每公里填 0 会用车辆油耗和磨损估算。填写其他单价时覆盖该估算，另加路费与司机增量成本。</p>',
      p=>act('vehicles',{id,capacity:Math.round(p.capacity*1000),volume:Math.round(p.volume*1000),base:fen(p.base),perKm:fen(p.perKm)}))
  }
  function shift(id){
    const d=W(id)
    const checks=(name,rows,list)=>`<div class="scCheck">${rows.map(x=>`<label><input type="checkbox" name="${name}" value="${x.id}" ${list.includes(x.id)?'checked':''}>${h(x.name)}</label>`).join('')}</div>`
    panel('司机班次 · '+h(D(id).name),form(input('from','上班',d?.from||'07:00','type="time"')+input('to','下班',d?.to||'19:00','type="time"'))+
      '<h3>工作日</h3>'+checks('days',days.map((x,i)=>({id:i+1,name:'周'+x})),d?.days||[1,2,3,4,5,6,7])+
      '<h3>配送范围</h3><p>不选表示全部区域。按公司与仓配中的配送区域及门店匹配。</p>'+checks('areas',[{id:0,name:'未分区'},...(db.network?.areas||[])],d?.areas||[]),
      (v,f)=>act('drivers',{id,from:v.from,to:v.to,days:new FormData(f).getAll('days').map(Number),areas:new FormData(f).getAll('areas').map(Number)}))
  }
  function product(id){
    const x=by(db.products,id),v=by(cfg.products,id),unit=gramsPerUnit(x.unit)
    panel('装载参数 · '+h(x.name),form(input('grams','每'+h(x.unit)+'重量（克）',unit||v?.grams||(x.scale?0:''),`type="number" min="${x.scale?0:1}" step="1" ${unit?'readonly':''}`)+
      num('ml','每'+h(x.unit)+'体积（毫升）',v?.ml||'',1,1))+'<p>含运输包装的占用空间。1 升等于 1000 毫升。称重订单使用实际重量。</p>',
      v=>act('products',{id,unit:x.unit,grams:+v.grams,ml:+v.ml}))
  }
  function click(e){
    const key=e.target.closest('[data-sc]')?.dataset.sc
    if(!key)return
    const [k,value]=key.split(':'),id=+value
    if(k==='tab'){u.tab=value;if(value==='dynamic'){u.day=today;target=null;selectAll()}draft=null;return render()}
    if(k==='assign')return assign(id)
    if(k==='undo'){
      const m=by(db.transit.moves,id)
      return panel('撤销调度 #'+id,'<p>撤销后货物保留在原车或发货仓。请与双方核实后操作。</p>'+(m.released?'<div class="scNotice">交出方已确认。仅在核实原车仍持有全部货物后撤销。</div><label class="field">核实经过及撤销原因<input name="reason" required minlength="4" maxlength="100"></label>':''),v=>commit({op:'relay',action:'cancel',id,reason:v.reason},'已撤销调度'),'确认撤销')
    }
    if(k==='car')return car(id)
    if(k==='shift')return shift(id)
    if(k==='item')return product(value)
    if(k==='edit')return adjust(T(id))
    if(k==='exit'){target=null;draft=null;selectAll();return render()}
    if(k==='history'){
      const x=job(id)
      return panel('调度记录 · '+tripNo(T(id)),`<p>${x.at.replace('T',' ')} · ${x.label} · ${x.ids.length} 笔订单</p>
        <p>预计车辆 ${amount(x.quote.transport)} · 人工 ${amount(x.quote.labor)} · 过路 ${amount(x.quote.toll)}</p>
        <h3>调整前的车次</h3>${x.history.map(y=>`<p>${y.at.replace('T',' ')} 调整前 · ${h(y.vehicle)} · ${h(y.driver)} · ${y.start.slice(11)} 出发 · ${y.count} 张配送单</p>`).join('')||'暂无改派'}`)
    }
    if(k==='rosterCode'||k==='rosterForget'){
      const issue=k==='rosterCode'
      return panel('自动派车授权 · '+h(D(id).name),'<p>撤回或重发将清除原绑定及关联的待发车权限，已发车任务请在司机与轨迹单独处理。'+(issue?'新绑定会接管该司机的待发车智能任务。请私下交给本人。':'')+'</p>',safe(async()=>{
        const x=await api(k,id)
        if(issue)panel('派车口令 · '+h(D(id).name),`<p>小程序「门店 → 司机工作台」输入</p><h2 style="letter-spacing:2px;user-select:all">${x.code}</h2><p>一次有效，截止 ${stamp(x.expires)}。此口令不含对账权限。</p>`)
        else{drawer.close();msg('已解除')}
        await update()
      }),issue?'生成口令':'确认解除')
    }
    if(k==='all'||k==='none'){
      for(const node of view.querySelectorAll('[data-doc]:not(:disabled)')){
        node.checked=k==='all'
        if(node.checked)checked.add(node.dataset.doc);else checked.delete(node.dataset.doc)
      }
      updateCount();draft=null;view.querySelector('#scResult').innerHTML='';return
    }
    if(k==='try')return preview()
    if(k==='publish'&&draft){
      const {p,result}=draft
      if(result.plans.some(x=>x.start<minute()))return warn('出发时间已过，请重新试算')
      if(JSON.stringify(parameters())!==JSON.stringify(p))return warn('排车条件已变更，请重新试算')
      return commit({op:'schedule',action:'publish',p,expected:result},p.id?'已更新，司机端将同步新任务':'车次已发布，未绑定司机可在司机与轨迹领取口令')
    }
  }
  if(focusTrip)adjust(focusTrip)
  else{selectAll();render()}
  poll()
}
