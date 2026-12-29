const app=getApp()
const {pageHooks,action,confirm,toast}=require('../../ui.js')
const request=items=>new Promise((resolve,reject)=>{
  if(!wx.requestSubscribeMessage)return reject(Error('当前环境不支持微信订阅，请在体验版真机中操作'))
  wx.requestSubscribeMessage({
    tmplIds:items.map(x=>x.template),
    success:result=>resolve(items.filter(x=>result[x.template]==='accept')),
    fail:()=>reject(Error('未完成微信授权，请检查订阅消息设置和模板'))
  })
})
Page({
  ...pageHooks(),
  data:{signed:false,rows:[],groups:[],inbox:[],channel:'mock',busy:false,ready:false,error:''},
  accept(data){
    const tips={order:'提交新订单后',paid:'确认收款后',group:'截单并成团后',arrived:'门店签收齐货后',
      ready:data.delay?'具备提货条件，且到店满 '+data.delay+' 分钟':'订单满足提货条件时',
      soon:'最晚提货前 '+data.lead+' 分钟',late:data.grace?'超时后 '+data.grace+' 分钟':'超过最晚提货时间时',
      refund:'部分或全额退款确认后',service:'申请、处理或补送进度变化时'}
    const rows=data.rows.map(r=>({...r,tip:tips[r.kind]}))
    const groups=['下单与支付','配送和提货','逾期与售后'].map((title,i)=>{
      const items=rows.slice(i*3,i*3+3)
      return {title,items,count:items.filter(x=>x.enabled&&!x.active).length}
    })
    this.setData({...data,rows,groups,ready:true,error:''})
  },
  async refresh(){
    if(this.fetching||this.locked)return
    this.fetching=true
    try{this.accept(await app.customer('notices',{action:'list'}))}
    catch(e){this.setData({error:e.message})}
    finally{this.fetching=false}
  },
  choose:action(async function(e){
    if(this.fetching)return toast('正在同步，请稍后点击')
    const {kind,group}=e.currentTarget.dataset,{rev,rows,channel,groups}=this.data
    const selection=kind?rows.filter(x=>x.kind===kind):groups[group].items.filter(x=>x.enabled&&!x.active)
    if(!selection.length)return
    const remove=selection[0].active
    let items=selection
    if(remove){
      if(!await confirm('取消订阅？','本次剩余授权将停止使用，待发送的同类消息也将取消。'))return
    }else if(channel==='trial'){
      items=await request(selection)
      if(!items.length)return toast('未同意订阅，购物不受影响')
    }else if(!await confirm('模拟订阅','同意接收「'+items.map(r=>r.label).join('、')+'」各一次？结果只显示在本页，不会发送真实微信消息。'))return
    this.setData({busy:true})
    try{
      this.accept(await app.customer('notices',{action:remove?'revoke':'grant',rev,channel,items:items.map(r=>({kind:r.kind,template:r.template,version:r.version,accept:!remove}))}))
      toast(remove?'已取消':items.length+' 类提醒订阅成功')
    }finally{this.setData({busy:false})}
  }),
  detail(e){wx.navigateTo({url:'/pages/detail/index?id='+e.currentTarget.dataset.id})}
})
