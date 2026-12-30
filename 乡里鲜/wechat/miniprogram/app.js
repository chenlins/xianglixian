const settings=require('./config.js')
const cfg={...settings}
const testable=cfg.mode==='mock'&&cfg.book==='demo'
const companyKey='xlx.company.'+settings.baseURL+'.'+settings.book
const choice=wx.getStorageSync(companyKey)
if(choice&&new RegExp('^'+settings.book+'[0-9]*$').test(choice.id))cfg.book=choice.id
const modeKey='xlx.testWechat.'+cfg.baseURL
if(testable&&wx.getStorageSync(modeKey))cfg.mode='wechat'
// 分布式演练使用独立账号。切换本机站点时保留原站登录与购物车。
const meshScope=/^http:\/\/(127\.0\.0\.1|localhost):(27189|28189|29189|30189|31189|32189)$/.test(cfg.baseURL)?cfg.baseURL+'.':''
const scope=()=>'xlx.'+meshScope+cfg.mode+'.'+cfg.book+'.'
const local=k=>wx.getStorageSync(scope()+k)
const save=(k,v)=>wx.setStorageSync(scope()+k,v)
const clear=k=>wx.removeStorageSync(scope()+k)
const siteZones={}
const regional=/:3[12]189$/.test(meshScope.slice(0,-1))
function send(path,body,session){
  const hint=regional&&({成都:'a',上海:'b',深圳:'c'}[cfg.testCity]||siteZones[cfg.book+'-'+(body.store||body.point)])
  return new Promise((resolve,reject)=>wx.request({
    url:cfg.baseURL+'/wx/'+path,method:'POST',timeout:body?.op==='lossReport'?60000:13000,
    header:{'content-type':'application/json','X-XLX-Client':'miniprogram',...(['a','b','c'].includes(hint)?{'X-XLX-Zone':hint}:{}),...(session?{Authorization:'Bearer '+session}:{})},
    data:{...body,mode:cfg.mode,book:cfg.book},
    success(r){
      if(regional&&r.statusCode===200&&Array.isArray(r.data?.stores)){
        for(const p of r.data.stores)if(p.zone)siteZones[cfg.book+'-'+p.id]=p.zone
      }
      if(r.statusCode===200&&r.data&&typeof r.data==='object')resolve(r.data)
      else reject(Object.assign(Error(r.data.error||'服务暂不可用'),{status:r.statusCode}))
    },
    fail(){reject(Error('连接失败，请启动乡里鲜服务，并检查开发者工具本地请求设置'))}
  }))
}
function wxLogin(){
  return new Promise((resolve,reject)=>wx.login({timeout:10000,
    success(r){if(r.code)resolve(r.code);else reject(Error('请在开发者工具登录微信后重试'))},
    fail(){reject(Error('微信登录失败，请确认 AppID 和开发者工具登录状态'))}
  }))
}
let auth=null
App({
  cfg,local,save,clear,staff:null,testable,
  onShow(options){
    const query=options?.query
    this.capturePromo(query)
    // 恢复上次选择后用本次公司目录刷新简称，分享链接只接受当前环境的公司。
    const target=query?.company||cfg.book
    wx.request({url:cfg.baseURL+'/companies/'+settings.book,method:'GET',timeout:10000,success:r=>{
      const row=r.data?.rows?.find(x=>x.id===target)
      if(!row)return
      if(target!==cfg.book){
        if(!query?.company||auth)return
        return wx.showModal({title:'切换公司',content:'打开「'+row.name+'」的分享内容？',success:res=>{
          if(!res.confirm||auth)return
          this.staff=null;this.promo='';cfg.book=row.id
          this.companyName=row.name;wx.setStorageSync(companyKey,row)
          this.capturePromo(query)
          wx.reLaunch({url:'/pages/shop/index'})
        }})
      }
      this.companyName=row.name;wx.setStorageSync(companyKey,row)
      if(typeof getCurrentPages==='function')for(const p of getCurrentPages())if(p.data?.companyName)p.setData({companyName:row.name})
    }})
  },
  capturePromo(query){
    if(query?.company&&query.company!==cfg.book)return false
    if(/^I[a-f0-9]{16}$/.test(query?.invite)){save('invite',query.invite);return true}
    let value=query?.promo||query?.scene||query?.q||''
    try{value=decodeURIComponent(value)}catch{return false}
    const inv=/[?&]invite=(I[a-f0-9]{16})(?:$|&)/.exec(value)
    if(inv){save('invite',inv[1]);return true}
    const found=/(?:^|[?&](?:promo|scene)=)([DL][a-f0-9]{12})(?:$|&)/.exec(value)
    if(!found||found[1][0]!== (cfg.book.startsWith('demo')?'D':'L'))return false
    this.promo=found[1]
    return true
  },
  companyName:choice?.id===cfg.book?choice.name:'乡里鲜',
  chooseCompany(store=false){
    const message=title=>wx.showToast({title,icon:'none'})
    wx.request({url:cfg.baseURL+'/companies/'+settings.book,method:'GET',timeout:10000,success:r=>{
      const rows=r.data?.rows
      if(!rows?.length)return message('没有可用公司')
      const picker=(list,at=0)=>{
        const page=list.slice(at,at+5)
        const more=at+5<list.length
        const itemList=page.map(c=>(c.id===cfg.book?'✓ ':'')+c.name)
        if(more)itemList.push('下一页')
        wx.showActionSheet({itemList,success:({tapIndex:i})=>{
          if(more&&i===5)return picker(list,at+5)
          if(auth)return message('正在登录，请稍后切换')
          const target=page[i]
          if(!target)return
          this.staff=null;this.promo=''
          wx.setStorageSync(companyKey,target)
          this.companyName=target.name;cfg.book=target.id
          wx.reLaunch({url:store?'/pages/store/index':'/pages/shop/index'})
        }})
      }
      picker(rows)
    },fail:()=>message('公司列表加载失败')})
  },
  async choose(mode){
    if(!testable||!['mock','wechat'].includes(mode))throw Error('当前账本不能切换登录方式')
    if(auth)throw Error('登录中，请稍候')
    const previous=cfg.mode
    cfg.mode=mode
    this.staff=null
    try{await this.login()}catch(e){cfg.mode=previous;throw e}
    wx.setStorageSync(modeKey,mode==='wechat')
    this.label=mode==='mock'?'本机演示':'微信 · 演示'
    wx.reLaunch({url:'/pages/shop/index'})
  },
  label:cfg.mode==='mock'?'本机演示':cfg.book.startsWith('live')?'微信 · 正式':'微信 · 演示',
  signed(){const a=local('auth');return !!(a&&a.session&&a.end>Date.now()+30000)},
  async login(){
    if(this.signed())return local('auth')
    if(!auth)auth=(async()=>{
      let info
      if(cfg.mode==='wechat'){
        const code=await wxLogin()
        info={code,appid:wx.getAccountInfoSync().miniProgram.appId}
      }else info={device:local('device')||undefined}
      const a=await send('login',info)
      if(a.device)save('device',a.device)
      save('auth',{session:a.session,end:a.end})
      return a
    })()
    try{return await auth}finally{auth=null}
  },
  async call(path,op,data={}){
    const origin=cfg.book,session=await this.login()
    if(cfg.book!==origin)throw Error('公司已切换')
    try{const result=await send(path,{...data,op},session.session);if(origin!==cfg.book)throw Error('公司已切换');return result}
    catch(e){
      if(cfg.book!==origin||e.status!==401||e.message.indexOf('登录')<0)throw e
      if(local('auth').session===session.session)clear('auth')
      const fresh=await this.login()
      return send(path,{...data,op},fresh.session)
    }
  },
  customer(op,data){
    const invitation=local('invite')
    return this.call('customer',op,{...data,...(this.promo&&['browse','submit','subscribe'].includes(op)?{promo:this.promo}:{}),
      ...(invitation&&['browse','claimTicket','createInvite'].includes(op)?{invite:invitation}:{})})
  },
  async logout(){
    const a=local('auth')
    this.staff=null;clear('auth')
    if(a)try{await send('logout',{},a.session)}catch(e){}
  }
})
