import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const root=new URL('../wechat/miniprogram/',import.meta.url)
const req=createRequire(new URL('app.js',root))
const read=path=>readFileSync(new URL(path,root),'utf8')
const storage=new Map(),pages={}
let app
globalThis.wx={
  getStorageSync:key=>storage.get(key)||'',
  setStorageSync:(key,v)=>storage.set(key,v),
  removeStorageSync:key=>storage.delete(key)
}
globalThis.App=a=>{app=a}
globalThis.getApp=()=>app
req('./app.js')
for(const path of req('./app.json').pages){
  globalThis.Page=obj=>{pages[path.split('/')[1]]=obj}
  req('./'+path+'.js')
}
test('司机端在前台刷新后核对运力和加单，撤回改派后清空旧任务',async()=>{
  const view=page('driver')
  view.alive=true
  const task={id:718,generation:1,distance:6000,stops:[{name:'站点'}],depots:[{name:'仓库'}],events:[],
    dispatch:{grams:1600,capacity:4000,ml:1200,volume:2400}}
  let tasks=[task]
  view.api=async op=>{
    assert.equal(op,'list')
    return {tasks:structuredClone(tasks),assigned:'司机甲',rev:3}
  }
  view.stopGPS=()=>{}
  await view.refresh()
  assert.equal(view.data.task.dispatch.weightText,'1.6 / 4 kg')
  assert.equal(view.data.task.dispatch.volumeText,'1.2 / 2.4 L')
  assert.equal(view.data.task.dispatch.loaded,50)
  assert.equal(view.data.assigned,'司机甲')
  assert.equal(view.data.task.route,'仓库 → 站点')
  view.data.notes={1:'旧清单'}
  task.generation++
  task.dispatch.grams=3600
  await view.refresh()
  assert.equal(view.data.task.dispatch.loaded,90)
  assert.deepEqual(view.data.notes,{})
  assert.match(view.data.change,/重新核对/)
  tasks=[]
  await view.refresh()
  assert.equal(view.data.task,null)
  assert.match(view.data.change,/改派/)
})
const page=name=>({...pages[name],data:structuredClone(pages[name].data),setData(v){Object.assign(this.data,v)}})
test('微信启动入口与各页显式引用 JS 文件，六个页面均可注册',()=>{
  assert.match(read('app.js'),/require\(['"]\.\/config\.js['"]\)/)
  for(const path of req('./app.json').pages){
    const file=path+'.js'
    assert.match(read(file),/require\(['"]\.\.\/\.\.\/ui\.js['"]\)/)
    assert.ok(pages[path.split('/')[1]])
  }
  assert.ok(pages.shop&&pages.orders&&pages.store&&pages.request&&pages.detail&&pages.chat)
})
test('服务重启导致本地凭证失效时自动续签并重试一次',async()=>{
  const seen=[]
  app.save('auth',{session:'old',end:Date.now()+3600000})
  app.save('device','original-device')
  wx.request=({url,data,header,success})=>{
    if(url.endsWith('/login')){
      seen.push(data.device)
      return success({statusCode:200,data:{session:'fresh',end:Date.now()+3600000}})
    }
    seen.push(header.Authorization)
    success(header.Authorization==='Bearer fresh'?{statusCode:200,data:{orders:[]}}:{statusCode:401,data:{error:'登录已过期，请重新登录'}})
  }
  assert.deepEqual(await app.customer('browse'),{orders:[]})
  assert.deepEqual(seen,['Bearer old','original-device','Bearer fresh'])
})
test('门店跨日提醒只统计未完成订单，异常优先并排除批量到货',()=>{
  const s=page('store')
  s.orders=['done','ready','packed','packed','paid'].map((status,i)=>({id:i+1,status,date:'2026-12-25',blocked:i===2}))
  s.data.day='2026-12-28'
  s.filterRows()
  assert.equal(s.data.elsewhere,4)
  assert.equal(s.data.rows.length,0)
  s.changeDay({currentTarget:{dataset:{day:'all'}}})
  assert.equal(s.data.elsewhere,0)
  assert.deepEqual(s.data.rows.map(r=>r.id),[3,2,4,5,1])
  assert.equal(s.data.packed,1)
  s.arrive({currentTarget:{dataset:{}}})
  assert.deepEqual(s.data.incoming.map(r=>r.id),[4])
})
test('申请中商品排序改变仍选原行，原行消失后不能拿旧说明申报其他商品',()=>{
  const p=page('request')
  p.onLoad({id:7,role:'customer'})
  const show=(rev,ids)=>p.accept({rev,orders:[{id:7,requests:[],options:ids.map(index=>({index,unit:'枚',max:10}))}]})
  show(5,[0,1,2])
  p.select({detail:{value:'1'}})
  p.setData({note:'鸭蛋破了',qty:2})
  show(6,[1,2])
  assert.equal(p.data.option.index,1)
  assert.equal(p.data.note,'鸭蛋破了')
  show(7,[2])
  assert.equal(p.data.note,'')
  assert.match(p.data.error,/重新选择/)
  show(5,[0,1,2])
  assert.equal(p.data.option.index,2)
})

test('门店对账按本店读取、展开售后调整与扣回记录，切店清空明细',async()=>{
  const p=page('store'),prior=app.call,oldStaff=app.staff
  try{
    p.data.store={id:3}
    app.staff={store:3,access:'A'}
    app.call=async(role,op,auth)=>{
      assert.deepEqual([role,op,auth.store],['store','earnings',3])
      return {statement:{term:'现结',rate:500,piece:100,commission:0,pickup:0,paid:0,due:0,credit:0,netDue:0,late:0,now:0,soon:0,
        rows:[{no:'XL1',net:0,day:'2026-11-01',due:'2026-11-01',term:'现结',rate:500,piece:100,remaining:-600,commission:0,pickup:0,paid:600,
          history:[{day:'2026-11-01',commission:500,pickup:100},{day:'2026-11-02',commission:0,pickup:0}]}],
        bills:[{no:'MD1',date:'2026-11-03',method:'微信',cash:100,credit:600,lines:[{no:'XL1',amount:-600}]}]}}
    }
    await p.earnings()
    assert.equal(p.data.panel,'earnings')
    assert.match(p.data.feeList[0].title,/待扣回 ¥6.00/)
    assert.match(p.data.feeList[0].lines.at(-1),/调整后/)
    p.feeTab({currentTarget:{dataset:{mode:'bills'}}})
    assert.match(p.data.feeList[0].lines[0],/扣回 ¥6.00/)
    p.refresh=()=>{}
    p.exit()
    assert.deepEqual(p.data.feeList,[])
    assert.equal(p.feeData,null)
  }finally{app.call=prior;app.staff=oldStaff}
})
test('司机账单按本人的归属月和付款月独立筛选，撤回后清空明细',()=>{
  const w=page('wages')
  w.account={linked:true,name:'林师傅',lines:[{key:'r1',title:'CC1',date:'2026-12-01',mode:'order',count:2,rate:200,amount:400,paid:300,due:100,ready:true}],
    bills:[{id:2,date:'2027-01-12',amount:300,lines:[{key:'r1',amount:300}]}]}
  w.render()
  assert.equal(w.data.due,'¥1.00')
  assert.equal(w.data.paid,'¥3.00')
  assert.equal(w.data.lines[0].units,'2 单')
  w.month({detail:{value:'2026-12'}})
  assert.equal(w.data.bills.length,0)
  w.month({detail:{value:'2027-01'}})
  assert.equal(w.data.bills[0].rows[0].name,'CC1')
  assert.equal(w.data.lines.length,0)
  w.account={linked:false};w.render()
  assert.equal(w.data.linked,false);assert.deepEqual(w.data.bills,[])
})
test('微信门店分批签收只提交本批标识，普通批量到货忽略拆分单',async()=>{
  const v=page('store')
  const old=app.call,notify=wx.showToast
  try{
    const row={id:101,status:'packed',byBatch:true,goods:'两只'}
    v.orders=[row]
    v.data.rows=[row,{id:102,status:'packed'}]
    v.data.deliveries=[{key:'PS-101-1~1',pending:[101],batch:true,title:'第一批',goods:'一只'}]
    v.rev=123
    v.arrive({currentTarget:{dataset:{}}})
    assert.deepEqual(v.data.incoming.map(o=>o.id),[102])
    v.signDelivery({currentTarget:{dataset:{index:0}}})
    assert.match(v.data.incoming[0].goods,/第一批.*一只/)
    let p
    app.call=async(_,op,args)=>{p={op,...args};return {}}
    v.accept=()=>{}
    wx.showToast=()=>{}
    await v.receive()
    assert.equal(p.op,'arrive')
    assert.equal(p.rev,123)
    assert.equal(p.batch,'PS-101-1~1')
    assert.deepEqual(p.ids,[101])
  }finally{app.call=old;wx.showToast=notify}
})
test('微信司机端交接确认携带调度编号、最新位置和订单版本',async()=>{
  const v=page('driver'),original={...wx}
  try{
    const calls=[]
    v.rev=26
    v.data.inbox=[{id:23,role:'take',label:'接货',goods:['一件']}]
    wx.showModal=p=>p.success({confirm:true})
    wx.getLocation=p=>p.success({latitude:28.8,longitude:105.4,accuracy:10})
    wx.showToast=()=>{}
    v.api=async(op,p)=>calls.push({op,p})
    v.refresh=async()=>{}
    await v.relay({currentTarget:{dataset:{id:23,op:'receive'}}})
    assert.equal(calls[0].op,'relayAck')
    const {position,...rest}=calls[0].p
    assert.equal(position.lat,28.8)
    assert.deepEqual(rest,{id:23,action:'receive',rev:26})
  }finally{globalThis.wx=original}
})
test('司机拍照上传带批次与版本，抵扣须单独确认，补送交货后由门店签收',async()=>{
  const d=page('driver'),s=page('store'),original={...wx},call=app.call
  try{
    const sent=[],item={order:9,trip:8,line:1,key:'PS-9-1~1',label:'鸡蛋',unit:'枚',max:10,whole:true}
    d.data.task={id:8,generation:4,reportItems:[item]};d.rev=12
    d.api=async(op,p)=>{sent.push({op,...p})}
    d.refresh=async()=>{}
    wx.showActionSheet=p=>p.success({tapIndex:0})
    wx.showModal=p=>p.success({confirm:true,content:p.title.startsWith('异常数量')?'2':'已核实运输破损'})
    wx.chooseMedia=p=>p.success({tempFiles:[{tempFilePath:'egg'}]})
    wx.compressImage=p=>p.success({tempFilePath:'small'})
    wx.getFileSystemManager=()=>({readFile:p=>p.success({data:'/9j/1234'})})
    wx.showToast=()=>{}
    await d.lossReport()
    assert.deepEqual(sent[0],{op:'lossReport',order:9,trip:8,line:1,key:item.key,qty:2,note:'已核实运输破损',image:'/9j/1234',reason:'damage',id:8,generation:4,rev:12})
    d.data.losses=[{id:33,dueText:'2.30'}]
    const event={currentTarget:{dataset:{id:33,answer:'confirm'}}}
    wx.showModal=p=>p.success({confirm:false})
    await d.lossReply(event)
    assert.equal(sent.length,1)
    wx.showModal=p=>p.success({confirm:true,content:'清点交接'})
    await d.lossReply(event);await d.lossDeliver(event)
    assert.equal(sent[1].answer,'confirm')
    assert.equal(sent[2].op,'lossDeliver')
    s.rev=18;s.accept=()=>{}
    app.call=async(role,op,p)=>{sent.push({role,op,...p});return {}}
    await s.lossSign({currentTarget:{dataset:{id:9,loss:33}}})
    assert.equal(sent[3].op,'lossSign')
    assert.equal(sent[3].id,9);assert.equal(sent[3].lossId,33)
    assert.equal(sent[3].rev,18)
  }finally{app.call=call;globalThis.wx=original}
})
test('顾客微信订单详情与门店使用同一货损数量校验，整枚不能拆成半枚',async()=>{
  const original={...wx},old=app.customer,call=app.call
  try{
    const d=page('detail'),s=page('store'),sent=[]
    const row={id:123,lossOptions:[{label:'鸡蛋',unit:'枚',whole:true,max:2,line:0,key:'a',trip:21}]}
    let count='0.5'
    wx.showActionSheet=p=>p.success({tapIndex:4})
    wx.showModal=p=>p.success({confirm:p.title!=='添加现场照片？',content:p.title.startsWith('异常数量')?count:'发现异物'})
    await assert.rejects(req('./loss.js').report(row.lossOptions),/数量/)
    count='2'
    wx.showToast=()=>{}
    app.customer=async(op,p)=>{sent.push({op,...p})}
    app.call=async(role,op,p)=>{sent.push({op,...p})}
    d.data.o=row;d.id=123;d.rev=9;d.accept=()=>{}
    await d.lossReport()
    s.orders=[row];s.rev=10;s.accept=()=>{}
    await s.lossReport({currentTarget:{dataset:{id:123}}})
    assert.deepEqual(sent.map(v=>[v.op,v.id,v.trip,v.qty,v.reason,v.rev]),[['lossReport',123,21,2,'quality',9],['lossReport',123,21,2,'quality',10]])
  }finally{app.customer=old;app.call=call;globalThis.wx=original}
})
test('顾客、门店、司机多商品表单逐项填写，整盒换算和照片跟随原商品',async()=>{
  const original={...wx},oldCall=app.call,customer=app.customer
  try{
    const lossOptions=[{line:0,key:'PS-1-1',trip:20,label:'鸡蛋',unit:'枚',max:10,whole:true},
      {line:1,key:'PS-1-1',trip:20,label:'鸭蛋',unit:'枚',max:10,whole:true,pack:10,packName:'盒'},
      {line:2,key:'PS-1-1',trip:20,label:'土鸡',unit:'只',max:1,whole:true}]
    let sent,form
    const event=(index,key,value)=>({currentTarget:{dataset:{index,key}},detail:{value}})
    wx.navigateTo=()=>{form=page('loss');form.onLoad()}
    wx.navigateBack=()=>form.onUnload()
    wx.showModal=x=>x.success({confirm:true})
    wx.showToast=()=>{}
    wx.chooseMedia=x=>x.success({tempFiles:[{tempFilePath:'raw'}]})
    wx.compressImage=x=>x.success({tempFilePath:'sample'})
    wx.getFileSystemManager=()=>({readFile:x=>x.success({data:'/9j/1234'})})
    for(const name of ['driver','store','detail']){
      const p=page(name),o={id:1,lossOptions}
      p.rev=8;p.orders=[o];p.data.o=o;p.id=1;p.accept=()=>{};p.refresh=()=>{}
      p.data.task={id:20,generation:10,reportItems:lossOptions.map(x=>({...x,order:1}))}
      p.api=app.customer=async(op,x)=>{sent={op,...x}}
      app.call=async(role,op,x)=>{sent={op,...x}}
      const promise=p.lossReport({currentTarget:{dataset:{id:1}}})
      form.append();form.append();form.append()
      assert.equal(form.data.rows.length,3)
      form.update(event(1,'index',0))
      assert.equal(form.data.rows[1].index,1)
      for(let i=0;i<3;i++){
        form.update(event(i,'note','明细'+i))
        form.update(event(i,'reason',[0,2,4][i]))
        form.update(event(i,'wish',i+1))
      }
      form.update(event(0,'quantity','2'));form.update(event(1,'unit',1))
      await form.attach(event(2))
      await form.submit();await promise
      assert.equal(sent.id,name==='driver'?20:1)
      assert.equal(sent.rev,8)
      assert.deepEqual(sent.items.map(x=>[x.line,x.qty,x.reason,x.wish,x.image]),[[0,2,'damage','resend',''],[1,10,'short','refund',''],[2,1,'quality','scrap','/9j/1234']])
      assert.equal(req('./loss.js').draft(),null)
    }
  }finally{globalThis.wx=original;app.call=oldCall;app.customer=customer}
})
test('司机多单选择时先限定订单，切单清空旧草稿，退出不提交',async()=>{
  const original={...wx}
  try{
    const editor=req('./loss.js'),f=page('loss')
    wx.navigateTo=()=>f.onLoad();wx.showModal=p=>p.success({confirm:true})
    const opts=[1,1,2].map((order,i)=>({order,line:i,max:1,unit:'只',label:'土鸡'}))
    const p=editor.submitReport(opts,()=>assert.fail('不应提交'))
    f.append();assert.equal(f.data.rows.length,2)
    await f.chooseOrder({detail:{value:1}})
    assert.equal(f.data.rows.length,1);assert.equal(f.options[0].order,2)
    f.onUnload()
    assert.equal(await p,false)
  }finally{globalThis.wx=original}
})
test('小程序单商品分开报，数量合计按基础单位，照片和处理诉求互相独立',async()=>{
  const original={...wx}
  try{
    const editor=req('./loss.js'),f=page('loss')
    let sent
    const event=(index,key,value)=>({currentTarget:{dataset:{index,key}},detail:{value}})
    wx.navigateTo=()=>f.onLoad();wx.navigateBack=()=>f.onUnload()
    wx.showModal=p=>p.success({confirm:true})
    const task=editor.submitReport([{order:1,line:0,key:'k',trip:2,whole:true,unit:'枚',pack:10,packName:'盒',label:'鸡蛋',max:20}],x=>{sent=x})
    f.update(event(0,'note','鸡蛋破损'));f.update(event(0,'quantity','2'));f.update(event(0,'wish',1))
    f.split(event(0))
    f.photos[f.data.rows[0].uid]='jpeg1'
    f.update(event(1,'unit',1));f.update(event(1,'quantity','2'))
    assert.equal(f.data.rows[0].left,-2)
    f.update(event(1,'unit',0));f.update(event(1,'quantity','3'))
    assert.equal(f.data.rows[0].left,15)
    await f.submit();await task
    assert.deepEqual(sent.items.map(x=>[x.line,x.qty,x.wish,x.image]),[[0,2,'resend','jpeg1'],[0,3,'refund','']])
  }finally{globalThis.wx=original}
})
test('微信通知订阅只记录明确同意的模板，顾客可取消，模拟通道不调微信接口',async()=>{
  const oldWx={...wx},old=app.customer
  try{
    const item=kind=>({kind,template:kind+'-template',label:kind,enabled:true,active:false,version:''})
    const content={rev:2,channel:'trial',rows:['order','paid','group','arrived','ready','soon','late','refund','service'].map(item)}
    const p=page('notices'),sent=[]
    p.accept(content)
    app.customer=async(op,a)=>{sent.push(a);return content}
    wx.showToast=()=>{}
    wx.showModal=x=>x.success({confirm:true})
    wx.requestSubscribeMessage=a=>{
      assert.equal(a.tmplIds.length,3)
      a.success({'order-template':'reject','group-template':'ban','paid-template':'accept'})
    }
    await p.choose({currentTarget:{dataset:{group:0}}})
    assert.deepEqual(sent[0].items.map(x=>x.kind),['paid'])
    wx.requestSubscribeMessage=()=>assert.fail('模拟模式不能连接微信')
    content.channel='mock';p.accept(content)
    await p.choose({currentTarget:{dataset:{kind:'ready'}}})
    assert.equal(sent[1].action,'grant')
    content.rows[4].active=true;p.accept(content)
    await p.choose({currentTarget:{dataset:{kind:'ready'}}})
    assert.equal(sent[2].action,'revoke')
  }finally{globalThis.wx=oldWx;app.customer=old}
})
