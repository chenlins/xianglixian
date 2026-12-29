const app=getApp()
const {pageHooks,action,confirm,toast,money}=require('../../ui.js')
const pay=require('../../pay.js')
const opt=e=>e.currentTarget.dataset
Page({
  ...pageHooks(),
  data:{signed:false,ready:false,error:'',plans:[],subs:[],stores:[],panel:'',cycles:['周','月'],modes:['一次付清','逐期付款，不自动扣款']},
  accept(d){
    if(this.rev>d.rev)return
    this.rev=d.rev;this.nextNonce=d.nextNonce
    const subs=d.family.subs.map(s=>{
      const slots=s.slots.map(x=>({...x,price:money(x.offer.price)}))
      const next=s.bills.find(b=>b.status==='unpaid')
      const bills=s.bills.filter(b=>b===next||b.due||b.wepay?.refund||b.wepay?.status==='wait').map(b=>({...b,text:money(b.due||b.wepay?.refund||b.amount),period:s.mode==='once'?'一次付清':'第 '+(slots.find(x=>x.bill===b.id)?.no||'—')+' 期'}))
      return {...s,slots,bills,dueText:money(s.due),unpaidText:money(s.unpaid),unusedText:money(s.unused),title:slots[slots.length-1].offer.title}
    })
    const plans=[{id:0,title:'自选家庭套餐',lead:3},...d.family.plans.map(x=>({...x,fee:money(x.price)}))]
    this.specs=d.products.flatMap(p=>p.specs.filter(x=>!x.scale&&x.price).map(x=>({name:p.name,kind:p.id,price:x.price,label:x.label,size:x.size,fee:money(x.price)})))
    const current=subs.find(s=>s.id===this.subID)||null
    this.setData({ready:true,today:d.today,plans,subs,stores:d.stores,error:'',panel:'',current,nextDate:current?.slots.find(x=>x.no===current.next&&x.date>d.today)?.date||d.today})
  },
  async refresh(){
    if(this.fetching||this.data.panel)return
    this.fetching=true
    try{this.accept(await app.customer('browse'))}catch(e){this.setData({error:e.message})}finally{this.fetching=false}
  },
  view(e){
    this.subID=+opt(e).id
    const current=this.data.subs.find(s=>s.id===this.subID)||null
    const d=current?.slots.find(x=>x.no===current.next)?.date
    this.setData({current,nextDate:d>this.data.today?d:this.data.today,panel:''})
  },
  order(e){wx.navigateTo({url:'/pages/detail/index?id='+opt(e).id})},
  form(e){
    const {plans,today,stores}=this.data,kind=opt(e).kind
    const s=kind?this.data.current:null,edit=kind==='edit'
    const last=s?.slots[s.count-1],old=(s?.slots.find(x=>x.no===s.next)||last)?.offer
    const index=Math.max(0,plans.findIndex(x=>x.id===(old?.plan||+opt(e).id)))
    const rule=s||plans[index],date=s?(edit?this.data.nextDate:s.renewal):today
    const specs=this.specs.map(x=>{
      const l=old&&!plans[index].id&&old.items.find(i=>i.kind===x.kind&&i.size===x.size&&i.label===x.label)
      return {...x,count:l?l.count/old.copies:0}
    })
    this.setData({panel:'form',edit,renew:kind==='renew',specs,index,count:edit?s.slots.filter(x=>!x.order&&!x.cancelled).length:rule.count||4,
      cycle:rule.cycle==='month'?1:0,step:rule.step||1,copies:old?.copies||1,mode:s?.mode==='once'?0:1,
      point:Math.max(0,stores.findIndex(x=>x.id===s?.store)),start:date<today?today:date,name:s?.name||'',phone:s?.phone||'',community:s?.community||'',oldPrice:old?.price||0})
    this.quote()
  },
  field(e){
    const {key,i}=opt(e),v=e.detail.value
    if(key==='spec'){
      const specs=this.data.specs.slice()
      specs[+i]={...specs[+i],count:v}
      this.setData({specs})
    }else this.setData({[key]:['index','mode','point','cycle'].includes(key)?Number(v):v})
    this.quote()
  },
  quote(){
    const d=this.data,p=d.plans[d.index]
    const price=(p.id?p.price:d.specs.reduce((n,x)=>n+Number(x.count)*x.price,0))*Number(d.copies)
    this.setData({price,per:money(price),sum:money(price*Number(d.count))})
  },
  submit:action(async function(){
    const d=this.data,s=d.current
    const p={plan:d.plans[d.index].id,copies:+d.copies,price:d.price,count:+d.count,step:+d.step,cycle:d.cycle?'month':'week',start:d.start,mode:d.mode?'part':'once',
      store:d.stores[d.point]?.id,name:d.name,phone:d.phone,community:d.community,parent:d.renew?s.id:0,
      items:d.specs.filter(x=>+x.count>0).map(x=>({kind:x.kind,size:x.size,label:x.label,count:+x.count}))}
    if(!d.price||!p.store)throw Error('请选择商品和自提点')
    if(!await confirm(d.edit?'确认修改':'确认订购',d.per+' / 期，合计 '+d.sum+'。'+(d.edit&&d.oldPrice!==d.price?'未出单已付 '+s.unusedText+' 将待退，新价需另付。':'按期到店自提，已出单期次单独办理售后。')))return
    const result=d.edit?await app.customer('subscription',{action:'edit',p,id:s.id,rev:this.rev}):await app.customer('subscribe',{p,nonce:this.nextNonce,rev:this.rev})
    this.subID=result.subscribed||s.id
    this.accept(result)
  }),
  manage:action(async function(e){
    const {act,no}=opt(e),s=this.data.current
    const text={pause:'暂停后不再生成新订单。',resume:'恢复后首次自提 '+this.data.nextDate,skip:'本期及后续顺延，保留已付款。',cancel:'取消剩余未出单期次，待退 '+s.unusedText+'。'}[act]
    if(!await confirm('核对订购变更',text+' 已出单期次按原单处理。'))return
    const d=await app.customer('subscription',{action:act,id:s.id,rev:this.rev,p:{start:this.data.nextDate,no:+no||0}})
    this.accept(d)
  }),
  resumeDate(e){this.setData({nextDate:e.detail.value})},
  payment:action(async function(e){
    const b=this.data.current.bills.find(x=>x.id===+opt(e).id)
    if(!b?.wepay?.available)return
    try{await pay(app,{id:b.id,sum:b.amount,payText:money(b.amount),wepay:b.wepay},toast)}finally{await this.refresh()}
  }),
  closePayment:action(async function(e){
    const b=this.data.current.bills.find(x=>x.id===+opt(e).id)
    if(!b?.wepay?.number)return
    try{await app.customer('payClose',{id:b.id,number:b.wepay.number})}finally{await this.refresh()}
  })
})
