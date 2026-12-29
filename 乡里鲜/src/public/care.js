import {dateStr,shift,visitOutcomes} from './domain.js'
let stop,state
const labels={service:'售后关怀',appointment:'计划回访',risk:'可能流失',repeat:'复购提醒',first:'首购关怀',wait:'暂缓联系',quiet:'不打扰',later:'已预约',done:'已跟进',booked:'待交付'}
const filters={task:['今日待跟进',r=>r.task],service:['售后关怀',r=>r.type==='service'],risk:['可能流失',r=>r.risk],done:['今日已跟进',r=>r.done],all:['全部客户',()=>true]}
const selectCare=(id,book)=>{state={book,id,key:id?'all':'task',q:''}}
function closeCare(clear){stop?.();stop=null;if(clear)state=null}
function mountCare({book,db,rev,esc,money,icon,msg,panel,commit,telMask,checkUpdates}){
  if(state?.book!==book)selectCare(0,book)
  const s=state,host=document.querySelector('#view'),actions=document.querySelector('#careActions')
  const $=q=>host.querySelector(q)
  const clients=new Map(db.customers.map(c=>[c.id,c]))
  const button=(key,title,ic='',cls='')=>`<button type="button" data-care="${key}" class="${cls}">${ic?icon(ic,16):''}${title}</button>`
  const contact=c=>[esc(c.community)||'未填小区',telMask(c.phone)||'C'+c.id].join(' · ')
  const flag=r=>`<span class="caFlag ca-${r.type}">${labels[r.type]}</span>`
  const visits=c=>c.visits.slice().sort((a,b)=>b.date.localeCompare(a.date))
  const record=(v,name='')=>`<div class="caVisit"><div>${name?`<b>${name}</b>　`:''}${v.date}　${v.outcome?visitOutcomes[v.outcome]:'回访记录'}${v.next?'　约定 '+v.next+' 再联系':''}</div><p>${esc(v.text)}</p></div>`
  let plan,loaded=false,stopped=false,filtered=[],drafts=new Map()
  const current=()=>plan?.rows.find(r=>r.id===s.id)
  const showList=()=>{
    const q=s.q.trim().toLowerCase()
    filtered=plan.rows.filter(r=>{
      const c=clients.get(r.id)
      return filters[s.key][1](r)&&(!q||[c.name,c.community,c.phone,'C'+c.id,labels[r.type],r.risk?'可能流失':'',...r.preferences.map(p=>p.name)].join(' ').toLowerCase().includes(q))
    })
    if(!filtered.some(r=>r.id===s.id))s.id=filtered[0]?.id
    $('.caList').innerHTML=filtered.map(r=>{
      const c=clients.get(r.id)
      return `<button class="caRow" data-customer="${r.id}" aria-pressed="${r.id===s.id}">
        <span class="caTop"><b>${esc(c.name)}</b>${flag(r)}</span>
        <span class="caSub">${contact(c)}</span><span class="caWhy">${esc(r.reason)}</span></button>`
    }).join('')||'<p class="caNone">当前分组没有匹配的客户</p>'
    $('.caCount').textContent=filtered.length+' 人'
    showDetail()
  }
  function showDetail(){
    const r=current(),el=$('.caDetail')
    if(!r){
      el.innerHTML=`<div class="caEmpty">${icon('CircleCheck',28)}<h2>${!plan.rows.length?'暂无客户档案':s.q?'未找到匹配的客户':s.key==='task'?'今天没有待跟进客户':'当前分组暂无客户'}</h2><p>${plan.rows.length?'可以在全部客户里查看购买偏好、下次回访和历史记录。':'创建客户档案或录入订单后，系统会自动分析。'}</p>${plan.rows.length?button('all','查看全部客户'):'<button data-act="go" data-page="customers">进入客户管理</button>'}</div>`
      return
    }
    const c=clients.get(r.id),a=r.support,history=visits(c)
    const facts=[['累计消费',money(r.net,true)],['有效购买',r.count+' 单 · '+r.days+' 个购买日'],['上次购买',r.last||'暂无'],['参考周期',r.cycle?r.cycle+' 天':'待积累']]
    el.innerHTML=`<div class="caPerson">
      <div class="caAvatar">${esc(Array.from(c.name)[0])}</div>
      <div><h2>${esc(c.name)} ${flag(r)}${r.risk&&r.type!=='risk'?' <span class="caFlag ca-risk">可能流失</span>':''}</h2><p>${contact(c)}${c.phone?' · C'+r.id:''}</p></div>
      <button class="link" data-act="profile" data-id="${r.id}">客户档案 ${icon('ChevronRight',15)}</button></div>
      <div class="caFacts">${facts.map(([label,v])=>`<div><span>${label}</span><b>${v}</b></div>`).join('')}</div>
      <div class="caItems"><b>购买偏好</b><span>${r.preferences.slice(0,3).map(p=>esc(p.name)+' · '+p.days+' 个购买日，共 '+p.qty+' '+esc(p.unit)+(p.off?'（暂不可订）':'')).join('　')||'暂无有效购买'}</span></div>
      <div class="caItems"><b>售后情况</b><span>${a.requests?'申请及上报 '+a.requests+' 条，待办 '+a.open+' 条　':''}${a.closed||a.pending?'已处理 '+a.closed+' 项，待处理 '+a.pending+' 项':a.requests?'':'暂无售后记录'}${a.order?` <button class="link" data-act="detail" data-id="${a.order}">查看原单</button>`:''}</span></div>
      ${c.note?`<div class="caItems"><b>档案备注</b><span>${esc(c.note)}</span></div>`:''}
      <div class="caAdvice"><b>${icon('Leaf',16)} ${esc(r.reason)}</b><p>${esc(r.advice)}</p>
        <small>${esc(r.basis)}${r.gap!=null?' · 距上次购买 '+r.gap+' 天 · 流失提醒线 '+r.threshold+' 天':''}</small>
      </div>
      ${r.draft?`<div class="caTop"><h2>微信沟通话术</h2>${button('reset','恢复原稿','RotateCcw','link')}</div>
      <textarea id="careDraft" aria-label="微信沟通话术" rows="3" maxlength="600">${esc(drafts.get(r.id)??r.draft)}</textarea>`:''}
      <div class="caButtons"><small>${r.draft?'可编辑，复制后自行发送':c.quiet?'已关闭主动联系':r.done?'已同步到客户档案':'暂缓生成主动联系话术'}</small>
      ${!c.quiet?button('schedule','安排回访','CalendarDays'):''}
      ${r.draft?button('copy','复制话术','Copy'):''}${!c.quiet&&!r.done?button('log','记录跟进','Pencil','primary'):''}</div>
      <div class="caHistory"><div class="caTop"><h2>跟进记录 · ${history.length}</h2><span>${c.next?'下次回访 '+c.next:'未安排下次回访'}</span></div>
      ${history.slice(0,3).map(v=>record(v)).join('')||'<p class="caSub">暂无跟进记录</p>'}
      ${history.length>3?`<button class="link" data-act="profile" data-id="${r.id}">查看完整记录</button>`:''}</div>`
  }
  function draw(){
    const at=new Date(Date.parse(plan.generated)+28800000).toISOString().slice(11,16)
    actions.innerHTML=`<span class="caStamp">${plan.day}　${at} 更新</span>${button('history','跟进记录','Clock')}${button('help','判断依据','CircleHelp')}`
    host.innerHTML=`<div class="ca">
      <section class="caStats">${Object.entries(filters).map(([key,[name,fn]])=>`<button data-group="${key}" aria-pressed="${key===s.key}"><span>${name}</span><strong>${plan.rows.filter(fn).length}</strong><small>人</small></button>`).join('')}</section>
      <div class="caBoard"><section class="caSide"><div class="caTop"><h2>${filters[s.key][0]}</h2><span class="caCount"></span></div>
        <label class="caSearch">${icon('Search',16)}<input type="search" placeholder="姓名、小区、电话、商品" aria-label="筛选客户" value="${esc(s.q)}"></label>
        <div class="caList"></div></section>
        <section class="caDetail"></section></div>
    </div>`
    showList()
    const picked=$('.caRow[aria-pressed=true]')
    if(picked)$('.caList').scrollTop=picked.offsetTop
  }
  function log(r){
    const c=clients.get(r.id),next=c.next>plan.day?c.next:''
    panel('记录跟进 · '+esc(c.name),`<p class="followIntro">${contact(c)}　${plan.day} · ${labels[r.type]}</p>
      <div class="formgrid">
      <label class="field">跟进结果<select name="outcome">${Object.entries(visitOutcomes).map(([v,t])=>`<option value="${v}" ${v==='support'&&r.type==='service'?'selected':''}>${t}</option>`).join('')}</select></label>
      <label class="field">下次回访（选填）<input type="date" min="${shift(plan.day,1)}" max="2099-12-31" name="next" value="${next}"></label>
      <div class="actions wide caShort">${[3,7,14,30].map(n=>`<button type="button" data-days="${n}">${n} 天后</button>`).join('')}<button type="button" data-days="">清除</button></div>
      <label class="field wide">跟进备注<textarea name="text" placeholder="记录客户反馈和下一步安排，留空将保存所选结果" maxlength="300" rows="4"></textarea></label>
      </div><p class="hint" id="careResult"></p>`,async v=>{
        if(v.outcome==='quiet'&&!window.confirm('将该客户设为不打扰并清除回访计划，确认保存？'))return
        const p={date:plan.day,outcome:v.outcome,next:v.next||'',text:v.text.trim()||visitOutcomes[v.outcome]}
        await commit({op:'visit',id:r.id,p},'已记录 '+c.name+' 的跟进结果')
      },'保存跟进')
    const form=document.querySelector('#drawer form'),out=form.elements.outcome,date=form.elements.next
    const hint=()=>{
      const quiet=out.value==='quiet'
      date.disabled=quiet
      for(const b of form.querySelectorAll('[data-days]'))b.disabled=quiet
      const days=out.value==='silent'?14:out.value==='later'?30:7
      form.querySelector('#careResult').textContent=quiet?'将同时设为不打扰，并清除原回访计划。':date.value?'按约定日期提醒，同步到客户档案。':'未指定日期时，普通复购提醒至少间隔 '+days+' 天。售后独立跟进。'
    }
    for(const b of form.querySelectorAll('[data-days]'))b.onclick=()=>{date.value=b.dataset.days?shift(plan.day,+b.dataset.days):'';hint()}
    date.onchange=out.onchange=hint
    hint()
  }
  function history(){
    const all=db.customers.flatMap(c=>c.visits.map(v=>({c,v}))).sort((a,b)=>b.v.date.localeCompare(a.v.date))
    panel('全部跟进记录 · '+all.length,`<div class="formgrid"><label class="field">跟进日期<input type="date" id="caDay" max="${plan.day}"></label><label class="field">姓名或小区<input id="caName" type="search" placeholder="筛选客户"></label></div><div id="caPast"></div>`,null)
    const input=document.getElementById('caName'),day=document.getElementById('caDay')
    const show=()=>{
      const filtered=all.filter(({c,v})=>(!day.value||v.date===day.value)&&(c.name+' '+c.community).includes(input.value.trim()))
      document.getElementById('caPast').innerHTML=filtered.map(({c,v})=>record(v,`<button class="link" data-act="profile" data-id="${c.id}">${esc(c.name)} · C${c.id}</button>`)).join('')||'<p class="caNone">暂无符合条件的跟进记录</p>'
    }
    input.oninput=day.onchange=show;show()
  }
  async function click(e){
    const b=e.target.closest('button')
    if(!b||stopped)return
    const {care,group,customer}=b.dataset
    if(!loaded)return
    if(group||care==='all'){
      s.key=group||'all';s.q='';s.id=0;draw();return
    }
    if(customer){
      s.id=+customer
      for(const x of host.querySelectorAll('.caRow'))x.setAttribute('aria-pressed',x===b?'true':'false')
      showDetail()
      if(matchMedia('(max-width:760px)').matches)$('.caDetail').scrollIntoView({block:'start'})
      return
    }
    if(care==='history')return history()
    if(care==='help')return panel('清单如何生成',`<div class="caHelp">
      <h2>每天自动更新</h2><p>按北京时间生成，账本有变化时重新评估。今日待跟进按售后、计划回访、流失风险、首购与复购排列。分组有重叠，可能流失也会显示已预约或今天已联系的人，请以待跟进为准。</p>
      <h2>购买偏好与周期</h2><p>同日多单算一个购买日，扣除退货，越近期权重越高。本人至少有两个购买间隔时取最近六次的中位数。记录较少时，参考同品购买量、实付和品种数相近的 3 至 7 位客户。数据不足时不猜周期。</p>
      <h2>流失提醒</h2><p>未购时间达到两倍参考周期且至少 21 天，首次购买或没有周期时至少 30 天。只提示风险，无法确定客户已流失。未交付、已预订或售后待处理时优先解决订单问题。</p>
      <h2>联系频率</h2><p>尊重不打扰和指定日期。普通提醒在跟进后暂停 7 天，未回复暂停 14 天，暂时不需要暂停 30 天。未结售后间隔两天提醒，处理后优先确认体验。话术在本机生成，复制不会发送或记录跟进。</p></div>`,null)
    const r=current()
    if(!r)return
    if(care==='schedule'){
      const c=clients.get(r.id)
      if(c.quiet)return
      panel('安排回访 · '+esc(c.name),`<p class="followIntro">仅修改下次回访日期，不会增加跟进记录。未处理的售后仍需在售后管理中跟进。</p>
        <label class="field">下次回访<input name="next" type="date" min="${shift(plan.day,1)}" max="2099-12-31" value="${c.next>plan.day?c.next:shift(plan.day,1)}" required></label>
        <div class="actions caShort">${[1,3,7,14,30].map(n=>`<button type="button" data-plan="${n}">${n===1?'明天':n+' 天后'}</button>`).join('')}</div>`,async v=>{
          if(dateStr()!==plan.day)return msg('日期已更新，请重新打开清单')
          await commit({op:'save',k:'customers',id:c.id,p:{...c,next:v.next}},'已安排 '+v.next+' 回访')
        },'保存安排')
      const form=document.querySelector('#drawer form')
      for(const b of form.querySelectorAll('[data-plan]'))b.onclick=()=>{form.elements.next.value=shift(plan.day,+b.dataset.plan)}
      return
    }
    if(care==='log')return log(r)
    if(care==='reset'){drafts.delete(r.id);$('#careDraft').value=r.draft}
    if(care==='copy'){
      const field=$('#careDraft'),text=field.value.trim()
      if(!text)return msg('请先填写话术')
      try{
        const data=await (await fetch('/revision/'+book,{cache:'no-store'})).json()
        if(stopped||r.id!==s.id)return
        if(data.rev!==rev||plan.day!==dateStr())return msg('账本或日期已有变化，请刷新清单后确认')
      }catch{return msg('无法核对当前客户状态，请检查服务')}
      try{await navigator.clipboard.writeText(text);msg('已复制，请确认微信联系人后自行发送')}
      catch{field.focus();field.select();msg('话术已选中，请手动复制')}
    }
  }
  function input(e){
    if(e.target.id==='careDraft')drafts.set(s.id,e.target.value)
    else if(e.target.matches('.caSearch input')&&!e.isComposing){s.q=e.target.value;s.id=0;showList();$('.caList').scrollTop=0}
  }
  const load=async()=>{
    try{
      const res=await fetch('/care/'+book,{cache:'no-store'}),data=await res.json()
      if(stopped)return
      if(!res.ok)throw Error(data.error)
      if(data.rev!==rev){
        await checkUpdates()
        if(!stopped)throw Error('账本已有变化，请刷新清单')
        return
      }
      plan=data;loaded=true;draw()
    }catch(e){
      if(stopped)return
      loaded=false
      host.innerHTML=`<section class="caNone">${esc(e.message)} <button data-act="reload">重新加载</button></section>`
    }
  }
  const timer=setInterval(()=>{
    if(!document.hidden&&plan&&dateStr()!==plan.day&&!document.querySelector('dialog[open]')){
      drafts.clear();load()
    }
  },30000)
  stop=()=>{
    stopped=true;clearInterval(timer)
    actions.removeEventListener('click',click);host.removeEventListener('click',click)
    host.removeEventListener('input',input);host.removeEventListener('compositionend',input)
  }
  actions.addEventListener('click',click);host.addEventListener('click',click)
  host.addEventListener('input',input);host.addEventListener('compositionend',input)
  host.innerHTML='<section class="caNone">正在读取客户维护清单…</section>'
  load()
}
export {mountCare,closeCare,selectCare}

