import {icon as I} from './icons.js'
const original=window.fetch.bind(window),app=document.getElementById('app')
const key='xlxAdminSession'
function lock(){sessionStorage.removeItem(key);document.body.hidden=true;location.reload()}
window.fetch=async(url,config={})=>{
  const local=new URL(url,location.href).origin===location.origin,token=sessionStorage.getItem(key)
  if(!local||!token)return original(url,config)
  const headers=new Headers(config.headers)
  headers.set('Authorization','Bearer '+token)
  const res=await original(url,{...config,headers})
  if(res.status===401&&url!=='/session'&&token===sessionStorage.getItem(key))lock()
  return res
}
export async function post(path,data){
  const res=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
  const body=await res.json()
  if(!res.ok)throw Error(body.error||'操作失败')
  return body
}
export const team=x=>post('/team',x)
const auth=x=>post('/session',x)
export const h=v=>String(v??'').replace(/[<>&"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const input=(label,k,v='',extra='')=>`<label class="field">${label}<input name="${k}" value="${h(v)}" ${extra}></label>`
const pwd=(label,k='password',old=false)=>input(label,k,'',`type="password" minlength="10" maxlength="128" required autocomplete="${old?'current-password':'new-password'}"`)
export const stamp=t=>t?new Date(new Date(t).getTime()+28800000).toISOString().slice(0,19).replace('T',' '):'—'
export const tag=b=>/^(demo|live)\d*$/.test(b)?(b.startsWith('live')?'正式':'演示')+'账本'+(b.match(/\d+$/)?.[0]||''):'系统'
async function readSession(){
  if(!['31186','32186'].includes(location.port))return auth({action:'state'})
  for(let i=0;i<10;i++){
    try{
      const r=await fetch('/session',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"action":"state"}'})
      if(r.status<500)return await r.json()
    }catch{}
    app.textContent='机房正在切换，正在恢复登录状态…'
    await new Promise(resolve=>setTimeout(resolve,1000))
  }
  return auth({action:'state'})
}
export const state=await readSession()
export const me=state.user
const changeBody=()=>pwd('当前密码','old',true)+pwd('新密码 · 至少 10 位')+pwd('确认新密码','confirm')
function submit(form,fn){
  form.onsubmit=async e=>{
    e.preventDefault()
    const v=Object.fromEntries(new FormData(form)),b=form.querySelector('[type=submit]'),err=form.querySelector('.err')
    if(b.disabled)return
    b.disabled=true;err.textContent=''
    try{
      if(v.confirm!==undefined&&v.password!==v.confirm)throw Error('两次输入的密码不一致')
      await fn(v)
    }catch(e){err.textContent=e.message}
    finally{b.disabled=false}
  }
}
async function change(v){await auth({action:'password',old:v.old,password:v.password});lock()}
async function logout(){try{await auth({action:'logout'})}finally{lock()}}
function enter(){
  const setup=state.setup,renew=me?.renew
  const title=setup?'创建店主账号':renew?'更换临时密码':'登录管理后台'
  app.innerHTML=`<div class="xlSign"><form><div class="xlLogo"><img src="/logo.svg" alt="">乡里鲜</div>
  <h1>${state.regions?'跨机房演练 · ':state.hosts?'跨服务器演练 · ':state.mesh?'分布式演练 · ':state.trio?'三机演练 · ':state.lab?'双机演练 · ':''}${title}</h1><p>${state.lab?'演练站使用独立测试账号，不与本机管理后台共用。':setup?'首次使用，由店主本人设置。这一账号管理演示和正式两个账本。':renew?'欢迎，'+h(me.name)+'。请在下方输入临时密码，并设置自己的新密码。':'请使用店主或员工账号登录。'}</p>
  ${renew?changeBody():input('登录账号','login','','autocomplete="username" minlength="3" maxlength="32" required placeholder="字母或数字开头，至少 3 位"')+
  (setup?input('店主姓名','name','','required maxlength="32"'):'')+pwd(setup?'密码 · 至少 10 位':'密码','password',!setup)+(setup?pwd('确认密码','confirm'):'')}
  <div role="alert" class="err"></div><button class="primary" type="submit">${setup?'创建并进入后台':renew?'保存并重新登录':'登录'}</button>
  ${renew?'<button class="link" type="button" id="exit">切换账号</button>':''}
  <small>本机服务　·　${setup?'请妥善保管店主密码':'登录有效期 8 小时'}</small></form></div>`
  if(renew)document.getElementById('exit').onclick=logout
  submit(app.querySelector('form'),async v=>{
    if(renew)return change(v)
    const result=await auth({...v,action:setup?'setup':'login'})
    sessionStorage.setItem(key,result.token);location.reload()
  })
}
export const profile=()=>`<button class="bookbtn xlWho" type="button" data-session="profile" title="个人信息与退出登录"><span class="avatar">${I('UserRound',16)}</span><span>${h(me.name)}</span>${I('ChevronDown',13)}</button>`
function settings(){
  const d=document.getElementById('drawer')
  d.className='xlAccount'
  d.innerHTML=`<form><div class="modalhead"><h2>我的账号</h2><button class="mini" type="button" data-session="close">${I('X',18)}</button></div>
  <div class="inner"><b>${h(me.name)}　${h(me.login)}</b><p>${h(me.roleName)} · ${me.owner?'所有账本':tag(me.book)}</p>
  <h3>修改密码</h3><div class="xlFields">${changeBody()}</div></div><div class="err"></div>
  <div class="footer"><button type="button" class="link danger" data-session="exit">退出登录</button><button class="primary" type="submit">修改并重新登录</button></div></form>`
  submit(d.querySelector('form'),change);d.showModal()
}
if(!me||me.renew)enter()
else{
  document.addEventListener('click',e=>{
    const a=e.target.closest('[data-session]')?.dataset.session
    if(a==='profile')settings()
    if(a==='exit')logout()
    if(a==='close')document.getElementById('drawer').close()
  })
  const check=async()=>{try{if((await auth({action:'state'})).user?.id!==me.id)lock()}catch{}}
  setInterval(check,15000)
  window.addEventListener('focus',check)
  window.addEventListener('pageshow',e=>{if(e.persisted)check()})
  if(me.owner&&/^#query\/(?:demo|live)\d*$/.test(location.hash))import('./quick.js')
  else if(me.owner)import('./app.js')
  else import('./work.js')
}
