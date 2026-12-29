import {dealTypes,emptyDeals,ongoing,brief,ticketInfo,bundleInfo} from './deals.js'
import {dateStr,shift,total,lookup,stages} from './domain.js'
import {sourceName,channelOpen} from './channels.js'

const btn=(key,label,id=0,cls='link')=>`<button type="button" data-deal="${key}" data-id="${id}" class="${cls}">${label}</button>`
const input=(key,label,value,params='')=>`<label class="field">${label}<input name="${key}" value="${value}" required ${params}></label>`
const num=(key,label,value,max=100)=>input(key,label,value,`type="number" min="1" max="${max}" step="1"`)
const cash=(key,label,value,min=0)=>input(key,label+'（元）',value,`type="number" min="${min}" max="1000000" step="0.01"`)
const sum=(xs,f)=>xs.reduce((s,x)=>s+f(x),0)
const discount=o=>o.deal?.packageCut+o.deal?.couponCut||0
export function customerDeals(db,c,h,money){
  if(!db.deals)return ''
  const owners=new Set(c.orders.filter(o=>o.web).map(o=>o.web.owner+o.web.phone))
  const wallet=db.deals.tickets.filter(t=>owners.has(t.owner+t.phone))
  const cuts=sum(c.orders.filter(o=>total(o).active),discount)
  if(!wallet.length&&!cuts)return ''
  return `<details class="mkNotes"><summary>优惠与邀请 · 领券 ${wallet.length} 张 · 有效订单下单优惠 ${money(cuts,true)}</summary>${wallet.map(t=>{
    const x=ticketInfo(db,t)
    return `<p>${t.day}　${h(x.name)} · ${x.state} · 到期 ${x.end}</p>`
  }).join('')}</details>`
}
let view='plans'
export function mountDeals({db,book,panel,drawer,commit,esc:h,fen,money,table,kpis,no,csv,icon,warn}){
  const el=document.querySelector('#view'),actions=document.querySelector('#mkActions'),day=dateStr()
  const {plans,tickets,links}=db.deals||emptyDeals()
  const fmt=n=>money(n,true)
  const orders=db.orders.filter(o=>o.deal)
  const paid=orders.filter(o=>total(o).active)
  const spent=sum(paid,discount)
  const issued=tickets.map(t=>{
    const x=ticketInfo(db,t)
    const c=db.orders.find(o=>o.web?.owner===t.owner&&o.web.phone===t.phone)
    return {...x,plan:t.plan,day:t.day,customer:c?'C'+c.customerId+' · '+c.customer:'待下单关联',order:t.order}
  })
  const review=issued.filter(x=>x.state.includes('待核'))
  const metrics=kpis([
    ['进行中',plans.filter(p=>ongoing(p)).length+'<em> 项</em>','CalendarDays','mint','全部 '+plans.length+' 项活动'],
    ['累计发券',tickets.length+'<em> 张</em>','NotebookTabs','blue','含邀请奖励 '+tickets.filter(t=>t.order).length+' 张'],
    ['有效订单优惠',fmt(spent),'ShoppingBag','orange',paid.length+' 笔 · 下单时让利'],
    ['优惠单净收款',fmt(sum(paid,o=>total(o).net)),'Wallet','violet','含已付待提 · 已扣退款']
  ])
  const offerFor=o=>[lookup(plans,o.deal.bundle),lookup(plans,lookup(tickets,o.deal.ticket)?.plan),lookup(plans,lookup(links,o.deal.link)?.plan)].filter(Boolean).map(p=>p.name).join(' / ')
  const orderButton=o=>`<button type="button" class="link" data-act="detail" data-id="${o.id}">${no(o)}</button>`
  const ledger=[['订单','客户','获客渠道','活动','套餐优惠','券优惠','下单实付价','退款','净收款','状态'],...orders.map(o=>[no(o),o.customer,sourceName(db,lookup(db.customers,o.customerId)?.origin),offerFor(o),o.deal.packageCut/100,o.deal.couponCut/100,(o.deal.base-discount(o))/100,o.returned/100,total(o).net/100,stages[o.status]])]
  const buttons=btn('export',icon('Download',16)+' 优惠明细',0,'')+btn('bundle','建套餐',0,'')+btn('invite','老带新',0,'')+btn('cut',icon('Plus',16)+' 发优惠券',0,'primary')
  actions.innerHTML=buttons
  function planRows(){
    if(!plans.length)return `<div class="mkIntro"><div><h2>先选一种优惠方式</h2><p>顾客可在选购页领券、选购套餐，提货后还可以邀请好友。</p></div><div class="actions">${Object.entries(dealTypes).map(([k,v])=>btn(k,'＋ '+v,0,'')).join('')}</div></div>`
    return table(['名称 / 类型','优惠内容','有效期','领取与使用','状态','操作'],plans.map(p=>{
      const b=p.kind==='bundle'?bundleInfo(db,p):null
      const count=tickets.filter(x=>x.plan===p.id).length
      const off=p.kind==='bundle'&&!b||p.kind==='invite'&&!channelOpen(db,lookup(db.channels,p.channel))
      const status=!p.active?'已暂停':off?'需核对配置':day>p.end?'已结束':day<p.start?'未开始':'进行中'
      const sub=p.kind==='invite'?sourceName(db,p.channel)+' · 每人限邀 '+p.limit+' 人':p.kind==='bundle'?b?.text||'商品停售、规格或原价有变':'每人限领 '+p.claims+' 张 · 每张 '+p.uses+' 次'
      const used=p.kind==='bundle'?sum(orders.filter(o=>o.deal.bundle===p.id&&o.status!=='cancel'),o=>o.deal.units)+' / 每人限 '+p.limit+' 份':
        p.kind==='invite'?count/2+' 对已发放':count+' / '+p.stock+' 张'
      return `<tr><td><b>${h(p.name)}</b><small>${dealTypes[p.kind]} · #${p.id}</small></td><td class="mkCopy">${h(brief(p))}<small>${h(sub)}</small></td><td>${p.start}<small>至 ${p.end}</small></td><td>${used}<small>${p.kind==='invite'?'奖励满 '+fmt(p.giftMin)+' 可用 · '+p.days+' 天':p.stock?'已使用 '+issued.filter(x=>x.plan===p.id).reduce((s,x)=>s+x.uses-x.left,0)+' 次':''}</small></td>
      <td><span class="badge ${status==='进行中'?'done':''}">${status}</span></td><td>${btn('toggle',p.active?'暂停':'启用',p.id)}${btn('copy','复制新建',p.id)}</td></tr>`
    }),'mkTable')
  }
  function render(){
    const sections={plans:'营销活动',tickets:'领券记录',invites:'邀请奖励',orders:'优惠订单'}
    let html
    if(view==='plans')html=planRows()
    if(view==='tickets')html=table(['领券日期','客户','券名称','面额 / 门槛','有效至','剩余次数','状态','用券订单'],issued.map(x=>`<tr><td>${x.day}</td><td>${h(x.customer)}</td><td>${h(x.name)}</td><td>${h(x.text)}</td><td>${x.end}</td><td>${x.left} / ${x.uses}</td><td>${x.state}</td><td>${orders.filter(o=>o.deal.ticket===x.id&&o.status!=='cancel').map(orderButton).join(' ')||'—'}</td></tr>`))
    if(view==='orders')html=table(ledger[0],ledger.slice(1).map((row,i)=>`<tr><td>${orderButton(orders[i])}</td>${row.slice(1).map((x,j)=>`<td>${j>=3&&j<=7?fmt(Math.round(x*100)):h(x)}</td>`).join('')}</tr>`))
    if(view==='invites')html=table(['邀请人','客户','首单','实收','邀请人奖励','新客奖励'],orders.filter(o=>o.deal.link).map(o=>{
      const l=lookup(links,o.deal.link),old=lookup(db.orders,l.order)
      const bonus=side=>{
        const t=tickets.find(x=>x.order===o.id&&x.side===side)
        if(!t)return ['cancel','refund','done'].includes(o.status)?'未达标':'待提货'
        const info=ticketInfo(db,t)
        return fmt(info.off)+' · '+info.state
      }
      return `<tr><td>C${old.customerId} · ${h(old.customer)}</td><td>C${o.customerId} · ${h(o.customer)}</td><td>${orderButton(o)}</td><td>${fmt(total(o).net)}</td><td>${bonus('old')}</td><td>${bonus('new')}</td></tr>`
    }))
    el.innerHTML=metrics+`${review.length?`<div class="mkAlert">${review.length} 张奖励券撤回前已有下单记录。待付款单已拦截，已付单不自动追收。请从领券记录核对用券订单。</div>`:''}
    <section><div class="secHead"><div class="tabs mkTabs">${Object.entries(sections).map(([key,label])=>btn(key,label,0,key===view?'chosen':'')).join('')}</div></div>${html}</section>
    <p class="footnote">统计全部日期。下单优惠已体现在实付价中，不要重复登记营销支出。部分退款按商品分摊的实付价计算，优惠栏保留下单快照。已发布的活动可暂停或复制新建。</p>`
    el.querySelector('section:last-of-type').onclick=click
  }
  function form(kind,prev){
    const p=prev||{},coupon=['cut','rate','new'].includes(kind)
    const list=db.products.filter(x=>x.enabled).flatMap(x=>[{label:x.unit,size:0,price:x.price},...x.packs].map(y=>({kind:x.id,label:y.label,size:y.size,price:y.price,text:x.name+' · '+y.label+' '+fmt(y.price)})))
    let rows=prev?.items?.map(x=>({i:list.findIndex(y=>x.kind===y.kind&&x.size===y.size&&x.label===y.label),count:x.count}))||[{i:0,count:1},{i:1,count:1}]
    const type=coupon?`<label class="field">券类型<select name="kind">${['cut','rate','new'].map(t=>`<option value="${t}" ${kind===t?'selected':''}>${dealTypes[t]}</option>`).join('')}</select></label>`:''
    const specials=kind==='invite'?`<label class="field wide">推广渠道<select name="channel"><option value="0">自动关联或新建老客户介绍渠道</option>${(db.channels||[]).filter(c=>c.kind==='老客户介绍'&&channelOpen(db,c)).map(c=>`<option value="${c.id}" ${p.channel===c.id?'selected':''}>${h(c.name)}</option>`).join('')}</select></label>
      ${cash('min','新客首单实付满',(p.min??8000)/100)}${num('limit','每人限邀人数',p.limit||10,999)}
      ${cash('oldGift','邀请人奖励',(p.oldGift||1000)/100,.01)}${cash('newGift','新客奖励',(p.newGift||500)/100,.01)}
      ${cash('giftMin','奖励券满多少可用',(p.giftMin??5000)/100)}${num('days','奖励自发放起有效天数',p.days||30,365)}`:
      kind==='bundle'?`<div class="wide" id="mkLines"></div>${cash('price','每份套餐价',p.price?p.price/100:'',.01)}${num('limit','每人限购份数',p.limit||3,999)}`:
      `${cash('min','订单满多少可用',(p.min??6000)/100)}<div id="mkOff"></div>
      ${num('stock','发放总张数',p.stock||100,100000)}${num('claims','每人限领张数',p.claims||1)}${num('uses','每张可用次数',p.uses||1)}`
    panel('新建'+(coupon?'优惠券':dealTypes[kind]),`<div class="formgrid">
      <label class="field ${coupon?'':'wide'}">活动名称<input required name="name" placeholder="例如 周末尝鲜" maxlength="36" value="${h(prev?prev.name.slice(0,30)+' · 新期':'')}"></label>
      ${type}${input('start','开始日期',day,'type="date"')}${input('end','结束日期（含当天）',shift(day,29),'type="date"')}${specials}</div>
      <p class="hint">${coupon?'门槛按套餐优惠后金额核算。每单限用一张，实付至少一分。新人券限首单一次。':kind==='invite'?'双方奖励均为一次性满减券。邀请人需有已提货线上订单，新客首单实付达标并提货后发券。退款后不达标会撤回。':'套餐按每项规格扣库存，按价格比例分摊优惠，可再用一张券。团购单独结算。'}</p>`,v=>{
        const payload={name:v.name,start:v.start,end:v.end,active:true,kind:v.kind||kind}
        for(const k of ['price','min','off','cap','newGift','oldGift','giftMin'])if(k in v)payload[k]=fen(v[k])
        for(const k of ['limit','channel','stock','days','uses','claims'])if(k in v)payload[k]=+v[k]
        if(v.kind==='new')payload.claims=payload.uses=1
        if(v.kind==='rate')payload.rate=Math.round(+v.rate*10)
        if(kind==='bundle'){
          if(rows.some(x=>!list[x.i]))return warn('请重新选择完整规格')
          payload.items=rows.map(r=>({...list[r.i],count:r.count}))
        }
        view='plans'
        commit({op:'deal',p:payload},'营销活动已发布')
      },'发布活动')
    const elem=k=>drawer.querySelector('[name='+k+']')
    if(coupon){
      elem('kind').onchange=()=>{
        const k=elem('kind').value
        drawer.querySelector('#mkOff').innerHTML=k==='rate'?input('rate','折扣（折）',(p.rate||85)/10,'type="number" step="0.1" min="0.1" max="9.9"')+cash('cap','最多减，0 不限',(p.cap||0)/100):cash('off','减免金额',(p.off||1000)/100,.01)
        for(const name of ['uses','claims']){
          const node=elem(name)
          if(k==='new')node.value=1
          node.readOnly=k==='new'
        }
      }
      elem('kind').onchange()
    }
    if(kind==='bundle'){
      const box=drawer.querySelector('#mkLines')
      function fill(){
        box.innerHTML=`<div class="subhead first"><b>每份套餐包含</b>${btn('add','＋ 添加规格')}</div>`+rows.map((x,i)=>`<div class="mkLine"><select aria-label="套餐商品" required><option value="">选择规格</option>${list.map((y,j)=>`<option value="${j}" ${x.i===j?'selected':''}>${h(y.text)}</option>`).join('')}</select><input aria-label="数量" required type="number" min="1" max="999" value="${x.count}">${btn('remove','移除',i)}</div>`).join('')+'<p class="hint" id="mkBase"></p>'
        const update=()=>box.querySelector('#mkBase').textContent='每份原价合计 '+fmt(sum(rows,r=>(list[r.i]?.price||0)*r.count))
        box.querySelectorAll('.mkLine').forEach((line,i)=>{
          line.querySelector('select').onchange=e=>{rows[i].i=e.target.value===''?-1:+e.target.value;update()}
          line.querySelector('input').oninput=e=>{rows[i].count=+e.target.value;update()}
          line.querySelector('button').onclick=()=>{rows.splice(i,1);fill()}
        })
        box.querySelector('[data-deal=add]').onclick=()=>{if(rows.length<20){rows.push({i:-1,count:1});fill()}}
        update()
      }
      fill()
    }
  }
  function click(e){
    const button=e.target.closest('[data-deal]')
    if(!button)return
    const action=button.dataset.deal,p=lookup(plans,+button.dataset.id)
    if(Object.hasOwn(dealTypes,action))return form(action)
    if(action==='toggle')return commit({op:'deal',id:p.id,active:!p.active},p.active?'活动已暂停':'活动已启用')
    if(action==='copy')return form(p.kind,p)
    if(action==='export')return csv(ledger,'优惠订单')
    view=action;render()
  }
  actions.onclick=click;render()
}
