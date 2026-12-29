import {pin,I,$,app,panel,book,h,money,day,time,state,badge,btn,iconButton,brand,blank,toast,show,close,warn,run,api,listen,ticket} from './portal.js'
import {lossForm,submitLoss,supportBox,issueForm,issueArgs,withdrawBox} from './portal.js'
import {familyEntry,customerFamily} from './familyshop.js'
import {openChat} from './chat.js'
let chat
const key='xlx-'+book
const promo=new URLSearchParams(location.search).get('promo')||''
const token=localStorage[key+'-id']||crypto.randomUUID()
localStorage[key+'-id']=token
const read=(k,fallback)=>{try{return JSON.parse(localStorage[key+k])??fallback}catch{return fallback}}
let cart=read('-cart',[]),point=read('-point',0),date=read('-date',''),data
let cat='',query='',tab='shop',pick,choice,nonce=localStorage[key+'-nonce']||crypto.randomUUID()
const store=()=>data.stores.find(s=>s.id===point)
const product=id=>data.products.find(p=>p.id===id)
const same=(a,b)=>a.label===b.label&&a.size===b.size
const pack=(s,unit)=>s.size?`${s.size}${unit} / ${s.label}`:`按${s.label}买`
const photo=kind=>`<span class="photo ${h(kind)}">${['chicken','duck','egg','duckegg'].includes(kind)?'':I('Sprout',38)}</span>`
const cost=x=>Math.round(x.price*Math.round(x.count*1000)/1000)
const sum=()=>cart.reduce((n,x)=>n+cost(x),0)
const save=()=>{
  localStorage[key+'-cart']=JSON.stringify(cart)
  localStorage[key+'-point']=point
  localStorage[key+'-date']=JSON.stringify(date)
  nonce=crypto.randomUUID()
  localStorage[key+'-nonce']=nonce
}
const request=(op,args={})=>api(op,{token,date,point,...args,...(promo?{promo}:{}),...(['browse','claimTicket','createInvite'].includes(op)&&localStorage[inviteKey]?{invite:localStorage[inviteKey]}:{})})
const address=()=>store()?h(store().name):'暂未开放自提点'
function accept(d){
  if(!data&&!point&&!cart.length&&d.promotion?.store)point=d.promotion.store
  data=d
  if(!store())point=d.stores[0]?.id||0
  date=data.date
  if(!data.products.some(p=>p.category===cat))cat=''
}
async function load(force=false,initial=false){
  const next=await request('browse')
  $('.chatEntry')?.classList.toggle('newReply',next.staffLast>Number(localStorage[key+'-chatRead']||0))
  const detail=panel.open&&panel.querySelector('[data-form^="detail:"]')
  if(panel.open&&!initial&&!detail)return
  if(!force&&next.arrivalVersion===data?.arrivalVersion&&next.rev===data?.rev&&next.today===data.today&&JSON.stringify(next.campaigns)===JSON.stringify(data.campaigns))return
  accept(next);render()
  if(detail){
    const id=+detail.dataset.form.split(':')[1]
    if(!data.orders.some(o=>o.id===id))return close()
    const top=$('.scroll').scrollTop
    details(id)
    $('.scroll').scrollTop=top
  }
}
const result=x=>product(x.kind)?.specs.find(s=>same(s,x))
function issue(items){
  const totals=new Map()
  for(const x of items){
    const s=result(x),p=product(x.kind)
    if(!s||x.price!==s.price||(x.scaleKey||'')!==(s.scaleKey||''))return '商品或价格有变化，请移除后重新选购'
    if(!Number.isFinite(x.count)||x.count<=0||Math.round(x.count*1000)/1000!==x.count||s.whole&&!Number.isInteger(x.count)||!cost(x))return '请核对数量和规格'
    const total=(totals.get(x.kind)||0)+Math.round(x.count*1000)*(x.size||1)
    totals.set(x.kind,total)
    if(x.count>s.max||p.tracked&&total>Math.round(p.available*1000))return p.name+' 超过可预订数量'
  }
  return items.length>20?'每单最多选 20 种规格':''
}
const gTime=t=>t.replace('T',' ')
const gSpec=x=>(x.presale?'预售 · ':'')+h(x.name)+' · '+(x.size?x.size+h(x.unit)+'/':'')+h(x.label)
const weightNote=o=>o.weight?'<div class="notice"><b>'+h(o.weight.heading)+'</b><br>'+o.weight.details.map(h).join('<br>')+(['back','due'].includes(o.weight.state)?'<br>请联系商家核对差价，结清后再提货。':'')+'</div>':''
const gBadge=o=>o.groupState?'<span class="status paid">'+h(o.groupState)+'</span>':badge(o.status)
function offers(){
  if(!data.campaigns.length)return ''
  return `<section class="campaigns"><h2>社区团购</h2>${data.campaigns.map(g=>`<article>
    <div><b>${h(g.title)}</b><p>${g.open?'已收款 '+g.paid+' / '+g.min+' 份 · '+gTime(g.end)+' 截单':gTime(g.start)+' 开团'} · 每人限 ${g.limit} 份</p>
    <p>${g.items.map(x=>gSpec(x)+' '+money(x.price)).join('　')}</p>
    <small>${gTime(g.pickup)} 起提货 · ${data.stores.filter(s=>g.stores.includes(s.id)).map(s=>h(s.name)).join('、')}</small></div>
    ${btn('join:'+g.id,g.open?'去参团':'即将开团','solid',g.open?'':'disabled')}</article>`).join('')}</section>`
}
function join(g){
  const last=read('-contact',{}),points=data.stores.filter(s=>g.stores.includes(s.id))
  show(h(g.title),`<div class="location"><b>${gTime(g.pickup)} 起提货</b><p>${gTime(g.end)} 截单 · 已收款 ${g.paid}/${g.min} 份 · 每人限 ${g.limit} 份</p></div>
  <label>提货门店<select name="store" required>${points.map(s=>`<option value="${s.id}" ${point===s.id?'selected':''}>${h(s.name)} · ${h(s.address)}</option>`).join('')}</select></label>
  ${g.items.map((x,i)=>`<label class="gItem"><span>${gSpec(x)}<small>${h(x.scaleTip||'')} ${money(x.price)} · 剩余 ${x.max} 份</small></span>
    <input type="number" min="0" step="1" max="${Math.min(g.limit,x.max)}" value="0" name="count${i}" ${x.max?'':'disabled'}></label>`).join('')}
  <div class="fields"><label>提货人<input name="name" maxlength="32" required value="${h(last.name)}"></label>
  <label>手机号<input type="tel" name="phone" pattern="1[3-9][0-9]{9}" required value="${h(last.phone)}" maxlength="11"></label>
  <label>小区（选填）<input name="community" maxlength="50" value="${h(last.community)}"></label></div>
  <p class="notice">请联系商家线下付款，最多预占 ${g.hold} 分钟。逾期或截单未收款自动取消，未成团由商家线下退款。</p>`,
  '<div class="line price"><strong id="gTotal"></strong><button class="solid" id="gSubmit">提交参团</button></div>','join:'+g.id)
  panel.querySelector('form').oninput=()=>{
    const counts=g.items.map((x,i)=>+panel.querySelector('[name=count'+i+']').value||0)
    const n=counts.reduce((a,b)=>a+b,0)
    $('#gTotal').textContent=n+' 份 · '+money(g.items.reduce((v,x,i)=>v+x.price*counts[i],0))
    $('#gSubmit').disabled=!n||n>g.limit||!points.length
  }
  panel.querySelector('form').oninput()
}
function render(){
  app.innerHTML=brand('',iconButton('refresh','RefreshCw','刷新','shopRefresh')+btn('chat:','客服',data.staffLast>Number(localStorage[key+'-chatRead']||0)?'chatEntry newReply':'chatEntry')+btn(tab==='shop'?'orders':'shop',I(tab==='shop'?'ReceiptText':'ShoppingBasket')+(tab==='shop'?'我的订单':'选购商品'),'subtle'))+
    (data.orders.some(o=>o.pickup?.late)?`<section class="wrap narrow ltBanner" role="alert">已有 ${data.orders.filter(o=>o.pickup?.late).length} 笔订单超过提货时间。${btn('orders','查看订单并联系门店','text')}</section>`:'')+
    (tab==='orders'?orders():`<div class="wrap market">
    <section class="pickup"><div>
      <small>${I('MapPin',16)} 自提门店</small>
      ${btn('point',address()+I('ChevronDown',20),'selectPoint')}
      <p>${store()?.address?h(store().address)+' · ':''}到店后凭码提货${pin(store())}</p></div>
      ${btn('point',`${I('CalendarDays',18)} ${date===data.today?'今天 ':''}${day(date)}自提 ${I('ChevronRight',16)}`,'datePick')}
    </section>
    ${data.promotion?`<p class="promoNotice">推荐入口 · ${h(data.promotion.kind)}　可自行选择自提门店</p>`:promo?'<p class="promoNotice">推广入口暂不可用，仍可正常选购</p>':''}
    ${familyEntry(data)}${perks()}${offers()}<div class="line browse"><div class="filters">${['',...new Set(data.products.map(p=>p.category))].map((c,i)=>btn('cat:'+i,h(c||'全部'),cat===c?'active':'')).join('')}</div>
    <label class="search">${I('Search',17)}<input type="search" id="search" value="${h(query)}" placeholder="搜索商品" aria-label="搜索商品"></label></div>
    <div class="grid" id="grid"></div><div class="caption">图片为示意图，实际商品以门店交付为准</div>
    </div><div id="bag"></div>`)
  if(tab==='shop'){
    cards()
    $('#search').oninput=e=>{query=e.target.value;cards()}
  }
}
function cards(){
  const show=data.products.filter(p=>(!cat||p.category===cat)&&p.name.toLowerCase().includes(query.trim().toLowerCase()))
  $('#grid').innerHTML=show.map(p=>{
    const x=p.specs[0],available=x.max>0&&!!store()
    const count=cart.filter(i=>i.kind===p.id).length
    const spec=p.specs.length>1?p.specs.map(y=>y.size?y.size+p.unit+'/'+y.label:'散装').join(' · '):'按'+p.unit+'预订'
    return `<button type="button" data-do="pick:${p.id}" class="product" ${available?'':'disabled'}>
      ${photo(p.id)}<span class="productName">${h(p.name)}</span>
      <span class="muted">${h(x.scaleTip||spec)}</span>
      <span class="line price"><strong>${money(x.price)}<small> / ${h(p.unit)}</small></strong>${available?`<span class="add">${I('Plus',21)}</span>`:'<small>暂不可订</small>'}</span>
      ${count?`<span class="added">${I('Check',14)} 已选${count>1?' '+count+' 种':''}</span>`:''}</button>`
  }).join('')||blank('ShoppingBasket','没有找到商品',query?'试试其他名称':'商家还没有上架商品')
  $('#bag').innerHTML=`<div class="wrap line bagbar"><div class="bagInfo">${btn('bag',I('ShoppingBag',23)+`<b>${cart.length}</b>`,'bagIcon','aria-label="打开购物袋"')}
    <div>${cart.length?`<b>${money(sum())}</b><small>共 ${cart.length} 种规格</small>`:'<b>购物袋</b><small>还没有选购商品</small>'}</div></div>
    ${btn('bag','查看购物袋 '+I('ArrowRight',18),'solid',cart.length?'':'disabled')}</div>`
}
function points(){
  show('自提门店与日期',`<label>自提日期<input name="date" type="date" min="${data.today}" max="${data.end}" value="${date}" required></label>
  <h3>选择门店</h3>${data.stores.map(s=>`<label class="radio"><input type="radio" name="point" value="${s.id}" ${s.id===point?'checked':''} required><span><b>${h(s.name)}</b><small>${h(s.address||'到店自提')}</small></span></label>`).join('')||'<p>暂未开放自提点</p>'}`,
  `<button class="solid wide" ${data.stores.length?'':'disabled'}>确认选择</button>`,'point')
}
function picker(id,index=0){
  pick=product(id);choice=index
  const s=pick.specs[choice]
  const qty=cart.find(i=>i.kind===id&&same(i,s))?.count
  const body=`<div class="productInfo">${photo(id)}<div><h3>${h(pick.name)}</h3>
  <strong>${money(s.price)} / ${h(s.label)}</strong><small>${pick.tracked?'可订 '+s.max+h(s.label):'按单预订'}</small></div></div>
  ${s.scaleTip?'<p class="notice">'+h(s.scaleTip)+'。先按预估金额付款，称重后请与商家核对差额。</p>':''}<h3>购买规格</h3><div class="choices">${pick.specs.map((v,i)=>btn('spec:'+i,h(pack(v,pick.unit)),choice===i?'selected':'',v.max?'':'disabled')).join('')}</div>
  <div class="line qtyLine"><label for="count">购买数量（${h(s.label)}）</label>
  <div class="stepper">${iconButton('less','Minus','减少')}<input id="count" aria-label="购买数量" name="count" type="number" inputmode="${s.whole?'numeric':'decimal'}" value="${qty||Math.min(s.max,1)}" min="${s.whole?1:.001}" max="${s.max}" step="${s.whole?1:.001}" required>${iconButton('more','Plus','增加')}</div></div>
  <p id="quantityTip"></p>${btn('productChat','咨询这件商品','text')}`
  show('选规格',body,`<div class="line price"><strong id="subtotal"></strong><button class="solid">${qty?'更新购物袋':'加入购物袋'}</button></div>`,'add')
  $('#count').oninput=recalc
  recalc()
}
function recalc(){
  const v=$('#count').valueAsNumber||0,s=pick.specs[choice]
  $('#subtotal').textContent=money(cost({...s,count:v}))
  $('#quantityTip').textContent=s.size?'共 '+Math.round(v*s.size*1000)/1000+pick.unit:''
}
function itemList(edit){
  return cart.map((x,i)=>`<div class="cartRow">${photo(x.kind)}<div class="grow"><b>${h(x.name)}</b><small>${h(x.size?x.size+x.unit+'/'+x.label:'散卖')} × ${h(x.count)}${h(x.label)}</small>${result(x)?.scaleTip?'<small>'+h(result(x).scaleTip)+'</small>':''}${edit&&issue([x])?`<small class="warning">${h(issue([x]))}</small>`:''} </div><b>${money(cost(x))}</b>
  ${edit?`<div class="tools">${result(x)&&x.price===result(x).price?iconButton('edit:'+i,'Pencil','修改数量'):''}${iconButton('remove:'+i,'Trash2','删除'+h(x.name))}</div>`:''}</div>`).join('')
}
function bag(){
  const error=issue(cart)
  show('购物袋',cart.length?`<div class="line location">${btn('point',I('MapPin',16)+address()+' · '+day(date)+I('ChevronRight',15))}</div>${itemList(true)}${error&&!cart.some(x=>issue([x]))?`<p class="warning">${h(error)}</p>`:''}`:blank('ShoppingBag','购物袋是空的','先挑几样想买的农产品'),cart.length?`<div class="line price"><strong>${money(sum())}</strong>${btn('checkout','去预订','solid',error||!store()?'disabled':'')}</div>`:btn('close','继续选购','solid wide'))
}
const inviteKey=key+'-invite'
const scanInvite=new URLSearchParams(location.search).get('invite')
if(/^I[a-f0-9]{16}$/.test(scanInvite))localStorage[inviteKey]=scanInvite
let bundle
const usable=()=>data.benefits?.tickets.filter(x=>x.state==='可使用')||[]
function perks(){
  const b=data.benefits
  if(!b||!(b.offers.length||b.bundles.length||b.programs.length||b.tickets.length))return ''
  return `<section class="shopPerks"><div class="perkTop"><div><b>优惠与奖励</b><p>${b.invited?'好友邀请 · '+h(b.invited.text):usable().length?'有 '+usable().length+' 张可用券':'领券、选套餐，提货后邀请好友'}</p></div>${btn('wallet','领券 / 我的券','solid')}</div>
    ${b.bundles.map(p=>`<article><div><b>${h(p.name)}</b><p>${h(p.text)} · 限购 ${p.limit} 份</p></div><div class="tools"><del>${money(p.original)}</del><b>${money(p.price)}</b>${btn('bundle:'+p.id,'选套餐','outline')}</div></article>`).join('')}
    ${b.programs.map(p=>`<article><div><b>${h(p.name)}</b><p>${h(p.text)} · 提货后发放</p></div>${btn('invite:'+p.id,p.code?'分享邀请':p.eligible?'邀请好友':'查看规则','text')}</article>`).join('')}</section>`
}
function wallet(){
  const b=data.benefits
  show('优惠券',`<h3>领券中心</h3>${b.offers.map(t=>`<div class="perkTile"><div><b>${h(t.name)} · ${h(t.text)}</b><p>${t.kind==='new'?'仅首单 · ':''}至 ${t.end} · 限领 ${t.claims} 张，每张 ${t.uses} 次</p></div>
    ${btn('take:'+t.id,t.left?'领取':t.claimed?'已领':'领完','solid',t.left?'':'disabled')}</div>`).join('')||'<p>暂无公开优惠券</p>'}
    <h3>我的券</h3>${b.tickets.map(t=>`<div class="perkTile"><div><b>${h(t.name)}</b><p>${h(t.text)} · 至 ${t.end}</p></div><span>${t.state} · 余 ${t.left} 次</span></div>`).join('')||'<p>还没有领券</p>'}
    <p class="notice">用领券时的手机号提交订单。预订锁定次数，取消解锁。套餐可叠加一张券，团购不叠加。</p>`,btn('close','去选购','solid wide'))
}
async function invite(id){
  let p=data.benefits.programs.find(x=>x.id===id)
  if(!p.code&&p.eligible){
    accept(await request('createInvite',{id}));render()
    p=data.benefits.programs.find(x=>x.id===id)
  }
  const url=location.origin+location.pathname+'?invite='+p.code
  show('邀请好友',`<h3>${h(p.name)}</h3><p>${h(p.text)}。首单提货后发放，奖励券满 ${money(p.giftMin)} 可用，有效 ${p.days} 天。限邀 ${p.limit} 人，活动至 ${p.end}。</p>
    ${p.code?`<label>本机邀请链接<input readonly id="myInvite" value="${h(url)}"></label><p>已有 ${p.count} 名好友达标。链接仅供同一电脑测试，跨设备请用小程序分享。</p>`:'<p class="notice">请先完成一笔本人线上预订并提货。</p>'}`,p.code?btn('copyInvite','复制邀请链接','solid wide'):btn('close','知道了','solid wide'))
}
function promoPrice(t,base){
  if(!t||base<t.min)return 0
  const n=t.kind==='rate'?Math.min(base-Math.round(base*t.rate/100),t.cap||base):t.off
  return Math.min(base-1,n)
}
function checkoutMoney(){
  const count=Number($('#mkCount')?.value||1)
  const base=bundle?bundle.price*count:sum(),ticketId=Number($('#mkCoupon')?.value||0)
  const coupon=usable().find(t=>t.id===ticketId)
  const cut=promoPrice(coupon,base)
  const payable=base-cut
  $('#mkTotal').textContent=money(payable)
  $('#mkSave').textContent=ticketId&&!cut?'未达用券门槛，请重新选择':(bundle?'套餐省 '+money((bundle.original-bundle.price)*count)+'　':'')+(cut?'抵扣 '+money(cut):'')
  $('#mkConfirm').disabled=!!ticketId&&!cut
  return {ticketId,payable,...(bundle?{bundleId:bundle.id,units:count}:{}),...($('#mkInvite')?.checked?{invite:data.benefits.invited.code}:{})}
}
function checkout(set){
  bundle=set
  const last=read('-contact',{}),b=data.benefits
  show('确认预订',`<div class="location"><b>${I('Store',17)} ${address()} · ${day(date)}自提</b><p>${h(store()?.address)}</p></div>
  <div class="fields">
  <label>提货人<input name="name" autocomplete="name" maxlength="32" required value="${h(last.name)}" placeholder="姓名或称呼"></label>
  <label>手机号码<input name="phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="11" pattern="1[3-9][0-9]{9}" required value="${h(last.phone)}" placeholder="11 位手机号"></label>
  <label>小区（选填）<input name="community" maxlength="50" value="${h(last.community)}" placeholder="方便商家安排自提"></label>
  <label>留言（选填）<input name="note" maxlength="160" placeholder="填写预订要求"></label></div>
  ${bundle?`<div class="perkTile"><div><b>${h(bundle.name)} · ${money(bundle.price)} / 份</b><p>${h(bundle.text)} · 不影响购物袋</p></div><label>份数<input id="mkCount" type="number" required min="1" max="${bundle.limit}" value="1"></label></div>`:itemList(false)}
  ${usable().length?`<label>可用优惠券<select id="mkCoupon"><option value="0">不使用</option>${usable().map(t=>`<option value="${t.id}">${h(t.name)} · ${h(t.text)}</option>`).join('')}</select></label>`:''}
  ${b?.invited?`<label class="mkInvite"><input type="checkbox" checked id="mkInvite">参与好友邀请 · ${h(b.invited.text)}</label>`:''}
  <b id="mkSave"></b>
  <p class="notice">提交后请与商家线下确认付款。确认收款时扣库存，预订期间不锁库存。${book.startsWith('demo')?'演示请填虚构信息。':''}</p>`,
  `<div class="line price"><strong id="mkTotal"></strong><button class="solid" id="mkConfirm">提交预订</button></div>`,'submit')
  for(const e of panel.querySelectorAll('#mkCoupon,#mkCount'))e.oninput=checkoutMoney
  checkoutMoney()
}
function orders(){
  return `<section class="wrap narrow"><h1>我的订单</h1>${familyEntry(data)}<p>仅显示当前浏览器提交的${book.startsWith('demo')?'演示':''}订单。到店后向店员出示提货码。</p>
    ${data.orders.map(o=>`<article class="bill">
    <div class="line"><b>${h(o.store)} · ${day(o.pickupDay||o.date)}</b>${o.blocked?'<span class="status packed">暂缓交付</span>':gBadge(o)}</div>${o.groupText?`<p class="notice">${h(o.groupText)}</p>`:""}
    ${o.pickupText?`<p class="notice">${h(o.pickupText)}</p>`:''}<small class="ref">${o.no}${o.dispatch?' · '+h(o.dispatch):''}${o.batchText?' · '+h(o.batchText):''}${o.eta||o.driveHint?' · '+h(o.eta||o.driveHint):''}${o.promoLabel?' · '+h(o.promoLabel):''}${o.requests?.length?' · 售后'+o.requests[0].label:''}</small>
    ${o.code?`<div class="code">提货码 <b>${o.code}</b></div>`:''}
    ${o.dealText?`<p class="notice">${h(o.dealText)}</p>`:''}${weightNote(o)}${o.qualityNotice?`<p class="warning">${h(o.qualityNotice)}</p>`:''}${ticket(o)}<div class="line"><b>${o.status==='unpaid'?'待付':o.status==='cancel'?'原价':'实付'} ${money(['unpaid','cancel'].includes(o.status)?o.sum:o.paid+(o.pending||0))}</b>
    <div class="tools">${!o.groupId&&['done','cancel','refund'].includes(o.status)?btn('again:'+o.id,'再买一次','text'):''}${btn('details:'+o.id,'查看详情','outline')}</div></div></article>`).join('')||blank('ReceiptText','还没有订单','',btn('shop','去选购','solid'))}</section>`
}
function details(id){
  const o=data.orders.find(x=>x.id===id)
  const tips={unpaid:'请联系商家线下付款，确认后安排分货。',paid:'商家已收款，正在安排分货。',packed:'商家已分货，请等门店确认到货后再出发。',ready:'到店后向店员出示下方提货码。',done:'已完成提货。',refund:'已全额退款。',cancel:'这笔预订已取消。'}
  const phases=['unpaid','paid','packed','ready','done']
  show('订单详情',`<h3>${o.blocked?'暂缓交付':o.groupState||state[o.status]}</h3><p>${o.pickupText?h(o.pickupText):o.blocked?'请等待门店通知后再出发。':o.groupText?h(o.groupText):tips[o.status]}</p>${phases.includes(o.status)?`<div class="progress">${phases.map((k,i)=>`<span class="${phases.indexOf(o.status)>=i?'past':''}">${['预订','收款','分货','到店','提货'][i]}</span>`).join('')}</div>`:''}
    ${o.code?`<div class="code">提货码 <b>${o.code}</b></div>`:''}
    <div class="location"><b>${h(o.store)} · ${o.pickupDay||o.date}</b><p>${h(o.address)}${pin(o)} · ${h(o.name)}${o.dispatch?' · '+h(o.dispatch):''}${o.batchText?' · '+h(o.batchText):''}${o.eta||o.driveHint?' · '+h(o.eta||o.driveHint):''}${o.promoLabel?' · 推荐入口 '+h(o.promoLabel):''}</p></div>
    <div class="tools">${o.pickup?.canAsk?btn('askTime:'+id,o.pickup.ask?'修改改约申请':'申请改约','outline'):''}${btn('chat:'+id,'咨询这笔订单','text')}</div>${ticket(o)}${supportBox(o)}<div class="line"><span>订单金额</span><b>${money(o.sum)}</b></div>
    ${o.returned?`<div class="line"><span>${o.pending?"待退款":"累计退款"}</span><b>${money(o.pending||o.returned)}</b></div>`:''}
    ${o.dealText?`<p class="notice">${h(o.dealText)}</p>`:''}${weightNote(o)}<div class="line"><span>实际支付</span><b>${money(o.paid+(o.pending||0))}</b></div>
    ${o.history.length?'<h3>售后记录</h3>'+o.history.map(s=>`<p>${s.date} · ${s.type} · ${s.status} ${s.amount?(s.amount>0?'补收 ':'退回 ')+money(Math.abs(s.amount)):''}</p>`).join(''):''}
    <p class="ref">${o.no} · ${time(o.created)} 预订${o.arrived?'<br>'+time(o.arrived)+' 到店':''}${o.picked?' · '+time(o.picked)+' 提货':''}</p>`,
    `<div class="line">${o.status==='unpaid'?btn('cancel:'+id,'取消预订','text'):''}${btn('close','知道了','solid grow')}</div>`,'detail:'+id)
}
const subscriptions=()=>customerFamily({data,point,contact:read('-contact',{}),request,accept,render,details})
async function click(act,x){
  if(/^sub(?!mit)/.test(act))return subscriptions().click(act,x)
  const i=+x
  if(act==='wallet')return wallet()
  if(act==='invite')return invite(i)
  if(act==='copyInvite'){
    try{await navigator.clipboard.writeText($('#myInvite').value);toast('邀请链接已复制')}catch{$('#myInvite').select();toast('请复制选中链接')}
    return
  }
  if(act==='take'){
    const offer=data.benefits.offers.find(x=>x.id===i)
    return show('领取优惠券',`<h3>${h(offer.name)} · ${h(offer.text)}</h3><p>仅可使用本账号和领取时的手机号下单。</p><label>下单手机号<input name="phone" required pattern="1[3-9][0-9]{9}" maxlength="11" value="${h(read('-contact',{}).phone||'')}" type="tel"></label><input type="hidden" name="nonce" value="${crypto.randomUUID()}">`,'<button type="submit" class="solid wide">确认领取</button>','take:'+i)
  }
  if(act==='bundle'){
    const set=data.benefits.bundles.find(x=>x.id===i)
    const error=issue(set.items)
    if(error)throw Error(error)
    return checkout(set)
  }
  if(act==='askTime'){
    const o=data.orders.find(x=>x.id===i)
    return show('申请改约',`<p>${h(o.store)} · ${o.no}</p><p class="notice">提交后需等门店或商家核对批次并确认。请以订单内最新通知为准。</p><input type="hidden" name="id" value="${i}"><label>希望延至<input type="datetime-local" required name="until" value="${o.pickup.ask}"></label>`,'<button type="submit" class="solid wide">提交申请</button>','askTime')
  }
  if(act==='join')return join(data.campaigns.find(g=>g.id===i))
  if(act==='chat'||act==='productChat'){
    chat=openChat({request,store:point,data,orderId:i||0,product:act==='productChat'?pick.id:''})
    return chat.load()
  }
  if(act==='human'||act==='earlier'||act==='suggest')return chat[act](i)
  if(act==='refresh'){await load(true);return toast('已刷新')}
  if(['orders','shop'].includes(act)){tab=act;render();window.scrollTo(0,0);return load()}
  if(act==='point')return points()
  if(act==='cat'){cat=['',...new Set(data.products.map(p=>p.category))][i];return render()}
  if(act==='pick')return picker(x)
  if(act==='spec')return picker(pick.id,i)
  if(act==='more'||act==='less'){
    const el=$('#count')
    el.value=Math.max(+el.min,Math.min(+el.max,Math.round(((+el.value||0)+(act==='more'?1:-1))*1000)/1000))
    return recalc()
  }
  if(act==='bag')return bag()
  if(act==='remove'){cart.splice(i,1);save();cards();return bag()}
  if(act==='edit'){const l=cart[i];return picker(l.kind,product(l.kind).specs.findIndex(s=>same(s,l)))}
  if(act==='checkout')return checkout()
  if(act==='lossReport')return lossForm(data.orders.find(o=>o.id===i))
  if(act==='issue')return issueForm(data.orders.find(o=>o.id===i))
  if(act==='withdraw')return withdrawBox(data.orders.find(o=>o.id===i))
  if(act==='undoIssue'){
    const row=data.orders.find(o=>o.id===i).requests.find(r=>r.state==='open')
    accept(await request('withdraw',{id:i,requestId:row.id}));render();return details(i)
  }
  if(act==='details')return details(i)
  if(act==='cancel')return show('取消这笔预订？','<p>只能取消尚未确认收款的订单。如果已在线下付款，请先联系商家。</p>',btn('cancelYes:'+i,'确认取消预订','solid wide'))
  if(act==='cancelYes'){accept(await request('cancel',{id:i}));close();render();return toast('已取消预订')}
  if(act==='again'){
    const o=data.orders.find(x=>x.id===i),items=structuredClone(cart)
    for(const l of o.lines){
      const p=product(l.kind)
      const s=p?.specs.find(v=>same(l,v)&&(!v.size||Math.round(v.size*l.count*1000)===Math.round(l.qty*1000)))||p?.specs[0]
      if(!s)throw Error('原商品已下架，请重新选购')
      const n=s.size?l.count:l.qty
      const prev=items.find(x=>x.kind===l.kind&&same(x,s))
      if(prev)prev.count=Math.round((prev.count+n)*1000)/1000
      else items.push({kind:l.kind,name:p.name,unit:p.unit,label:s.label,size:s.size,price:s.price,scaleKey:s.scaleKey||'',count:n})
    }
    if(items.length>20)throw Error('购物袋超过 20 种规格，请分单购买')
    cart=items;save();tab='shop';render();return bag()
  }
}
async function submit(action,f){
  if(/^sub(?!mit)/.test(action))return subscriptions().submit(action,f)
  if(action.startsWith('take:')){
    accept(await request('claimTicket',{...f,id:+action.split(':')[1]}))
    render();wallet();toast('已领取，请在结算时选券');return
  }
  if(action==='askTime'){
    accept(await request('askTime',{id:+f.id,until:f.until,rev:data.rev}));render();return details(+f.id)
  }
  if(action.startsWith('join:')){
    const g=data.campaigns.find(x=>x.id===+action.slice(5))
    const items=g.items.map((x,i)=>({...x,count:+f['count'+i]})).filter(x=>x.count)
    const {name,phone,community}=f
    const body={campaign:g.id,name,phone,community,store:+f.store,date:g.pickup.slice(0,10),items,sum:items.reduce((v,x)=>v+cost(x),0)}
    const requestKey=JSON.stringify(body)
    let pending=read('-group',null)
    if(pending?.requestKey!==requestKey){pending={requestKey,nonce:crypto.randomUUID()};localStorage[key+'-group']=JSON.stringify(pending)}
    const d=await request('submit',{...body,nonce:pending.nonce})
    localStorage.removeItem(key+'-group')
    localStorage[key+'-contact']=JSON.stringify({name,phone,community})
    accept(d);tab='orders';close();render();window.scrollTo(0,0);return details(d.submitted)
  }
  if(action==='chat')return chat.send(f.question)
  if(action==='lossReport'){
    const v=await submitLoss(f)
    accept(await request('lossReport',{...v,rev:data.rev}));render();return details(v.id)
  }
  if(action==='issue'){
    accept(await request('apply',{...issueArgs(f),rev:data.rev}));render();return details(+f.id)
  }
  if(action==='point'){
    const d=await request('browse',{date:f.date,point:+f.point})
    if(d.date!==f.date||!d.stores.find(s=>s.id===+f.point))throw Error('日期或门店已变化，请刷新')
    point=+f.point;accept(d);save();close();render()
  }
  if(action==='add'){
    const s=pick.specs[choice]
    const item={kind:pick.id,name:pick.name,unit:pick.unit,label:s.label,size:s.size,price:s.price,scaleKey:s.scaleKey||'',count:+f.count}
    const entries=cart.filter(l=>l.kind!==pick.id||!same(s,l)).concat(item)
    if(issue(entries))throw Error(issue(entries))
    cart=entries;save();close();cards();toast('购物袋已更新')
  }
  if(action==='submit'){
    const prices=checkoutMoney()
    const items=bundle?bundle.items.map(x=>({...x,count:x.count*prices.units})):cart
    const error=issue(items)
    if(error)throw Error(error)
    const d=await request('submit',{...f,...prices,nonce,store:point,items,sum:items.reduce((n,x)=>n+cost(x),0)})
    localStorage.removeItem(inviteKey)
    localStorage[key+'-contact']=JSON.stringify({name:f.name,phone:f.phone,community:f.community})
    accept(d);if(!bundle)cart=[];bundle=null;save();tab='orders';close();render();window.scrollTo(0,0);details(d.submitted)
  }
}
listen(click,submit,()=>load())
run(()=>load(true,true))
