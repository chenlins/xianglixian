import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {fresh,change,dateStr,shift,stats,total,restoreBook} from '../src/public/domain.js'
import {deadline,hasDuePickup,pickupRows,remind,localMinute} from '../src/public/pickup.js'
import {balanceRows} from '../src/public/stock.js'
import {storeStatement} from '../src/public/storefees.js'
import {portal,previous,reconcile} from '../src/portal.mjs'
import {supplyValues} from '../src/public/materials.js'

const day=dateStr(),next=shift(day,1)
const clock=async fn=>{
  const real=Date.now
  const set=(time)=>{Date.now=()=>Date.parse(time+'+08:00')}
  try{set(day+'T15:00');await fn(set)}finally{Date.now=real}
}
function sample({expiry=next,mixed=false,arrive=true,rules=true,boxed=false}={}){
  const db=fresh(),token=randomUUID()
  const act=a=>{const before=previous(db);change(db,a);reconcile(db,before)}
  const user=(op='browse',a={})=>portal(db,'customer','demo',{token,rev:1,op,...a},null,1,true).data
  const shop=(op='list',a={})=>portal(db,'store','demo',{store:2,rev:1,op,...a},null,1,true).data
  const save=(k,p)=>act({op:'save',k,p})
  save('suppliers',{name:'农场'})
  save('stores',{name:'甲店',rate:500,piece:0})
  save('stores',{name:'乙店',rate:500,piece:0})
  const add=(kind,batch)=>act({op:'receive',p:{kind,supplier:1,date:day,expiry,batch,cost:100,qty:50}})
  add('egg','蛋甲')
  if(mixed)add('duckegg','蛋乙')
  if(boxed){
    act({op:'material',p:{name:'盒',unit:'个',cost:25,opening:10}})
    act({op:'product',id:'egg',p:{...db.products.find(p=>p.id==='egg'),packs:[{label:'盒',size:10,price:1800,recipe:[{material:db.materials[0].id,per:1}]}]}})
  }
  const settings=[{kind:'egg',days:0,time:'14:00'},{kind:'duckegg',days:0,time:'13:00'}]
  const config=(rules=settings)=>act({op:'pickupManage',action:'rules',rules})
  if(rules)config()
  const items=boxed?[{kind:'egg',price:1800,count:1,label:'盒',size:10}]:[{kind:'egg',price:180,count:2,label:'枚',size:0}]
  if(mixed)items.push({kind:'duckegg',price:230,count:1,label:'枚',size:0})
  const sum=items.reduce((n,l)=>n+l.price*l.count,0)
  const id=user('submit',{nonce:randomUUID(),name:'顾客',phone:'18000002301',date:day,store:2,sum,items}).submitted
  const move=to=>act({op:'move',ids:[id],to})
  move('paid');move('packed')
  const receive=()=>shop('arrive',{ids:[id]})
  if(arrive)receive()
  const task=(action,p={})=>act({op:'pickupManage',id,action,note:'处理记录',...p})
  const staff=(action,p={})=>shop('lateWork',{id,action,note:'门店内部备注',...p})
  const row=()=>pickupRows(db)[0]
  const order=()=>db.orders.find(o=>o.id===id)
  const stock=()=>balanceRows(db).find(l=>l.kind==='egg').qty
  const fee=()=>storeStatement(db,total,2).due
  return {db,token,act,id,user,shop,config,receive,move,task,staff,row,order,stock,fee,sum}
}
test('混合商品从签收到超时取最早期限，未签收无提醒，改规则不改已生成时限，截止分钟仍能提货',()=>clock(set=>{
  const {db,order,receive,config,row,user}=sample({mixed:true,arrive:false})
  assert.equal(deadline(db,order()),day+'T13:00')
  assert.equal(pickupRows(db).length,0)
  set(day+'T13:00');receive()
  assert.ok(user().orders[0].ticket)
  assert.equal(hasDuePickup(db),false)
  set(day+'T13:01')
  assert.ok(hasDuePickup(db))
  remind(db);remind(db);config([])
  assert.equal(row().r.actions.length,1)
  assert.equal(row().due,day+'T13:00')
  assert.equal(user().orders[0].ticket,undefined)
  assert.deepEqual(restoreBook(db),db)
}))
test('既有到店单应用首个规则，跨门店与顾客隔离，记录联系不泄漏，改约不改原交付日，核销后才结算',()=>clock(()=>{
  const {db,id,shop,user,staff,move,order,config,fee,stock,row}=sample({rules:false})
  const {ticket,code}=user().orders[0]
  config()
  assert.throws(()=>move('done'),/最晚/)
  assert.throws(()=>shop('pickup',{id,code}),/最晚/)
  assert.throws(()=>shop('find',{ticket}),/最晚/)
  assert.throws(()=>shop('latePhone',{id,store:3}),/本门店/)
  assert.throws(()=>staff('contact',{store:3,result:'missed'}),/本门店/)
  assert.throws(()=>staff('resolve',{mode:'stock'}),/门店/)
  assert.throws(()=>staff('contact',{result:'reached',rev:0}),/刷新/)
  assert.equal(shop('latePhone',{id}).phone,'18000002301')
  assert.doesNotMatch(JSON.stringify(shop()),/18000002301/)
  staff('contact',{result:'reached'})
  const until=next+'T11:00'
  assert.throws(()=>user('askTime',{id,until,token:randomUUID()}),/不属于/)
  user('askTime',{id,until})
  assert.equal(row().tab,'ask')
  assert.doesNotMatch(JSON.stringify(user()),/门店内部备注/)
  assert.equal(user().orders[0].code,undefined)
  staff('schedule',{until})
  assert.equal(user().orders[0].pickupDay,next)
  assert.equal(order().date,day)
  assert.equal(fee(),0)
  assert.equal(stock(),48)
  shop('pickup',{id,ticket})
  assert.equal(fee(),18)
  assert.equal(row().tab,'history')
  assert.equal(stock(),48)
  assert.deepEqual(restoreBook(db),db)
}))
test('改约拒绝过期、召回、缺到期日未复核；改约后第二次超时每轮只提醒一次',()=>clock(set=>{
  const {db,id,act,task,staff,order}=sample({expiry:''})
  const until=next+'T10:00'
  assert.throws(()=>task('schedule',{until}),/核实/)
  staff('schedule',{until,verified:true})
  set(next+'T10:01')
  remind(db);remind(db)
  assert.equal(db.pickup.runs[0].actions.filter(a=>a.kind==='notice').length,2)
  act({op:'quality',p:{type:'review',state:'recall',actor:'甲',note:'召回',lot:order().lines[0].lot}})
  assert.throws(()=>staff('schedule',{until:next+'T14:00',verified:true}),/召回/)
  assert.equal(db.pickup.runs[0].order,id)
  set(day+'T15:00')
  const other=sample({expiry:day})
  assert.throws(()=>other.task('schedule',{until,verified:true}),/过期|有效期/)
  assert.throws(()=>other.task('schedule',{until:day+'T14:30'}),/晚于/)
}))
for(const mode of ['stock','loss'])test('退仓交接后'+(mode==='stock'?'实收并回库':'报损不回库')+'，耗材、利润、待退款和门店费用同步且不重复',()=>clock(()=>{
  const {db,staff,task,user,act,order,id,stock,fee,sum,row}=sample({boxed:true})
  const before=stats(db.orders,db.expenses)
  staff('returning')
  assert.equal(stock(),40)
  assert.equal(row().tab,'return')
  assert.throws(()=>act({op:'refund',id,amount:sum,lost:false}),/退仓/)
  assert.throws(()=>task('resolve',{mode,amount:1}),/金额/)
  assert.deepEqual(before,stats(db.orders,db.expenses))
  task('resolve',{mode,amount:sum,materials:mode==='stock'})
  assert.equal(order().status,'refund')
  assert.equal(stock(),mode==='stock'?50:40)
  assert.equal(supplyValues(db)[0].qty,mode==='stock'?10:9)
  assert.equal(total(order()).profit,mode==='stock'?0:-1025)
  assert.equal(fee(),0)
  assert.equal(user().orders[0].pending,sum)
  assert.equal(row().tab,'cash')
  assert.throws(()=>task('resolve',{mode,amount:sum}),/超时/)
  assert.deepEqual(restoreBook(db),db)
  const corrupt=structuredClone(db)
  corrupt.pickup.runs[0].actions.at(-1).amount+=1
  assert.throws(()=>restoreBook(corrupt),/退款/)
  task('paid',{amount:sum})
  assert.equal(row().tab,'history')
  assert.throws(()=>task('paid',{amount:sum}),/退款/)
  assert.deepEqual(restoreBook(db),db)
}))
test('退差后只冲销剩余实收，退仓可撤销，备份拒绝重复提醒和损坏的处理记录',()=>clock(()=>{
  const {db,id,act,order,task,row,stock}=sample()
  task('returning');task('resume')
  assert.equal(row().tab,'late')
  act({op:'refund',id,amount:60})
  task('resolve',{mode:'stock',amount:300})
  assert.equal(order().returned,360)
  assert.equal(stock(),50)
  assert.deepEqual(restoreBook(db),db)
  const list=db.pickup.runs[0].actions
  list.splice(1,0,list[0])
  assert.throws(()=>restoreBook(db),/重复/)
}))

