import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demo,change,restoreBook,total,dateStr,shift} from '../src/public/domain.js'
import {generatePeriods,portal} from '../src/portal.mjs'
import {prep,cycleDate,billDue,publicFamily,nextDue} from '../src/public/family.js'
const day=dateStr(),eggs=[{kind:'egg',label:'盒',size:10,count:1}]
const combo=[{kind:'chicken',label:'只',size:0,count:2},{kind:'duck',label:'只',size:0,count:1},...eggs]
const packet={title:'每周鲜蛋',lead:3,cycle:'week',step:1,count:3,price:1400,items:eggs}
const details={name:'测试订购',phone:'18000000011',store:1,start:day,mode:'once',copies:1}
const sub=b=>b.family.subs[0],bills=b=>b.family.bills,issued=b=>b.orders.filter(o=>o.family)
const action=(b,action,id,opt={})=>change(b,{op:'family',action,id,...opt},true)
const portalAt=(b,a,rev=1)=>portal(b,'customer','demo',a,null,rev)
function setup(overrides={},custom=false){
  const b=demo(),token=randomUUID(),p={...packet,...details,...overrides}
  if(!custom)action(b,'plan',0,{p:{...p,price:p.price/p.copies}})
  p.plan=custom?0:b.family.plans[0].id
  const request={op:'subscribe',token,rev:1,nonce:randomUUID(),p}
  const data=portalAt(b,request).data
  return {b,p,request,data,id:data.subscribed}
}
function collect(b,n=1){
  const id=sub(b).slots[n-1].bill
  const {amount}=bills(b).find(x=>x.id===id)
  action(b,'collect',id,{amount})
  return id
}
const restore=b=>restoreBook(JSON.parse(JSON.stringify(b)))
test('日历按起始日锚定，闰年短月后恢复月底，跳过保留全部期数',()=>{
  assert.equal(cycleDate('2028-01-31','month',1,1),'2028-02-29')
  assert.equal(cycleDate('2027-01-31','month',1,2),'2027-03-31')
  assert.equal(cycleDate('2027-12-25','week',2,1),'2028-01-08')
  const {b,id}=setup({cycle:'month'})
  action(b,'skip',id,{p:{no:2}})
  assert.deepEqual(sub(b).slots.map(x=>x.date),[0,2,3].map(i=>cycleDate(day,'month',1,i)))
  assert.equal(bills(b)[0].amount,4200)
})
test('顾客自选组合由服务器计价，拒绝过期版本、篡改规格、越权和重复订购',()=>{
  const {b,request,data}=setup({price:3360,copies:2},true)
  assert.equal(data.family.subs[0].slots[0].offer.items[0].count,2)
  assert.equal(data.family.subs[0].unpaid,10080)
  assert.equal(portalAt(b,request,2).data.subscribed,data.subscribed)
  const send=(extra={},rev=1)=>portalAt(b,{...request,nonce:randomUUID(),p:{...request.p,...extra}},rev)
  assert.throws(()=>send({},2),/刷新/)
  assert.throws(()=>send(),/重复/)
  assert.throws(()=>send({price:1}),/金额/)
  assert.throws(()=>send({items:[{...eggs[0],size:9}]}),/规格/)
  assert.throws(()=>send({count:53}),/周期/)
  assert.throws(()=>portalAt(b,{op:'subscription',action:'cancel',id:data.subscribed,rev:1,token:randomUUID()}),/无法操作/)
  assert.equal(b.family.subs.length,1)
  assert.equal(prep(b).length,0)
})
test('逐期收款只出已付的到期订单，包装按盒和按单扣减，出单幂等',()=>{
  const {b,data}=setup({mode:'part',copies:2,price:2800,start:shift(day,4)})
  assert.deepEqual(data.family.subs[0].bills.map(b=>b.id),sub(b).slots.map(x=>x.bill))
  const first=collect(b)
  assert.throws(()=>collect(b),/付款/)
  assert.equal(nextDue(b),undefined)
  assert.equal(prep(b).length,1)
  generatePeriods(b,shift(day,1))
  generatePeriods(b,shift(day,8))
  assert.equal(issued(b).length,1)
  const [o]=issued(b)
  assert.equal(o.family.bill,first)
  assert.equal(o.lines[0].qty,20)
  assert.equal(o.lines[0].uses.find(u=>u.name.includes('盒')).picks[0].qty,2)
  assert.equal(o.sharedUses[0].qty,1)
  collect(b,2)
  generatePeriods(b,shift(day,8))
  assert.equal(issued(b).length,2)
  assert.deepEqual(b.funds.events.map(e=>e.amount),[2800,2800])
  assert.equal(issued(restore(b)).length,2)
})
test('整期预收暂停、恢复和同价换期不重收，已出单不可跳过',()=>{
  const {b,id,p}=setup()
  const bill=collect(b)
  action(b,'pause',id)
  generatePeriods(b)
  assert.equal(prep(b).length,0)
  action(b,'resume',id,{p:{start:day}})
  generatePeriods(b)
  assert.throws(()=>action(b,'skip',id,{p:{no:1}}),/无法跳过/)
  action(b,'edit',id,{p:{...p,cycle:'month',start:shift(day,10)}})
  assert.equal(sub(b).slots[0].date,day)
  assert.equal(sub(b).slots[1].date,shift(day,10))
  assert.ok(sub(b).slots.every(x=>x.bill===bill))
  assert.equal(b.funds.events.length,1)
  assert.equal(prep(b,2).length,0)
  assert.equal(prep(b,1).some(r=>'items' in r||'needs' in r),false)
})
test('改价拆分原单待退款与新应收，分次退回，取消不会再退已出单款',()=>{
  const {b,id,p}=setup()
  const original=collect(b)
  generatePeriods(b)
  action(b,'edit',id,{p:{...p,plan:0,price:1680,start:shift(day,8)}})
  const revised=collect(b,2)
  assert.notEqual(original,revised)
  const due=()=>billDue(bills(b).find(x=>x.id===original))
  assert.equal(due(),2800)
  action(b,'repay',original,{amount:900})
  assert.equal(due(),1900)
  assert.throws(()=>action(b,'repay',original,{amount:1901}),/待退/)
  action(b,'repay',original,{amount:1900})
  action(b,'cancel',id)
  assert.equal(prep(b).length,1)
  assert.equal(billDue(bills(b)[0]),3360)
  action(b,'repay',revised,{amount:3360})
  assert.equal(b.funds.events.reduce((n,x)=>n+x.amount,0),1400)
  assert.equal(issued(restore(b)).length,1)
})
test('家庭套餐按分摊价入单，缺货采购分批到货，成本取实际批次并可配送',()=>{
  const {b}=setup({cycle:'month',items:combo,price:27001})
  collect(b)
  generatePeriods(b)
  const {group:id,needs}=prep(b)[0]
  assert.equal(total(issued(b)[0]).gross,27001)
  const lines=needs.filter(r=>r.need).map(x=>({kind:x.id,qty:x.need,supplier:6,cost:x.cost}))
  assert.deepEqual(lines.map(l=>l.qty),[2,1])
  change(b,{op:'campaign',action:'buy',id,eta:day,lines},true)
  assert.ok(prep(b)[0].needs.every(x=>!x.need))
  const po=b.campaigns[0].purchases[0]
  const receive=items=>change(b,{op:'purchase',action:'receive',id:po,date:day,items},true)
  receive([{kind:'chicken',qty:1,cost:8800,batch:'A'}])
  assert.equal(prep(b)[0].needs.find(r=>r.id==='chicken').filled,1)
  receive([{kind:'chicken',qty:1,cost:8900,batch:'B'},{kind:'duck',qty:1,cost:7200,batch:'C'}])
  assert.equal(total(issued(b)[0]).purchase,26050)
  assert.equal(total(issued(b)[0]).packaging,100)
  change(b,{op:'campaign',action:'delivery',id,store:1,amount:800,note:'演练'},true)
  assert.equal(issued(restore(b))[0].status,'packed')
})
test('已出单部分退货更新门店备货和原收款单，未来期数量不变',()=>{
  const {b}=setup({price:2800,copies:2})
  const bill=collect(b)
  generatePeriods(b)
  change(b,{op:'returnItems',id:issued(b)[0].id,items:[{index:0,qty:1,restock:true}],materials:[],amount:1400,note:'退一盒'},true)
  assert.deepEqual(prep(b).map(x=>x.items[0].count),[1,2,2])
  assert.match(prep(b,1)[0].goods,/1盒/)
  assert.equal(b.funds.events.at(-1).key,'refund:'+bill)
  assert.equal(total(issued(restore(b))[0]).net,1400)
})
test('耗材不足的期次独立回滚，补足后重试，错过提货日要求改期',()=>{
  const {b,id}=setup()
  collect(b)
  const moves=b.supplyMoves
  b.supplyMoves=[]
  const seq=b.seq
  generatePeriods(b)
  assert.ok(sub(b).slots[0].error)
  assert.equal(b.seq,seq)
  assert.equal(issued(b).length,0)
  assert.equal(nextDue(b),undefined)
  b.supplyMoves=moves
  action(b,'retry',id,{no:1})
  generatePeriods(b)
  assert.equal(issued(b).length,1)
  generatePeriods(b,shift(day,8))
  assert.match(sub(b).slots[1].error,/提货日/)
  assert.equal(issued(b).length,1)
})
test('停售不影响已签订期次，续订限定原顾客，拦截重叠的提货期',()=>{
  const {b,id,request,p}=setup()
  assert.equal(publicFamily(b,sub(b).owner).subs[0].renewal,shift(day,21))
  const renew=(n,token=request.token)=>portalAt(b,{...request,token,nonce:randomUUID(),p:{...p,parent:id,start:shift(day,n)}})
  assert.throws(()=>renew(8),/晚于/)
  assert.throws(()=>renew(21,randomUUID()),/续订/)
  renew(21)
  assert.equal(sub(b).parent,id)
  action(b,'toggle',p.plan,{active:false})
  assert.equal(publicFamily(b,sub(b).owner).plans.length,0)
  assert.throws(()=>renew(42),/暂停/)
  assert.equal(restore(b).family.subs.length,2)
})
test('恢复备份拒绝篡改期次、收款归属、销售金额或丢失订购关联',()=>{
  const {b}=setup()
  collect(b)
  generatePeriods(b)
  for(const mutate of [
    d=>{bills(d)[0].amount++},d=>{sub(d).slots[0].offer.price--},
    d=>{issued(d)[0].family.no++},d=>{delete d.family},d=>{sub(d).slots[0].offer.copies=-1},
    d=>{bills(d)[0].web.owner='0'.repeat(64)}
  ]){
    const d=structuredClone(b)
    mutate(d)
    assert.throws(()=>restore(d))
  }
})
