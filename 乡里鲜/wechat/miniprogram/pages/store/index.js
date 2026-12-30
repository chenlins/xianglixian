const app=getApp()
const {pageHooks,money,action,toast,confirm,view,warning}=require('../../ui.js')
const statuses=['','paid','packed','ready','done','held']
const stage=o=>o.blocked?'held':o.status
const priority={held:0,ready:1,packed:2,paid:3,done:4}
const titles=['全部','待分货','待到店','待提货','已提货']
function scan(){
  return new Promise((resolve,reject)=>wx.scanCode({
    onlyFromCamera:app.cfg.mode!=='mock',scanType:['qrCode'],
    success:r=>resolve(r.result),
    fail:e=>/cancel/i.test(e.errMsg||'')?resolve(''):reject(Error('无法使用相机，请检查权限，或改用六位提货码'))
  }))
}
Page({
  ...pageHooks(),
  toggleLossHistory(){this.setData({showLossHistory:!this.data.showLossHistory})},
  lossReport:action(async function(e){
    const auth=app.staff,id=+e.currentTarget.dataset.id,rev=this.rev
    const sent=await require('../../loss.js').submitReport(this.orders.find(o=>o.id===id).lossOptions,async p=>{
      if(app.staff!==auth)throw Error('当前门店已变更，请退出重试')
      const d=await app.call('store','lossReport',{...auth,...p,id,rev})
      if(app.staff===auth)this.accept(d)
    })
    if(sent)toast('货损已上报')
  }),
  lossSign:action(async function(e){
    const auth=app.staff,id=+e.currentTarget.dataset.id,lossId=+e.currentTarget.dataset.loss,rev=this.rev
    if(!await confirm('确认签收补送？','请逐件核实 HD'+lossId+' 补送商品数量及质量。')||app.staff!==auth)return
    const d=await app.call('store','lossSign',{...auth,id,lossId,rev})
    if(app.staff===auth){this.accept(d);toast('已签收补送')}
  }),
  switchCompany(){app.chooseCompany(true)},
  data:{companyName:app.companyName||'乡里鲜',lateLabels:['未接通','已联系','稍后再联系','顾客要求退款'],lateActions:['记录联系','确认改约','登记退仓'],signed:false,store:null,stores:[],index:0,access:'',login:'',password:'',useStaff:false,live:app.cfg.book.startsWith('live'),demo:app.cfg.mode==='mock',
    error:'',query:'',filter:0,day:'',panel:'',input:'',confirmed:false,rows:[],groups:[]},
  async refresh(){
    if(this.fetching)return
    this.fetching=true
    try{
      if(!app.staff){
        if(this.feeData||this.data.store){this.clearFees();this.setData({panel:'',store:null,rows:[],match:null})}
        const d=await app.call('store','points')
        this.setData({store:null,stores:d.stores,error:'',index:this.data.index<d.stores.length?this.data.index:0})
      }else{
        const auth=app.staff
        const d=await app.call('store','list',{...auth,historyPage:this.historyNumber||1})
        if(app.staff===auth&&!this.data.panel)this.accept(d)
      }
    }catch(e){this.handle(e)}finally{this.fetching=false}
  },
  handle(e){
    if([401,403].includes(e.status)){this.clearFees();app.staff=null;this.setData({store:null,panel:'',access:'',rows:[]})}
    if(e.status===409){this.close();this.refresh();warning(e)}
    else this.setData({error:e.message})
  },
  accept(d){
    if(this.data.store&&this.rev>d.rev)return
    this.rev=d.rev
    this.historyNumber=d.historyPage?.number||1
    this.setData({historyPage:d.historyPage||null})
    this.orders=d.orders.map(view)
    this.setData({lossHistory:d.lossHistory||[],periodsDue:d.periods||[],activities:d.activities||[],promos:d.promos||[],error:'',store:d.store,employee:d.employee||'',canEarn:d.canEarn!==false,password:'',late:null,contactPhone:'',lateDone:d.lateDone||[],overdue:this.orders.filter(o=>o.pickup?.late).sort((a,b)=>a.pickup.until.localeCompare(b.pickup.until)),campaigns:d.campaigns,deliveries:d.deliveries||[],day:this.data.day||d.today,today:d.today,panel:'',access:'',input:'',match:null})
    this.filterRows()
  },
  toggleOffers(){this.setData({showOffers:!this.data.showOffers})},
  onShareAppMessage(options){
    const entry=this.data.store&&app.staff&&this.data.promos?.find(x=>x.code===options?.target?.dataset?.code)
    return {title:'乡里鲜 · 预订到店自提',path:'/pages/shop/index?company='+app.cfg.book+(entry?'&promo='+entry.code:'')}
  },
  promoImage:action(async function(e){
    const id=+e.currentTarget.dataset.id,entry=this.data.promos.find(p=>p.id===id),auth=app.staff
    if(!entry||!auth)return
    const d=await app.call('store','promoImage',{...auth,id})
    if(app.staff===auth)this.setData({panel:'promo',promo:entry,promoPNG:d.png})
  }),
  loginStore:action(async function(){
    const p=this.data.stores[this.data.index]
    if(!p)return toast('请先选择门店')
    const payload={store:p.id,access:this.data.access.trim()}
    if(p.personal||this.data.useStaff){
      const {staffToken}=await app.call('store','staffLogin',{store:p.id,login:this.data.login,password:this.data.password})
      payload.staffToken=staffToken
      delete payload.access
    }
    const d=await app.call('store','list',payload)
    app.staff=payload
    this.accept(d)
  }),
  exit(){
    if(app.staff?.staffToken)app.call('store','staffLogout',app.staff).catch(()=>{})
    this.clearFees();app.staff=null;this.orders=[];this.rev=0
    this.setData({panel:'',store:null,query:'',filter:0,day:'',login:'',password:'',access:'',rows:[],match:null})
    this.refresh()
  },
  choose(e){this.setData({index:+e.detail.value,access:'',login:'',password:'',useStaff:false})},
  toggleStaff(){this.setData({useStaff:!this.data.useStaff,access:'',password:''})},
  field(e){this.setData({[e.currentTarget.dataset.key]:e.detail.value})},
  search(e){this.setData({query:e.detail.value});this.filterRows()},
  historyNav(e){if(!this.fetching){this.historyNumber=+e.currentTarget.dataset.page;this.setData({day:'all'});this.refresh()}},
  changeDay(e){this.setData({day:e.currentTarget.dataset.day||e.detail.value,filter:0,query:''});this.filterRows()},
  changeStatus(e){this.setData({filter:+e.currentTarget.dataset.index});this.filterRows()},
  filterRows(){
    const {day,filter,query}=this.data
    const list=this.orders.filter(o=>day==='all'||day===(o.pickupDay||o.date))
    const tabs=filter===5||list.some(o=>o.blocked)?[...titles,'异常']:titles
    const groups=tabs.map((title,i)=>({title,n:list.filter(o=>!i||stage(o)===statuses[i]).length}))
    const selected=(this.data.deliveries||[]).find(d=>d.key===query)
    const rows=list.filter(o=>(!filter||stage(o)===statuses[filter])&&(selected?selected.ids.includes(o.id):(o.name+' '+o.tail+' '+o.no+' '+o.goods).toLowerCase().includes(query.trim().toLowerCase())))
    const elsewhere=day==='all'?0:this.orders.filter(o=>(o.pickupDay||o.date)!==day&&o.status!=='done').length
    rows.sort((a,b)=>priority[stage(a)]-priority[stage(b)]||b.date.localeCompare(a.date)||b.id-a.id)
    this.setData({groups,rows,elsewhere,packed:rows.filter(o=>o.status==='packed'&&!o.blocked&&!o.byBatch).length})
  },
  performance:action(async function(e){
    const auth=app.staff
    if(!auth||!this.data.canEarn)return
    try{
      const days=Number(e?.currentTarget?.dataset?.days||30)
      const {report}=await app.call('store','performance',{...auth,days})
      if(app.staff!==auth||this.data.store?.id!==auth.store)return
      this.setData({panel:'performance',error:'',report,periods:[7,30,90],agreements:[report.agreement,report.next].filter(Boolean)})
    }catch(e){this.handle(e)}
  }),
  earnings:action(async function(e){
    const auth=app.staff
    if(!auth)return
    try{
      const {mode='orders',offset}=e?.currentTarget?.dataset||{}
      const {statement:a}=await app.call('store','earnings',{...auth,feeMode:mode,feeOffset:Number(offset)||0,...(offset!=null?{feeRev:this.feeData?.rev}:{})})
      if(app.staff!==auth||this.data.store?.id!==auth.store)return
      this.feeData=a
      this.setData({panel:'earnings',feePage:a.page||null,error:'',feeRule:a.term+' · 佣金 '+a.rate/100+'% · 提货费 '+money(a.piece)+'/单位',
        feeTotals:[['累计佣金',a.commission],['累计提货费',a.pickup],['已实收',a.paid],['待结金额',a.due],['售后待扣回',a.credit],['抵扣后应收',a.netDue]].map(([name,v])=>({name,value:money(v)})),
        feeDates:'逾期 '+money(a.late)+' · 今日 '+money(a.now)+' · 未来 3 天 '+money(a.soon)})
      this.feeTab({currentTarget:{dataset:{mode:e?.currentTarget?.dataset?.mode||'orders'}}})
    }catch(e){this.handle(e)}
  }),
  feeTab(e){
    if(!this.feeData||this.data.panel!=='earnings')return
    const mode=e.currentTarget.dataset.mode
    const a=this.feeData
    if(a.page&&mode!==a.page.mode)return this.earnings(e)
    this.feeItems=mode==='orders'?a.rows.slice().sort((x,y)=>Number(!!y.remaining)-Number(!!x.remaining)||y.day.localeCompare(x.day)).map(r=>({
      no:r.no,title:r.remaining<0?'待扣回 '+money(-r.remaining):r.remaining?'待结 '+money(r.remaining):'已结清',
      subtitle:(r.tripNo?r.tripNo+' · ':'')+(r.groupTitle?r.groupTitle+' · ':'')+(r.legacy?'历史 ':'核销 ')+r.day+' · 到期 '+r.due,
      info:'佣金 '+money(r.commission)+' · 提货费 '+money(r.pickup)+' · 已结净额 '+money(r.paid),
      lines:[r.term+' · 净收 '+money(r.net)+' · 佣金 '+r.rate/100+'% · 每单位 '+money(r.piece),
        ...r.history.map((x,i)=>x.day+(i?' 调整后 ':r.legacy?' 期初 ':' 核销时 ')+'佣金 '+money(x.commission)+' · 提货费 '+money(x.pickup))]
    })):a.bills.map(b=>({no:b.no,title:'实收 '+money(b.cash),subtitle:b.date+' · '+b.method,
      info:'结算 '+money(b.credit+b.cash)+' · 扣回 '+money(b.credit),
      lines:b.lines.map(l=>l.no+(l.amount<0?' 扣回 ':' 结算 ')+money(Math.abs(l.amount)))}))
    this.setData({feeMode:mode,feeList:[],feeExpanded:''})
    this.moreFees()
  },
  moreFees(){
    const list=this.feeItems||[]
    const n=Math.min(list.length,this.data.feeList.length+15)
    this.setData({feeList:list.slice(0,n),feeMore:n<list.length})
  },
  toggleFee(e){
    const no=e.currentTarget.dataset.no
    this.setData({feeExpanded:this.data.feeExpanded===no?'':no})
  },
  clearFees(){
    this.feeData=null;this.feeItems=[]
    this.setData({feePage:null,lossHistory:[],showLossHistory:false,report:null,agreements:[],periodsDue:[],feeMode:'',feeMore:false,feeList:[],feeTotals:[],feeRule:'',feeDates:'',feeExpanded:''})
  },
  manifest(){
    const list=this.orders.filter(o=>this.data.day==='all'||(o.pickupDay||o.date)===this.data.day)
    const done=list.filter(o=>o.status==='done')
    const sums={}
    for(const o of list){
      if(o.status==='done'||o.blocked)continue
      for(const x of o.lines){
        const pack=x.size&&Math.round(x.size*x.count*1000)===Math.round(x.qty*1000)
        const title=x.name+' · '+(pack?x.size+x.unit+'/'+x.label:x.unit)
        if(!sums[title])sums[title]={title,ready:0,packed:0,paid:0}
        const value=sums[title]
        value[o.status]=Math.round((value[o.status]+(pack?x.count:x.qty))*1000)/1000
      }
    }
    this.setData({panel:'manifest',held:list.filter(o=>o.blocked).map(x=>x.no).join('、'),manifest:Object.values(sums),fee:money(done.reduce((s,o)=>s+o.fee,0)),done:done.length})
  },
  issue(e){wx.navigateTo({url:'/pages/request/index?role=store&id='+e.currentTarget.dataset.id})},
  lateOpen(e){
    const late=this.orders.find(o=>o.id===+e.currentTarget.dataset.id)
    if(!late?.pickup?.late)return
    const ask=late.pickup.ask||''
    this.setData({panel:'late',late,contactPhone:'',lateAction:0,lateResult:0,lateDay:ask.slice(0,10),lateTime:ask.slice(11),lateNote:'',verified:false,error:''})
  },
  lateVerify(){this.setData({verified:!this.data.verified})},
  latePhone:action(async function(){
    const auth=app.staff,id=this.data.late.id
    const d=await app.call('store','latePhone',{...auth,id,rev:this.rev})
    if(auth===app.staff&&this.data.panel==='late'&&this.data.late?.id===id)this.setData({contactPhone:d.phone||'未登记完整手机号'})
  }),
  lateSave:action(async function(){
    const {late,lateAction,lateResult,lateDay,lateTime,lateNote,verified}=this.data
    const auth=app.staff,kind=['contact','schedule','returning'][lateAction]
    if(!lateNote.trim())return toast('请填写处理说明')
    if(kind==='schedule'&&(!lateDay||!lateTime))return toast('请填写日期和时间')
    if(kind==='returning'&&!await confirm('确认登记退仓？','请在商品离店时登记，由后台确认回库和退款。'))return
    try{
      const d=await app.call('store','lateWork',{...auth,id:late.id,action:kind,result:['missed','reached','later','cancel'][lateResult],
        note:lateNote,verified,until:lateDay+'T'+lateTime,rev:this.rev})
      if(auth===app.staff){this.accept(d);toast('处理记录已保存')}
    }catch(e){this.handle(e)}
  }),
  signDelivery(e){
    const doc=this.data.deliveries[+e.currentTarget.dataset.index]
    this.batch=doc.batch?doc.key:undefined
    const incoming=this.orders.filter(o=>doc.pending.includes(o.id)&&!o.blocked&&o.status==='packed').map(o=>doc.batch?{...o,goods:doc.title+' · '+doc.goods+'（本单到齐后可提货）'}:o)
    if(incoming.length)this.setData({panel:'arrival',incoming,error:''})
  },
  findDelivery(e){
    const doc=this.data.deliveries[+e.currentTarget.dataset.index]
    this.setData({day:doc.day,filter:0,query:doc.key})
    this.filterRows()
  },
  arrive(e){
    const id=+e.currentTarget.dataset.id
    this.batch=undefined
    const incoming=this.data.rows.filter(o=>o.status==='packed'&&!o.blocked&&!o.byBatch&&(!id||id===o.id))
    if(incoming.length)this.setData({panel:'arrival',incoming,error:''})
  },
  receive:action(async function(){
    try{
      const d=await app.call('store','arrive',{...app.staff,batch:this.batch,ids:this.data.incoming.map(o=>o.id),rev:this.rev})
      this.accept(d);toast('已确认到货')
    }catch(e){this.handle(e)}
  }),
  manual(e){this.setData({panel:'input',input:'',error:'',expected:+e.currentTarget.dataset.id||0})},
  scan:action(async function(e){
    const input=await scan()
    if(input)await this.lookup(input,+e.currentTarget.dataset.id||0)
  }),
  submitInput:action(async function(){await this.lookup(this.data.input.trim(),this.data.expected)}),
  async lookup(input,id){
    const numeric=/^\d{6}$/.test(input)
    if(!numeric&&!/^XLX1:[DL]:[\w-]{32}$/.test(input))throw Error('请扫描乡里鲜提货二维码，或输入六位提货码')
    const proof=numeric?{code:input}:{ticket:input}
    const result=await app.call('store','find',{...app.staff,...proof})
    if(id&&result.match.id!==id)throw Error('凭证和当前订单不一致，请核对提货人')
    this.proof={...proof,rev:result.rev,id:result.match.id}
    this.setData({panel:'pickup',match:view(result.match),confirmed:false,error:'',input:''})
  },
  offline(e){
    const o=this.orders.find(x=>x.id===+e.currentTarget.dataset.id)
    if(!o||o.online||o.status!=='ready')return
    this.proof={rev:this.rev,id:o.id}
    this.setData({panel:'pickup',match:o,confirmed:false,error:''})
  },
  toggle(){this.setData({confirmed:!this.data.confirmed})},
  redeem:action(async function(){
    if(!this.data.confirmed)return toast('请先确认交付')
    try{
      const d=await app.call('store','pickup',{...app.staff,...this.proof,confirm:true})
      this.proof=null;this.accept(d);toast('已核销，提货完成')
    }catch(e){this.handle(e)}
  })
})