test('微信顾客提交改约，门店跟进确认，按新提货日查单，旧交付记录保留',()=>clock(async()=>{
  const {createRequire}=await import('node:module')
  const require=createRequire(import.meta.url)
  const {db,token,id,order}=sample()
  let rev=1
  const call=(role,op,a={})=>{
    const auth=role==='customer'?{token}:{store:2}
    const {data}=portal(db,role,'demo',{...auth,...a,op},null,rev,true)
    rev=data.rev
    return data
  }
  const mock={cfg:{mode:'mock',book:'demo'},staff:{store:2},customer:async(op,a)=>call('customer',op,a),call:async(...a)=>call(...a)}
  let page,notice
  globalThis.Page=p=>{page={...p,setData(data){Object.assign(this.data,data)}}}
  globalThis.getApp=()=>mock
  globalThis.wx={showToast:x=>{notice=x.title},showModal:x=>{notice=x.content}}
  try{
    require('../wechat/miniprogram/pages/detail/index.js')
    page.onLoad({id});await page.refresh()
    assert.ok(page.data.o.pickup.canAsk)
    page.setData({planDay:next,planTime:'16:30'})
    await page.askTime()
    assert.equal(notice,'已提交，等待确认')
    const customer=page
    require('../wechat/miniprogram/pages/store/index.js')
    page.accept(call('store','list'))
    const tap={currentTarget:{dataset:{id}}}
    assert.equal(page.data.overdue.length,1)
    page.lateOpen(tap);await page.latePhone()
    assert.equal(page.data.contactPhone,'18000002301')
    page.setData({lateResult:1,lateNote:'联系成功'})
    await page.lateSave()
    page.lateOpen(tap)
    assert.equal(page.data.lateDay,next)
    assert.equal(page.data.lateTime,'16:30')
    page.setData({lateAction:1,lateNote:'顾客确认改约'})
    await page.lateSave()
    assert.equal(notice,'处理记录已保存')
    assert.equal(page.data.rows.length,0)
    assert.equal(page.data.overdue.length,0)
    page.changeDay({currentTarget:{dataset:{day:next}}})
    assert.equal(page.data.rows[0].id,id)
    assert.equal(order().date,day)
    await customer.refresh()
    assert.match(customer.data.tip,/已改约/)
    assert.ok(customer.data.o.ticket)
  }finally{
    delete globalThis.Page;delete globalThis.getApp;delete globalThis.wx
  }
}))
