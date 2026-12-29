import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {fresh,change,restoreBook,dateStr,shift,stats,total} from '../src/public/domain.js'
import {stateOf,unfinished,lastReview,problem,affected,lotsOf} from '../src/public/quality.js'
import {stockValues,balanceRows} from '../src/public/stock.js'
import {portal} from '../src/portal.mjs'
import {calendar,indexSales,project} from '../src/forecast.mjs'

const day=dateStr()
function setup(){
  const db=fresh(),token=randomUUID()
  const act=a=>change(db,a)
  const save=(k,p)=>act({op:'save',k,p})
  save('suppliers',{name:'内部农场'})
  save('stores',{name:'一店',rate:500,piece:0})
  save('stores',{name:'二店',rate:0,piece:0})
  const review=(lot,state,p={})=>act({op:'quality',p:{type:'review',actor:'检查人员',origin:'黄舣',note:'内部记录',proof:'内部凭证',state,lot,...p}})
  const gate=enabled=>act({op:'quality',p:{type:'gate',enabled,actor:'经办人'}})
  const add=(batch,p={})=>{
    act({op:'receive',p:{kind:'egg',supplier:1,qty:60,cost:100,date:day,batch,...p}})
    return db.lots[0].id
  }
  const user=(op='browse',a={})=>portal(db,'customer','demo',{op,token,...a},null,1,true).data
  const shop=(op='list',a={})=>portal(db,'store','demo',{op,store:2,rev:1,...a},null,1,true).data
  const move=(id,to)=>act({op:'move',ids:[id],to})
  const item={kind:'egg',label:'枚',size:0,count:2,price:180}
  const order=(a={})=>user('submit',{nonce:randomUUID(),name:'顾客',phone:'18000009910',sum:360,date:day,store:2,items:[item],...a}).submitted
  const available=()=>stockValues(db).find(x=>x.id==='egg').available
  const forecast=()=>project(db,day,calendar(),indexSales(db,day)).items.find(x=>x.id==='egg').available
  return {db,act,save,add,review,gate,user,shop,move,order,available,forecast}
}
test('新批次先待检不影响旧批次，库存、预测和顾客可售同步，隔离与放行不记费用',()=>{
  const {db,add,gate,review,user,available,forecast,order}=setup()
  const legacy=add('原批次')
  gate(true)
  const id=add('试用')
  const before=stats(db.orders,db.expenses)
  assert.equal(stateOf(db,legacy),'none')
  assert.equal(stateOf(db,id),'pending')
  gate(false)
  assert.deepEqual([available(),forecast()],[60,60])
  assert.equal(user().products.find(x=>x.id==='egg').available,60)
  assert.equal(balanceRows(db).find(l=>l.id===id).qty,60)
  review(legacy,'hold')
  assert.equal(available(),0)
  assert.throws(order,/库存/)
  assert.throws(()=>review(legacy,'pass'),/复核/)
  review(legacy,'pass',{recheck:true})
  review(id,'pass',{temp:'4.1',source:'来源1',made:day})
  assert.deepEqual([available(),forecast()],[120,120])
  assert.deepEqual(stats(db.orders,db.expenses),before)
  assert.deepEqual(restoreBook(db),db)
})
test('暂停批次禁止新开单、旧单收款、分货、到货、旧二维码核销，放行后可继续交付',()=>{
  const {db,add,review,user,shop,move,order,save}=setup()
  const lot=add('实物批次'),id=order()
  const moveTo=to=>move(id,to)
  const hold=()=>review(lot,'hold')
  const pass=()=>review(lot,'pass',{recheck:true})
  hold()
  assert.throws(()=>moveTo('paid'),/暂停/)
  assert.throws(()=>save('orders',{date:day,store:2,status:'paid',customer:'甲',lines:[{lot,kind:'egg',batch:'实物批次',qty:1,cost:100,supplier:1,price:200}]}),/暂停/)
  pass();moveTo('paid');hold()
  assert.throws(()=>moveTo('packed'),/暂停/)
  pass();moveTo('packed');hold()
  assert.throws(()=>shop('arrive',{ids:[id]}),/暂停/)
  pass();shop('arrive',{ids:[id]})
  const {ticket,code}=user().orders[0]
  assert.ok(ticket&&code)
  hold()
  const paused=user().orders[0]
  assert.equal(paused.blocked,true)
  assert.equal(paused.ticket,undefined)
  assert.equal(paused.code,undefined)
  assert.match(paused.trace.join(''),/实物批次.*黄舣/)
  assert.doesNotMatch(JSON.stringify([paused,shop().orders]),/检查人员|内部|proof|actor|supplier/)
  for(const proof of [{code},{ticket}]){
    assert.throws(()=>shop('find',proof),/暂停/)
    assert.throws(()=>shop('pickup',{id,...proof}),/暂停/)
  }
  assert.throws(()=>moveTo('done'),/暂停/)
  assert.equal(shop('list',{store:3}).orders.length,0)
  assert.equal(user('browse',{token:randomUUID()}).orders.length,0)
  pass();shop('pickup',{id,ticket})
  assert.equal(db.orders[0].status,'done')
})
test('召回追踪已核销和已退款，未处理完拒绝解除，处理记录备份防串单',()=>{
  const {db,add,review,move,order,user,act}=setup()
  const lot=add('A'),id=order()
  move(id,'paid');move(id,'packed');move(id,'done')
  const other=order();move(other,'paid')
  act({op:'refund',id:other,amount:360})
  const open=order()
  review(lot,'recall')
  const r=lastReview(db,lot)
  assert.deepEqual(new Set(unfinished(db,r)),new Set([id,other]))
  assert.match(user().orders.find(o=>o.id===id).qualityNotice,/召回/)
  assert.throws(()=>move(open,'paid'),/暂停/)
  const follow=(order,result)=>act({op:'quality',p:{type:'contact',lot,event:r.id,order,result,actor:'客服',note:'演练'}})
  assert.throws(()=>follow(open,'closed'),/召回/)
  follow(id,'reached')
  follow(other,'closed')
  assert.deepEqual(unfinished(db,r),[id])
  assert.throws(()=>review(lot,'pass',{recheck:true}),/跟进/)
  assert.deepEqual(restoreBook(db),db)
  const copy=structuredClone(db)
  copy.quality.events.at(-1).order=open
  assert.throws(()=>restoreBook(copy),/召回/)
  follow(id,'closed')
  review(lot,'pass',{recheck:true})
  assert.deepEqual(restoreBook(db),db)
})
test('按单采购验收在待检期不自动配货，放行后可匹配原采购单',()=>{
  const {db,act,gate,review,save}=setup()
  const line={kind:'chicken',supplier:1,cost:9200,qty:1}
  save('orders',{date:day,store:2,status:'paid',customer:'顾客',lines:[{...line,price:13000}]})
  gate(true)
  act({op:'purchase',action:'create',lines:[line],eta:day})
  act({op:'purchase',action:'receive',date:day,id:db.purchases[0].id,items:[{...line,batch:'入库待检'}]})
  const lot=db.lots[0].id
  assert.equal(stateOf(db,lot),'pending')
  assert.ok(!db.orders[0].lines[0].lot)
  assert.throws(()=>act({op:'move',ids:[db.orders[0].id],to:'packed'}),/未匹配/)
  assert.throws(()=>act({op:'service',kind:'resend',action:'send',index:0,id:db.orders[0].id,qty:1,ship:{supplier:1,cost:9000}}),/待检/)
  assert.throws(()=>act({op:'purchase',action:'allocate'}),/没有可匹配/)
  review(lot,'pass')
  act({op:'purchase',action:'allocate'})
  assert.equal(db.orders[0].lines[0].lot,lot)
  assert.equal(balanceRows(db)[0].qty,0)
  assert.deepEqual(restoreBook(db),db)
})
test('售后禁止发出隔离品，换批补发后保留原流向，当前实物按新批次管控',()=>{
  const {db,add,act,review,move,order}=setup()
  const first=add('原货'),id=order()
  move(id,'paid')
  const second=add('补发')
  review(first,'hold')
  const send=lot=>act({op:'service',kind:'resend',id,index:0,qty:2,action:'send',ship:{lot}})
  assert.throws(()=>send(first),/批次/)
  send(second)
  assert.deepEqual([...lotsOf(db.orders[0])],[second])
  assert.equal(affected(db,first)[0].id,id)
  assert.equal(affected(db,second)[0].id,id)
  assert.equal(problem(db,db.orders[0]),'')
  review(second,'hold')
  assert.throws(()=>move(id,'packed'),/暂停/)
  assert.deepEqual(restoreBook(db),db)
})
test('保质期跨日阻断核销，不能放行过期批次，非法录入不改变原账',()=>{
  const {db,add,review,order,move}=setup()
  const id=add('临期',{expiry:day}),o=order()
  move(o,'paid');move(o,'packed')
  const snapshot=structuredClone(db)
  assert.throws(()=>review(id,'pass',{made:shift(day,1)}),/生产日期/)
  assert.throws(()=>review(id,'hold',{temp:'错误'}),/温度/)
  assert.deepEqual(snapshot,db)
  const clock=Date.now
  try{
    Date.now=()=>clock()+86400000
    assert.throws(()=>move(o,'done'),/过期/)
    assert.throws(()=>review(id,'pass'),/过期/)
  }finally{Date.now=clock}
  assert.equal(total(db.orders[0]).net,360)
})
