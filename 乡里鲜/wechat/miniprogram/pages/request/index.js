const app=getApp()
const {action,toast,confirm}=require('../../ui.js')
const reasons={customer:[['refund','退货退款'],['replace','补发'],['exchange','换货'],['other','其他售后']],store:[['missing','数量不足'],['damage','商品破损'],['wrong','货品不符'],['delay','配送延误']]}
const stamp=t=>new Date(Date.parse(t)+28800000).toISOString().slice(5,16).replace('T',' ')
Page({
  data:{order:null,store:false,open:null,choice:0,selected:0,qty:1,note:'',error:'',saving:false},
  onLoad({id,role}){
    this.role=role==='store'?'store':'customer'
    this.id=+id
    this.setData({store:this.role==='store',types:reasons[this.role].map(x=>x[1])})
  },
  onShow(){this.refresh()},
  async onPullDownRefresh(){try{await this.refresh()}finally{wx.stopPullDownRefresh()}},
  call(op,args={}){
    if(this.data.store&&!app.staff)throw Error('请先进入对应门店')
    return app.call(this.role,op,{...(this.data.store?app.staff:{}),...args})
  },
  accept(d){
    if(this.rev>d.rev)return
    this.rev=d.rev
    const o=d.orders.find(x=>x.id===this.id)
    if(!o){this.setData({order:null,error:'订单已更新，请返回订单列表'});return}
    const history=o.requests.map(r=>({...r,events:r.events.map((e,idx)=>({...e,idx,time:stamp(e.created)}))}))
    const open=history.find(r=>r.active)||null
    const prev=this.data.option
    const matched=prev?o.options.findIndex(v=>v.index===prev.index&&v.unit===prev.unit):-1
    const to=Math.max(0,matched)
    const changed=!!prev&&matched<0&&!open
    if(changed)this.setData({note:'',qty:Math.min(1,o.options[to]&&o.options[to].max||1)})
    this.setData({order:{no:o.no,customer:o.name,date:o.date},history,open,options:o.options,selected:to,option:o.options[to]||null,error:changed?'可选商品已变化，请重新选择商品和数量':''})
  },
  async refresh(){
    try{this.accept(await this.call(this.data.store?'list':'browse'))}catch(e){this.setData({error:e.message})}
  },
  field(e){this.setData({[e.currentTarget.dataset.key]:e.detail.value})},
  select(e){
    const selected=+e.detail.value,option=this.data.options[selected]
    this.setData({selected,option,qty:Math.min(1,option.max)})
  },
  reason(e){this.setData({choice:+e.currentTarget.dataset.index})},
  send:action(async function(){
    const {option,qty,store,choice,note}=this.data,n=Number(qty)
    if(!option||!n||n<0||n>option.max||Math.round(n*1000)/1000!==n||option.whole&&!Number.isInteger(n))return toast('请核对商品数量')
    if(!note.trim())return toast('请填写情况说明')
    const rev=this.rev
    if(!await confirm(store?'确认上报异常？':'提交售后申请？',store?'本单会暂缓交付，解决后再清点。':'商家核实后办理，提交不会直接退款。'))return
    this.setData({saving:true})
    try{
      this.accept(await this.call(store?'report':'apply',{id:this.id,rev,line:option.index,qty:n,reason:reasons[this.role][choice][0],note:note.trim()}))
      this.setData({note:'',qty:1});toast('已提交')
    }catch(e){if(e.status===409)await this.refresh();throw e}finally{this.setData({saving:false})}
  }),
  withdraw:action(async function(){
    const requestId=this.data.open&&this.data.open.id,rev=this.rev
    if(!requestId)return
    if(!await confirm('撤回申请？','撤回后将保留记录，可以重新申请。'))return
    this.accept(await this.call('withdraw',{id:this.id,requestId,rev}))
    toast('已撤回')
  })
})
