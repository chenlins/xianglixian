// 普通订单与订购收款单共用同一个服务端查单流程。
module.exports=async function pay(app,o,toast){
  const args={id:o.id,amount:o.wepay.supplement?o.weight.delta:o.sum,...(o.wepay.supplement?{weightAt:o.weight.at}:{})}
  const prepared=await app.customer('payPrepare',args)
  if(prepared.amount!==args.amount)throw Error('应付金额已变化，请刷新订单')
  const request={...args,number:prepared.number}
  if(prepared.mode==='mock'&&/^demo\d*$/.test(app.cfg.book)){
    const choice=await new Promise(resolve=>wx.showActionSheet({
      alertText:(o.wepay.supplement?'演示补款 ':'演示支付 ')+o.payText+' · 不会扣款',
      itemList:[(o.wepay.supplement?'模拟补款成功 ':'模拟支付成功 ')+o.payText,'模拟回调丢失，等待自动查单','取消本次支付'],
      success:r=>resolve(r.tapIndex),fail:()=>resolve(2)
    }))
    if(choice===2){
      await app.customer('payClose',request)
      return toast('已退出支付，保留订单')
    }
    await app.customer('payMock',{...request,scenario:choice===1?'delay':'success'})
    if(choice===1)return toast('模拟回调丢失，正在核实')
  }else if(prepared.mode==='wechat'&&app.cfg.book==='live'&&app.cfg.mode==='wechat'&&prepared.params){
    await new Promise(resolve=>wx.requestPayment({...prepared.params,success:resolve,fail:resolve}))
  }else throw Error('支付环境不一致，请联系商家')
  const check=await app.customer('payCheck',request)
  toast(check.status==='posted'?'付款已确认':'请以订单查询结果为准')
}
