import {channelKinds,channelOpen} from './channels.js'
import {channelStats} from './channelstats.js'
import {total,stages} from './domain.js'

export async function channelRequest(book,body){
  const res=await fetch('/channels/'+book,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'})
  const data=await res.json()
  if(!res.ok)throw Error(data.error||'推广数据读取失败')
  return data
}
const pct=n=>n==null?'—':(n*100).toFixed(1)+'%'
const cmd=(action,label,id=0,cls='link')=>`<button type="button" class="${cls}" data-ch="${action}" data-id="${id}">${label}</button>`
const options=(items,selected,h)=>items.map(([value,label])=>`<option value="${h(value)}" ${String(value)===String(selected)?'selected':''}>${h(label)}</option>`).join('')
let session
export async function mountChannels(ctx){
  const {db,from,to,book,rev,panel,drawer,esc:h,table,commit,warn,msg,csv,money,kpis,no,editExpense,icon}=ctx
  const el=document.querySelector('#view'),actions=document.querySelector('#chActions')
  const pane=document.createElement('div')
  el.replaceChildren(pane)
  pane.className='chPage'
  actions.innerHTML=cmd('refresh',icon('RefreshCw',16)+' 刷新',0,'')+cmd('csv',icon('Download',16)+' 导出',0,'')+cmd('new',icon('Plus',16)+' 新建渠道',0,'primary')
  if(session?.book!==book)session={book,kind:'',sort:'profit',open:false}
  const s=session
  if(db.period)s.open=db.period.includeOpen
  let rows=[],list=[],data
  const yen=v=>v==null?'—':money(v,true)
  const stores=id=>db.stores.find(x=>x.id===id)?.name||'不限门店'
  const sign=n=>n<0?'neg':n>0?'chGreen':''
  const base=()=>rows.filter(x=>!s.kind||x.kind===s.kind&&x.id)
  function paint(){
    rows=channelStats(db,data.hits,from,to,s.open)
    list=base().sort((a,b)=>!a.id?1:!b.id?-1:s.sort==='cac'?(a.cac??Infinity)-(b.cac??Infinity):(b[s.sort]??-1)-(a[s.sort]??-1))
    const active=list.filter(x=>x.id)
    const sum=k=>active.reduce((n,x)=>n+x[k],0)
    const size=Math.max(1,...active.map(x=>Math.abs(x.profit)))
    const budget=sum('spend'),net=sum('net'),profit=sum('profit')
    const label=s.open?'预计利润':'实际利润'
    const filters=[['profit','利润优先'],['net','销售额优先'],['newPeople','新增客户优先'],['conversion','转化率优先'],['repeatRate','复购率优先'],['cac','获客成本最低']]
    const tableRows=list.map(r=>{
      const open=channelOpen(db,r)
      return `<tr class="${r.id?'':'chUnknown'}">
        <td>${cmd('detail',h(r.name),r.id,'link chTitle')}<small>${r.id?h(r.kind)+(r.store?' · '+h(stores(r.store)):'')+(!open?' · 已暂停':''):'含历史客户'}</small></td>
        <td>${yen(r.spend)}<small>${r.expenses.length} 笔支出</small></td>
        <td>${r.newPeople} 人<small>${r.firstPaid} 人首购</small></td>
        <td>${pct(r.conversion)}<small>${r.visitors?r.converted+' / '+r.visitors+' 访客':'暂无访客'}</small></td>
        <td>${yen(r.cac)}</td>
        <td>${pct(r.repeatRate)}<small>${r.repeat} / ${r.buyers} 人</small></td>
        <td>${yen(r.net)}<small>${r.orders} 单 · 待提 ${r.pending}</small></td>
        <td><b class="${sign(r.profit)}">${yen(r.profit)}</b>${r.id?`<div class="chTrack"><i class="${sign(r.profit)}" style="width:${Math.abs(r.profit)/size*100}%"></i></div>`:''}</td>
        <td>${open?cmd('qr','推广码',r.id):''}${r.id?cmd('expense','记费用',r.id)+cmd('edit','编辑',r.id):cmd('detail','查明细',0)}</td></tr>`
    })
    pane.innerHTML=kpis([
      ['推广费用',yen(budget),'Wallet','orange',active.length+' 个渠道 · 不含未归因'],
      ['新增客户',sum('newPeople')+'<em> 人</em>','Users','blue','首购 '+sum('firstPaid')+' 人 · 获客 '+yen(sum('firstPaid')?Math.round(budget/sum('firstPaid')):null)],
      ['净销售额',yen(net),'ShoppingBasket','violet','已扣退款 '+yen(sum('refund'))],
      [label,yen(profit),'ChartNoAxesCombined','mint','已扣推广费 · 利润率 '+pct(net?profit/net:null)]
    ])+`<section>
    <div class="secHead chTop"><h2>渠道表现</h2><div class="actions">
    <select aria-label="渠道类型" id="chKind">${options([['','全部类型'],...channelKinds.map(k=>[k,k])],s.kind,h)}</select>
    <select aria-label="排列顺序" id="chSort">${options(filters,s.sort,h)}</select>
    <label class="check"><input type="checkbox" id="chOpen" ${s.open?'checked':''}>含已付待提</label></div></div>
    ${!db.channels?.length?`<div class="chStart"><div><b>从第一个推广入口开始</b><p>每个微信群、地推点或推荐门店都能单独建码。选择类型后填名称，就能试用。</p></div>
      <div class="actions">${channelKinds.slice(0,5).map((k,i)=>cmd('preset','＋ '+k,i,'')).join('')}</div></div>`:''}
    ${table(['推广渠道','推广费','新增客户','下单转化','获客成本','复购率','净销售额',label,'操作'],tableRows,'chTable')}
    <div class="chBottom">点渠道名称查看费用、客户和订单。${!s.kind?'包含未归因的全店'+label+' <b>'+yen(list.reduce((n,x)=>n+x.profit,0))+'</b>。':''}
    ${data.hits.length>=data.limit?'<strong class="neg">访问记录已达单机上限，暂停记录新访客，请先备份。</strong>':''}</div>
    </section>
    <details class="chHelp"><summary>统计口径与核对方法</summary>
    <p>同一浏览器或微信身份的首个有效推广码记一次访客。下单转化率按期间首访、截至当前已提交有效预订的访客占比计算，含待付款，不含取消及全退。跨设备访问单独计算。</p>
    <p>新增按建档日，老档案缺少建档日时按最早订单估算。获客成本为当期推广费除以当期首次有效购买的客户数，首购按已收款订单的最早交付日归期。复购率为期间有购买的客户中，截至期末已有至少两个不同有效购买日的比例。首购、复购均含已收款待提，排除全退。</p>
    <p>销售和利润按交付日、支出按记账日归集。默认计已完成及退款订单，已发生费用照计。勾选待提后与成本利润页核对。渠道支出仅分给同渠道，当天无对应订单仍计入。其他共同支出沿用利润分析分摊规则。修改客户来源会重算历史归属，不会变更收付款。</p></details>`
    pane.querySelector('#chKind').onchange=e=>{s.kind=e.target.value;paint()}
    pane.querySelector('#chSort').onchange=e=>{s.sort=e.target.value;paint()}
    pane.querySelector('#chOpen').onchange=async e=>{try{const open=e.target.checked;if(db.period){const r=await fetch('/panel/'+book+'?'+new URLSearchParams({page:'channels',from,to,basis:open?'all':'closed'}));const x=await r.json();if(!r.ok||x.rev!==rev)throw Error('数据有变化，请刷新');db.period=x.db.period} s.open=open;paint()}catch(err){warn(err.message);paint()}}
  }
  async function refresh(){
    try{
      const next=await channelRequest(book)
      if(!pane.isConnected)return
      if(next.rev!==rev)throw Error('订单或渠道已更新，请重新加载账本')
      data=next;paint()
    }catch(e){pane.innerHTML=`<section class="chBottom">${h(e.message)} <button data-act="reload">重新加载</button></section>`}
  }
  function form(r,kind){
    const items=[[0,'不限门店'],...db.stores.filter(x=>x.enabled||x.id===r?.store).map(x=>[x.id,x.name])]
    panel(r?'编辑渠道':'新建渠道',`<div class="formgrid">
    <label class="field">渠道类型<select name="kind">${options(channelKinds.map(x=>[x,x]),r?.kind||kind,h)}</select></label>
    <label class="field">关联自提门店<select name="store" ${r?'disabled':''}>${options(items,r?.store||0,h)}</select></label>
    <label class="field wide">渠道名称<input required name="name" maxlength="40" placeholder="如 黄舣一群 · 周末试卖" value="${h(r?.name||'')}"></label>
    <label class="field wide">内部备注<input name="note" maxlength="160" value="${h(r?.note||'')}" placeholder="投放位置、负责人等，仅店主可见"></label>
    <label class="check wide"><input type="checkbox" name="active" ${r?.active===false?'':'checked'}>启用推广码</label></div>
    <p class="hint">关联门店后，该店可展示渠道名称和推广码，顾客首次进入时优先选中该店。名称请勿填写手机号。保存后门店不可更换，停用保留历史业绩。</p>`,async v=>{
      s.kind=''
      await commit({op:'channel',id:r?.id,p:{...v,store:r?r.store:+v.store,active:!!v.active}},r?'渠道已更新':'渠道已创建，点击推广码即可试用')
    },'保存渠道')
  }
  function detail(r){
    const metric=(name,value)=>`<div><span>${name}</span><b>${value}</b></div>`
    const nonPromo=r.other+r.delivery+r.writeOff-r.spend
    panel('渠道明细 · '+h(r.name),`<p>${from} 至 ${to}　${h(r.note||'')}</p>
      <div class="chBreak">${metric('销售原额',yen(r.gross))}${metric('退款',yen(r.refund))}${metric('净销售额',yen(r.net))}
      ${metric('采购与包装',yen(r.purchase+r.packaging))}${metric('佣金与提货费',yen(r.commission+r.pickup))}${metric('配送、报损及其他',yen(nonPromo))}
      ${metric('推广费',yen(r.spend))}${metric('每元投入净回报',r.roi==null?'—':r.roi.toFixed(2)+' 元')}${metric(s.open?'预计利润':'实际利润',yen(r.profit))}</div>
      <p class="hint">有效订单下单优惠 ${yen(r.savings)}，已从售价扣除，不再计入推广费。</p><h3>推广费 · ${r.expenses.length} 笔</h3>
      ${table(['日期','金额','备注','操作'],r.expenses.map(e=>`<tr><td>${e.date}</td><td>${yen(e.amount)}</td><td>${h(e.note)}</td><td><button type="button" class="link" data-act="editExpense" data-id="${e.id}">编辑</button></td></tr>`))}
      <h3>新增及购买客户 · ${r.people.length} 人</h3>
      ${table(['客户','建档','首次有效购买','截至期末'],r.people.map(c=>`<tr><td><button type="button" class="link" data-act="profile" data-id="${c.id}">${h(c.name)} · C${c.id}</button></td><td>${c.joined||'—'}</td><td>${c.first||'—'}</td><td>${c.repeat?'复购':'—'}</td></tr>`))}
      <h3>交付及退款订单 · ${db.period?"预览 ":""}${r.orderRows.length} 笔${db.period?"（完整明细见订单页）":""}</h3>
      ${table(['订单','交付日','状态','计入销售'],r.orderRows.map(o=>`<tr><td><button type="button" class="link" data-act="detail" data-id="${o.id}">${no(o)}</button></td><td>${o.date}</td><td>${stages[o.status]}</td><td>${yen(s.open||o.status==='done'?total(o).net:0)}</td></tr>`))}`,null,'',r.id?(channelOpen(db,r)?cmd('qr','推广码',r.id,'primary'):'')+cmd('expense','记费用',r.id,'')+cmd('edit','编辑',r.id,''):'',true)
    for(const b of drawer.querySelectorAll('[data-ch]'))b.onclick=click
  }
  async function qr(r,native=false){
    const result=await channelRequest(book,{id:r.id,native})
    if(!pane.isConnected)return
    const ext=result.png.startsWith('data:image/jpeg')?'jpg':'png'
    panel((native?'正式小程序码':'本机推广码')+' · '+h(r.name),`<div class="chCode">
      <img src="${result.png}" alt="渠道推广码">
      <a download="乡里鲜-${r.code}.${ext}" href="${result.png}">下载${native?'小程序码':'测试二维码'}</a>
      ${native?'':`<p>仅此电脑能直接打开链接。试用会计入访客，请用演示账本的无痕窗口，或在已连接的小程序内扫码。</p>
      <label class="field">顾客端链接<input readonly value="${h(result.link)}"></label>
      <div class="actions"><a href="${h(result.link)}" target="_blank" rel="noopener">试用链接 ↗</a>${cmd('copy','复制链接')}</div>
      <label class="field">小程序路径<input readonly value="${h(result.path)}"></label>
      ${book==='live'?cmd('native','生成正式小程序码',r.id,'primary'):'<small>演示账本仅供调试，勿将本机码用于线下投放。</small>'}`}</div>`)
    const copy=drawer.querySelector('[data-ch="copy"]'),nativeBtn=drawer.querySelector('[data-ch="native"]')
    if(copy)copy.onclick=async()=>{try{await navigator.clipboard.writeText(result.link);copy.textContent='已复制'}catch{drawer.querySelector('.chCode input').select();warn('请按 Ctrl+C 复制链接')}}
    if(nativeBtn)nativeBtn.onclick=async()=>{nativeBtn.disabled=true;try{await qr(r,true)}catch(e){warn(e.message)}finally{nativeBtn.disabled=false}}
  }
  async function click(e){
    const b=e.target.closest('[data-ch]')
    if(!b)return
    const {ch,id}=b.dataset,r=rows.find(x=>x.id===+id)
    if(ch==='new'||ch==='preset')return form(null,channelKinds[+id])
    if(ch==='refresh')return refresh()
    if(!data)return msg('请先加载推广记录')
    if(ch==='edit')return form(r)
    if(ch==='detail')return detail(r)
    if(ch==='expense')return editExpense(undefined,r.id)
    if(ch==='qr')try{await qr(r)}catch(e){warn(e.message)}
    if(ch==='csv')csv([['渠道','类型','状态','关联门店','推广费用','去重访客','有效下单访客','下单转化率','新增客户','首购人数','获客成本','购买客户','复购人数','复购率','净销售额','退款','有效订单下单优惠',s.open?'预计利润':'实际利润'],...list.map(x=>[x.name,x.kind,!x.id?'':channelOpen(db,x)?'启用':'暂停',stores(x.store),x.spend/100,x.visitors,x.converted,pct(x.conversion),x.newPeople,x.firstPaid,x.cac==null?'':x.cac/100,x.buyers,x.repeat,pct(x.repeatRate),x.net/100,x.refund/100,x.savings/100,x.profit/100])],'推广渠道-'+from+'至'+to)
  }
  actions.onclick=click;pane.onclick=click
  await refresh()
}
