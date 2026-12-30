import {h,me,profile,tag,state,input,post} from './session.js'
import {icon as I} from './icons.js'
import {stages,categories,dateStr} from './domain.js'
import {fundLabels} from './funds.js'
import {contactLabels} from './pickup.js'
import {mountDaily,closeDaily} from './daily.js'
import {mountCare,closeCare} from './care.js'
import {mountForecast,closeForecast} from './forecast.js'
import {mountDesk,closeDesk} from './desk.js'

const book=me.book,path='/api/'+book,can=(k,v='r')=>!!me.rights[k]?.includes(v)
const modules=state.catalog.filter(c=>can(c.key)&&c.key!=='transfer')
const $=(s,p=document)=>p.querySelector(s),drawer=$('#drawer'),app=$('#app')
const icon={counter:'Store',orders:'ClipboardList',dispatch:'Package',late:'Clock',payout:'HandCoins',purchase:'PackageCheck',inventory:'Boxes',trace:'ListChecks',after:'Undo2',requests:'ListChecks',groups:'ShoppingBag',fleet:'Truck',customers:'Users',products:'ShoppingBasket',suppliers:'Warehouse',stores:'Store',profit:'ChartColumnIncreasing',care:'NotebookTabs',cash:'Wallet',expenses:'Wallet',materials:'Package',desk:'BookOpen',daily:'FileText',forecast:'ChartColumnIncreasing'}
const btn=(k,s,cls='link')=>`<button type="button" class="${cls}" data-work="${h(k)}">${s}</button>`
const opt=(x,t,c)=>`<option value="${h(x)}" ${String(x)===String(c)?'selected':''}>${h(t)}</option>`
const choice=(name,title,rows,v)=>`<label class="field">${title}<select required name="${name}">${rows.map(([id,t])=>opt(id,t,v)).join('')}</select></label>`
const check=(k,s,on=false)=>`<label class="xlCheck"><input type="checkbox" name="${k}" ${on?'checked':''}>${s}</label>`
const text=(k,s,v='',req=false)=>input(s,k,v,req?'required':'')
const number=(k,s,v='',extra='min="0" step="0.01"')=>input(s,k,v,'type="number" required '+extra)
const day=(key,label,v=dateStr(),extra='required')=>input(label,key,v,'type="date" '+extra)
const money=v=>v==null?'—':'¥'+(v/100).toFixed(2),fen=v=>Math.round(Number(v)*100)
const table=(head,rows)=>`<div class="scroll"><table><thead><tr>${head.map(k=>'<th>'+k+'</th>').join('')}</tr></thead><tbody>${rows.map(cols=>'<tr>'+cols.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')}</tbody></table></div>${rows.length?'':'<div class="blank">暂无符合条件的记录</div>'}`
let page=modules.find(x=>x.key===location.hash.slice(1))?.key||modules[0]?.key,db,rev,timer,busy=false,keyword='',shop='',from='',to='',offset=0,results=[]
const title=()=>modules.find(x=>x.key===page)?.name||'员工工作台'
const shopName=id=>db.shops.find(s=>s.id===id)?.name||'未分摊'
const shopLabel=id=>h(shopName(id))
const goods=o=>o.lines.map(l=>h(l.name)+' × '+l.qty+h(l.unit)).join('、')
const wrap=s=>'<div class="xlWrap">'+s+'</div>'
const warehouse=(id=1)=>db.warehouses?choice('wh','操作仓库',db.warehouses.map(w=>[w.id,w.name]),id):''
const sub=s=>'<small class="block">'+h(s)+'</small>'
const status=s=>`<span class="badge ${h(s)}">${h(stages[s]||s)}</span>`
const tally=(xs,k)=>money(xs.reduce((n,x)=>n+(x[k]||0),0))
function msg(text){
  const node=$('#toast');if(!node)return;clearTimeout(timer);node.textContent=text;node.classList.add('on')
  timer=setTimeout(()=>node.classList.remove('on'),3000)
}
function warn(s){if(drawer.open&&$('.err',drawer))$('.err',drawer).textContent=s;else msg(s)}
function panel(title,body,submit,save='保存',extra='',wide=false){
  drawer.className=wide?'large':''
  drawer.innerHTML=`<form><div class="modalhead"><h2>${title}</h2>${btn('close',I('X',18),'mini')}</div><div class="inner">${body}</div><div class="err" role="alert"></div>
  <div class="footer">${extra}${btn('close',submit?'取消':'关闭','')}${submit?'<button type="submit" class="primary">'+save+'</button>':''}</div></form>`
  $('form',drawer).onsubmit=async e=>{e.preventDefault();if(submit)try{await submit(Object.fromEntries(new FormData(e.target)),e.target)}catch(e){warn(e.message)}}
  if(!drawer.open)drawer.showModal()
}
function ask(title,text,fn){panel(title,'<p>'+text+'</p>',fn,'确认')}
let orderPage=1
async function sync(a){
  if(busy)return
  busy=true
  try{
    let data=a?await post(path,{...a,rev}):null
    if(!data||data.refresh){
      const reply=await (await fetch(path+'?part='+orderPage)).json()
      data={...reply,paymentPending:data?.paymentPending}
    }
    if(data.error||!data.work)throw Error(data.error||'无法载入数据')
    db=data.work;db.companyName=data.company?.name;rev=data.rev
    if(a){drawer.close();msg(data.paymentPending?'微信退款已提交，请勿另行转账':'已保存')}
    render()
  }catch(e){warn(e.message)}finally{busy=false}
}
function go(k){
  if(!modules.some(c=>c.key===k))return msg('没有该功能权限')
  page=k;keyword=shop=from=to='';offset=0
  history.replaceState(null,'','#'+k);document.body.classList.remove('mobile');render()
}
function render(){
  closeDaily();closeCare(true);closeDesk();closeForecast()
  const mount={daily:'dailyActions',desk:'deskActions',forecast:'fcActions',care:'careActions'}[page]
  document.body.classList.add('xlStaff')
  document.body.classList.toggle('xlRead',!can('desk','u'))
  const scope=me.stores?db.shops.map(s=>s.name).join('、'):'全部门店'
  const create={orders:'新建订单',customers:'新增客户',expenses:'记录支出',stores:'新增门店',suppliers:'新增供应商',products:'新增商品',materials:'新增耗材',inventory:'采购入库',purchase:'新建采购单'}
  app.innerHTML=`<aside><div class="brand"><img src="/logo.svg" alt="">乡里鲜</div><nav><small>${h(me.roleName)}</small>${modules.map(c=>btn('go:'+c.key,I(icon[c.key],17)+c.name,'nav '+(page===c.key?'selected':''))).join('')}</nav>
  <div class="scenery"></div><div class="local"><i></i>本地运行中</div></aside><div class="cover" data-work="menu"></div>
  <main><header><div class="xlWorkHead">${btn('menu',I('PanelLeft',18),'mini')}<small title="${h(scope)}">${h(scope)}</small></div>
  <div class="row"><span>${h(db.companyName||"")} · ${tag(book)}</span>${profile()}</div></header>
  <div class="workspace"><div class="pagehead"><h1>${title()}</h1><div class="actions" id="${mount||'xlActions'}">
  ${db.window&&['orders','after','dispatch','groups','fleet','payout','late'].includes(page)?(orderPage>1?btn('olderBack','上一页'):'')+'订单第 '+orderPage+' 页 · 每页 100 笔'+(db.window.more?btn('olderMore','下一页'):''):''}
  ${btn('refresh',I('RefreshCw',16)+'刷新','')}${can(page,'c')?btn('add',I('Plus',16)+create[page],'primary'):''}
  ${page==='cash'&&can('transfer','u')?btn('transfer','账户转账','primary'):''}</div></div><div id="view"></div></div></main>`
  if(!page){$('#view').innerHTML='<section class="blank">当前角色在指定门店没有可用功能，请联系店主。</section>';return}
  if(page==='counter'){
    const url='http://127.0.0.1:'+(Number(location.port)+2)+(book==='demo'?'/':'/'+book)
    $('#view').innerHTML='<section class="xlWork"><div class="xlLine"><b>门店工作台</b><a class="link" href="'+url+'" target="_blank" rel="noopener">打开门店端 ↗</a></div><div class="summary">可在门店端选择 '+h(scope)+'，使用个人账号'+(can(page,'u')?'签收与核销':'查看提货记录')+'。</div></section>'
    return
  }
  if(mount){
    const common={book,esc:h,money,icon:I,panel,warn,msg,rev,go,orders:[],db:{customers:db.care},bookName:tag(book),checkUpdates:()=>sync(),commit:()=>msg('当前仅可查看'),telMask:x=>h(x),saveFile:download,csv,confirmBox:ask}
    return ({daily:mountDaily,desk:mountDesk,care:mountCare,forecast:mountForecast})[page](common)
  }
  const allowShop=['orders','dispatch','requests','late','after','groups','fleet','profit'].includes(page)
  const dates=['orders','dispatch','late','after','fleet','profit','cash','expenses','inventory'].includes(page)
  $('#view').innerHTML=`<section class="xlWork"><div class="xlLine"><input id="xlTerm" type="search" aria-label="搜索" placeholder="搜索${title()}" value="${h(keyword)}">
    ${allowShop?`<select aria-label="门店" id="xlShop">${opt('','全部授权门店',shop)+db.shops.map(s=>opt(s.id,s.name,shop)).join('')}</select>`:''}
    ${dates?`<input type="date" id="xlFrom" aria-label="开始日期" value="${h(from)}"> 至 <input type="date" id="xlTo" aria-label="结束日期" value="${h(to)}">`:''}
    ${btn('reset','重置')}</div><div id="xlGrid"></div></section>`
  $('.xlLine').oninput=()=>{keyword=$('#xlTerm').value;shop=$('#xlShop')?.value||'';from=$('#xlFrom')?.value||'';to=$('#xlTo')?.value||'';offset=0;grid()}
  grid()
}
function download(value,name,type){
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([value],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
function csv(rows,name){download('\uFEFF'+rows.map(r=>r.map(v=>'"'+String(v).replace(/^[=+\-@]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n'),name+'.csv','text/csv')}
const account=id=>db.cash.accounts.find(x=>x.id===id)?.name||'—'
function grid(){
  const update=can(page,'u'),del=can(page,'d'),cost=can('profit')&&!me.stores
  const source=page==='cash'?db.cash.rows.slice().reverse():db[page]
  results=source.filter(x=>(!shop||x.store===+shop)&&(!from||x.date>=from)&&(!to||x.date<=to)&&(!keyword||[...Object.values(x),x.lines&&goods(x),x.store&&shopName(x.store),stages[x.status],x.account&&account(x.account)].join(' ').toLowerCase().includes(keyword.toLowerCase().trim())))
  if(offset>=results.length)offset=0
  const headers={orders:'订单 / 交付日|门店|客户|商品|订单金额|已退款|状态',dispatch:'单号 / 日期|门店|客户|待分商品|状态',after:'单号 / 日期|门店|客户|商品|已退|可退余额',late:'订单|门店|客户|最晚提货|进度|联系情况',requests:'申请 / 订单|门店|类型|商品|进度|最近处理',customers:'客户|手机|小区|购买次数|累计消费|最近交付日|购买门店',groups:'团购|门店|开始|截单|提货|有效订单',fleet:'配送单|门店|团购|日期|商品|车次|已签收',
  stores:'名称|联系人|电话|地址|营业时间|状态',suppliers:'名称|联系人|电话|地址|备注|状态',products:'商品|分类|单位|售价|其他规格|状态'+(cost?'|进价':''),inventory:'批次|商品|入库日|有效期|库存|质检'+(cost?'|进价':''),trace:'批次|商品|入库日|有效期|质检',materials:'耗材|结存|预警线|备注'+(cost?'|进价':''),purchase:'采购单|供应商|预计到货|采购明细|实际成本|待付 / 负数应退',payout:'门店|佣金|提货费|已付|待扣回|应付',expenses:'编号|日期|类别|支出金额|备注',profit:'交付日|门店|净销售额|采购成本|包装|配送|门店费用|独立报损|其他支出|净利润',cash:'流水|日期|类别|账户|摘要|金额'}
  const actions=(x,i)=>{
    const button=(a,t,c)=>btn(a+':'+i,t,c)
    let out=''
    if(page==='orders'){
      out+=button('detail','详情')
      if(update&&x.editable)out+=button('edit','修改')
      if(update&&x.status==='unpaid')out+=button('pay','收款')+button('cancel','取消')
      if(update&&x.status==='paid'&&!x.awaitWeight)out+=button('pack','分货')
      if(update&&x.status==='packed'&&!x.online)out+=button('done','确认提货')
    }else if(update){
      if(page==='dispatch'&&x.status==='paid'&&!x.awaitWeight)out+=button('pack','分货')
      if(page==='after'&&x.net>0)out+=x.online?'<small>微信原路退款请交店主</small>':button('refund','退款')
      if(page==='requests'&&x.active)out+=button('request','处理')
      if(page==='late'&&x.late)out+=button('contact','记录联系')+button('schedule','改约')
      if(page==='inventory')out+=button('adjust','盘点')
      if(page==='trace')out+=button('review','登记质检')
      if(page==='materials')out+=button('supply','出入库')
      if(page==='purchase'){
        if(x.active)out+=button('intake','验收')
        if(x.due>0)out+=button('purchasePay','付款')
      }
      if(page==='payout'&&x.due>0)out+=button('storePay','结算')
      if(['customers','products','materials','stores','suppliers','expenses'].includes(page))out+=button('edit','编辑')
    }
    if(del&&(page!=='orders'||['cancel','unpaid'].includes(x.status)))out+=button('delete','删除','link danger')
    return out||'—'
  }
  const columns=x=>{
    const no='#'+h(x.id),at=no+sub(x.date)+(x.dispatch?sub(x.dispatch):''),name=h(x.name),s=shopLabel(x.store),c=h(x.customer),enabled=x.enabled?'启用':'停用',note=wrap(h(x.note)),price=cost?[money(x.cost)]:[]
    switch(page){
      case 'orders':return [at,s,c,wrap(goods(x)),money(x.sum),money(x.returned),x.weightLabel?status(x.status)+sub(x.weightLabel):status(x.status)]
      case 'dispatch':return [at,s,c,wrap(h(x.goods)),x.weightLabel?status(x.status)+sub(x.weightLabel):status(x.status)]
      case 'after':return [at,s,c,wrap(goods(x)),money(x.returned),money(x.net)]
      case 'late':return [no,s,c+sub(x.phone),h(x.due),h(x.status),note]
      case 'requests':return [no+sub('#'+x.orderId),s,h(x.kind),h(x.product),h(x.label),note]
      case 'customers':return [name,h(x.phone),h(x.community),x.count||0,money(x.net||0),x.date||'—',wrap((x.stores||[]).map(shopLabel).join('、'))]
      case 'groups':return [h(x.title),s,h(x.start),h(x.end),h(x.pickup),x.count]
      case 'fleet':return [no,s,h(x.title),h(x.date),wrap(h(x.goods)),x.trip,x.received]
      case 'stores':case 'suppliers':return [name,h(x.contact),h(x.phone),wrap(h(x.address)),page==='stores'?h(x.hours):note,enabled]
      case 'products':return [name,h(x.category),h(x.unit),money(x.price),wrap(x.packs.map(p=>h(p.label)+' · '+p.size+h(x.unit)+' '+money(p.price)).join('，')),enabled,...price]
      case 'inventory':case 'trace':return [h(x.batch)+(x.locations?sub(x.locations):''),name,x.date,x.expiry||'—',...(page==='inventory'?[x.qty+h(x.unit)]:[]),h(x.quality),...(page==='inventory'?price:[])]
      case 'materials':return [name+(x.locations?sub(x.locations):''),x.qty+h(x.unit),x.threshold,note,...price]
      case 'purchase':return [no+sub(x.created),h(x.supplier),x.eta,wrap(x.lines.map(l=>h(l.name)+' × '+l.qty+h(l.unit)+' · '+money(l.cost)).join('，')),money(x.actual),money(x.due)]
      case 'payout':return [name,...['commission','pickup','paid','credit','due'].map(k=>money(x[k]))]
      case 'expenses':return [no,x.date,h(x.category),money(x.amount),note]
      case 'profit':return [x.date,s,...['net','purchase','packaging','delivery'].map(k=>money(x[k])),money(x.commission+x.pickup),money(x.writeOff),money(x.other),'<b class="'+(x.profit<0?'neg':'')+'">'+money(x.profit)+'</b>']
      case 'cash':return [no,x.date,h(fundLabels[x.key?.split(':')[0]||x.kind]),h(account(x.account))+(x.other?' → '+h(account(x.other)):''),wrap(h(x.title||x.note)),money(x.other?-x.amount:x.amount)]
    }
  }
  let top=''
  if(page==='profit')top=`净销售额 <b>${tally(results,'net')}</b> 实际净利润 <b>${tally(results,'profit')}</b> <small>费用按完整账本分摊后计入各店</small>`
  if(page==='expenses')top='合计支出 <b>'+tally(results,'amount')+'</b>'
  if(page==='cash'){
    top=db.cash.accounts.map(a=>h(a.name)+' <b>'+money(a.balance)+'</b> '+(update?btn('check:'+a.id,'对账'):'')).join('　')
  }
  const action=page==='orders'||(update||del)&&page!=='cash'
  const rows=results.slice(offset,offset+30).map((x,i)=>[...columns(x),...(action?[actions(x,i+offset)]:[])])
  $('#xlGrid').innerHTML=(top?'<div class="summary">'+top+'</div>':'')+
  table([...headers[page].split('|'),...(action?['操作']:[])],rows)+`<div class="bar"><small>共 ${results.length} 条　·　第 ${offset/30+1} 页</small><div class="actions">${offset?btn('prev','上一页',''):''}${results.length>offset+30?btn('next','下一页',''):''}</div></div>`
}
function edit(x={}){
  const k=page,id=x.id
  const model=x.id?'编辑':'新增',shopOptions=db.shops.filter(s=>s.enabled||s.id===x.store)
  const form=(fields,save,label='保存')=>panel(model+title().replace('管理',''),'<div class="formgrid">'+fields+'</div>',save,label)
  const note=text('note','备注',x.note),phone=text('phone','联系电话',x.phone),name=text('name','名称',x.name,true)
  const save=p=>sync({op:'save',k,id,p})
  if(k==='orders'){
    const top=choice('store','自提门店',shopOptions.map(s=>[s.id,s.name]),x.store||shop)+day('date','交付日',x.date)
    if(id)return form(top+note+`<p class="xlHelp wide">${h(x.customer)} · ${goods(x)}<br>本页只允许修改门店、日期与备注。</p>`,v=>save({...v,store:+v.store}))
    const variants=db.items.flatMap(p=>[{kind:p.id,label:p.name+' / '+p.unit,price:p.price},...p.packs.map(s=>({kind:p.id,label:p.name+' / '+s.label+'（'+s.size+p.unit+'）',pack:s.label,size:s.size,price:s.price}))])
    form(top+text('customer','客户姓名','',true)+phone+text('community','小区')+note+
      '<div class="wide"><div class="subhead first"><b>销售商品</b>'+btn('more','添加商品')+'</div><div id="xlSales"></div><p class="xlHelp">库存商品自动选择符合有效期的批次。保存为待收款，收到款项后再确认。</p><b id="xlSum"></b></div>',
      v=>save({...v,store:+v.store,lines:sales()}),'创建待收款订单')
    const box=$('#xlSales')
    const sales=()=>[...box.children].map(d=>({...variants[+$('select',d).value],count:+$('input',d).value}))
    const recalc=()=>$('#xlSum').textContent='应收合计　'+money(sales().reduce((n,l)=>n+Math.round(l.price*l.count),0))
    function add(){
      if(box.children.length>=20||!variants.length)return warn('没有可添加的商品')
      box.insertAdjacentHTML('beforeend',`<div class="xlSale"><select required aria-label="商品规格">${variants.map((s,i)=>opt(i,s.label+' · '+money(s.price))).join('')}</select>
      <input type="number" min="0.001" max="99999" step="0.001" value="1" required aria-label="数量"><button class="mini" type="button" aria-label="移除">${I('X',16)}</button></div>`)
      $('button',box.lastElementChild).onclick=e=>{if(box.children.length>1){e.currentTarget.parentNode.remove();recalc()}}
      recalc()
    }
    box.oninput=recalc;$('[data-work=more]',drawer).onclick=add;add()
    return
  }
  if(k==='expenses')return form(day('date','发生日期',x.date)+choice('category','费用类别',categories.map(t=>[t,t]),x.category)+number('amount','金额（元）',x.amount/100||'')+note,v=>save({...v,amount:fen(v.amount)}))
  if(k==='customers')return form(name+phone+text('community','小区',x.community)+note+day('next','下次回访',x.next||'','')+check('quiet','不打扰',x.quiet),v=>save({...v,quiet:!!v.quiet}))
  if(k==='stores'||k==='suppliers'){
    const rate=k==='stores'&&can('profit')
    return form(name+text('contact','联系人',x.contact)+phone+text('address','地址',x.address)+note+
      (k==='stores'?text('hours','营业时间',x.hours):'')+(rate?number('rate','佣金比例（%）',(x.rate||0)/100)+number('piece','提货费（元）',(x.piece||0)/100):'')+check('enabled','启用',x.enabled!==false),
      v=>save({...v,enabled:!!v.enabled,...(rate?{rate:fen(v.rate),piece:fen(v.piece)}:{})}))
  }
  const price=number('cost','单位进价（元）',x.cost==null?'':x.cost/100)
  if(k==='products'||k==='materials'){
    const product=k==='products'
    return form(name+text('unit','单位',x.unit,true)+(!id||can('profit')?price:'')+number('threshold','预警值',x.threshold||0,'min="0" step="1"')+
      (product?text('category','分类',x.category,true)+number('price','散卖价（元）',x.price/100||'')+check('enabled','启用',x.enabled!==false)+check('tracked','按库存销售',x.tracked)+check('service','按量计提货费',x.service):note),
      v=>sync({op:product?'product':'material',id,p:{...v,threshold:+v.threshold,price:fen(v.price),cost:fen(v.cost),enabled:!!v.enabled,tracked:!!v.tracked,service:!!v.service}}))
  }
  const incoming=k==='inventory'
  const vendor=choice('supplier','供应商',db.vendors.map(s=>[s.id,s.name]))
  return form(warehouse()+vendor+choice('kind','商品',db.items.filter(i=>!incoming||i.tracked).map(s=>[s.id,s.name+' / '+s.unit]))+
    number('qty','数量','','min="0.001" step="0.001"')+price+(incoming?text('batch','批次')+day('expiry','到期日','',''):day('eta','预计到货'))+note,v=>{
      const line={...v,qty:+v.qty,cost:fen(v.cost),supplier:+v.supplier}
      return sync(incoming?{op:'receive',p:{...line,wh:+v.wh||1,date:dateStr()}}:{op:'purchase',action:'create',wh:+v.wh||1,eta:v.eta,lines:[line],note:v.note})
    })
}
const methods=['微信','支付宝','现金','银行转账','其他']
function action(key,x,i){
  const id=x?.id,today=dateStr(),note=text('note','备注或说明')
  const form=(title,fields,submit,save='保存')=>panel(title,'<div class="xlFields">'+fields+'</div>',submit,save)
  const seats=db.cash?.accounts.map(a=>[a.id,a.name])
  if(key==='transfer')return form('账户转账',choice('account','转出账户',seats)+choice('other','转入账户',seats,seats[1][0])+number('amount','转账金额（元）')+note+
    '<small>只登记已实际完成的转账，不会对外划款。</small>',v=>sync({op:'funds',action:'transfer',account:+v.account,other:+v.other,date:today,amount:-fen(v.amount),note:v.note,nonce:crypto.randomUUID()}),'确认登记')
  if(key==='check'){
    const a=db.cash.accounts.find(a=>a.id===i)
    return form('今日对账 · '+h(a.name),'<b>今日账面余额 '+money(a.balance)+'</b>'+number('actual','实点余额（元）')+note,v=>sync({op:'funds',action:'check',account:i,date:today,expected:a.balance,stamp:a.stamp,actual:fen(v.actual),note:v.note}),'登记对账')
  }
  if(key==='add'||key==='edit')return edit(key==='add'?undefined:x)
  if(key==='detail')return panel('订单 #'+id,`<p>${x.date}　${shopLabel(x.store)}　${status(x.status)}</p><h3>${h(x.customer)}　${h(x.phone)}</h3><p>${h(x.note)}</p>`+
    (x.dealText?'<p>'+h(x.dealText)+'</p>':'')+table(['商品','数量','原单价'],x.lines.map(l=>[h(l.name),l.qty+h(l.unit),money(l.price)]))+'<h3>订单金额 '+money(x.sum)+'　已退 '+money(x.returned)+'</h3>')
  if(key==='delete')return ask('删除记录','确认删除 #'+h(id)+' '+h(x.name||x.customer||x.category)+'？',()=>sync({op:'delete',k:page,id}))
  const move={pack:['确认分货','packed'],done:['确认已提货','done'],pay:['确认已收款','paid'],cancel:['取消待收订单','cancel']}[key]
  if(move)return ask(move[0],shopLabel(x.store)+' · #'+id+' '+h(x.customer)+(key==='pay'?'　'+money(x.sum)+'<br>请先核实实际到账。':''),()=>sync({op:'move',ids:[id],to:move[1]}))
  if(key==='refund')return form('退差价或全退 · #'+id,'<b>'+h(x.customer)+'　可退 '+money(x.net)+'</b>'+number('amount','本次退款金额（元）')+check('lost','全退时商品报损，不回库')+check('materialsLost','全退时耗材不回库',true)+'<small>仅登记线下已完成的退款。部分金额按退差价处理。指定商品退货、换货或补发请交店主操作。</small>',v=>sync({op:'refund',id,amount:fen(v.amount),lost:!!v.lost,materialsLost:!!v.materialsLost}),'登记退款')
  if(key==='request')return form('处理申请 #'+id,choice('state','处理结果',[[x.state==='open'?'working':'done',x.state==='open'?'受理':'办结'],['rejected','拒绝']])+note,v=>sync({op:'requestUpdate',requestId:id,...v}))
  if(key==='schedule'||key==='contact')return form('提货跟进 #'+id,(key==='contact'?choice('result','联系结果',Object.entries(contactLabels)):input('新的最晚提货时间','until','','type="datetime-local" required')+check('verified','已核实商品状态'))+note,v=>sync({op:'pickupManage',id,action:key,...v,verified:!!v.verified}))
  if(key==='review')return form('质检 · '+h(x.batch),'<b>'+h(x.name)+' · '+h(x.quality)+'</b>'+
    choice('state','本次结论',[['hold','隔离'],['pass','放行'],['recall','召回']])+text('origin','产地')+text('proof','凭证号')+text('note','检查依据与说明','',true)+check('recheck','已复核隔离或召回批次')+
    '<small>以登录员工身份登记。召回会立即阻断相关订单，后续请通知店主处理。</small>',v=>sync({op:'quality',p:{...v,type:'review',lot:id,recheck:!!v.recheck}}),'确认登记')
  if(key==='adjust'||key==='supply'){
    const supply=key==='supply'
    return form('调整库存 · '+h(x.name),warehouse()+choice('type','类别',[...(supply?[['in','入库']]:[]),['gain','盘盈'],['loss','报损']])+number('qty','数量','','min="0.001" step="0.001"')+(supply?number('cost','入库单价（报损可填 0）',0):'')+note,v=>sync({op:key,p:{...v,wh:+v.wh||1,qty:+v.qty,date:today,cost:fen(v.cost),[supply?'material':'lot']:id}}))
  }
  if(key==='intake')return form('采购验收 #'+id,warehouse(x.wh)+choice('kind','待收商品',x.lines.filter(l=>l.open>0).map(l=>[l.kind,l.name+' · 待收 '+l.open+h(l.unit)]))+number('qty','本次合格数量','','min="0.001" step="0.001"')+number('cost','实际单价（元）')+text('batch','入库批号')+day('expiry','到期日','','')+note,
    v=>sync({op:'purchase',action:'receive',id,wh:+v.wh||1,date:today,note:v.note,items:[{kind:v.kind,qty:+v.qty,cost:fen(v.cost),batch:v.batch,expiry:v.expiry}]}))
  if(key==='storePay'||key==='purchasePay'){
    const store=key==='storePay'
    form(store?'门店结算 · '+h(x.name):'采购付款 #'+id,number('amount','结算金额（元）',x.due/100)+choice('method','付款方式',methods.map(t=>[t,t]))+text('ref','付款凭证号')+note+'<small id="xlPaid"></small>',(v,f)=>{
      const amount=fen(v.amount),credit=Math.min(amount,x.credit||0)
      return sync({date:today,...v,amount,...(store?{op:'storePay',store:id,items:x.items,credit,cash:amount-credit}:{op:'purchase',action:'pay',id})})
    },'确认已付款')
    const update=()=>{
      const amount=fen($('[name=amount]',drawer).value),credit=store?Math.min(amount,x.credit):0
      $('#xlPaid').textContent=(store?'抵扣 '+money(credit)+'，':'')+'本次实付 '+money(amount-credit)+'。请在线下付款后登记。'
    }
    $('[name=amount]',drawer).oninput=update;update()
  }
}
document.addEventListener('click',e=>{
  const btn=e.target.closest('[data-work],[data-act]')
  if(!btn)return
  const [key,arg]=(btn.dataset.work||btn.dataset.act).split(':')
  if(key==='close')return drawer.close()
  if(key==='go'){e.preventDefault();return go(arg||btn.dataset.page)}
  if(key==='menu')return document.body.classList.toggle(matchMedia('(max-width:850px)').matches?'mobile':'collapse')
  if(key==='olderBack'||key==='olderMore'){
    orderPage=Math.max(1,orderPage+(key==='olderMore'?1:-1));return sync()
  }
  if(key==='refresh')return sync()
  if(key==='reset')return go(page)
  if(key==='prev'||key==='next'){offset+=key==='prev'?-30:30;return grid()}
  if(key!=='more')action(key,results[+arg],+arg)
})
await sync()
setInterval(async()=>{
  if(busy||document.hidden||drawer.open||document.activeElement?.matches('input,select,textarea')||page==='desk')return
  try{
    const data=await (await fetch('/revision/'+book)).json()
    if(!drawer.open&&data.rev>rev)sync()
  }catch{}
},10000)
