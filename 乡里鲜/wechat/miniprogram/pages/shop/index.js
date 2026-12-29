const app=getApp()
const {pageHooks,money,toast,action,picture}=require('../../ui.js')
const same=(a,b)=>a.label===b.label&&a.size===b.size
const price=(s,n)=>Math.round(s.price*Math.round(n*1000)/1000)
const decorate=p=>({...p,pic:picture(p.id),unitPrice:money(p.price||p.specs[0].price),
  desc:p.specs[0].scaleTip|| (p.specs.length===1?'按'+p.unit+'预订':p.specs.map(s=>s.size?s.size+p.unit+'/'+s.label:'散装').join(' · ')),
  specs:p.specs.map(s=>({...s,title:s.size?s.size+p.unit+' / '+s.label:'按'+s.label+'买',money:money(s.price)}))})
const tidy=row=>({kind:row.kind,label:row.label,size:row.size,price:row.price,scaleKey:row.scaleKey||'',count:row.count})
Page({
  ...pageHooks(),
  switchCompany(){app.chooseCompany(false)},
  data:{companyName:app.companyName||'乡里鲜',signed:false,ready:false,products:[],cart:[],groups:['全部'],group:0,query:'',panel:'',name:'',phone:'',community:'',note:'',error:'',saving:false},
  family(){wx.navigateTo({url:'/pages/family/index'})},
  overdue(){wx.switchTab({url:'/pages/orders/index'})},
  scanPromo(){
    wx.scanCode({scanType:['qrCode'],success:r=>{
      if(!app.capturePromo({q:r.path||r.result||''}))return toast('请扫描当前账本的推广码')
      this.refresh()
    },fail:e=>{if(!/cancel/.test(e.errMsg))toast('未识别到推广码')}})
  },
  onLoad(query){app.capturePromo?.(query);this.choices=app.local('bag')||[];this.point=app.local('point');this.date=app.local('date')||''},
  async refresh(){
    const seq=this.seq=(this.seq||0)+1
    this.fetching=true
    try{
      const data=await app.customer('browse',{date:this.date,point:this.point})
      if(seq!==this.seq||this.data.panel)return
      this.updateBenefits(data)
      this.date=data.date
      if(!this.point&&!this.choices.length&&data.promotion?.store)this.point=data.promotion.store
      const point=data.stores.find(s=>s.id===this.point)||data.stores[0]
      this.point=point?point.id:null
      const products=data.products.map(decorate)
      const groups=['全部',...new Set(products.map(p=>p.category))]
      this.setData({promoKind:data.promotion?.kind||'',promoOff:!!app.promo&&!data.promotion,payMode:data.payMode,lateCount:(data.orders||[]).filter(o=>o.pickup?.late).length,ready:true,newReply:data.staffLast>Number(app.local('chatRead')||0),stores:data.stores,point:point||null,storeIndex:Math.max(0,data.stores.indexOf(point)),date:data.date,today:data.today,end:data.end,
        deals:data.campaigns.map(g=>{
          const items=g.items.map(x=>({...x,money:money(x.price),desc:(x.presale?'预售 · ':'')+x.name+' · '+(x.size?x.size+x.unit+'/':'')+x.label+(x.scaleTip?' · '+x.scaleTip:'')}))
          return {...g,items,finish:g.end.replace('T',' '),begin:g.start.replace('T',' '),when:g.pickup.replace('T',' '),summary:items.map(x=>x.desc+' '+x.money).join('，')}
        }),
        products,groups,group:this.data.group<groups.length?this.data.group:0,error:''})
      const again=app.local('again')
      if(again){
        const temp=this.choices.map(x=>({...x}))
        let missing=false
        for(const line of again){
          const p=products.find(x=>x.id===line.kind)
          if(!p){missing=true;continue}
          const s=p.specs.find(x=>same(x,line)&&(!x.size||Math.round(x.size*line.count*1000)===Math.round(line.qty*1000)))
          if(!s){missing=true;continue}
          const old=temp.find(x=>x.kind===line.kind&&same(x,line))
          if(old)old.count=Math.round((old.count+line.count)*1000)/1000
          else temp.push({...tidy({...s,kind:line.kind,count:line.count}),name:p.name,unit:p.unit})
        }
        app.clear('again')
        this.choices=temp;this.changed();this.setData({panel:'bag'})
        if(missing)toast('缺少原规格的商品需重新选购')
      }else this.compute()
    }catch(e){this.setData({error:e.message})}
    finally{if(seq===this.seq)this.fetching=false}
  },
  changed(){
    app.save('bag',this.choices);app.clear('pending')
    this.compute()
  },
  compute(){
    const totals={}
    let sum=0
    const cart=this.choices.map((x,i)=>{
      const p=this.data.products.find(y=>y.id===x.kind),s=p&&p.specs.find(y=>same(x,y))
      const sub=price(x,x.count)
      sum+=sub
      totals[x.kind]=(totals[x.kind]||0)+Math.round(x.count*(x.size||1)*1000)
      let issue=''
      if(!s||s.price!==x.price||(s.scaleKey||'')!==(x.scaleKey||''))issue='规格或价格有变，请移除重选'
      else if(s.max<x.count||p.tracked&&totals[x.kind]>Math.round(p.available*1000))issue='库存不足，请调整数量'
      return {...x,i,issue,pic:picture(x.kind),sub:money(sub),desc:s?.scaleTip||(x.size?x.size+x.unit+'/'+x.label:'散卖')}
    })
    this.sum=sum
    this.setData({cart,total:money(sum),invalid:!cart.length||cart.length>20||cart.some(x=>x.issue)||!this.point})
    this.filter()
  },
  filter(){
    const {group,groups,query,products}=this.data
    const goods=products.filter(x=>(!group||x.category===groups[group])&&x.name.toLowerCase().includes(query.trim().toLowerCase()))
    this.setData({goods:goods.map(x=>({...x,selected:this.choices.some(s=>s.kind===x.id)}))})
  },
  search(e){this.setData({query:e.detail.value});this.filter()},
  group(e){this.setData({group:+e.currentTarget.dataset.index});this.filter()},
  location(e){
    this.point=this.data.stores[+e.detail.value].id
    app.save('point',this.point);app.clear('pending');this.refresh()
  },
  dateChange(e){this.date=e.detail.value;app.save('date',this.date);app.clear('pending');this.refresh()},
  select(e){
    if(this.fetching)return toast('商品信息刷新中，请稍候')
    const p=this.data.products.find(x=>x.id===e.currentTarget.dataset.id)
    if(!p||!p.specs[0].max)return toast('暂不可订')
    const index=Number(e.currentTarget.dataset.spec||0)
    this.setData({pick:p,panel:'pick'});this.specAt(index)
  },
  spec(e){this.specAt(+e.currentTarget.dataset.index)},
  specAt(index){
    const p=this.data.pick,s=p.specs[index]
    if(!s.max)return toast('这个规格已售罄')
    const prev=this.choices.find(x=>x.kind===p.id&&same(x,s))
    this.setData({specIndex:index,spec:s,update:!!prev})
    this.quantity(prev?prev.count:Math.min(s.max,1))
  },
  quantity(v){
    const n=Number(v),s=this.data.spec
    this.setData({count:v,subtotal:money(price(s,n||0)),baseCount:Math.round((n||0)*s.size*1000)/1000})
  },
  amount(e){this.quantity(e.detail.value)},
  delta(e){const s=this.data.spec;this.quantity(Math.min(s.max,Math.max(s.whole?1:.001,Math.round(((+this.data.count||0)+Number(e.currentTarget.dataset.step))*1000)/1000)))},
  add(){
    if(this.locked)return
    const {pick,spec,count}=this.data,n=Number(count)
    if(!n||n<0||n>spec.max||n>99999||Math.round(n*1000)/1000!==n||(spec.whole&&!Number.isInteger(n))||!price(spec,n))return toast('请核对数量和库存')
    const rows=this.choices.filter(x=>x.kind!==pick.id||!same(x,spec))
    if(rows.length>=20)return toast('每单最多 20 种规格')
    rows.push({...tidy({...spec,kind:pick.id,count:n}),name:pick.name,unit:pick.unit})
    this.choices=rows;this.changed();this.close();toast('已更新购物袋')
  },
  bag(){if(this.fetching)return toast('刷新中，请稍候');this.setData({panel:'bag'})},
  remove(e){if(this.locked)return;this.choices.splice(+e.currentTarget.dataset.index,1);this.changed()},
  edit(e){
    if(this.locked)return
    const x=this.choices[+e.currentTarget.dataset.index]
    const p=this.data.products.find(y=>y.id===x.kind)
    const i=p?p.specs.findIndex(y=>same(x,y)&&y.max>0):-1
    if(i<0)return toast('请删除这个规格并重选')
    this.setData({pick:p,panel:'pick'});this.specAt(i)
  },
  updateBenefits(data){
    const b=data.benefits||{offers:[],tickets:[],programs:[],bundles:[]}
    const options=b.tickets.filter(x=>x.state==='可使用')
    this.setData({offers:b.offers,tickets:b.tickets,invited:b.invited||null,
      programs:b.programs.map(x=>({...x,threshold:money(x.giftMin)})),
      bundles:b.bundles.map(x=>({...x,priceText:money(x.price),originalText:money(x.original)})),
      choices:options,couponTitles:['不使用优惠券',...options.map(t=>t.name+' · '+t.text)]})
    this.claimNonce=data.nextNonce
  },
  wallet(){this.setData({panel:'wallet',claimPhone:this.data.claimPhone||app.local('contact')?.phone||''})},
  claim:action(async function(e){
    const phone=this.data.claimPhone
    if(!/^1[3-9]\d{9}$/.test(phone))return toast('请输入下单手机号')
    const data=await app.customer('claimTicket',{phone,id:+e.currentTarget.dataset.id,nonce:this.claimNonce})
    this.updateBenefits(data);this.setData({phone});toast('已领取，请在结算时选券')
  }),
  makeLink:action(async function(e){
    this.updateBenefits(await app.customer('createInvite',{id:+e.currentTarget.dataset.id}))
    toast('邀请已生成，请点击分享')
  }),
  onShareAppMessage(e){
    const p=this.data.programs?.find(x=>x.code&&x.code===e?.target?.dataset?.code)
    return {title:p?'乡里鲜 · '+p.name:'乡里鲜 · 新鲜预订',path:'/pages/shop/index?company='+app.cfg.book+(p?'&invite='+p.code:'')}
  },
  checkout(e){
    const id=+e?.currentTarget?.dataset?.bundle
    const bundle=id?this.data.bundles.find(x=>x.id===id):null
    if(!this.point)return toast('请先选择门店')
    if(!bundle&&this.data.invalid)return
    this.setData({panel:'checkout',bundle,units:1,couponIndex:0,useInvite:!!this.data.invited,...(app.local('contact')||{})})
    this.quote()
  },
  changeTicket(e){this.setData({couponIndex:+e.detail.value});this.quote()},
  unitStep(e){this.setData({units:Math.min(this.data.bundle.limit,Math.max(1,this.data.units+(+e.currentTarget.dataset.step)))});this.quote()},
  toggleInvite(){this.setData({useInvite:!this.data.useInvite})},
  quote(){
    const {bundle,units,choices,couponIndex,useInvite,invited}=this.data
    const base=bundle?bundle.price*units:this.sum
    const t=choices?.[couponIndex-1]
    const cut=!t||base<t.min?0:Math.min(base-1,t.kind==='rate'?Math.min(base-Math.round(base*t.rate/100),t.cap||base):t.off)
    const payable=base-cut
    this.setData({priceText:money(payable),noDiscount:!!t&&!cut,discountText:money(cut+(bundle?(bundle.original-bundle.price)*units:0))})
    return {ticketId:t?.id||0,payable,...(bundle?{bundleId:bundle.id,units}:{}),...(useInvite&&invited?{invite:invited.code}:{})}
  },
  field(e){this.setData({[e.currentTarget.dataset.key]:e.detail.value})},
  join(e){
    if(this.fetching)return toast('正在刷新，请稍候')
    const deal=this.data.deals[+e.currentTarget.dataset.index]
    const points=this.data.stores.filter(x=>deal.stores.includes(x.id))
    if(!deal.open||!points.length)return toast('暂不可参团')
    const shopIndex=Math.max(0,points.findIndex(x=>x.id===this.point))
    this.setData({deal,points,shopIndex,quantities:deal.items.map(()=>0),dealTotal:money(0),dealCount:0,panel:'join',...(app.local('contact')||{})})
  },
  dealPoint(e){this.setData({shopIndex:+e.detail.value})},
  dealQty(e){
    const {index,step}=e.currentTarget.dataset,{deal,quantities}=this.data
    const next=quantities.slice(),i=Number(index)
    next[i]=Math.min(deal.items[i].max,Math.max(0,step?next[i]+Number(step):Math.floor(Number(e.detail.value)||0)))
    const count=next.reduce((s,n)=>s+n,0)
    this.setData({quantities:next,dealCount:count,dealTotal:money(next.reduce((s,n,j)=>s+n*deal.items[j].price,0))})
    if(!step)return String(next[i]||'')
  },
  submitDeal:action(async function(){
    const {deal,points,shopIndex,dealCount,quantities,name,phone,community,note}=this.data
    if(!name.trim()||!/^1[3-9]\d{9}$/.test(phone))return toast('请核对提货人和手机号')
    if(!dealCount||dealCount>deal.limit)return toast('请核对限购数量')
    const items=deal.items.map((x,i)=>tidy({...x,count:quantities[i]})).filter(x=>x.count)
    const payload={campaign:deal.id,date:deal.pickup.slice(0,10),store:points[shopIndex].id,items,sum:items.reduce((s,x)=>s+x.price*x.count,0),name,phone,community,note}
    const request=JSON.stringify(payload)
    this.setData({saving:true})
    try{
      let prev=app.local('pendingGroup')
      if(!prev||prev.request!==request){
        const result=await app.customer('browse')
        prev={request,nonce:result.nextNonce};app.save('pendingGroup',prev)
      }
      const d=await app.customer('submit',{...payload,nonce:prev.nonce})
      app.clear('pendingGroup');app.save('contact',{name,phone,community})
      this.setData({note:'',panel:''})
      wx.navigateTo({url:'/pages/detail/index?id='+d.submitted})
    }finally{this.setData({saving:false})}
  }),
  submit:action(async function(){
    const {phone,community,note,invalid}=this.data,name=this.data.name.trim()
    if(this.fetching)return toast('正在更新门店和日期，请稍候')
    if((!this.data.bundle&&invalid)||!name||!/^1[3-9]\d{9}$/.test(phone))return toast('请核对提货人和手机号')
    this.setData({saving:true})
    try{
      const params=this.quote(),bundle=this.data.bundle
      if(this.data.noDiscount)return toast('未达使用门槛，请重新选券')
      const items=bundle?bundle.items.map(x=>tidy({...x,count:x.count*params.units})):this.choices.map(tidy)
      const payload={store:this.data.point.id,date:this.data.date,items,sum:bundle?bundle.original*params.units:this.sum,name,phone,community,note,...params}
      const request=JSON.stringify(payload)
      let prev=app.local('pending')
      if(!prev||prev.request!==request){
        const result=await app.customer('browse',{date:payload.date})
        prev={request,nonce:result.nextNonce};app.save('pending',prev)
      }
      const result=await app.customer('submit',{...payload,nonce:prev.nonce})
      app.save('contact',{name,phone,community})
      app.clear('invite');app.clear('pending')
      if(!bundle){this.choices=[];this.changed()}
      this.setData({note:'',panel:'',bundle:null})
      wx.navigateTo({url:'/pages/detail/index?id='+result.submitted})
    }finally{this.setData({saving:false})}
  })
})
