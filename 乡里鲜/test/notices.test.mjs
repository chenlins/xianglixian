import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID,createHash} from 'node:crypto'
import {notices} from '../src/notices.mjs'
import {trialSender,templateData} from '../src/notice-trial.mjs'
import {ownerFor} from '../src/portal.mjs'
import {fresh} from '../src/public/domain.js'
const start='2030-01-01T10:00:00+08:00'
function setup(t,opt={}){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  let now=Date.parse(start)
  const b=fresh(),identity={owner:randomUUID(),mode:'mock',...opt.identity}
  const phone='18000000000',web={owner:ownerFor(identity.owner),nonce:randomUUID(),phone:createHash('sha256').update(phone).digest('hex')}
  const o={id:1,web,phone,date:'2030-01-01',store:1,status:'packed',returned:0,rate:0,piece:0,arrived:new Date(now).toISOString(),lines:[{kind:'egg',unit:'枚',cost:100,price:150,qty:2}]}
  b.orders=[o];b.stores=[{id:1,name:'黄舣店'}]
  const run={order:1,arrival:o.arrived,limit:'2030-01-01T12:00',actions:[]}
  b.pickup={rules:[],runs:[run]}
  const api=notices(db,()=>b,{clock:()=>now,...opt})
  const desk=(action='list',p={})=>api.admin('demo',{action,...p})
  const prefs=(action='list',p={})=>api.customer('demo',identity,{action,...p})
  const grant=(...keys)=>{
    const {rev,rows,channel}=prefs()
    return prefs('grant',{rev,channel,items:keys.map(kind=>({...rows.find(r=>r.kind===kind),accept:true}))})
  }
  const tick=async m=>{now=Date.parse(start)+60000*m;await api.tick();return prefs().inbox}
  return {api,db,desk,prefs,grant,tick,o,b,identity,run}
}
test('提货窗口、改约、截止分钟、逾期延迟、重订防重复、跨公司隔离',async t=>{
  const {api,desk,prefs,grant,tick,o,b,identity,run}=setup(t)
  const cfg=desk().config
  desk('save',{config:{...cfg,lead:15,delay:5,grace:10}})
  grant('ready','soon','late')
  o.campaign=2;b.campaigns=[{id:2,pickup:'2030-01-01T10:30',result:'won'}]
  assert.equal((await tick(29)).length,0)
  assert.equal((await tick(30))[0].label,'可以提货')
  grant('ready')
  assert.equal((await tick(104)).length,1)
  assert.equal((await tick(105))[0].label,'即将超时')
  assert.equal((await tick(130)).length,2)
  assert.equal((await tick(131))[0].label,'超时未提货')
  assert.equal(api.customer('demo2',identity,{action:'list'}).inbox.length,0)
  run.actions.push({kind:'schedule',until:'2030-01-01T14:00'})
  grant('soon','late')
  assert.equal((await tick(135))[0].label,'可以提货')
  assert.equal((await tick(225))[0].label,'即将超时')
  assert.match(prefs().inbox[0].text,/14:00/)
  o.status='done'
  assert.equal((await tick(260)).length,5)
})
test('到店延迟、交付暂停、自动重试和服务重启保持同一条任务',async t=>{
  const {desk,grant,tick,b,o,db}=setup(t)
  desk('save',{config:{...desk().config,delay:5,retry:2}})
  grant('ready')
  desk('fault',{kind:'ready'})
  await tick(4);assert.equal(desk().count,0)
  b.requests=[{orderId:o.id,source:'store',active:true}]
  await tick(6);assert.equal(desk().count,0)
  b.requests=[];b.losses=[{order:o.id,state:'open'}]
  await tick(7);assert.equal(desk().count,0)
  b.losses=[]
  await tick(8);assert.equal(desk().counts.retry,1)
  await tick(9);assert.equal(desk().rows[0].attempts,1)
  await notices(db,()=>b,{clock:()=>Date.parse(start)+600000}).tick()
  assert.equal(desk().count,1)
  assert.deepEqual(desk().rows[0].history.map(v=>v.state),['retry','sent'])
})
test('撤权、提货、改约、停用和退款使旧任务失效，禁止跨公司及正式账本模拟',async t=>{
  for(const what of ['withdraw','done','move','disable','refund']){
    const {api,grant,tick,desk,prefs,run,o,identity}=setup(t)
    const p=grant('soon')
    desk('fault',{kind:'soon'});await tick(65)
    const {id,attempts}=desk().rows[0]
    assert.throws(()=>api.admin('demo2',{action:'retry',id,attempts}))
    assert.throws(()=>api.customer('live',identity,{action:'list'}))
    if(what==='withdraw')prefs('revoke',{rev:p.rev,items:[p.rows.find(x=>x.kind==='soon')]})
    if(what==='move')run.actions.push({kind:'schedule',until:'2030-01-01T14:00'})
    if(what==='disable'){const config=desk().config;config.rules[5].enabled=false;desk('save',{config})}
    if(['refund','done'].includes(what))o.status=what
    assert.equal((await tick(75)).length,0)
    assert.equal(desk().rows[0].state,'cancelled')
  }
})
test('接收者只取登录身份，禁用失效映射，体验版仅在测试中替换请求',async t=>{
  const calls=[]
  const deliver=trialSender(()=>({appid:'wx-test',secret:'mock-secret'}),async(url,options)=>{
    calls.push(JSON.parse(options.body))
    return {ok:true,json:async()=>url.includes('stable_token')?{access_token:'test',expires_in:7200}:{errcode:0}}
  })
  const {desk,grant,tick}=setup(t,{trial:true,identity:{mode:'wechat',openid:'test-wx',appid:'wx-test'},deliver})
  assert.throws(()=>templateData('thing1=order',{}))
  const config=desk().config
  Object.assign(config.rules[4],{template:'test-template-id',mapping:'character_string1=order,thing2=store,time3=time'})
  desk('save',{config});grant('ready')
  await tick(0)
  assert.equal(calls[1].touser,'test-wx')
  assert.equal(calls[1].miniprogram_state,'trial')
  assert.equal(calls[1].data.thing2.value,'黄舣店')
  assert.doesNotMatch(JSON.stringify(desk()),/test-wx|mock-secret|openid/)
})
test('明确失败最多自动尝试三次，未知受理结果不自动重发',async t=>{
  for(const unknown of [true,false]){
    const {desk,grant,tick}=setup(t,{trial:true,identity:{mode:'wechat',openid:'mock',appid:'wx'},deliver:async()=>({error:'模拟故障',unknown})})
    const config=desk().config
    Object.assign(config.rules[4],{template:'test-template-id',mapping:'thing1=store'})
    desk('save',{config});grant('ready')
    for(const n of [0,5,15,30])await tick(n)
    const row=desk().rows[0]
    assert.equal(row.state,unknown?'unknown':'failed')
    assert.equal(row.attempts,unknown?1:3)
    if(unknown)assert.throws(()=>desk('retry',{id:row.id,attempts:1}))
  }
})
test('未成团待退不提前发退款，确认后按本次金额通知，撤销交易不留任务',async t=>{
  const {api,db,b,o,grant,tick,desk}=setup(t)
  grant('refund','group')
  o.campaign=2
  b.campaigns=[{id:2,pickup:'2030-01-01T10:30',refunds:[]}]
  const prev=structuredClone(b)
  o.status='refund';o.returned=300
  b.campaigns[0].result='failed'
  b.campaigns[0].refunds.push({id:1,amount:300})
  api.observe('demo',prev,b,2,'campaign')
  assert.equal((await tick(5)).length,0)
  const pending=structuredClone(b)
  b.campaigns[0].refunds[0].at='2030-01-01T10:07'
  db.exec('BEGIN IMMEDIATE')
  api.observe('demo',pending,b,3,'campaign')
  assert.equal(desk().count,1)
  db.exec('ROLLBACK')
  assert.equal(desk().count,0)
  api.observe('demo',pending,b,3,'campaign')
  api.observe('demo',pending,b,3,'campaign')
  const inbox=await tick(7)
  assert.equal(inbox.length,1)
  assert.match(inbox[0].text,/3.00元/)
})
test('售后申请连续变化只投递最新进度，未授权和更换电话不能接收，重置清空',async t=>{
  const {api,b,o,grant,tick,desk,prefs}=setup(t)
  let old=structuredClone(b)
  b.requests=[{source:'customer',orderId:1,id:8,state:'open',label:'已申请'}]
  api.observe('demo',old,b,2,'apply')
  assert.equal(desk().count,0)
  grant('service')
  for(const [i,state] of ['working','done'].entries()){
    old=structuredClone(b)
    Object.assign(b.requests[0],{state,label:i?'售后已办结':'正在处理'})
    api.observe('demo',old,b,3+i,'requestUpdate')
  }
  assert.equal(desk().count,1)
  assert.match((await tick(2))[0].text,/售后已办结/)
  grant('service')
  old=structuredClone(b)
  b.requests=[]
  api.observe('demo',old,b,5,'requestUpdate')
  o.phone='18000000002'
  assert.equal((await tick(3)).length,1)
  assert.equal(desk().counts.cancelled,1)
  api.observe('demo',old,b,6,'reset')
  assert.equal(desk().count,0)
  assert.ok(prefs().rows.every(x=>!x.active))
})
test('模拟拒收、重试模板、体验版授权过期绝不循环重发',async t=>{
  const deliver=trialSender(()=>({appid:'app',secret:'test'}),async path=>({ok:true,json:async()=>path.includes('stable_token')?{access_token:'token',expires_in:7200}:{errcode:43101}}))
  const {desk,prefs,grant,tick}=setup(t,{trial:true,identity:{mode:'wechat',appid:'app',openid:'sample'},deliver})
  const config=desk().config
  Object.assign(config.rules[4],{template:'trial-ready',mapping:'thing1=store'})
  desk('save',{config})
  const item=prefs().rows[4]
  assert.throws(()=>prefs('grant',{rev:1,channel:'trial',items:[{...item,accept:false}]}))
  grant('ready')
  await tick(1);await tick(15)
  assert.equal(desk().counts.expired,1)
  assert.ok(!prefs().rows[4].active)
})
