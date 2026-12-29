const {confirm,action}=require('../../ui.js')
const {draft,jpeg}=require('../../loss.js')
const reasons=['damage','lost','short','wrong','quality']
const wishes=['','resend','refund','scrap','back']
const idx=e=>Number(e.currentTarget.dataset.index)
Page({
  data:{orders:[],index:0,rows:[],names:['运输破损','丢失','少货','错货','质量问题'],choices:['由商家核实','补送','退款','退货报损并退款','合格退货退款'],busy:false,finished:false},
  onLoad(){
    this.editor=draft()
    if(!this.editor){this.setData({error:'草稿已失效，请重新从订单或配送任务进入。'});return}
    this.groups=new Map()
    for(const p of this.editor.items){
      const key=p.order||0
      if(!this.groups.has(key))this.groups.set(key,[])
      this.groups.get(key).push(p)
    }
    const orders=[...this.groups.keys()].map(id=>id?'订单 #'+id:'当前订单')
    this.setData({orders})
    this.openOrder(0)
  },
  onUnload(){
    this.editor?.finish(this.done===true)
    this.editor=null;this.photos={}
  },
  openOrder(index){
    this.options=[...this.groups.values()][index]
    this.photos={}
    this.sequence=0
    this.setData({index,labels:this.options.map(p=>p.label)})
    this.refresh([this.create(0)])
  },
  chooseOrder:action(async function(e){
    const index=+e.detail.value
    if(index===this.data.index)return
    if(await confirm('切换上报订单？','本页已填内容将清空，不同订单请分别上报。'))this.openOrder(index)
  }),
  create(index){
    const p=this.options[index],units=[p.unit]
    if(p.pack>1&&p.max>=p.pack)units.push(p.packName+'（'+p.pack+p.unit+'）')
    return {index,uid:++this.sequence,units,unit:0,reason:0,wish:0,note:'',quantity:String(Math.min(1,p.max)),image:'',label:p.label}
  },
  refresh(rows){
    const totals=new Map()
    for(const r of rows){
      const p=this.options[r.index]
      totals.set(p,(totals.get(p)||0)+Math.round((Number(r.quantity)||0)*(r.unit?p.pack:1)*1000))
    }
    for(const r of rows){
      const p=this.options[r.index],used=totals.get(p)
      r.summary='同批已报 '+used/1000+' / '+p.max+p.unit
      r.left=(Math.round(p.max*1000)-used)/1000
    }
    this.setData({rows,canAdd:rows.length<20&&totals.size<this.options.length})
  },
  split(e){
    if(this.locked||this.data.rows.length>=20)return
    const i=idx(e),rows=this.data.rows.slice(),prev=rows[i]
    if(prev.left<=0)return
    const row={...this.create(prev.index),quantity:String(Math.min(1,prev.left)),note:prev.note,reason:prev.reason,wish:prev.wish===2?1:2}
    rows.splice(i+1,0,row)
    this.refresh(rows)
  },
  append(){
    if(this.locked||!this.data.canAdd)return
    const index=this.options.findIndex((p,i)=>!this.data.rows.some(r=>r.index===i))
    if(index!==-1)this.refresh([...this.data.rows,this.create(index)])
  },
  remove(e){
    if(this.locked||this.data.rows.length<=1)return
    const rows=this.data.rows.slice()
    delete this.photos[rows[idx(e)].uid]
    rows.splice(idx(e),1)
    this.refresh(rows)
  },
  update(e){
    if(this.locked)return
    const rows=this.data.rows.slice(),i=idx(e),key=e.currentTarget.dataset.key,v=e.detail.value
    const r=rows[i]
    if(key==='index'){
      const j=+v
      if(j===r.index)return
      if(rows.some(p=>p.index===j))return wx.showToast({title:'该商品已在清单中',icon:'none'})
      delete this.photos[r.uid]
      rows[i]=this.create(j)
    }else r[key]=['note','quantity'].includes(key)?v:+v
    this.refresh(rows)
  },
  attach:action(async function(e){
    const rows=this.data.rows.slice(),r=rows[idx(e)]
    const image=await jpeg(path=>{r.image=path})
    if(!this.editor)return
    this.photos[r.uid]=image;this.refresh(rows)
  }),
  clear(e){
    if(this.locked)return
    const rows=this.data.rows.slice(),r=rows[idx(e)]
    delete this.photos[r.uid];r.image='';this.refresh(rows)
  },
  submit:action(async function(){
    if(!this.editor||this.done||!this.data.rows.length)return
    const items=this.data.rows.map((r,i)=>{
      const p=this.options[r.index],n=Number(r.quantity),qty=n*(r.unit?p.pack:1),note=r.note.trim()
      if(!(n>0&&qty<=p.max&&Math.round(qty*1000)/1000===qty&&(!(p.whole||r.unit)||Number.isInteger(n))))throw Error('第 '+(i+1)+' 项数量无效，请核对单位和上限')
      if(r.left<0)throw Error('同批次商品合计超过可报数量，请核对单位')
      if(!note||note.length>160)throw Error('请填写第 '+(i+1)+' 项的说明')
      return {order:p.order,line:p.line,key:p.key,trip:p.trip,qty,note,image:this.photos[r.uid]||'',reason:reasons[r.reason],wish:wishes[r.wish]}
    })
    if(!await confirm('一起上报 '+items.length+' 项异常？','请核对商品与数量，核实期间将暂停本单提货。'))return
    this.setData({busy:true})
    try{
      await this.editor.send({order:items[0].order,items})
      this.done=true;this.setData({finished:true});wx.navigateBack()
    }finally{if(this.editor)this.setData({busy:false})}
  })
})
