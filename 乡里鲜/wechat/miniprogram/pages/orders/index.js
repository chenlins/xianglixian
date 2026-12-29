const app=getApp()
const {pageHooks,action,view,confirm}=require('../../ui.js')
Page({
  ...pageHooks(),
  family(){wx.navigateTo({url:'/pages/family/index'})},
  data:{signed:false,orders:[],error:'',ready:false},
  async refresh(){
    if(this.fetching)return
    this.fetching=true
    try{
      const d=await app.customer('browse')
      this.setData({error:'',ready:true,newReply:d.staffLast>Number(app.local('chatRead')||0),orders:d.orders.map(o=>{const item=view(o);delete item.png;delete item.ticket;return item})})
    }catch(e){this.setData({error:e.message})}finally{this.fetching=false}
  },
  open(e){wx.navigateTo({url:'/pages/detail/index?id='+e.currentTarget.dataset.id})},
  browse(){wx.switchTab({url:'/pages/shop/index'})},
  logout:action(async function(){
    if(!await confirm('退出当前登录？','本机提货人和购物袋将清空。'))return
    await app.logout()
    for(const key of ['contact','pending','again','bag'])app.clear(key)
    wx.reLaunch({url:'/pages/shop/index'})
  })
})
