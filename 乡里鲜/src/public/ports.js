import {app,I,brand,h} from './portal.js'
const book=/^live\d+$/.test(localStorage.xlxBook)?localStorage.xlxBook:'live'
const access=await fetch('/access/'+book,{headers:{authorization:'Bearer '+(sessionStorage.xlxAdminSession||'')}})
if(!access.ok){
  app.innerHTML=brand('本机入口','<a class="text" href="/">返回后台</a>')+'<section class="wrap narrow"><h1>店主验证</h1><p>门店访问码仅限店主查看。请在本标签页登录后打开三端入口。</p><a class="solid" href="/#books">登录管理后台</a></section>'
}else{
const {ports,stores,account}=await access.json()
const link=(role,live=false)=>`http://127.0.0.1:${ports[role]}/${role==='admin'?'':live?book:/^demo\d+$/.test(localStorage.xlxBook)?localStorage.xlxBook:''}`
app.innerHTML=brand('本机入口','<a class="text" href="/">返回后台</a>')+
`<section class="wrap narrow"><h1>三端联动试用</h1>
<p>各端共用本机账本。演示和正式数据分开，请在后台切到对应账本。</p>
${['用户端','管理后台','自提门店端'].map((title,i)=>{
  const role=['customer','admin','store'][i]
  return `<div class="bill"><h3>${I(['ShoppingBag','LayoutDashboard','Store'][i])} ${title}</h3>
  <p>${['选商品、提交预订，到货后出示提货码。','确认线下收款，在订单管理或门店分货页完成分货。','选择同一家店，核对到货数量，再输入顾客的提货码。'][i]}</p>
  <div class="tools"><a class="solid" href="${link(role)}${i===1?'#orders':''}" target="_blank" rel="noopener">${i===1?'打开订单管理':'演示试用'} ${I('ArrowUpRight')}</a>
  ${i===1?'':`<a class="outline" href="${link(role,true)}" target="_blank" rel="noopener">正式账本 ${I('ArrowUpRight')}</a>`}</div></div>`
}).join('')}
<div class="bill"><h3>微信小程序</h3><p>${h(account)}</p><p>在开发者工具导入项目的 wechat 目录。可直接用“进入本机演示”试单。测试号密钥只填在服务端 data/wechat.json 的 secret 字段，保存后重新登录。</p><div class="tools"><a class="outline" href="http://127.0.0.1:${ports.wechat}/health" target="_blank" rel="noopener">检查小程序服务</a><a class="outline" href="/#requests">售后与异常</a></div></div>
<div class="bill"><h3>正式门店访问码</h3><p>仅向对应店员提供本店访问码。恢复正式账本后重新生成。</p>
${stores.map(s=>`<details><summary>${h(s.name)} · 查看访问码</summary><p><code>${s.access}</code></p></details>`).join('')||'<p>没有使用访问码的正式门店。启用员工登录的门店请使用个人账号。</p>'}</div>
<p>当前服务仅供这台电脑试用。请勿将管理地址或访问码发送给顾客。</p></section>`

}
