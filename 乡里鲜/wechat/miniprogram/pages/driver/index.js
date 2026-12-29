const app=getApp()
const {confirm,action,toast}=require('../../ui.js')
const invoke=(api,args={})=>new Promise((resolve,reject)=>{
  if(typeof wx[api]!=='function')return reject(Error('当前微信环境暂不支持此操作'))
  wx[api]({...args,success:resolve,fail:()=>reject(Error(api.includes('Location')?'定位未开启，请检查微信定位权限或使用前台模式':'操作未完成，请重试'))})
})
const pick=e=>Number(e.currentTarget.dataset.id)
const point=p=>({lat:p.latitude,lng:p.longitude,accuracy:p.horizontalAccuracy>0?p.horizontalAccuracy:p.accuracy,at:Date.now()})
const location=async()=>point(await invoke('getLocation',{type:'gcj02',isHighAccuracy:true,highAccuracyExpireTime:4000}))
const clock=ms=>new Date(ms+28800000).toISOString().slice(11,19)
const {submitReport,text,jpeg}=require('../../loss.js')
Page({
  data:{tasks:[],task:null,error:'',code:'',tracking:'',queue:0,gps:'未开启定位',company:'',notes:{}},
  onLoad(){
    this.alive=true;this.queue=[];this.gpsSession=0
    this.scope=app.cfg.book+'|'+app.cfg.mode
    this.setData({company:app.companyName,edition:app.label})
  },
  onShow(){
    this.visible=true
    clearInterval(this.timer)
    if(!this.locked)this.refresh()
    this.timer=setInterval(()=>{
      if(!this.locked&&!this.fetching)this.refresh()
      this.flush()
    },8000)
  },
  onHide(){this.visible=false;clearInterval(this.timer)},
  onUnload(){this.alive=false;clearInterval(this.timer);this.stopGPS(true)},
  async onPullDownRefresh(){try{if(!this.locked)await this.refresh()}finally{wx.stopPullDownRefresh()}},
  async api(op,data={}){
    if(this.scope!==app.cfg.book+'|'+app.cfg.mode)throw Error('公司已切换，请重新进入司机端')
    const t=this.data.task
    if(!this.alive)throw Error('页面已关闭')
    return app.call('driver',op,{id:t?.id,generation:t?.generation,...data})
  },
  async refresh(id){
    if(!this.alive)return
    const n=this.seq=(this.seq||0)+1
    this.fetching=true
    try{
      const {tasks,rev,assigned,inbox=[],losses=[]}=await this.api('list')
      if(!this.alive||n!==this.seq)return
      const old=this.data.task
      const t=tasks.find(t=>t.id===(id||old?.id))||tasks.find(t=>t.canTrack)||tasks[0]||null
      if(old?.generation!==t?.generation||!t?.canTrack)this.stopGPS(true)
      this.rev=rev
      if(t){
        const j=t.dispatch
        if(j){
          j.weightText=j.grams/1000+' / '+j.capacity/1000+' kg'
          j.volumeText=j.ml/1000+' / '+j.volume/1000+' L'
          j.loaded=Math.max(Math.round(j.grams/j.capacity*100),Math.round(j.ml/j.volume*100))
        }
        t.kmText=(t.distance/1000).toFixed(2)
        t.stops=t.stops.map(s=>({...s,issues:t.events.filter(x=>x.store===s.id&&x.kind==='issue')}))
        const next=t.sent?t.stops.filter(s=>!s.received):t.stops
        t.route=[...(t.sent?[]:t.depots),...next,...(t.back?[t.depots[0]]:[])].map(s=>s.name).join(' → ')||'已完成交付或交接'
        t.complete=t.stops.every(s=>s.received||s.proof)
      }
      const removed=old&&!tasks.some(x=>x.id===old.id)
      const change=removed?'原车次已撤回或改派，请核对当前任务。':t&&old?.id===t.id&&old.generation!==t.generation?'任务有更新，请重新核对装车清单。'+(t.canTrack?'请重新开启配送定位。':''):''
      this.setData({losses:losses.map(x=>({...x,feeText:(x.fee/100).toFixed(2),dueText:(x.due/100).toFixed(2),paidText:(x.paid/100).toFixed(2)})),inbox,assigned:assigned||'',tasks,task:t,change:change||this.data.change||'',error:'',...(old?.generation!==t?.generation?{notes:{}}:{})})
    }catch(e){if(this.alive)this.setData({error:e.message})}
    finally{if(n===this.seq)this.fetching=false}
  },
  code(e){this.setData({code:e.detail.value})},
  claim:action(async function(){
    if(this.data.tracking||this.queue.length)throw Error('请先停止定位并完成补传')
    if(/^s/i.test(this.data.code.trim())&&!await confirm('绑定自动派车？','以后此司机的智能排车任务会自动出现在本工作台，不会同时绑定工资权限。'))return
    const d=await this.api('claim',{code:this.data.code})
    if(d.assigned)toast('已绑定 '+d.assigned)
    this.setData({code:''})
    await this.refresh(d.id)
  }),
  lossReport:action(async function(){
    const t=this.data.task,rev=this.rev
    const sent=await submitReport(t.reportItems,p=>this.api('lossReport',{...p,id:t.id,generation:t.generation,rev}))
    if(sent){await this.refresh();toast('已上报货损')}
  }),
  lossReply:action(async function(e){
    const id=pick(e),answer=e.currentTarget.dataset.answer,rev=this.rev
    const x=this.data.losses.find(x=>x.id===id)
    if(answer==='confirm'&&!await confirm('确认同意结算抵扣？','HD'+id+' 应赔 ¥'+x.dueText+'。确认后后台可以从可结费用中抵扣。'))return
    const note=answer==='confirm'?'本人确认金额并同意抵扣':await text('对赔偿有异议','请填写原因，等待后台复核')
    if(!note)return
    await this.api('lossReply',{id,rev,note,answer})
    await this.refresh();toast('反馈已提交')
  }),
  lossDeliver:action(async function(e){
    const id=pick(e),rev=this.rev,note=await text('确认补送已交货','请填写门店接货人和交货情况')
    if(!note)return
    await this.api('lossDeliver',{id,rev,note})
    await this.refresh();toast('等待门店签收')
  }),
  dismiss(){this.setData({change:''})},
  accept:action(async function(){
    const generation=this.data.task.generation
    await this.api('accept',{generation})
    this.setData({change:''})
    await this.refresh()
  }),
  select(e){
    if(this.data.tracking||this.queue.length)return toast('请先停止定位并完成补传')
    if(!this.locked)this.refresh(pick(e))
  },
  meet(e){
    const m=this.data.inbox.find(m=>m.id===pick(e))
    if(m)wx.openLocation({latitude:m.point.lat,longitude:m.point.lng,name:m.site,scale:17})
  },
  relay:action(async function(e){
    const id=pick(e),operation=e.currentTarget.dataset.op
    const m=this.data.inbox.find(m=>m.id===id)
    if(!m)throw Error('请刷新任务')
    const rev=this.rev
    if(!await confirm(m.label,operation==='retract'?'请确认货物仍在本车，撤回后请联系调度。':'请在停车后核对货物，现场操作会校验当前位置。'+m.goods.join('，')))return
    const position=operation==='retract'?undefined:await location()
    await this.api('relayAck',{id,rev,position,action:operation})
    await this.refresh()
    toast(operation==='release'?'已确认，等待对方接收':operation==='receive'?'已接收，请核对新路线':'已撤回')
  }),
  navigate(e){
    const t=this.data.task,s=[...t.stops,...t.depots].find(s=>s.id===pick(e))
    const copy=()=>wx.setClipboardData({data:s.name+' '+(s.address||'')})
    if(!s.location||!wx.openLocation)return copy()
    wx.openLocation({latitude:s.location.lat,longitude:s.location.lng,name:s.name,address:s.address||'',scale:17,fail:copy})
  },
  depart:action(async function(){
    const rev=this.rev,assignment=this.data.task.generation
    if(!await confirm('确认已核对装车清单？','发车后订单进入配送，按计划登记本趟费用。定位需单独开启。'))return
    if(assignment!==this.data.task?.generation)throw Error('车次有变更，请核对')
    await this.api('depart',{rev});await this.refresh()
  }),
  stopGPS(clear=false){
    ++this.gpsSession
    clearTimeout(this.deadline)
    if(this.listener){
      wx.offLocationChange(this.listener)
      this.listener=null
      wx.stopLocationUpdate({})
    }
    if(clear)this.queue=[]
    if(this.alive)this.setData({tracking:'',queue:this.queue.length,gps:'定位已停止'})
  },
  pause(){this.stopGPS();this.flush()},
  start:action(async function(e){
    const bg=e.currentTarget.dataset.mode==='bg'
    if(!this.data.task.canTrack||this.listener)return
    if(!await confirm(bg?'同意后台持续定位？':'同意前台定位？',
      (bg?'离开小程序后仍会采集。':'切到后台时定位会中断。')+'配送期间将位置发送给本公司店主，用于里程与到店预估。保留 30 天，可随时停止。关闭司机页将丢弃未传点。'))return
    if(!this.alive)return
    this.gpsSession++
    const token=this.gpsSession
    const collect=p=>{
      if(token!==this.gpsSession||!this.alive)return
      if(Date.now()>=this.data.task.until)return this.stopGPS(true)
      if(!bg&&!this.visible)return
      if(this.last&&Date.now()-this.last<8000)return
      this.last=Date.now()
      this.queue.push(point(p))
      if(this.queue.length>450&&!this.uploading)this.queue.shift()
      this.setData({queue:this.queue.length})
      this.flush()
    }
    await invoke(bg?'startLocationUpdateBackground':'startLocationUpdate',{type:'gcj02'})
    if(token!==this.gpsSession||!this.alive){wx.stopLocationUpdate({});return}
    this.deadline=setTimeout(()=>this.stopGPS(true),Math.max(0,this.data.task.until-Date.now()))
    this.listener=collect;this.last=0
    wx.onLocationChange(collect)
    this.setData({tracking:bg?'后台持续定位':'前台定位',gps:'等待定位信号'})
    try{collect(await invoke('getLocation',{type:'gcj02'}))}catch{}
  }),
  async flush(){
    if(!this.alive||this.uploading||!this.queue.length)return
    const q=this.queue,points=q.slice(0,60)
    this.uploading=true
    try{
      const d=await this.api('gps',{points})
      if(!this.alive||q!==this.queue)return
      q.splice(0,points.length)
      if(q.length)setTimeout(()=>this.flush(),200)
      this.setData({queue:q.length,gps:d.at?'最近定位 '+clock(d.at):'定位精度不足，请移至开阔处','task.kmText':(d.distance/1000).toFixed(2)})
    }catch(e){
      if(!this.alive||q!==this.queue)return
      if([401,403,409].includes(e.status)){this.stopGPS(true);this.refresh()}
      else this.setData({gps:'暂未上传，网络恢复后重试'})
    }finally{this.uploading=false}
  },
  check:action(async function(e){
    const store=pick(e),generation=this.data.task.generation
    if(!await confirm('到店打卡','将获取本次位置核对距门店距离，并计入本趟轨迹。'))return
    await this.api('check',{store,generation,point:await location()});await this.refresh()
  }),
  proof:action(async function(e){
    const store=pick(e),generation=this.data.task.generation
    if(!await confirm('上传交货凭证','请拍货品与交接现场，避开人脸、电话和提货码。仅店主可查看，保留 90 天。'))return
    await this.api('proof',{store,generation,image:await jpeg()});await this.refresh()
  }),
  note(e){this.setData({['notes.'+'s'+pick(e)]:e.detail.value})},
  fault:action(async function(){
    const t=this.data.task
    const stop=t.stops.find(s=>!s.proof&&!s.received)
    if(!stop)throw Error('没有待交货站点')
    const result=await invoke('showModal',{title:'上报车辆故障',content:'',editable:true,placeholderText:'停车位置、故障情况等，提交时将尝试定位'})
    if(!result.confirm)return
    const note=(result.content||'').trim()
    if(!note||note.length>165)throw Error('请填写 1 到 165 个字的故障情况')
    const fix=await location().catch(()=>null)
    await this.api('issue',{id:t.id,generation:t.generation,store:stop.id,nonce:Date.now()+'-fault',fault:true,point:fix,note})
    await this.refresh()
    toast(fix?'已通知调度':'已上报，请联系调度补充位置')
  }),
  issue:action(async function(e){
    const store=pick(e),note=this.data.notes['s'+store]
    if(!note?.trim())throw Error('请填写异常情况')
    const nonce=this.report?.note===note&&this.report.store===store?this.report.nonce:Date.now()+'-'+store
    this.report={nonce,store,note}
    await this.api('issue',this.report)
    this.report=null;this.setData({['notes.s'+store]:''})
    await this.refresh()
  }),
  finish:action(async function(){
    this.pause();await this.flush()
    if(this.queue.length)return toast('等候定位补传完成后再结束')
    if(!await confirm('结束本趟定位与配送？','门店仍需自行签收。结束后本趟不可继续定位。'))return
    await this.api('finish');await this.refresh()
  })
})
