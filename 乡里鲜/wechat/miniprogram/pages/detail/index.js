const app=getApp()
const {money,pageHooks,action,confirm,view,toast}=require('../../ui.js')
const tips={unpaid:'预订已提交，请联系商家线下付款。',paid:'商家已收款，正在安排分货。',packed:'商品已分货，请等待门店确认到货。',ready:'请到自提门店出示此码，勿转发他人。',done:'提货已完成，凭证已失效。',refund:'已全额退款，提货凭证已失效。',cancel:'预订已取消，提货凭证已失效。'}
Page({
  ...pageHooks(),
  data:{signed:false,o:null,error:'',demo:app.cfg.mode==='mock',phases:['预订','收款','分货','到店','提货']},
  onLoad(params){this.id=+params.id},
  accept(d){
    if(this.rev>d.rev)return
    this.rev=d.rev
    const o=d.orders.find(x=>x.id===this.id)
    if(o?.wepay)o.wepay.refundText=money(o.wepay.refund)
    this.setData({o:o?view(o):null,tip:o?o.pickupText||(o.status==='paid'&&o.weight&&o.weight.state!=='settled'?(o.wepay?.supplement?'请核对实称重量，仅需补付差额。':o.weight.state==='back'?'请等待差额退回，请勿重复申请。':o.weight.state==='due'?'请联系商家核对差额。':'商家称重后将按实重结算。'):'')||(o.status==='unpaid'&&o.wepay?'请在订单内完成支付，结果以商家确认记录为准。':'')|| (o.blocked?'门店正在核对异常，请等通知再出发。':o.groupText||tips[o.status]):'',error:o?'':'没有找到这张订单',
      stage:o?['unpaid','paid','packed','ready','done'].indexOf(o.status):-1})
  },
  async refresh(){
    if(this.fetching)return
    this.fetching=true
    try{this.accept(await app.customer('browse'))}
    catch(e){this.setData({error:e.message,o:null})}finally{this.fetching=false}
  },
  lossReport:action(async function(){
    const rev=this.rev,id=this.id
    const sent=await require('../../loss.js').submitReport(this.data.o.lossOptions,async p=>{
      this.accept(await app.customer('lossReport',{...p,id,rev}))
    })
    if(sent)toast('已提交货损')
  }),
  pay:action(async function(){
    const o=this.data.o
    if(!o?.wepay?.available||o.status!=='unpaid'&&!o.wepay.supplement)return
    this.setData({paying:true})
    try{
      await require('../../pay.js')(app,o,toast)
    }finally{this.setData({paying:false});await this.refresh()}
  }),
  checkPay:action(async function(){
    try{
      const o=this.data.o
      await app.customer('payCheck',{id:o.id,number:o.wepay.number})
    }finally{await this.refresh()}
  }),
  planField(e){this.setData({[e.currentTarget.dataset.key]:e.detail.value})},
  askTime:action(async function(){
    const {planDay,planTime}=this.data
    if(!planDay||!planTime)return toast('请选择日期和时间')
    const d=await app.customer('askTime',{rev:this.rev,id:this.id,until:planDay+'T'+planTime})
    this.accept(d);toast('已提交，等待确认')
  }),
  cancel:action(async function(){
    if(!await confirm('取消这笔预订？','如已付款，请先查询结果或联系商家核对。'))return
    const wepay=this.data.o?.wepay
    if(wepay?.status==='wait'){
      const result=await app.customer('payClose',{id:this.id,number:wepay.number})
      if(result.status!=='closed'){await this.refresh();return toast('订单状态已变化，请核对')}
    }
    this.accept(await app.customer('cancel',{id:this.id}));toast('已取消预订')
  }),
  again(){app.save('again',this.data.o.lines);wx.switchTab({url:'/pages/shop/index'})},
  copy(){
    if(this.data.demo&&this.data.o.ticket)wx.setClipboardData({data:this.data.o.ticket,success:()=>toast('已复制扫码内容')})
  },
  issue(){wx.navigateTo({url:'/pages/request/index?role=customer&id='+this.id})},
  all(){wx.switchTab({url:'/pages/orders/index'})}
})
