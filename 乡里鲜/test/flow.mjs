// 使用本次生成的临时数据库和随机端口，只有测试进程的四个服务都已启动才会提交订单。
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {dirname,basename,resolve,join} from 'node:path'
import {mkdtempSync,readFileSync,existsSync,unlinkSync,rmdirSync} from 'node:fs'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {dateStr} from '../src/public/domain.js'
const folder=mkdtempSync(join(tmpdir(),'xlx-flow-'))
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
const secret=randomUUID()
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,['src/server.mjs'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,
    env:{...process.env,XLX_PORT:String(port),XLX_DATA:folder,XLX_WX_APPID:'',XLX_WX_SECRET:''}
  })
  await new Promise((yes,no)=>{
    const watchdog=setTimeout(()=>no(Error('测试服务启动超时')),8000)
    service.on('error',no)
    service.on('exit',()=>{clearTimeout(watchdog);no(Error('测试端口被占用或服务启动失败'))})
    let response=''
    service.stdout.setEncoding('utf8')
    service.stdout.on('data',s=>{
      response+=s
      if([0,1,2,3].every(i=>response.includes(base(i)))){clearTimeout(watchdog);yes()}
    })
  })
  const action=session?'login':'setup'
  const res=await globalThis.fetch(base(0)+'/session',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify({action,name:'测试店主',login:'owner',password:secret})})
  assert.equal(res.status,200)
  session=(await res.json()).token
}
async function stop(){
  const proc=service
  if(!proc||proc.exitCode!==null||proc.signalCode)return
  const exit=once(proc,'exit')
  const watchdog=setTimeout(()=>proc.kill(),6000)
  try{await fetch(base(0)+'/quit',{method:'POST',headers:{'x-local-key':readFileSync(join(folder,'local.key'),'utf8')}})}
  catch{proc.kill()}
  await exit
  clearTimeout(watchdog)
}
const read=async()=>await (await fetch(base(0)+'/api/demo')).json()
const send=(n,body)=>fetch(base(n)+'/api/demo',{method:'POST',headers:{'content-type':'application/json',origin:base(n)},body:JSON.stringify(body)})
async function post(n,body,status=200){
  const res=await send(n,body)
  const data=await res.json()
  assert.equal(res.status,status,data.error)
  return data
}
const admin=async a=>post(0,{...a,rev:(await read()).rev})
const token=randomUUID()
const user=(op='browse',a={})=>post(1,{op,token,...a})
const store=async(op,a={},status=200)=>post(2,{op,store:1,rev:(await read()).rev,...a},status)
try{
  await boot()
  // API 正常时页面资源也必须可用，避免目录调整后漏检主页或静态文件。
  for(const [n,paths] of [
    ['/','/ports','/session.js','/team.js','/team.css','/work.js','/app.js','/style.css','/domain.js','/ports.js','/daily.js','/daily.css','/daily/demo','/care.js','/care.css','/care/demo','/desk.js','/desk.css','/forecast.js','/forecast.css','/buy.js','/buy.css','/purchases.js','/storefees.js','/payout.js','/campaigns.js','/groupdesk.js','/groupdesk.css','/delivery.js','/fleet.js','/fleet.css','/trace.js','/quality.js','/trace.css','/late.js','/late.css','/pickup.js','/profit.js','/profitdesk.js','/profit.css','/funds.js','/cashdesk.js','/cash.css','/forecast/demo'],
    ['/','/live','/customer.js','/portal.css','/market.png','/chat.js','/chat.css'],
    ['/','/live','/store.js','/portal.js','/logo.svg'],
    ['/health']
  ].entries()){
    for(const route of paths){
      const res=await fetch(base(n)+route)
      assert.equal(res.status,200,'页面或文件加载失败 '+base(n)+route)
      assert.ok((await res.arrayBuffer()).byteLength>10,'内容为空 '+route)
    }
  }
  for(const n of [1,2,3]){
    const denied=await fetch(base(n)+'/daily/demo')
    assert.equal(denied.status,404)
    for(const url of ['/care/demo','/care/live','/care.js','/desk.js','/desk/demo','/forecast/demo','/forecast/live','/forecast.js','/forecast.css','/buy.js','/buy.css','/purchases.js','/storefees.js','/payout.js','/campaigns.js','/groupdesk.js','/groupdesk.css','/delivery.js','/fleet.js','/fleet.css','/trace.js','/quality.js','/trace.css','/late.js','/late.css','/pickup.js','/profit.js','/profitdesk.js','/profit.css','/funds.js','/cashdesk.js','/cash.css'])assert.equal((await fetch(base(n)+url)).status,404)
  }
  const forecastUrl=base(0)+'/forecast/demo'
  const firstForecast=await (await fetch(forecastUrl)).json()
  assert.equal(firstForecast.dates.length,30)
  const currentLedger=await read()
  const calendarPost=(origin,version,type='holiday')=>fetch(forecastUrl+'/calendar',{method:'POST',
    headers:{origin,'content-type':'application/json'},body:JSON.stringify({day:firstForecast.dates[0].day,version,type,name:'测试节日'})})
  assert.equal((await calendarPost(base(2),0)).status,403)
  assert.equal((await calendarPost(base(0),0,'wrong')).status,400)
  const adjusted=await (await calendarPost(base(0),0)).json()
  assert.equal(adjusted.dates[0].name,'测试节日')
  assert.deepEqual(adjusted.review,firstForecast.review)
  assert.equal((await (await fetch(base(0)+'/forecast/live')).json()).custom.length,0)
  assert.equal((await calendarPost(base(0),0)).status,409)
  const resetCalendar=await (await calendarPost(base(0),1,'default')).json()
  assert.deepEqual(resetCalendar.dates,firstForecast.dates)
  assert.deepEqual(await read(),currentLedger)
  const reportNow=(await (await fetch(base(0)+'/daily/demo')).json()).report.body
  assert.equal(reportNow.multiFactor,true)
  for(const p of reportNow.plan){
    const product=resetCalendar.items.find(x=>x.id===p.id)
    assert.equal(p.firm,product.days[0].firm)
    assert.equal(p.optional,product.days[0].optional)
    assert.equal(p.estimate.value,product.stats.ready?product.days[0].predicted:null)
  }
  const desk=async(action,a={})=>{
    const r=await fetch(base(0)+'/desk/demo',{method:'POST',headers:{'content-type':'application/json',origin:base(0)},body:JSON.stringify({action,...a})})
    const d=await r.json()
    assert.ok(r.ok,d.error)
    return d
  }
  const chat=(text,extra={})=>user('chat',{action:'send',text,nonce:randomUUID(),...extra})
  const answer=async(text,extra)=> (await chat(text,extra)).messages.at(-1).text
  assert.equal((await fetch(base(0)+'/desk/demo',{method:'POST',headers:{origin:base(1)}})).status,403)
  await post(2,{op:'chat',action:'read',token},403)
  assert.match(await answer('鸡蛋一盒多少钱'),/16.80/)
  const plans=async()=>await (await fetch(base(0)+'/care/demo')).json()
  assert.equal((await fetch(base(0)+'/care/demo',{headers:{origin:base(1)}})).status,403)
  assert.equal((await fetch(base(0)+'/care/demo',{method:'POST'})).status,404)
  assert.deepEqual((await (await fetch(base(0)+'/care/live')).json()).rows,[])
  const endpoint=base(0)+'/daily/demo'
  const priorReport=await (await fetch(endpoint)).json()
  assert.equal(priorReport.book,'demo')
  assert.equal((await fetch(endpoint+'/time/15:00',{method:'POST'})).status,403)
  const dailyRes=await fetch(endpoint+'/time/15:00',{method:'POST',headers:{origin:base(0),'x-xlx-report':'1'}})
  assert.equal((await dailyRes.json()).at,'15:00')
  const {submitted:id}=await user('submit',{date:dateStr(),store:1,name:'回归测试',community:'模拟小区',phone:'18000001111',nonce:randomUUID(),sum:3360,items:[{kind:'egg',count:2,label:'盒',size:10,price:1680}]})
  await admin({op:'move',ids:[id],to:'paid'})
  await admin({op:'move',ids:[id],to:'packed'})
  const req={id,line:0,qty:2,reason:'missing',note:'漏发两枚'}
  const rev=(await read()).rev
  const parallel=await Promise.all([1,2].map(()=>send(2,{op:'report',store:1,rev,...req})))
  assert.deepEqual(parallel.map(r=>r.status).sort(),[200,409])
  assert.equal((await read()).db.requests.length,1)
  await store('arrive',{ids:[id]},400)
  assert.match(await answer('我的订单进度',{orderId:id}),/暂缓交付/)
  assert.match(await answer('我的订单进度',{orderId:id,token:randomUUID()}),/未找到/)
  const ticket=await chat('转人工',{orderId:id})
  const thread=(await desk('list')).threads[0]
  const original=await read()
  await stop();await boot()
  assert.deepEqual(await read(),original)
  assert.equal((await user('chat',{action:'read'})).mode,'waiting')
  const owner=await desk('take',{id:thread.id,last:ticket.last})
  const reply=await desk('reply',{id:thread.id,last:owner.last,text:'正在核实门店情况'})
  assert.equal((await user()).staffLast,reply.last)
  assert.equal((await user('browse',{token:randomUUID()})).staffLast,0)
  await desk('resume',{id:thread.id,last:reply.last})
  assert.deepEqual(await read(),original)
  const summary=await (await fetch(endpoint)).json()
  assert.equal(summary.at,'15:00')
  assert.equal(summary.report.body.care.held,1)
  assert.equal((await user()).orders[0].blocked,true)
  const client=original.db.orders.find(o=>o.id===id).customerId
  const ai=async()=> (await plans()).rows.find(c=>c.id===client)
  assert.equal((await ai()).type,'service')
  assert.equal((await ai()).support.open,1)
  const requestId=original.db.requests[0].id
  for(const state of ['working','done'])await admin({op:'requestUpdate',state,note:'清点补货',requestId})
  await store('arrive',{ids:[id]})
  const {code}=(await user()).orders[0]
  await store('pickup',{id,code})
  await user('apply',{...req,rev:(await read()).rev,reason:'refund',note:'两枚破损'})
  await admin({op:'service',kind:'damage',id,index:0,qty:2,amount:336,note:'破损退款'})
  const active=(await read()).db.requests.find(r=>r.source==='customer')
  await admin({op:'requestUpdate',requestId:active.id,state:'done',note:'已退款'})
  assert.equal((await user()).orders[0].paid,3024)
  const report=await answer('查看退款售后',{orderId:id})
  assert.match(report,/已办结/);assert.match(report,/3.36/)
  const saved=await read()
  const endReport=await (await fetch(endpoint)).json()
  assert.equal(endReport.report.body.sales.net,priorReport.report.body.sales.net+3024)
  assert.equal(endReport.report.body.care.damage,priorReport.report.body.care.damage+1)
  assert.equal(endReport.report.body.care.held,0)
  assert.deepEqual(await read(),saved)
  const bad=structuredClone(saved.db)
  bad.requests[0].events[0].state='done'
  await post(0,{op:'restore',rev:saved.rev,data:{version:13,book:'demo',db:bad}},400)
  assert.deepEqual(await read(),saved)
  assert.ok((await user('chat',{action:'read'})).messages.length)
  await admin({op:'restore',data:{version:13,book:'demo',db:saved.db}})
  const restoredForecast=await (await fetch(forecastUrl)).json()
  assert.equal(restoredForecast.review.rev,(await read()).rev)
  assert.deepEqual(restoredForecast.origins,[restoredForecast.day])
  assert.deepEqual((await read()).db,saved.db)
  assert.deepEqual((await user('chat',{action:'read'})).messages,[])
  const prior=await read()
  assert.equal((await ai()).support.open,0)
  assert.equal((await ai()).net,3024)
  const visit={op:'visit',rev:prior.rev,id:client,p:{date:dateStr(),outcome:'support',text:'已确认处理结果'}}
  const submissions=await Promise.all([send(0,visit),send(0,visit)])
  assert.deepEqual(submissions.map(r=>r.status).sort(),[200,409])
  const contacted=await read()
  assert.equal(contacted.db.customers.find(c=>c.id===client).visits.length,1)
  assert.equal((await ai()).done,true)
  assert.equal((await ai()).draft,'')
  assert.doesNotMatch(JSON.stringify(await plans()),/18000001111|已确认处理结果|模拟小区/)
  await stop();await boot()
  assert.equal((await ai()).done,true)
  await admin({op:'restore',data:{version:13,book:'demo',db:prior.db}})
  assert.equal((await ai()).done,false)
  await admin({op:'restore',data:{version:13,book:'demo',db:contacted.db}})
  assert.equal((await ai()).done,true)
  // 同一版本重复验收、结算只能成功一次；客户端不能修改采购记录。
  const ledger=await read()
  const latest=await (await fetch(forecastUrl)).json()
  const supplierId=ledger.db.suppliers.find(v=>v.enabled).id
  const poBody={op:'purchase',action:'create',eta:dateStr(),range:7,day:latest.day,version:latest.version,
    lines:[{supplier:supplierId,kind:'egg',qty:70,cost:120}],note:'采购保密记录',rev:ledger.rev}
  for(const n of [1,2])assert.ok((await send(n,poBody)).status>=400)
  await post(0,{...poBody,version:-1},409)
  await post(0,poBody)
  const afterPO=await read()
  assert.equal(afterPO.db.purchases.length,1)
  const poId=afterPO.db.purchases[0].id
  const acceptPO={op:'purchase',id:poId,action:'receive',date:dateStr(),rev:afterPO.rev,
    items:[{kind:'egg',qty:40,cost:111,batch:'FLOW-PO'}]}
  for(const act of [acceptPO,{op:'purchase',action:'pay',id:poId,date:dateStr(),amount:4000,method:'微信',ref:'FLOW-PAY',rev:afterPO.rev+1}]){
    const double=await Promise.all([send(0,act),send(0,act)])
    assert.deepEqual(double.map(x=>x.status).sort(),[200,409])
  }
  const poSaved=await read()
  const poPlan=await (await fetch(forecastUrl)).json()
  assert.equal(poPlan.items.find(p=>p.id==='egg').transit,30)
  assert.equal(poSaved.db.purchases[0].payments.length,1)
  assert.equal(poSaved.db.lots.filter(l=>l.batch==='FLOW-PO').length,1)
  assert.doesNotMatch(JSON.stringify(await user()),/采购保密记录|FLOW-PAY|purchases/)
  assert.doesNotMatch(JSON.stringify(await store('list')),/采购保密记录|FLOW-PAY|purchases/)
  await stop();await boot()
  assert.deepEqual((await read()).db,poSaved.db)
  const poBad=structuredClone(poSaved.db)
  poBad.purchases[0].receipts[0].items[0].cost++
  await post(0,{op:'restore',rev:poSaved.rev,data:{version:14,book:'demo',db:poBad}},400)
  assert.deepEqual(await read(),poSaved)
  await admin({op:'restore',data:{version:14,book:'demo',db:poSaved.db}})
  assert.deepEqual((await read()).db,poSaved.db)
  // 先用旧版备份恢复，再测试新版留款、并发抵扣、来源校验和跨端权限。
  const prepaidOrder={...poBody,range:0,funding:[{supplier:supplierId,kind:'deposit',amount:3000,method:'微信',ref:'TEST-DEP'}]}
  await admin(prepaidOrder)
  const sourceId=(await read()).db.purchases[0].id
  await admin({op:'purchase',action:'close',id:sourceId,note:'转入留款',keep:true})
  const opening={...poBody,range:0,funding:[{supplier:supplierId,credit:2000}],rev:(await read()).rev}
  for(const n of [1,2])assert.ok((await send(n,opening)).status>=400)
  const duplicate=await Promise.all([send(0,opening),send(0,opening)])
  assert.deepEqual(duplicate.map(r=>r.status).sort(),[200,409])
  const reserved=await read(),destination=reserved.db.purchases[0]
  assert.equal(destination.payments[0].links[0].order,sourceId)
  assert.equal(reserved.db.purchases[1].payments[1].kind,'hold')
  await post(0,{op:'purchase',action:'use',amount:1001,id:destination.id,rev:reserved.rev},400)
  assert.deepEqual(await read(),reserved)
  await admin({op:'purchase',action:'use',amount:1000,id:destination.id})
  const paidBook=await read()
  const archive={book:'demo',version:15,db:{...paidBook.db,settlementVersion:1}}
  const mismatch=structuredClone(archive)
  mismatch.db.purchases[0].payments[0].links[0].amount++
  await post(0,{op:'restore',rev:paidBook.rev,data:mismatch},400)
  assert.deepEqual(await read(),paidBook)
  await admin({op:'restore',data:archive})
  await stop();await boot()
  assert.deepEqual((await read()).db,paidBook.db)
  assert.doesNotMatch(JSON.stringify(await user()),/TEST-DEP|purchases|转入留款/)
  assert.doesNotMatch(JSON.stringify(await store('list')),/TEST-DEP|purchases|转入留款/)
  // 验证 16 版单笔转账分摊、同版本并发保护、跨端隔离和备份重放。
  await admin({...acceptPO,id:destination.id,items:[{kind:'egg',qty:40,cost:120,batch:'FLOW-PO-2'}]})
  await admin({...poBody,range:0,funding:[{supplier:supplierId,kind:'advance',amount:2400,method:'微信'}]})
  const creditId=(await read()).db.purchases[0].id
  await admin({op:'purchase',action:'close',id:creditId,note:'批结测试',keep:true})
  const part={op:'purchase',action:'batch',supplier:supplierId,items:[{id:destination.id,limit:1800}],
    amount:1200,credit:1200,cash:0,date:dateStr(),auto:true,rev:(await read()).rev}
  for(const n of [1,2])assert.ok((await send(n,part)).status>=400)
  const partial=await Promise.all([send(0,part),send(0,part)])
  assert.deepEqual(partial.map(r=>r.status).sort(),[200,409])
  await admin({...poBody,range:0})
  const second=(await read()).db.purchases[0].id
  await admin({...acceptPO,id:second,items:[{kind:'egg',qty:30,cost:110,batch:'FLOW-PO-3'}]})
  const bulk={...part,items:[{id:destination.id,limit:600},{id:second,limit:3300}],
    amount:3000,credit:1200,cash:1800,method:'银行转账',ref:'BULK-TEST',rev:(await read()).rev}
  const concurrent=await Promise.all([send(0,bulk),send(0,bulk)])
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409])
  const settled=await read()
  assert.deepEqual(settled.db.funds.events.filter(x=>x.ref==='BULK-TEST').map(x=>x.amount),[-1800])
  assert.equal(settled.db.settlements.length,2)
  assert.equal(settled.db.settlements[0].lines.length,2)
  const latestArchive={book:'demo',version:16,db:{...settled.db,termsVersion:1,settlementVersion:1}}
  const invalid=structuredClone(latestArchive)
  invalid.db.settlements[0].lines[0].credit++
  await post(0,{op:'restore',rev:settled.rev,data:invalid},400)
  delete invalid.db.settlements
  await post(0,{op:'restore',rev:settled.rev,data:invalid},400)
  assert.deepEqual(await read(),settled)
  await admin({op:'restore',data:latestArchive})
  await stop();await boot()
  assert.deepEqual((await read()).db,settled.db)
  for(const response of [await user(),await store('list')])assert.doesNotMatch(JSON.stringify(response),/BULK-TEST|settlements|purchases/)
  // 门店核销、并发结算、退款扣回和版本 17 的备份恢复。
  const feeOrder=async()=>{
    await admin({op:'save',k:'orders',p:{date:dateStr(),store:1,customer:'门店核销演练',status:'paid',lines:[{kind:'chicken',supplier:supplierId,price:10000,cost:7000,qty:1}]}})
    const order=(await read()).db.orders[0]
    await admin({op:'move',ids:[order.id],to:'packed'})
    await store('arrive',{ids:[order.id]})
    await store('pickup',{id:order.id,confirm:true})
    return order.id
  }
  const storeOrder=await feeOrder()
  const payout={op:'storePay',store:1,items:[{id:storeOrder,limit:600}],amount:600,credit:0,cash:600,date:dateStr(),method:'微信',ref:'DO-NOT-SHARE',rev:(await read()).rev}
  for(const n of [1,2])assert.ok((await send(n,payout)).status>=400)
  const sameFee=await Promise.all([send(0,payout),send(0,payout)])
  assert.deepEqual(sameFee.map(r=>r.status).sort(),[200,409])
  await admin({op:'refund',id:storeOrder,amount:10000,lost:false})
  const ownFees=async()=> (await store('earnings')).statement
  assert.equal((await ownFees()).credit,600)
  const storeNext=await feeOrder()
  await admin({...payout,items:[{id:storeNext,limit:600}],credit:600,cash:0})
  const feeStatement=await ownFees()
  assert.equal(feeStatement.credit,0)
  assert.equal(feeStatement.bills[0].lines.length,2)
  assert.doesNotMatch(JSON.stringify(feeStatement),/DO-NOT-SHARE|门店核销演练|supplier|customer|phone/)
  assert.equal((await post(2,{op:'earnings',store:2})).statement.bills.length,0)
  const wxCall=async(path,data,token='')=>{
    const res=await fetch(base(3)+'/wx/'+path,{method:'POST',headers:{'content-type':'application/json','X-XLX-Client':'miniprogram',Authorization:'Bearer '+token},body:JSON.stringify({book:'demo',mode:'mock',...data})})
    assert.ok(res.ok,path);return res.json()
  }
  const staffSession=(await wxCall('login',{})).session
  assert.deepEqual((await wxCall('store',{op:'earnings',store:1},staffSession)).statement,feeStatement)
  await wxCall('logout',{},staffSession)
  const savedFees=await read()
  const exportFees={book:'demo',version:17,db:{...savedFees.db,termsVersion:1,storeVersion:1,settlementVersion:1}}
  const badFees=structuredClone(exportFees)
  badFees.db.storeBills[0].credit++
  await post(0,{op:'restore',rev:savedFees.rev,data:badFees},400)
  assert.deepEqual(await read(),savedFees)
  await admin({op:'restore',data:exportFees})
  await stop();await boot()
  assert.deepEqual(await ownFees(),feeStatement)
  // 两端同时争抢本团最后一份；模拟微信下单、关单、重启补跑及备份恢复。
  const moment=n=>new Date(Date.now()+28800000+60000*n).toISOString().slice(0,16)
  const spec={kind:'egg',size:10,label:'盒',price:1500,cap:1}
  const groupP={title:'并发团购',start:moment(-10),end:moment(60),pickup:moment(90),hold:30,min:1,limit:1,stores:[1],items:[spec]}
  const publish=async p=>(await admin({op:'campaign',action:'create',p})).db.campaigns[0].id
  const gid=await publish(groupP)
  const bodyG={op:'submit',campaign:gid,date:groupP.pickup.slice(0,10),store:1,name:'试卖顾客',phone:'18000009901',items:[{...spec,count:1}],sum:1500}
  const race=await Promise.all([1,2].map(i=>send(1,{...bodyG,phone:'1800000990'+i,token:randomUUID(),nonce:randomUUID()})))
  assert.deepEqual(race.map(x=>x.status).sort(),[200,400])
  const winner=(await race.find(x=>x.ok).json()).submitted
  await admin({op:'move',ids:[winner],to:'paid'})
  await admin({op:'campaign',action:'close',id:gid})
  assert.ok((await store('list')).campaigns.some(g=>g.id===gid&&g.lines.includes('鸡蛋')))
  assert.equal((await store('list',{store:2})).campaigns.length,0)
  await admin({op:'campaign',action:'delivery',id:gid,store:1,amount:500,note:'配送演练'})
  await store('arrive',{ids:[winner]})
  const mock=(await wxCall('login',{})).session
  const gid2=await publish({...groupP,min:2,items:[{...spec,cap:3}]})
  const catalog=await wxCall('customer',{op:'browse'},mock)
  assert.equal(catalog.campaigns[0].id,gid2)
  const wxGroup=await wxCall('customer',{...bodyG,campaign:gid2,nonce:catalog.nextNonce},mock)
  await admin({op:'move',ids:[wxGroup.submitted],to:'paid'})
  const archiveG={book:'demo',version:18,db:(await read()).db}
  Object.assign(archiveG.db,{termsVersion:1,storeVersion:1,settlementVersion:1})
  archiveG.db.campaigns[0].end=moment(-1)
  archiveG.db.orders.find(o=>o.id===wxGroup.submitted).holdUntil=moment(-1)
  await admin({op:'restore',data:archiveG})
  await stop();await boot()
  const afterGroup=(await read()).db
  assert.equal(afterGroup.campaigns[0].result,'failed')
  assert.equal(afterGroup.campaigns[0].refunds.length,1)
  const staff2=(await wxCall('login',{})).session
  const gd=(await wxCall('store',{op:'list',store:1},staff2)).campaigns
  assert.equal(gd.find(x=>x.id===gid).status,'已成团')
  assert.equal(gd.find(x=>x.id===gid2).status,'未成团')
  assert.doesNotMatch(JSON.stringify(gd),/180000099|supplier|cost|试卖顾客/)
  assert.ok(!afterGroup.funds.events.some(x=>x.key==='refund:'+wxGroup.submitted))
  const refundCommand={op:'campaign',action:'confirm',id:gid2,order:wxGroup.submitted,amount:1500,note:'演练退款',rev:(await read()).rev}
  const race2=await Promise.all([1,2].map(()=>send(0,refundCommand)))
  assert.deepEqual(race2.map(x=>x.status).sort(),[200,409])
  assert.deepEqual((await read()).db.funds.events.filter(x=>x.key==='refund:'+wxGroup.submitted).map(x=>x.amount),[-1500])
  console.log('通过 · 团购并发抢购、跨店隔离、发车到店、微信参团及门店清单、版本 18 恢复、超时截单与退款防重')
  {
    // 多团一车、门店异常、并发发车与配送费用更正。临时测试账本。
    const gid3=await publish({...groupP,title:'跨店合并团',stores:[1,2],limit:4,items:[{...spec,cap:6}]})
    const gid4=await publish({...groupP,title:'同店另一团',stores:[1,2]})
    const freshOrder=async(campaign,store,phone)=>{
      const r=await user('submit',{...bodyG,token:randomUUID(),nonce:randomUUID(),campaign,store,phone})
      return r.submitted
    }
    const loadIds=[await freshOrder(gid3,1,'18100003101'),await freshOrder(gid3,1,'18100003102'),await freshOrder(gid3,2,'18100003103'),await freshOrder(gid4,1,'18100003104')]
    await admin({op:'move',ids:loadIds,to:'paid'})
    for(const id of [gid3,gid4])await admin({op:'campaign',action:'close',id})
    const tripDay=bodyG.date
    const planTrip={op:'trip',action:'plan',p:{start:tripDay+'T08:00',end:tripDay+'T12:00',driver:'内部司机',vehicle:'内部车牌',crew:'配送员',method:'orders',back:true,stops:[2,1],
      docs:['PS'+gid3+'-1','PS'+gid3+'-2','PS'+gid4+'-1'],costs:{fuel:100,toll:250,labor:1500,other:5}}}
    const readyTrip=await admin(planTrip)
    const tripId=readyTrip.db.trips[0].id
    const lot=readyTrip.db.orders.find(o=>o.id===loadIds[0]).lines[0].lot
    const inspect={type:'review',actor:'质检员',note:'发车前检查',lot}
    const heldTrip=await admin({op:'quality',p:{...inspect,state:'hold'}})
    await post(0,{op:'trip',action:'depart',id:tripId,rev:heldTrip.rev},400)
    assert.deepEqual(await read(),heldTrip)
    const released=await admin({op:'quality',p:{...inspect,state:'pass',recheck:true}})
    const departCmd={op:'trip',action:'depart',id:tripId,rev:released.rev}
    const departResults=await Promise.all([1,2].map(()=>send(0,departCmd)))
    assert.deepEqual(departResults.map(x=>x.status).sort(),[200,409])
    const issues=await store('report',{id:loadIds[0],reason:'damage',line:0,qty:2,note:'清点破损两枚'})
    const record=issues.orders.find(x=>x.id===loadIds[0]).requests[0].id
    const part=issues.deliveries.find(x=>x.key==='PS'+gid3+'-1')
    assert.equal(part.held,1)
    assert.deepEqual(part.pending,[loadIds[1]])
    await store('arrive',{ids:[loadIds[0],loadIds[1]]},400)
    await store('arrive',{ids:[loadIds[1]]})
    await store('arrive',{ids:[loadIds[2]]},400)
    const wxList=await wxCall('store',{op:'list',store:2},staff2)
    assert.equal(wxList.deliveries.length,1)
    assert.doesNotMatch(JSON.stringify(wxList.deliveries),/内部车牌|内部司机|fuel|sales|labor|同店另一团/)
    const signed=await wxCall('store',{op:'arrive',ids:[loadIds[2]],rev:wxList.rev,store:2},staff2)
    assert.equal(signed.deliveries[0].state,'已签收')
    for(const state of ['working','done'])await admin({op:'requestUpdate',state,note:'已清点并处理',requestId:record})
    await store('arrive',{ids:[loadIds[0],loadIds[3]]})
    const revised=await admin({op:'trip',action:'cost',id:tripId,reason:'高速小票',costs:{fuel:100,toll:265,labor:1500,other:5}})
    assert.equal(revised.db.funds.events.filter(x=>x.key==='trip:'+tripId).reduce((n,x)=>n+x.amount,0),-1870)
    assert.ok(!revised.db.trips[0].expenses.some(e=>revised.db.funds.events.some(x=>x.key==='expense:'+e.id)))
    const copy={version:19,book:'demo',db:{...revised.db,storeVersion:1,termsVersion:1,settlementVersion:1}}
    const broken=structuredClone(copy)
    broken.db.trips[0].costs.fuel++
    await post(0,{op:'restore',rev:revised.rev,data:broken},400)
    assert.deepEqual(await read(),revised)
    await admin({op:'restore',data:copy})
    await stop();await boot()
    assert.deepEqual((await read()).db.trips,revised.db.trips)
    console.log('通过 · 并发发车、多团多店、门店异常阻断和解除、微信签收隔离、版本 19 配送分摊与重启恢复')
    const review={op:'quality',p:{type:'review',state:'recall',actor:'内部质检员',origin:'黄舣镇',proof:'内部凭证001',note:'内部召回说明',lot:revised.db.orders.find(o=>o.id===loadIds[0]).lines[0].lot}}
    const latest=await read()
    const recallResults=await Promise.all([1,2].map(()=>send(0,{...review,rev:latest.rev})))
    assert.deepEqual(recallResults.map(r=>r.status).sort(),[200,409])
    const recorded=await read()
    const currentWx=(await wxCall('login',{})).session
    const frozen=await wxCall('store',{op:'list',store:1},currentWx)
    const wxOrder=frozen.orders.find(o=>o.id===loadIds[0])
    assert.ok(wxOrder.blocked)
    assert.match(wxOrder.qualityNotice,/召回/)
    assert.match(wxOrder.trace.join(''),/黄舣镇/)
    assert.doesNotMatch(JSON.stringify(frozen),/内部质检员|内部凭证001|内部召回说明/)
    assert.equal(frozen.deliveries.find(d=>d.ids.includes(loadIds[0])).state,'有异常')
    const snap={version:20,book:'demo',db:{...recorded.db,termsVersion:1,storeVersion:1,settlementVersion:1}}
    const corrupt=structuredClone(snap)
    corrupt.db.quality.events.at(-1).orders=[]
    await post(0,{op:'restore',data:corrupt,rev:recorded.rev},400)
    assert.deepEqual(await read(),recorded)
    await admin({op:'restore',data:snap})
    await stop();await boot()
    assert.deepEqual((await read()).db.quality,recorded.db.quality)
    assert.ok((await store('list')).orders.find(o=>o.id===loadIds[0]).blocked)
    console.log('通过 · 质检召回并发防重、微信门店提醒与隐私、版本 20 备份校验及重启恢复')
  }
  {
    const oldDay=dateStr(new Date(Date.now()-86400000))
    const placed=await admin({op:'save',k:'orders',p:{date:oldDay,store:1,customer:'提货跟进',phone:'18100002032',status:'paid',lines:[{kind:'chicken',supplier:supplierId,price:10000,cost:7000,qty:1}]}})
    const id=placed.db.orders[0].id
    await admin({op:'move',ids:[id],to:'packed'})
    await admin({op:'pickupManage',action:'rules',rules:[{kind:'chicken',days:0,time:'20:00'}]})
    const result=await store('arrive',{ids:[id]})
    assert.equal(result.orders.find(o=>o.id===id).pickup.late,true)
    await store('pickup',{id,confirm:true},400)
    await store('latePhone',{id,store:2},400)
    const session=(await wxCall('login',{})).session
    const list=await wxCall('store',{store:1,op:'list'},session)
    assert.doesNotMatch(JSON.stringify(list),/18100002032/)
    const called=await wxCall('store',{store:1,op:'lateWork',action:'contact',result:'missed',note:'联系处理备注',id,rev:list.rev},session)
    assert.equal(called.orders.find(o=>o.id===id).pickup.contacts.length,1)
    await store('lateWork',{action:'returning',note:'门店登记退仓',id})
    const cmd={op:'pickupManage',action:'resolve',id,mode:'loss',amount:10000,note:'仓库登记损失',rev:(await read()).rev}
    const race=await Promise.all([1,2].map(()=>send(0,cmd)))
    assert.deepEqual(race.map(r=>r.status).sort(),[200,409])
    const once=await read()
    assert.equal(once.db.orders.find(o=>o.id===id).status,'refund')
    assert.ok(!once.db.funds.events.some(e=>e.key==='refund:'+id))
    const cash={op:'pickupManage',action:'paid',id,amount:10000,note:'退回凭证',rev:once.rev}
    const refund=await Promise.all([1,2].map(()=>send(0,cash)))
    assert.deepEqual(refund.map(r=>r.status).sort(),[200,409])
    const saved=await read()
    assert.deepEqual(saved.db.funds.events.filter(e=>e.key==='refund:'+id).map(e=>e.amount),[-10000])
    const backup={version:21,book:'demo',db:{...saved.db,termsVersion:1,storeVersion:1,settlementVersion:1}}
    const broken=structuredClone(backup)
    broken.db.pickup.runs.find(r=>r.order===id).actions.at(-1).amount++
    await post(0,{op:'restore',data:broken,rev:saved.rev},400)
    assert.deepEqual(await read(),saved)
    await admin({op:'restore',data:backup})
    await stop();await boot()
    assert.deepEqual((await read()).db.pickup,saved.db.pickup)
    assert.equal((await store('list')).lateDone.find(x=>x.no.endsWith(String(id))).status,'已退款')
    console.log('通过 · 微信超时联系、跨店隔离、退仓报损和退款并发防重、版本 21 备份与重启恢复')
  }
  {
    await admin({op:'funds',action:'account',name:'资金测试专户',type:'银行卡',opening:500000})
    const date=dateStr(),rev=(await read()).rev
    const a={op:'funds',action:'transfer',account:6,other:2,amount:-5000,nonce:randomUUID(),date,note:'私有转账备注',rev}
    const race=await Promise.all([1,2].map(()=>send(0,a)))
    assert.deepEqual(race.map(r=>r.status).sort(),[200,409])
    const done=await read()
    await post(0,{...a,rev:done.rev},400)
    const event=done.db.funds.events.at(-1)
    assert.equal(event.kind,'transfer')
    await admin({op:'funds',action:'check',account:6,date,actual:494999,expected:495000,stamp:event.id,note:'测试差异'})
    const saved=await read()
    const backup={version:22,book:'demo',db:{...saved.db,storeVersion:1,termsVersion:1,settlementVersion:1}}
    const bad=structuredClone(backup)
    bad.db.funds.events.at(-1).expected+=10
    await post(0,{op:'restore',data:bad,rev:saved.rev},400)
    assert.deepEqual((await read()).db.funds,saved.db.funds)
    await admin({op:'restore',data:backup})
    await stop();await boot()
    assert.deepEqual((await read()).db.funds,saved.db.funds)
    const session=(await wxCall('login',{})).session
    for(const data of [await user(),await store('list'),await wxCall('store',{store:1,op:'list'},session)]){
      assert.doesNotMatch(JSON.stringify(data),/资金测试专户|私有转账备注|测试差异|"funds":/)
    }
    console.log('通过 · 资金账户并发转账防重、差异对账、版本 22 恢复、重启及门店和顾客隔离')
  }
  // 真正从独立会话访问 HTTP 接口，不借用店主测试请求封装。
  {
    const raw=async(key,url,p,status=200)=>{
      const headers={origin:base(0),authorization:'Bearer '+key,'content-type':'application/json'}
      const res=await globalThis.fetch(base(0)+url,{method:p?'POST':'GET',headers,body:p&&JSON.stringify(p)})
      const data=await res.json()
      assert.equal(res.status,status,url+' '+(data.error||''))
      return data
    }
    const team=(action,args={},status)=>raw(session,'/team',{action,...args},status)
    const credentials={login:'member1',password:randomUUID()}
    const login=(info,status)=>raw('','/session',{action:'login',...info},status)
    const role=async()=> (await team('list')).roles.find(r=>r.name==='单店测试')
    await raw('','/api/demo',null,401)
    await raw('','/session',{action:'setup',login:'again',password:randomUUID()},409)
    await team('role',{name:'单店测试',rights:{orders:'rcu',dispatch:'ru',counter:'ru',customers:'r',products:'r',after:'ru'}})
    const r=await role()
    const assignment={role:r.id,book:'demo',stores:[1],name:'单店员工'}
    await team('user',{...assignment,...credentials})
    const tmp=(await login(credentials)).token
    await raw(tmp,'/api/demo',null,403)
    const original=credentials.password
    credentials.password=randomUUID()
    await raw(tmp,'/session',{action:'password',old:original,password:credentials.password})
    await raw(tmp,'/api/demo',null,401)
    const member=(await login(credentials)).token
    for(const path of ['/access','/api/live','/revision/live','/daily/demo','/forecast/demo','/advisor/demo','/care/demo'])await raw(member,path,null,403)
    await raw(member,'/desk/demo',{action:'list'},403)
    await raw(member,'/team',{action:'list'},403)
    const call=async(a,s)=>raw(member,'/api/demo',{rev:(await read()).rev,...a},s)
    const mine=await raw(member,'/api/demo')
    assert.equal(mine.db,undefined)
    assert.ok(mine.work.orders.every(o=>o.store===1))
    assert.doesNotMatch(JSON.stringify(mine),/"(cost|profit|funds|cash|rate|piece|credential|ticket|web|earning|quotes)"|张坝鲜选店/)
    const proposal={op:'save',k:'orders',p:{date:dateStr(),store:1,customer:'测试下单员',note:'旧内容',phone:'',status:'paid',lines:[{kind:'chicken',count:1,cost:1,price:1}]}}
    const created=await call(proposal)
    const order=created.work.orders[0],id=order.id
    assert.equal(order.status,'unpaid')
    assert.ok(order.sum>1)
    const other=(await read()).db.orders.find(x=>x.store!==1)
    assert.ok(other)
    const same=(await read()).rev
    for(const a of [
      {op:'save',k:'orders',id,p:{...proposal.p,store:other.store}},
      {op:'save',k:'orders',id:other.id,p:proposal.p},
      {op:'move',ids:[id,other.id],to:'paid'},
      {op:'refund',id:other.id,amount:1},
      {op:'delete',k:'orders',id},
      {op:'funds',action:'transfer'},
      {op:'save',k:'expenses',p:{}},
      {op:'reset',blank:true},
      {op:'restore',data:{}}
    ])await call(a,403)
    assert.equal((await read()).rev,same)
    await call({...proposal,id,p:{...proposal.p,note:'新内容'},actor:'假冒店主'})
    await call({op:'move',to:'paid',ids:[id]})
    await call({op:'move',to:'packed',ids:[id]})
    const employee=(await team('list')).users.find(x=>x.login===credentials.login)
    const log=(await team('logs',{actor:employee.id,search:'修改 订单'})).rows[0]
    assert.equal(log.who,'单店员工 · member1')
    const detail=await team('detail',{id:log.id})
    assert.ok(detail.detail.some(x=>x.before==='旧内容'&&x.after==='新内容'))
    assert.equal((await team('logs',{actor:employee.id,search:'拦截越权提交'})).rows.length,9)
    await call({op:'strategy',action:'policy',p:{}},403)
    await call({op:'adopt',action:'price'},403)
    assert.equal((await team('logs',{actor:employee.id,search:'拦截越权提交'})).rows.length,11)
    await team('remove',{id:r.id,ver:r.ver},400)
    await team('points',{book:'demo',changes:[{store:1,personal:true}]})
    await post(2,{op:'list',store:1},403)
    const shopLogin={store:1,op:'staffLogin',...credentials}
    const {staffToken}=await post(2,shopLogin)
    await raw(staffToken,'/api/demo',null,401)
    await post(2,{store:2,op:'list',staffToken},403)
    await post(2,{store:1,op:'earnings',staffToken},400)
    await post(2,{store:1,op:'performance',staffToken},400)
    await store('arrive',{staffToken,ids:[id]})
    const wx=(await wxCall('login',{})).session
    const verified=await wxCall('store',shopLogin,wx)
    assert.ok(verified.staffToken)
    await wxCall('store',{store:1,op:'pickup',id,rev:(await read()).rev,staffToken:verified.staffToken,confirm:true},wx)
    const event=(await team('logs',{actor:employee.id,search:'小程序门店'})).rows[0]
    assert.match(event.event,/核销提货/)
    const proof=JSON.stringify(await team('detail',{id:event.id}))
    assert.ok(!proof.includes(verified.staffToken)&&!proof.includes(credentials.password))
    await team('role',{...r,rights:{orders:'r',cash:'ru',profit:'r'}})
    await raw(member,'/api/demo',null,401)
    await post(2,{store:1,op:'list',staffToken},403)
    const limited=(await login(credentials)).token
    const restricted=(await raw(limited,'/api/demo')).work
    assert.ok(!restricted.cash&&restricted.profit.every(row=>row.store===1))
    await team('user',{...assignment,id:employee.id,ver:employee.ver,stores:null})
    await raw(limited,'/api/demo',null,401)
    const finance=(await login(credentials)).token
    const cash=await raw(finance,'/api/demo')
    assert.ok(cash.work.cash.accounts.length>=5)
    await raw(finance,'/api/demo',{op:'funds',action:'transfer',rev:cash.rev},403)
    const a=cash.work.cash.accounts.find(x=>x.balance>=0)
    await raw(finance,'/api/demo',{op:'funds',action:'check',rev:cash.rev,account:a.id,date:dateStr(),actual:a.balance,stamp:a.stamp,expected:a.balance,note:'对账测试'})
    const current=(await team('list')).users.find(x=>x.id===employee.id)
    await team('toggle',{id:employee.id,ver:current.ver})
    await login(credentials,401)
    await raw(finance,'/api/demo',null,401)
    await team('points',{book:'demo',changes:[{store:1,personal:false}]})
    assert.doesNotMatch(JSON.stringify(await team('list')),/credential|password|hash/)
    console.log('通过 · 店主初始化、临时密码、角色变更、单店读写、批量跨店拒绝、敏感权限、网页签收和微信实名核销、修改对比及停用')
  }
  const current=await read()
  const times=[]
  for(let i=0;i<60;i++){
    const t=performance.now()
    await post(2,{store:1,op:'list'})
    times.push(performance.now()-t)
  }
  assert.equal((await read()).rev,current.rev)
  times.sort((a,b)=>a-b)
  console.log('通过 · 门店佣金与并发结算、退款扣回、微信对账、账期与批量结算并发、分摊恢复、预付留款与并发抵扣、采购验收与结算并发、采购备份恢复、销量预测与日历隔离、客服权限与接管、客户维护隔离与并发跟进、日报权限与持久化、网页与静态资源、并发去重、重启保留、暂停交付、到货与核销、退款、恢复回滚')
  console.log('门店列表本机顺序请求 60 次，中位数 '+times[29].toFixed(2)+' ms，P95 '+times[56].toFixed(2)+' ms，账本版本未变化')
}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-flow-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}
