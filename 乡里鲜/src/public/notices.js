import {post} from './session.js'
const states={queued:'待发送',sent:'已发送',sending:'发送中',retry:'等待重试',failed:'发送失败',expired:'授权失效',unknown:'待核实',cancelled:'已取消'}
let teardown=()=>{}
export const closeNotices=()=>teardown()
export function mountNotices({book,esc:h,table,panel,drawer,confirmBox,msg,warn}){
  closeNotices()
  const view=document.querySelector('#view'),bar=document.querySelector('#noticeBar')
  if(!book.startsWith('demo')){
    view.innerHTML='<section class="scDesk"><h2>当前仅开放演示公司</h2><p>请从右上角切换到演示公司，使用测试账本验证订阅、提货提醒和重试。正式订单不会在这里投递。</p></section>'
    return
  }
  const api='/notices/'+book
  const button=(key,label,c='link')=>`<button type="button" class="${c}" data-nc="${key}">${label}</button>`
  const sub=t=>`<small class="scSub">${h(t)}</small>`
  const select=(k,list,value)=>`<select aria-label="${k==='filter'?'发送状态':'通知类型'}" name="${k}">${Object.entries(list).map(([id,t])=>`<option value="${id}" ${value===id?'selected':''}>${h(t)}</option>`).join('')}</select>`
  const types=()=>Object.fromEntries(data.config.rules.map(r=>[r.kind,r.label]))
  const option=(id,fallback='')=>types()[id]||fallback
  const state=r=>`<span class="ncTag ${r.state}">${h(r.state==='sent'?(r.channel==='mock'?'模拟成功':'微信已受理'):states[r.state])}</span>`
  const query={page:0,filter:'all',kindFilter:'',q:''}
  let data,ended=false,busy=false,tab='records',n=0
  const update=async(action='list',args={},message='')=>{
    if(ended||busy)return
    const seq=++n
    busy=action!=='list'
    try{
      const result=await post(api,{...query,action,...args})
      if(ended||seq!==n)return
      data=result;query.page=data.page
      if(message){drawer.close();msg(message)}
      draw()
    }catch(e){
      if(ended)return
      if(drawer.open)warn(e.message)
      else{msg(e.message);if(!data)view.innerHTML='<p>数据加载失败，请刷新重试。</p>'}
    }finally{if(seq===n)busy=false}
  }
  const records=()=>{
    const list=data.rows.map(r=>`<tr>
      <td><b>${h(r.label)}</b>${sub('订单 #'+r.oid+' · '+(r.channel==='mock'?'模拟':'体验版'))}</td>
      <td><div class="ncText">${h(r.text)}</div></td>
      <td>${state(r)}${sub(r.attempts+' 次尝试')}</td>
      <td>${h(r.updated||r.at)}${sub(r.retryAt?'下次 '+r.retryAt:r.reason)}</td>
      <td>${button('detail:'+r.id,'详情')}${['retry','failed'].includes(r.state)?button('retry:'+r.id,'立即重试'):''}</td>
    </tr>`)
    return `<div class="ncFilters">
      ${select('filter',{all:'全部状态',issues:'需关注',...states},query.filter)}
      ${select('kindFilter',{'':'全部类型',...types()},query.kindFilter)}
      <input type="search" id="ncOrder" inputmode="numeric" placeholder="订单编号" value="${h(query.q)}">
      ${button('search','查询','')}<span>共 ${data.count} 条</span>
    </div>`+(list.length?table(['类型 / 订单','消息内容','发送状态','最近更新 · 北京时间','操作'],list):
      '<div class="ncEmpty"><h3>暂无匹配的通知</h3><p>在小程序首页点「微信订单通知」，先订阅，再提交一笔演示订单。</p></div>')+
      `<div class="ncFoot">${query.page?button('prev','上一页'):''} 第 ${query.page+1} 页 ${(query.page+1)*20<data.count?button('next','下一页'):''}</div>`
  }
  function templates(){
    return '<p class="ncNote">模拟消息使用自定义文案。体验版按微信平台审核的模板和字段发送。更换模板 ID 或停用会清除该类剩余授权。</p>'+
      table(['触发事件','模拟通知文案','体验版模板','状态','操作'],data.config.rules.map(r=>`<tr><td><b>${h(r.label)}</b></td><td><div class="ncText">${h(r.text)}</div></td>
      <td>${r.template?'已配置':'未配置'}</td><td>${r.enabled?'启用':'停用'}</td><td>${button('edit:'+r.kind,'编辑模板')}</td></tr>`))
  }
  function draw(){
    const c=data.counts,cfg=data.config
    const stats=[['持有授权的顾客',data.subscribers],['已发送（含模拟）',c.sent||0],['待发送 / 重试',(c.queued||0)+(c.sending||0)+(c.retry||0)],['失败 / 待核实',(c.failed||0)+(c.unknown||0)+(c.expired||0)]]
    bar.innerHTML=button('refresh','刷新','')+button('fault',data.fault?'取消故障演练':'失败演练','')+button('time','提醒时间','primary')
    view.innerHTML=`<div class="scStats">${stats.map(([k,v])=>`<div><small>${k}</small><strong>${v}</strong></div>`).join('')}</div>
      <section class="scDesk ncDesk">
        <div class="ncHead"><b>${data.trial?'体验版通道已开启':'本机模拟 · 不发送真实微信'}</b><span>仅发送给主动订阅的顾客，每类授权使用一次</span></div>
        <p class="ncNote">临期提前 ${cfg.lead} 分钟　·　超时后 ${cfg.grace} 分钟　·　到店等待 ${cfg.delay} 分钟　·　首次重试间隔 ${cfg.retry} 分钟</p>
        ${data.fault?`<p class="ncFault">下一条「${h(option(data.fault))}」模拟消息将失败一次，随后进入重试。</p>`:''}
        <div class="scTabs">${button('records','发送记录',tab==='records'?'chosen':'')}${button('templates','通知模板',tab==='templates'?'chosen':'')}</div>
        ${tab==='records'?records():templates()}
      </section>`
    const input=view.querySelector('#ncOrder')
    if(input)input.onkeydown=e=>{if(e.key==='Enter')act('search')}
    for(const el of view.querySelectorAll('select'))el.onchange=()=>act('search')
  }
  function act(key,arg){
    if(busy||!data)return
    const cfg=structuredClone(data.config),r=data.rows.find(x=>x.id===Number(arg))
    if(key==='records'||key==='templates'){tab=key;draw();return}
    if(key==='refresh')return update()
    if(key==='next'||key==='prev'){query.page+=key==='next'?1:-1;return update()}
    if(key==='search'){
      for(const k of ['filter','kindFilter'])query[k]=view.querySelector('[name='+k+']').value
      query.q=view.querySelector('#ncOrder').value.trim().replace(/^#/,'')
      query.page=0;return update()
    }
    if(key==='detail'&&r){
      panel('通知详情 · 订单 #'+r.oid,`<p>${h(r.label)}　${state(r)}</p><p>${h(r.text)}</p>${sub('创建于 '+r.at)}<h3>尝试记录</h3>`+
        r.history.map(x=>`<p>第 ${x.attempt} 次 · ${x.at} · ${h(states[x.state])}　${h(x.reason)}</p>`).join('')+
        (r.retryAt?sub('自动重试时间 '+r.retryAt):sub(r.reason))+(r.state==='unknown'?'<p>请先核实微信是否已接收。为避免重复提醒，该条不再自动重发。</p>':''))
      return
    }
    if(key==='retry'&&r)return confirmBox('重试这条通知？','订单 #'+r.oid+' · '+h(r.label)+'。重发前会检查授权与订单当前状态。',()=>{document.querySelector('#ask')?.close();return update('retry',{id:r.id,attempts:r.attempts},'已重新核对任务状态')},'确认重试')
    if(key==='fault'){
      if(data.fault)return update('fault',{kind:''},'演练已取消')
      return panel('模拟一次发送失败','<p>仅对选定类型的下一条模拟消息生效。先订阅该类型，再触发业务事件。可在发送记录中手动重试或等待自动重试。</p><label class="field">选择事件'+select('kind',types(),'order')+'</label>',v=>update('fault',v,'已开启一次失败演练'),'开始演练')
    }
    const save=()=>update('save',{config:cfg},'通知设置已保存')
    if(key==='time'){
      const fields=[['lead','最晚提货前提醒',1,10080],['grace','超过截止分钟后再等',0,1440],['delay','齐货签收后至少等待',0,1440],['retry','首次失败重试间隔',1,120]]
      return panel('提醒时间',`<div class="formgrid">${fields.map(([k,t,min,max])=>`<label class="field">${t}（分钟）<input required type="number" step="1" min="${min}" max="${max}" name="${k}" value="${cfg[k]}"></label>`).join('')}</div>
        <p>商品的最晚提货时间在「超时未提货」中设置。多商品订单按最早期限提醒。截止分钟内仍可核销，改约后按新期限计算。</p>
        <p>团购未到开提时间、异常未处理或质检暂停时，不发可提货提醒。自动重试两次，第二次间隔加倍。</p>`,v=>{for(const [k] of fields)cfg[k]=+v[k];return save()})
    }
    if(key==='edit'){
      const item=cfg.rules.find(r=>r.kind===arg)
      panel('编辑模板 · '+item.label,`<label class="check"><input type="checkbox" name="enabled" ${item.enabled?'checked':''}>启用此通知</label>
        <label class="field">模拟消息文案<textarea name="text" maxlength="180" required rows="4">${h(item.text)}</textarea></label>
        ${sub('变量可使用 {order} 订单号、{amount} 金额、{store} 门店、{deadline} 截止、{pickup} 提货、{limit} 期限说明、{status} 进度、{time} 时间、{event} 事件')}
        <h3>模拟预览</h3><p id="ncExample"></p>
        <details><summary>微信体验版模板配置（选填）</summary>
        <label class="field">模板 ID<input name="template" maxlength="100" value="${h(item.template)}"></label>
        <label class="field">微信字段映射<textarea name="mapping" rows="3" maxlength="350" placeholder="character_string1=order,thing2=store,time3=time">${h(item.mapping)}</textarea></label>
        <p>按实际模板逐项填写，使用英文逗号分隔。保存配置不会开启真实发送。更换 ID 需顾客重新授权。</p></details>`,
        v=>{Object.assign(item,{enabled:!!v.enabled,text:v.text,template:v.template,mapping:v.mapping});return save()})
      const input=drawer.querySelector('[name=text]')
      const demo={order:'XL2612290123',store:'黄舣镇自提点',amount:'33.60元',time:'12月29日 14:00',pickup:'12月29日 15:00',deadline:'12月29日 19:00',limit:'最晚提货 12月29日 19:00。',status:'申请处理中',event:item.label}
      input.oninput=()=>{drawer.querySelector('#ncExample').textContent=input.value.replace(/\{([a-z]+)\}/g,(s,k)=>Object.hasOwn(demo,k)?demo[k]:s)}
      input.oninput()
    }
  }
  const click=e=>{const key=e.target.closest('[data-nc]')?.dataset.nc;if(key)act(...key.split(':'))}
  bar.onclick=click;view.addEventListener('click',click)
  const timer=setInterval(()=>{if(!busy&&tab==='records'&&!document.hidden&&!document.querySelector('dialog[open]')&&!view.querySelector('input:focus,select:focus'))update()},5000)
  teardown=()=>{ended=true;clearInterval(timer);view.removeEventListener('click',click);bar.onclick=null;teardown=()=>{}}
  update()
}
