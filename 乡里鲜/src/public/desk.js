const modes={auto:'AI 接待',staff:'人工接待',waiting:'等待人工'}
const names={customer:'顾客',staff:'商家',system:'系统',bot:'AI 客服'}
const channel=t=>t.channel==='web'?'网页顾客':'微信顾客'
const time=t=>new Date(Date.parse(t)+28800000).toISOString().slice(5,16).replace('T',' ')
const need=t=>t.mode==='waiting'||t.mode==='staff'&&t.sender==='customer'
const label=t=>t.mode==='staff'&&t.sender==='customer'?'待回复':modes[t.mode]
async function request(book,action,data={}){
  const res=await fetch('/desk/'+book,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,action}),signal:AbortSignal.timeout(10000)})
  const body=await res.json()
  if(!res.ok)throw Error(body.error||'读取客服信息失败')
  return body
}
function mark(el,n){
  if(!el)return
  el.textContent=n;el.style.display=n?'':'none'
}
async function deskBadge(book){
  const el=document.getElementById('deskBadge')
  if(!el)return
  try{mark(el,(await request(book,'badge')).count)}catch{}
}
let stop,state
function closeDesk(){stop?.();stop=null}
function mountDesk({book,esc,icon,panel,confirmBox,msg,warn,orders,no}){
  const references=new Map(orders.filter(o=>o.web).map(o=>[no(o),o.id]))
  const orderLink=m=>references.has(m.orderNo)?` · <button class="link" data-act="detail" data-id="${references.get(m.orderNo)}">${esc(m.orderNo)}</button>`:''
  const host=document.getElementById('view'),actions=document.getElementById('deskActions')
  if(!state||state.book!==book)state={book,id:0,tab:'chat',filter:'all',drafts:new Map()}
  const s=state,$=q=>host.querySelector(q),ask=(action,data)=>request(book,action,data)
  let closed=false,fetching=false,busy=false,threads=[],faqs=[],view=null,seq=0
  const btn=(key,title,ic='',cls='')=>`<button type="button" data-desk="${key}" class="${cls}">${ic?icon(ic,16):''}${title}</button>`
  const active=()=>threads.find(t=>t.id===s.id)
  function render(){
    actions.innerHTML=btn('chat','顾客会话','Users',s.tab==='chat'?'primary':'')+btn('faq','常见问题','BookOpen',s.tab==='faq'?'primary':'')
    host.innerHTML=`<div class="dsError" role="status"></div>`+(s.tab==='faq'?`<section class="dsFaq">
      <div class="dsLine"><h2>常见问题</h2>${btn('new','新增问题','Plus','primary')}</div>
      <p>填写通用答复和常用问法。价格、库存和订单进度由系统实时查询，请勿在这里填写顾客资料。</p>
      <div class="dsQuestions"></div></section>`:`<div class="dsBoard"><section class="dsInbox">
      <div class="dsFilter"><h2>会话列表</h2><select aria-label="筛选会话"><option value="all">全部会话</option><option value="need">待处理</option><option value="staff">人工接待</option><option value="auto">AI 接待</option></select></div>
      <div class="dsThreads"></div></section><section class="dsTalk"></section></div>`)
    if(s.tab==='faq')questions()
    else{
      $('.dsFilter select').value=s.filter
      $('.dsFilter select').onchange=e=>{s.filter=e.target.value;s.id=0;list()}
      list()
    }
  }
  function questions(){
    $('.dsQuestions').innerHTML=faqs.map(f=>`<div class="dsQ">
      <div class="dsLine"><b>${esc(f.question)}</b><span class="dsTag ${f.enabled?'auto':''}">${f.enabled?'已启用':'已停用'}</span></div>
      <p>${esc(f.answer)}</p><small>相似问法　${esc(f.keywords)||'未填写'}</small>
      <div class="actions">${btn('edit:'+f.id,'编辑','Pencil','link')}${btn('toggle:'+f.id,f.enabled?'停用':'启用','','link')}${btn('remove:'+f.id,'删除','','link danger')}</div>
    </div>`).join('')||'<div class="dsBlank">暂未添加常见问题。可先录入付款方式、预订须知等通用答复。</div>'
  }
  function list(){
    const rows=threads.filter(t=>s.filter==='all'||(s.filter==='need'?need(t):t.mode===s.filter))
    if(!rows.find(t=>t.id===s.id))s.id=rows[0]?.id||0
    $('.dsThreads').innerHTML=rows.map(t=>`<button class="dsRow" data-desk="open:${t.id}" aria-pressed="${t.id===s.id}">
      <span class="dsLine"><b>${channel(t)} #${t.id}</b><span class="dsTag ${need(t)?'waiting':t.mode}">${label(t)}</span></span>
      <span class="dsSnippet">${esc(t.text)}</span><small>${time(t.created)} · ${names[t.sender]}</small></button>`).join('')||'<div class="dsBlank">暂无匹配的会话</div>'
    const t=active()
    if(!t){
      ++seq;view=null
      $('.dsTalk').innerHTML=`<div class="dsBlank">${icon('BookOpen',28)}<h2>暂无会话</h2><p>顾客从网页或微信小程序发来消息后，会话将显示在这里。</p></div>`
    }else if(view?.id!==s.id||view.last!==t.last)read()
    else display(view)
  }
  function display(data,earlier=false){
    const t=active()
    if(!t||s.tab!=='chat')return
    const room=$('.dsTalk'),same=room.dataset.id===String(t.id)&&room.dataset.mode===data.mode
    if(!same){
      room.dataset.id=t.id;room.dataset.mode=data.mode
      room.innerHTML=`<div class="dsTitle"><div><h2>${channel(t)} #${t.id}</h2><small>${modes[data.mode]} · ${book.startsWith('demo')?'演示':'正式'}账本</small></div>
        ${data.mode==='staff'?btn('resume','结束接待'):btn('take','接管会话','UserRound','primary')}</div>
        <div class="dsLog" role="log"></div><div class="dsBottom">${data.mode==='staff'?`<textarea maxlength="1000" rows="3" placeholder="输入回复，按 Ctrl + Enter 发送" aria-label="回复内容">${esc(s.drafts.get(t.id)||'')}</textarea>
        <div class="dsLine"><small>发送后顾客可见，结束接待后恢复 AI</small>${btn('reply','发送回复','ArrowRight','primary')}</div>`:
        data.mode==='waiting'?'顾客已申请人工，AI 暂停回复。请先接管会话。':'AI 正在接待。接管后由你回复，AI 会暂停。'}</div>`
    }
    const log=$('.dsLog'),old=log.scrollHeight,top=log.scrollTop
    log.innerHTML=(data.more?btn('older','加载更早消息','','link'):'')+data.messages.map(m=>`<div class="dsMsg ${m.sender}">
      <small>${names[m.sender]}　${time(m.created)}${orderLink(m)}</small><p>${esc(m.text)}</p></div>`).join('')
    log.scrollTop=earlier?top+log.scrollHeight-old:log.scrollHeight
  }
  function fail(e){if(!closed)$('.dsError').textContent=e.message+'，请刷新或稍后重试。'}
  async function read(earlier=false){
    const id=s.id,n=++seq
    if(!earlier&&view?.id!==id){
      const room=$('.dsTalk');delete room.dataset.id;room.innerHTML='<div class="dsBlank">正在加载…</div>'
    }
    try{
      const d=await ask('read',{id,before:earlier?view.messages[0].id:undefined})
      if(closed||id!==s.id||n!==seq||s.tab!=='chat')return
      if(earlier){view.messages=d.messages.concat(view.messages);view.more=d.more}
      else view={id,...d}
      display(view,earlier)
    }catch(e){fail(e)}
  }
  async function refresh(force=false){
    if(closed||fetching||busy)return
    fetching=true
    try{
      const d=await ask('list')
      if(closed)return
      const update=force||JSON.stringify(threads)!==JSON.stringify(d.threads)
      const faqChanged=force||JSON.stringify(faqs)!==JSON.stringify(d.faqs)
      threads=d.threads;faqs=d.faqs
      mark(document.getElementById('deskBadge'),threads.filter(need).length)
      if(s.tab==='chat'&&update)list()
      if(s.tab==='faq'&&faqChanged)questions()
    }catch(e){fail(e)}
    finally{fetching=false}
  }
  async function saveFaq(body,remove=false){
    try{
      const data=await ask(remove?'remove':'faq',body)
      document.getElementById('drawer').close()
      document.getElementById('ask').close()
      if(closed)return
      faqs=data.faqs;questions();msg(remove?'已删除问题':'已更新常见问题')
    }catch(e){warn(e.message)}
  }
  function edit(f={}){
    panel(f.id?'编辑常见问题':'新增常见问题',`<div class="formgrid">
      <label class="field wide">问题<input name="question" maxlength="80" placeholder="例如，怎么付款？" value="${esc(f.question)}" required></label>
      <label class="field wide">相似问法（用逗号分隔）<input name="keywords" maxlength="200" value="${esc(f.keywords)}" placeholder="怎么付钱，如何支付"></label>
      <label class="field wide">对顾客的答复<textarea required name="answer" rows="6" maxlength="800">${esc(f.answer)}</textarea></label>
      <label class="check wide"><input type="checkbox" name="enabled" ${f.enabled===0?'':'checked'}>启用自动回复</label>
      </div>`,v=>saveFaq({...v,enabled:!!v.enabled,id:f.id,version:f.version}),'保存问题')
  }
  async function click(e){
    const b=e.target.closest('[data-desk]')
    if(!b||busy)return
    const [a,id]=b.dataset.desk.split(':')
    $('.dsError').textContent=''
    if(['faq','chat'].includes(a)){s.tab=a;render();return refresh(true)}
    if(a==='open'){s.id=+id;list();return}
    if(a==='new')return edit()
    const f=faqs.find(x=>x.id===+id)
    if(a==='edit')return edit(f)
    if(a==='toggle')return saveFaq({...f,enabled:!f.enabled})
    if(a==='remove')return confirmBox('删除常见问题','删除后新咨询不再使用这条答复，旧聊天记录会保留。',()=>saveFaq(f,true),'删除',true)
    if(!view||view.id!==s.id)return
    if(a==='older')return read(true)
    const text=$('.dsBottom textarea')?.value.trim()
    if(a==='reply'&&!text)return msg('请先输入回复内容')
    if(a==='resume'&&!window.confirm('结束这次人工接待，后续消息恢复 AI 回复？'))return
    const thread=s.id
    busy=true;++seq
    try{
      const d=await ask(a,{id:thread,last:view.last,text})
      if(a==='reply'||a==='resume')s.drafts.delete(thread)
      if(closed)return
      if(a==='take'&&s.filter!=='all'){
        s.filter='staff';$('.dsFilter select').value='staff'
      }
      view={id:thread,...d}
      if(a==='reply')$('.dsBottom textarea').value=''
      display(view)
    }catch(e){fail(e)}
    finally{busy=false;refresh(true)}
  }
  const input=e=>{if(e.target.matches('.dsBottom textarea'))s.drafts.set(s.id,e.target.value)}
  const key=e=>{if(e.ctrlKey&&e.key==='Enter'&&e.target.matches('.dsBottom textarea'))$('.dsBottom [data-desk=reply]').click()}
  host.addEventListener('click',click);actions.addEventListener('click',click)
  host.addEventListener('input',input);host.addEventListener('keydown',key)
  const timer=setInterval(()=>{if(!document.hidden)refresh()},3000)
  stop=()=>{
    closed=true;clearInterval(timer);host.removeEventListener('click',click);actions.removeEventListener('click',click)
    host.removeEventListener('input',input);host.removeEventListener('keydown',key)
  }
  render();refresh(true)
}
export {deskBadge,mountDesk,closeDesk}

