import {btn,h,money,panel,show,toast} from './portal.js'
const find=(xs,id)=>xs.find(x=>x.id===+id)
const bottom=t=>`<button type="submit" class="solid wide">${t}</button>`
const back=()=>btn('subs','返回订购','outline')
const entry=(k,t,v,attrs='')=>`<label>${t}<input name="${k}" value="${h(v)}" ${attrs}></label>`
const pick=(k,t,list,index)=>`<label>${t}<select name="${k}">${list.map(([v,n])=>`<option value="${v}" ${String(index)===String(v)?'selected':''}>${h(n)}</option>`).join('')}</select></label>`
const number=(k,t,v,max)=>entry(k,t,v,`type="number" min="1" max="${max}" step="1" required`)
export function familyEntry(data){
  const n=data.family.subs.length
  return `<div class="subEntry"><div><b>定期订购 · 家庭套餐</b><small>${n?'我的订购 '+n+' 份':'按周或按月，到店自提'}</small></div>${btn('subs',n?'查看订购':'选套餐','outline')}</div>`
}
export function customerFamily({data,point,contact,request,accept,render,details}){
  const {plans,subs}=data.family,day=data.today
  const list=()=>show('定期订购',`<div class="subShop">
    ${subs.length?'<h3>我的订购</h3>':''}${subs.map(s=>{
      const x=s.slots.find(x=>x.no===s.next)||s.slots.at(-1)
      return `<div class="subOffer"><div class="line"><b>${h(x.offer.title)} · #${s.id}</b>${btn('subview:'+s.id,'查看','text')}</div>
      <p>${s.status} · ${s.cycleText} · ${h(s.point)}　${s.next?'第 '+s.next+' 期 '+x.date+' · '+x.status:''}</p></div>`
    }).join('')}
    <h3>选择家庭套餐</h3>
    ${plans.map(p=>`<div class="subOffer"><b>${h(p.title)}</b><p>${h(p.goods)}</p><div class="line"><strong>${money(p.price)} / 期</strong>${btn('subnew:'+p.id,'订购','solid')}</div></div>`).join('')}
    <p>可选择商家搭配，也可以自己组合固定价商品。</p></div>`,btn('subnew:0','自选商品订购','solid wide'))
  function view(s){
    show('订购 #'+s.id,`<div class="subShop"><h3>${h(s.point)} · ${s.status}</h3>
      <p>${s.cycleText} · ${s.count} 期 · ${s.mode==='part'?'逐期付款':'一次付清'}　未出单已付 ${money(s.unused)}</p>
      ${s.due?`<p class="notice">未履约款 ${money(s.due)} 待商家退回</p>`:''}
      ${s.unpaid?`<p class="notice">余下待付 ${money(s.unpaid)}。${s.paused?'恢复后可付款。':'网页订购请联系商家线下付款，逐期付款需每期主动支付。'}</p>`:''}
      <div class="tools">${s.next?btn((s.paused?'subresume:':'subpause:')+s.id,s.paused?'恢复':'暂停','outline')+btn('subedit:'+s.id,'修改套餐','outline')+btn('subcancel:'+s.id,'提前取消','text'):''}
      ${btn('subrenew:'+s.id,'续订','outline')}</div>
      ${s.slots.map(x=>`<div class="subOffer"><div class="line"><b>第 ${x.no} 期 · ${x.date}</b><span>${x.status}</span></div><p>${h(x.goods)}</p>
        <div class="line"><strong>${money(x.offer.price)}</strong>${x.order?btn('suborder:'+x.order,'查看订单','text'):x.cancelled?'':btn('subskip:'+s.id+'-'+x.no,'跳过本期','text')}</div></div>`).join('')}</div>`,back()+btn('subrefresh:'+s.id,'刷新','solid'))
  }
  const choices=data.products.flatMap(p=>p.specs.filter(x=>!x.scale&&x.price).map(x=>({...x,kind:p.id,name:p.name})))
  function edit(s,id,renew=false){
    const change=s&&!renew,x=s?.slots.find(x=>x.no===s.next)||s?.slots.at(-1)
    const plan=find(plans,id),old=x?.offer,q=s||plan
    const n=change?s.slots.filter(x=>!x.order&&!x.cancelled).length:q?.count||4
    const first=s?(renew?s.renewal:x.date):day
    const contactData=s||contact
    show(change?'修改后续期次':renew?'续订家庭套餐':'新建定期订购',`<div class="subShop">
      ${pick('plan','每期商品',[[0,'自选商品'],...plans.map(p=>[p.id,p.title+' · '+money(p.price)])],id)}
      <div id="subItems">${choices.map((v,i)=>{
        const before=old&&!plan?old.items.find(z=>z.kind===v.kind&&z.size===v.size&&z.label===v.label):null
        return `<label class="subItem"><span>${h(v.name)} · ${money(v.price)}/${h(v.label)}</span><input type="number" value="${before?before.count/old.copies:0}" name="qty${i}" min="0" max="999"></label>`
      }).join('')}</div><p id="subGoods"></p>
      <div class="subPair">${number('copies','每期份数',old?.copies||1,50)}${change?entry('count','剩余期数',n,'readonly'):number('count','订购期数',n,52)}
        ${number('step','每隔',q?.step||1,12)}${pick('cycle','周期单位',[['week','周'],['month','月']],q?.cycle||'week')}</div>
      ${entry('start','首次提货',first<day?day:first,'type="date" min="'+day+'" required')}
      ${change?'':pick('store','自提门店',data.stores.map(v=>[v.id,v.name]),s?.store||point)+pick('mode','付款方式',[['once','一次付清'],['part','逐期付款，不自动扣款']],s?.mode||'part')
        +entry('name','称呼',contactData.name||'','required maxlength="32"')+entry('phone','手机号',contactData.phone||'','type="tel" required pattern="1[3-9][0-9]{9}" maxlength="11"')+entry('community','小区',contactData.community||'','maxlength="50"')}
      <input type="hidden" name="nonce" value="${crypto.randomUUID()}">
      <p class="notice" id="subRules"></p></div>`,bottom(change?'确认修改':'确认订购'),(change?'subedit:':'subnew:')+(s?.id||0))
    const form=panel.querySelector('form'),items=panel.querySelector('#subItems')
    form.oninput=()=>{
      const v=Object.fromEntries(new FormData(form)),a=find(plans,v.plan)
      items.hidden=!!a
      if(!a)items.removeAttribute('hidden')
      const fee=price(v)
      panel.querySelector('#subGoods').textContent=a?.goods||'填写每期数量，未选填 0'
      panel.querySelector('#subRules').textContent=money(fee)+'/期 · 合计 '+money(fee*(+v.count))+'。付款后提前 '+(a?.lead??3)+' 天出单。已出单按原单履约。'+(change&&fee!==old.price?'改价将退回原未出单已付 '+money(s.unused)+'，新金额需另付。':'跳过将顺延，未出单可取消退款。')
    }
    form.oninput()
  }
  function rows(v){
    return choices.flatMap((x,i)=>+v['qty'+i]?[{kind:x.kind,label:x.label,size:x.size,count:+v['qty'+i],price:x.price}]:[])
  }
  const price=v=>(find(plans,v.plan)?.price||rows(v).reduce((n,x)=>n+x.price*x.count,0))*(+v.copies)
  const receive=d=>{accept(d);render()}
  return {
    async click(act,id){
      if(act==='subs')return list()
      const [k,no]=String(id).split('-'),s=find(subs,k)
      if(act==='subview')return view(s)
      if(act==='suborder')return details(+k)
      if(act==='subrefresh'){const d=await request('browse');receive(d);return view(find(d.family.subs,k))}
      if(act==='subnew')return edit(null,+k)
      if(act==='subedit'||act==='subrenew')return edit(s,(s.slots.find(x=>x.no===s.next)||s.slots.at(-1)).offer.plan,act==='subrenew')
      const label={subpause:'暂停订购',subresume:'恢复订购',subcancel:'提前取消',subskip:'跳过并顺延'}[act]
      const next=s.slots.find(x=>x.no===s.next)
      show(label,`<p>已出单期次请在订单里单独办理售后。</p>`+(act==='subresume'?entry('start','下一期日期',next.date>day?next.date:day,'type="date" required min="'+day+'"'):act==='subcancel'?'取消所有未出单期次，已付 '+money(s.unused)+' 待商家核对退回。':act==='subskip'?'第 '+no+' 期起顺延一个周期，保留次数。':'暂停后不再出单，恢复时重选日期。'),bottom(label),act+':'+id)
    },
    async submit(action,v){
      const [kind,k]=action.split(':'),[id,no]=k.split('-').map(Number)
      const p={...v,step:+v.step,count:+v.count,copies:+v.copies,store:+v.store,plan:+v.plan,price:price(v),items:rows(v),no,parent:id}
      const result=kind==='subnew'?await request('subscribe',{p,nonce:v.nonce,rev:data.rev}):await request('subscription',{id,action:kind.slice(3),p,rev:data.rev})
      receive(result);view(find(result.family.subs,result.subscribed||id));toast('订购已更新')
    }
  }
}

