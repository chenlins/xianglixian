const app=getApp()
const {money,action,confirm,toast}=require('../../ui.js')
const sum=(rows,key)=>money(rows.reduce((v,x)=>v+x[key],0))
const quantity=x=>x.mode==='salary'?x.count+' 趟':x.mode==='order'?x.count+' 单':x.mode==='trip'?'1 趟':x.meters?(x.meters/1000)+' km':'待核里程'
Page({
  data:{ready:false,linked:false,code:'',tab:'lines',month:'',error:'',feedback:0,note:''},
  onLoad(){this.scope=app.cfg.book+'|'+app.cfg.mode;this.alive=true},
  onShow(){
    clearInterval(this.timer)
    this.refresh()
    this.timer=setInterval(()=>{if(!this.locked&&!this.fetching&&!this.data.feedback)this.refresh()},12000)
  },
  onHide(){clearInterval(this.timer)},
  onUnload(){this.alive=false;clearInterval(this.timer)},
  async onPullDownRefresh(){try{await this.refresh()}finally{wx.stopPullDownRefresh()}},
  api(op,data){
    if(!this.alive||this.scope!==app.cfg.book+'|'+app.cfg.mode)throw Error('公司已变化，请重新打开')
    return app.call('driver',op,data)
  },
  async refresh(){
    const id=this.serial=(this.serial||0)+1
    this.fetching=true
    try{
      const data=await this.api('payList')
      if(!this.alive||id!==this.serial)return
      this.account=data
      this.render()
    }catch(e){if(this.alive&&id===this.serial)this.setData({error:e.message,ready:false})}
    finally{if(id===this.serial)this.fetching=false}
  },
  render(){
    const {linked,name,lines,bills}=this.account
    if(!linked)return this.setData({ready:true,linked:false,name:'',error:'',feedback:0,note:'',bills:[],lines:[]})
    const within=x=>!this.data.month||x.date.startsWith(this.data.month)
    const rows=lines.filter(within).reverse()
    const payments=bills.filter(within).reverse()
    this.setData({ready:true,linked,name,error:'',earned:sum(rows,'amount'),due:sum(rows,'due'),paid:sum(payments,'amount'),
      lines:rows.map(x=>({...x,units:quantity(x),rateText:money(x.rate),amountText:money(x.amount),paidText:money(x.paid-(x.offset||0)),offsetText:money(x.offset||0),dueText:money(x.due),
        state:!x.ready?'待完结或核定':!x.due?'已结清':x.paid?'部分结算':'待结算'})),
      bills:payments.map(x=>({...x,amountText:money(x.amount),
        rows:x.lines.map(l=>({name:lines.find(r=>r.key===l.key)?.title||l.key,value:money(l.amount)})),
        state:x.resolution?'已处理':x.receipt?.status==='ok'?'已确认':x.receipt?'待核查':'待确认'}))})
  },
  input(e){this.setData({code:e.detail.value})},
  note(e){this.setData({note:e.detail.value})},
  bind:action(async function(){
    await this.api('payClaim',{code:this.data.code})
    this.setData({code:''})
    await this.refresh()
  }),
  tab(e){this.setData({tab:e.currentTarget.dataset.key,feedback:0,note:''})},
  month(e){this.setData({month:e.detail.value||'',feedback:0});this.render()},
  clear(){this.setData({month:'',feedback:0});this.render()},
  open(e){this.setData({feedback:+e.currentTarget.dataset.id,note:''})},
  reply:action(async function(e){
    const {id,status}=e.currentTarget.dataset,bill=+id
    const note=status==='issue'?this.data.note.trim():''
    if(status==='issue'&&!note)return toast('请说明差异')
    const x=this.data.bills.find(q=>q.id===bill)
    if(!x||x.receipt)return
    if(!await confirm(status==='ok'?'已核实实际到账？':'提交给店主核对？','JS'+bill+' · '+x.amountText+'，每笔付款仅可回复一次。'))return
    await this.api('payReply',{bill,status,note})
    this.setData({feedback:0,note:''})
    await this.refresh()
  })
})
