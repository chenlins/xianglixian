const app=getApp()
const {pageHooks,action,toast}=require('../../ui.js')
const mode={auto:'AI 接待中',waiting:'等待人工回复',staff:'商家接待中'}
const who={customer:'我',bot:'AI 客服',staff:'商家',system:'服务提示'}
const view=m=>({...m,who:who[m.sender],time:new Date(Date.parse(m.created)+28800000).toISOString().slice(5,16).replace('T',' ')})
Page({
  ...pageHooks(),
  data:{signed:false,error:'',ready:false,more:false,messages:[],mode:'auto',status:'连接中…',text:'',options:[],idx:0,anchor:'',
    choices:['商品价格','包装规格','查库存','自提时间和地点','订单进度','退换货售后']},
  onLoad(opts){
    this.target=+opts.order?'o'+opts.order:opts.product?'p'+decodeURIComponent(opts.product):''
    this.seq=0;this.last=0
  },
  async refresh(){
    if(this.fetching||this.locked&&this.data.ready)return
    this.fetching=true
    try{
      if(!this.data.ready){
        const res=await app.customer('browse',{date:app.local('date')||''})
        this.date=res.date
        const point=res.stores.find(s=>s.id===app.local('point'))||res.stores[0]
        this.store=point?point.id:0
        const options=[{key:'',label:'综合咨询 · '+(point?point.name:'全部门店')},
          ...res.orders.map(o=>({key:'o'+o.id,label:o.no+' · '+o.store})),
          ...res.products.map(p=>({key:'p'+p.id,label:p.name+' · 商品咨询'}))]
        const idx=Math.max(0,options.findIndex(x=>x.key===this.target))
        this.setData({options,idx,ready:true})
      }
      await this.exchange('read')
    }catch(e){this.setData({error:e.message})}
    finally{this.fetching=false}
  },
  async exchange(op,text=''){
    const serial=++this.seq,earlier=op==='earlier',sending=op==='send'||op==='human'
    const key=this.data.options[this.data.idx].key
    const args={action:earlier?'read':op,orderId:key[0]==='o'?+key.slice(1):0,product:key[0]==='p'?key.slice(1):'',text,date:this.date,store:this.store}
    if(earlier)args.before=this.data.messages[0].id
    if(sending){
      const signature=JSON.stringify(args)
      if(!this.pending||this.pending.signature!==signature)this.pending={signature,nonce:'mini-'+Date.now()+'-'+Math.random().toString(36).slice(2)}
      args.nonce=this.pending.nonce
    }else args.last=this.last
    const data=await app.customer('chat',args)
    if(serial!==this.seq)return
    if(sending)this.pending=null
    if(data.unchanged){if(this.data.error)this.setData({error:''});return}
    const older=this.data.messages,rows=data.messages.map(view)
    const keep=!earlier&&rows.length&&older.some(m=>m.id===rows[0].id)
    const messages=earlier?rows.concat(older):(keep?older.filter(m=>m.id<rows[0].id):[]).concat(rows)
    if(!earlier){this.last=data.last;app.save('chatRead',data.last)}
    this.setData({messages,mode:data.mode,status:mode[data.mode],error:'',more:keep?this.data.more:data.more,
      text:op==='send'&&text===this.data.text.trim()?'':this.data.text,
      anchor:earlier?'msg'+older[0].id:'end'+data.last})
  },
  type(e){this.setData({text:e.detail.value})},
  scope(e){this.setData({idx:+e.detail.value})},
  send:action(async function(e){
    const text=e.currentTarget.dataset.text||this.data.text.trim()
    if(!text)return toast('请先填写问题')
    await this.exchange('send',text)
  }),
  human:action(async function(){await this.exchange('human')}),
  older:action(async function(){await this.exchange('earlier')})
})
