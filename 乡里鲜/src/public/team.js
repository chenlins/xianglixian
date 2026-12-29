import {state,me,h,team,input,tag,stamp} from './session.js'
import {icon as I} from './icons.js'
import {stages} from './domain.js'
const $=(q,p=document)=>p.querySelector(q)
const btn=(a,t,cls='link')=>`<button type="button" data-team="${a}" class="${cls}">${t}</button>`
const opt=(id,label,c)=>`<option value="${h(id)}" ${String(id)===String(c)?'selected':''}>${h(label)}</option>`
const pick=(key,label,options)=>`<label class="field">${label}<select name="${key}" required>${options}</select></label>`
const verbs={r:'查看',c:'新增',u:'修改',d:'删除'}
const sensitive=['profit','cash','transfer','purchase','payout','expenses','daily']
const names={personal:'仅限员工登录',name:'名称',login:'账号',orderId:'订单编号',date:'日期',roles:'角色',role:'角色编号',rights:'权限',stores:'门店',customers:'客户',orders:'订单',phone:'电话',customer:'客户姓名',customerId:'客户编号',store:'门店编号',enabled:'启用',renew:'待改密',book:'账本',status:'状态',lines:'商品行',note:'备注',qty:'数量',price:'售价',cost:'进价',amount:'金额',returned:'已退金额',expenses:'日常支出',suppliers:'供应商',funds:'资金变动',lots:'库存批次',trips:'配送车次',campaigns:'团购',purchases:'采购单',storeBills:'门店结算单',movements:'库存流水',materials:'包装耗材',supplyMoves:'耗材流水',requests:'售后申请',services:'售后',earning:'佣金',community:'小区',actual:'实点',expected:'账面',ver:'版本',last:'上次登录',events:'记录',account:'资金账户',id:'编号',unit:'单位',batch:'批次',kind:'类型',category:'分类',pickup:'提货',quality:'质检',visits:'回访',rules:'规则',payments:'付款',rate:'佣金率',piece:'提货费',cash:'实付',...Object.fromEntries(state.catalog.map(x=>[x.key,x.name]))}
const label=k=>k.replace(/[a-zA-Z]+/g,w=>Object.hasOwn(names,w)?names[w]:w)
const renderValue=(v,k)=>{
  if(v==null)return '—'
  if(typeof v==='boolean')return v?'是':'否'
  if(typeof v==='object')return JSON.stringify(v,(k,z)=>typeof z==="string"&&Object.hasOwn(stages,z)?stages[z]:z,2)
  if(/^rights\./.test(k))return [...v].map(a=>verbs[a]).join('、')
  if(Object.hasOwn(stages,v))return stages[v]
  if(typeof v==='number'&&/\.(price|cost|returned|amount|actual|expected|opening|cash|piece|net|paid|fee)$/.test(k))return '¥'+(v/100).toFixed(2)
  return String(v)||'（空）'
}
const tabs=[['users','员工账号'],['roles','角色权限'],['logs','操作日志']]
let active='users',filter={},cursors=[],q=''
export async function mountTeam({book,panel,drawer,msg,warn,confirmBox,table}){
  const host=$('#view'),bar=$('#teamActions')
  host.innerHTML='<section class="blank">正在读取员工资料…</section>'
  let dir,ticket=0
  const roleName=id=>dir.roles.find(r=>r.id===id)?.name||'店主'
  const scope=u=>u.owner||!u.stores?'全部门店':u.stores.map(id=>dir.shops[u.book].find(s=>s.id===id)?.name||'待复核 #'+id).join('、')||'待重新授权'
  const group=(key,title)=>btn('tab:'+key,title,active===key?'chosen':'')
  function draw(){
    const logs=active==='logs'
    const rows=active==='users'?dir.users:dir.roles
    bar.innerHTML=(active==='users'?btn('points','门店登录方式',''):'')+btn('refresh',I('RefreshCw',15)+'刷新','')+(logs?'':btn(active==='users'?'user':'role',I('Plus',17)+(active==='users'?'新增员工':'新建角色'),'primary'))
    host.innerHTML=`<section class="xlTeam"><div class="bar"><div class="tabs">${tabs.map(t=>group(...t)).join('')}</div>
    <small>${logs?'按北京时间记录　·　仅店主可查阅':active==='users'?'已启用 '+rows.filter(x=>x.enabled).length+' 人　·　共 '+rows.length+' 人':'共 '+rows.length+' 个角色　·　权限变更后需重新登录'}</small></div>
    ${logs?logFilters():`<div class="xlSearch"><input type="search" id="xlFind" aria-label="查找" placeholder="${active==='users'?'按姓名、账号、角色或门店查找':'查找角色名称'}" value="${h(q)}"><small>${active==='users'?'员工只能进入指定账本，店主可管理全部账本。':'指定门店时自动限制跨店功能，编辑角色可查看适用范围。'}</small></div>`}
    <div id="xlRows"></div></section>`
    if(logs){
      $('#xlQuery').onsubmit=e=>{e.preventDefault();filter=Object.fromEntries(new FormData(e.target));cursors=[];logsPage()}
      logsPage()
    }else{
      $('#xlFind').oninput=e=>{q=e.target.value;list()}
      list()
    }
  }
  function list(){
    const find=s=>s.toLowerCase().includes(q.trim().toLowerCase())
    $('#xlRows').innerHTML=active==='users'?table(['姓名 / 登录账号','角色','账本与门店','状态','上次登录','操作'],dir.users.filter(u=>find([u.name,u.login,roleName(u.role),scope(u)].join(' '))).map(u=>`<tr>
    <td><b>${h(u.name)}</b>${u.id===me.id?' <small>本人</small>':''}<small class="block">${h(u.login)}</small></td>
    <td>${h(roleName(u.role))}</td><td class="xlWrap">${u.role?h(dir.names[u.book])+' · '+tag(u.book):'所有账本'}<small class="block">${h(scope(u))}</small></td>
    <td><span class="badge ${!u.enabled?'cancel':u.renew?'unpaid':'done'}">${!u.enabled?'已停用':u.renew?'待改密':'已启用'}</span></td><td>${stamp(u.last)}</td>
    <td>${u.role?btn('user:'+u.id,'编辑')+btn('reset:'+u.id,'重置密码')+btn('toggle:'+u.id,u.enabled?'停用':'启用',u.enabled?'link danger':'link'):''}${btn('by:'+u.id,'日志')}</td></tr>`)):
    table(['角色名称','人数','可查看功能','敏感权限','操作'],dir.roles.filter(r=>find(r.name)).map(r=>{
      const count=dir.users.filter(u=>u.role===r.id).length
      const skills=state.catalog.filter(c=>r.rights[c.key])
      return `<tr><td><b>${h(r.name)}</b></td><td>${count}</td><td class="xlWrap">${skills.filter(c=>!sensitive.includes(c.key)).map(c=>c.name).join('、')||'—'}</td><td class="xlWrap amber">${skills.filter(c=>sensitive.includes(c.key)).map(c=>c.name).join('、')||'—'}</td>
      <td>${btn('role:'+r.id,'编辑')+btn('clone:'+r.id,'复制')+(count?'':btn('remove:'+r.id,'删除','link danger'))}</td></tr>`
    }))
  }
  const temporary=()=>input('临时密码 · 首次登录须更换','password','','type="password" minlength="10" maxlength="128" autocomplete="new-password" required')
  function member(u={}){
    panel(u.id?'编辑员工':'新增员工',`<div class="formgrid">
    ${input('员工姓名','name',u.name,'maxlength="32" required')+input('登录账号','login',u.login,u.id?'disabled':'minlength="3" maxlength="32" required autocomplete="off"')}
    ${!u.id?'<div class="wide">'+temporary()+'</div>':''}
    ${pick('role','角色',opt('','请选择角色','')+dir.roles.map(r=>opt(r.id,r.name,u.role)).join(''))}
    ${pick('book','允许访问的账本',Object.keys(dir.shops).map(b=>opt(b,dir.names[b]+' · '+tag(b),u.book||book)).join(''))}</div>
    <h3>数据范围</h3><div class="xlLine"><label><input type="radio" name="scope" value="some" ${u.stores===null?'':'checked'}> 指定门店</label><label><input type="radio" name="scope" value="all" ${u.stores===null?'checked':''}> 全部门店及全局业务</label></div>
    <div id="xlShops"></div><h3>实际可用功能</h3><div id="xlPreview" class="xlHelp"></div>`,(v,f)=>save({action:'user',id:u.id,ver:u.ver,...v,role:+v.role,stores:v.scope==='all'?null:new FormData(f).getAll('shop').map(Number)}))
    const f=$('form',drawer),shops=$('#xlShops')
    function preview(){
      const all=f.scope.value==='all'
      shops.hidden=all
      const role=dir.roles.find(r=>r.id===+f.elements.namedItem('role').value)
      $('#xlPreview').innerHTML=role?state.catalog.flatMap(c=>{
        const rights=[...(role.rights[c.key]||'')].filter(v=>(all?c.all:c.local).includes(v))
        return rights.length?[c.name+'（'+rights.map(v=>verbs[v]).join('、')+'）']:[]
      }).join('，')||'此范围无可用功能，请调整角色或范围。':'请选择角色。'
    }
    function options(){
      shops.innerHTML='<div class="xlLine xlShops">'+(dir.shops[f.book.value].map(s=>`<label><input type="checkbox" name="shop" value="${s.id}" ${u.book===f.book.value&&u.stores?.includes(s.id)?'checked':''}> ${h(s.name)}</label>`).join('')||'<small>当前账本暂无门店，请先在门店管理中添加。</small>')+'</div>';preview()
    }
    f.onchange=e=>e.target.name==='book'?options():preview()
    options()
  }
  function matrix(r={},clone=false){
    panel(!r.id||clone?'新建角色':'编辑角色',input('角色名称','name',(r.name||'')+(clone?'副本':''),'required maxlength="32"')+
    `<p class="xlHelp">指定门店的员工只保留最右列所列操作。修改包含业务处理，例如确认收款、登记退款或采购付款。采购与结算可见本业务单价或应付金额。</p>
    <div class="xlMatrix"><table><thead><tr><th>功能</th>${Object.values(verbs).map(t=>'<th>'+t+'</th>').join('')}<th>限定门店时</th></tr></thead>
    <tbody>${state.catalog.map(c=>`<tr><td class="${sensitive.includes(c.key)?'amber':''}">${c.name}</td>${Object.entries(verbs).map(([v,label])=>`<td>${c.all.includes(v)?`<input type="checkbox" data-cap="${c.key}" name="${c.key}" value="${v}" aria-label="${c.name} · ${label}" ${r.rights?.[c.key]?.includes(v)?'checked':''}>`:'—'}</td>`).join('')}<td><small>${[...c.local].map(v=>verbs[v]).join('、')||'不可用'}</small></td></tr>`).join('')}</tbody></table></div>
    <p class="xlHelp">资金流水的修改权限用于每日对账。转账须另勾选账户转账的修改权限。经营日报包含利润数据。员工与权限、完整日志、账本备份和访问码仅店主可用。</p>`,
    (v,f)=>{
      const data=new FormData(f)
      const rights=Object.fromEntries(state.catalog.map(c=>[c.key,data.getAll(c.key).join('')]).filter(x=>x[1]))
      save({action:'role',id:clone?undefined:r.id,ver:r.ver,name:v.name,rights})
    },'保存权限','',true)
    $('.xlMatrix').onchange=e=>{
      const t=e.target,k=t.name
      const set=(key,x)=>drawer.querySelectorAll('[data-cap="'+key+'"]').forEach(b=>{if(!x||b.value==='r')b.checked=x})
      if(t.checked){
        set(k,true)
        if(k==='transfer')set('cash',true)
        if(k==='daily')set('profit',true)
        if(k==='care')set('customers',true)
      }else if(t.value==='r'){
        set(k,false)
        if(k==='cash')set('transfer',false)
        if(k==='profit')set('daily',false)
        if(k==='customers')set('care',false)
      }
    }
  }
  function logFilters(){
    return `<form id="xlQuery" class="xlLine">
    <input type="search" placeholder="姓名、操作或编号" name="search" aria-label="搜索日志" value="${h(filter.search)}" maxlength="80">
    <select name="actor" aria-label="操作人">${opt('','全部人员',filter.actor)+dir.users.map(u=>opt(u.id,u.name+' · '+u.login,filter.actor)).join('')}</select>
    <select name="book" aria-label="筛选账本">${opt('','全部账本',filter.book)+[...Object.keys(dir.shops),'system'].map(k=>opt(k,(dir.names[k]?dir.names[k]+' · ':'')+tag(k),filter.book)).join('')}</select>
    <input type="date" name="from" aria-label="起始日期" value="${h(filter.from)}"> 至 <input type="date" name="to" aria-label="截止日期" value="${h(filter.to)}">
    <button type="submit" class="primary">查询</button>${btn('clear','重置')}</form>`
  }
  async function logsPage(){
    const n=++ticket
    try{
      const {rows,more}=await team({action:'logs',...filter,before:cursors.at(-1)})
      if(ticket!==n||active!=='logs'||!host.isConnected||!$('#xlRows'))return
      $('#xlRows').innerHTML=table(['操作时间','操作人 / 来源','账本','操作','关联编号',''],rows.map(r=>`<tr><td>${stamp(r.at)}</td><td>${h(r.who)}</td><td>${tag(r.book)}</td><td><b>${h(r.event)}</b></td><td class="xlWrap">${h(r.ref)||'—'}</td><td>${btn('detail:'+r.id,'查看详情')}</td></tr>`))+
      `<div class="bar"><small>第 ${cursors.length+1} 页　·　当前 ${rows.length} 条</small><div class="actions">${cursors.length?btn('prev','上一页',''):''}${more?btn('next:'+rows.at(-1).id,'下一页',''):''}</div></div>`
    }catch(e){warn(e.message)}
  }
  async function details(id){
    const r=await team({action:'detail',id})
    const body=`<div class="xlMeta"><b>${h(r.event)}　${h(r.ref)}</b><p>${h(r.who)}　·　${stamp(r.at)}　·　${tag(r.book)} ${r.rev?'v'+r.rev:''}</p></div>`+
      (r.detail.length?`<p class="xlHelp">共 ${r.detail.length} 处变化。原始记录中的金额以分为单位，密码、会话及提货凭据已排除。</p>
      <div class="xlDiff"><b>变更字段</b><b>修改前</b><b>修改后</b>${r.detail.map(d=>`<span>${h(label(d.field))}<small class="block">${h(d.field)}</small></span><pre>${h(renderValue(d.before,d.field))}</pre><pre>${h(renderValue(d.after,d.field))}</pre>`).join('')}</div>`:'<p class="xlHelp">此操作不涉及业务字段变更。</p>')
    panel('操作日志 #'+id,body,null,'','',true)
  }
  let busy=false
  async function save(x){
    if(busy)return
    busy=true
    try{
      await team(x)
      $('#ask').close();drawer.close();msg('已保存，相关账号的权限已更新')
      q='';await refresh()
    }catch(e){warn(e.message)}finally{busy=false}
  }
  const click=async e=>{
    const key=e.target.closest('[data-team]')?.dataset.team
    if(!key)return
    const [a,k]=key.split(':'),id=+k,u=dir.users.find(x=>x.id===id),r=dir.roles.find(x=>x.id===id)
    try{
      if(a==='refresh')return refresh()
      if(a==='points'){
        const points=dir.shops[book]
        panel('门店登录方式 · '+tag(book),'<p class="xlHelp">勾选后，网页和微信门店端必须使用员工账号，旧访问码立即失效。首次登录需在后台修改临时密码。取消勾选会恢复原有登录方式，正式门店将换用新访问码。</p>'+
          '<div class="xlFields">'+(points.map(s=>'<label class="xlCheck"><input type="checkbox" name="point" value="'+s.id+'" '+(s.personal?'checked':'')+'> '+h(s.name)+' · 仅限员工登录</label>').join('')||'当前账本暂无门店')+'</div>',points.length?(v,f)=>{
            const selected=new FormData(f).getAll('point').map(Number)
            return save({action:'points',book,changes:points.filter(s=>s.personal!==selected.includes(s.id)).map(s=>({store:s.id,personal:!s.personal}))})
          }:null)
        return
      }
      if(a==='tab'){q='';active=k;return draw()}
      if(a==='user')return member(u)
      if(a==='reset')return panel('重置密码 · '+h(u.name),temporary()+'<p class="xlHelp">原会话立即失效。请单独告知员工临时密码。</p>',v=>save({action:'reset',id,ver:u.ver,...v}))
      if(a==='toggle'||a==='remove'){
        const what=a==='remove'?'删除角色':u.enabled?'停用账号':'启用账号'
        return confirmBox(what,'确认'+what+'「'+h(a==='remove'?r.name:u.name)+'」？',()=>save({action:a,id,ver:(a==='remove'?r:u).ver}),'确认',a==='remove'||!!u.enabled)
      }
      if(a==='role'||a==='clone')return matrix(r,a==='clone')
      if(a==='by'||a==='clear'){active='logs';cursors=[];filter=a==='by'?{actor:id}:{};draw()}
      if(a==='prev'||a==='next'){a==='prev'?cursors.pop():cursors.push(id);logsPage()}
      if(a==='detail')await details(id)
    }catch(e){warn(e.message)}
  }
  async function refresh(){
    try{dir=await team({action:'list'});if(host.isConnected&&bar.isConnected)draw()}catch(e){warn(e.message)}
  }
  bar.onclick=click
  host.onclick=click
  await refresh()
}
