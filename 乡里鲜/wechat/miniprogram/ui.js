const app=getApp()
const money=n=>'¥'+(n/100).toFixed(2)
const warning=e=>wx.showModal({title:'请核对',content:e.message||'操作失败，请重试',showCancel:false,confirmColor:'#087b60'})
const toast=title=>wx.showToast({title,icon:'none',duration:1900})
const confirm=(title,content)=>new Promise(resolve=>wx.showModal({title,content,confirmColor:'#087b60',success:r=>resolve(r.confirm),fail:()=>resolve(false)}))
function action(fn){
  return async function(...args){
    if(this.locked)return
    this.locked=true
    try{await fn.apply(this,args)}catch(e){warning(e)}
    finally{this.locked=false}
  }
}
const labels={unpaid:'待确认收款',paid:'待分货',packed:'待到店',ready:'待提货',done:'已提货',cancel:'已取消',refund:'已退款'}
const picture=id=>['egg','duckegg','chicken','duck'].includes(id)?id:'other'
function view(o){
  return {...o,payText:o.wepay?.supplement?money(o.weight.delta):money(o.sum),label:o.groupState||labels[o.status],amount:money(['unpaid','cancel'].includes(o.status)?o.sum:o.paid+(o.pending||0)),
    amountLabel:o.status==='unpaid'?'待付':o.status==='cancel'?'原价':'实付',refund:money(o.pending||o.returned),feeLabel:money(o.fee||0),
    goods:o.lines.map(x=>x.name+' '+x.description).join('、'),
    history:(o.history||[]).map(x=>({...x,amountText:x.amount?(x.amount>0?'补收 ':'退回 ')+money(Math.abs(x.amount)):''}))}
}
function polling(page){
  clearInterval(page.timer)
  page.timer=setInterval(()=>{if(page.data.signed&&!page.data.panel&&!page.locked&&!page.fetching)page.refresh()},6000)
}
function pageHooks(){
  return {
    openNotices(){wx.navigateTo({url:'/pages/notices/index'})},
    navigateStore(){
      const p=this.data.o||this.data.point||this.data.store
      if(!p?.location)return toast('暂无自提点坐标')
      const {lat,lng}=p.location
      const fallback=()=>wx.setClipboardData({data:(p.address||'')+' '+lng+','+lat,success:()=>toast('已复制地址与坐标')})
      if(!wx.openLocation)return fallback()
      wx.openLocation({latitude:lat,longitude:lng,scale:17,name:p.store||p.name,address:p.address||'',fail:fallback})
    },
    onShow(){
      this.setData({companyName:app.companyName||'乡里鲜',live:/^live\d*$/.test(app.cfg.book),signed:app.signed(),label:app.label,testable:app.testable,loginText:app.cfg.mode==='mock'?'进入本机演示':'微信登录'})
      if(this.data.signed)this.refresh()
      polling(this)
    },
    onHide(){clearInterval(this.timer)},
    onUnload(){clearInterval(this.timer)},
    async onPullDownRefresh(){
      try{if(this.data.signed)await this.refresh()}finally{wx.stopPullDownRefresh()}
    },
    alternate:action(async function(){await app.choose(app.cfg.mode==='mock'?'wechat':'mock')}),
    login:action(async function(){
      await app.login()
      this.setData({signed:true,error:''})
      await this.refresh()
    }),
    openChat(e){
      const {order,product}=e.currentTarget.dataset
      wx.navigateTo({url:'/pages/chat/index?order='+Number(order||0)+'&product='+encodeURIComponent(product||'')})
    },
    noop(){},
    close(){if(this.data.saving)return;this.setData({panel:'',error:''})}
  }
}
module.exports={money,warning,toast,confirm,action,labels,picture,view,pageHooks}
