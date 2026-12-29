import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {change,dateStr,shift,restoreBook,demo,total} from '../src/public/domain.js'
import {ticketInfo,savings,ongoing,emptyDeals,dealLabel} from '../src/public/deals.js'
import {portal} from '../src/portal.mjs'
import {grossValue,goodsValue} from '../src/public/weight.js'
import {summarize,buildLedger} from '../src/public/profit.js'
import {returnOptions} from '../src/public/returns.js'
import {restrict} from '../src/work.mjs'
const day=dateStr()
const chicken={kind:'chicken',price:13800,label:'只',size:0,count:1}
const duck={kind:'duck',price:10800,label:'只',size:0,count:1}
function setup(){
  const b=demo(),phone='18000009919',token=randomUUID()
  function act(a){return change(b,a,true)}
  function plan(p={}){
    act({op:'deal',p:{kind:'cut',min:5000,off:1099,claims:1,uses:1,stock:10,name:'尝鲜',active:true,start:day,end:day,...p}})
    return b.deals.plans[0]
  }
  const guest=(op,args={})=>portal(b,'customer','demo',{op,token,phone,...args},null,0).data
  const claim=(p,extras={})=>guest('claimTicket',{id:p.id,nonce:randomUUID(),...extras}).benefits.tickets[0]
  const send=(p={})=>guest('submit',{name:'甲',community:'演示',date:day,store:1,items:[chicken],sum:chicken.price,nonce:randomUUID(),...p}).submitted
  const order=id=>b.orders.find(o=>o.id===id)
  const move=(id,...states)=>states.forEach(to=>act({op:'move',ids:[id],to}))
  return {b,guest,act,plan,claim,send,order,move,phone,token}
}
test('券模板类型和启用日期、上下限、暂停、折扣封顶及精确到分',()=>{
  const {act,plan,claim,send,b}=setup()
  for(const invalid of [{kind:'bad'},{kind:'rate',rate:100,cap:0},{uses:-1},{claims:0},{kind:'new',claims:2},{end:shift(day,-1)},{min:-1},{kind:'bundle',items:[chicken,chicken],price:123,limit:2}])assert.throws(()=>plan(invalid))
  const t=plan({kind:'rate',rate:85,cap:200})
  assert.equal(ongoing(t,shift(day,1)),false)
  assert.equal(ongoing(t,day),true)
  assert.equal(savings(t,4999),0)
  assert.equal(savings(t,10000),200)
  assert.equal(savings({...t,cap:0},10001),1500)
  const ticket=claim(t)
  assert.equal(ticketInfo(b,b.deals.tickets[0],shift(day,1)).state,'已过期')
  act({op:'deal',id:t.id,active:false})
  assert.throws(()=>send({ticketId:ticket.id,payable:13600}))
  assert.throws(()=>claim(t))
  assert.throws(()=>restrict({rights:{orders:'rcu'}},b,{op:'deal',p:t}))
})
test('双维度限领、次数锁定、取消释放、普通券全退恢复、单据不可改价',()=>{
  const {act,b,claim,send,plan,move,order,guest}=setup()
  const p=plan({uses:2}),t=claim(p)
  assert.throws(()=>claim(p,{token:randomUUID()}))
  assert.throws(()=>claim(p,{phone:'18000009920'}))
  const next=()=>send({ticketId:t.id,payable:12701})
  const id=next(),id2=next()
  assert.throws(next)
  assert.throws(()=>act({op:'delete',k:'orders',id}))
  assert.throws(()=>act({op:'save',k:'orders',id,p:{}}))
  guest('cancel',{id:id2})
  move(id,'paid')
  const third=next()
  assert.equal(total(order(third)).sum,12701)
  act({op:'refund',id,amount:1})
  assert.throws(next)
  act({op:'refund',id,amount:12700})
  next()
  assert.throws(next)
  restoreBook(b)
})
test('新人券领取后改用其他方式首购，不能再次使用新人资格',()=>{
  const {plan,claim,send,move,guest}=setup()
  const t=claim(plan({kind:'new'}))
  const id=send()
  move(id,'paid')
  assert.equal(guest('browse').benefits.tickets[0].state,'已非新客')
  assert.throws(()=>send({ticketId:t.id,payable:12701}))
})
test('组合规格必须完全匹配，限购按份计，部分退货按实付分摊且不重复扣成本',()=>{
  const {plan,b,send,act,order,move}=setup()
  const p=plan({kind:'bundle',price:21001,limit:2,items:[chicken,duck]})
  const args={bundleId:p.id,items:[chicken,duck],units:1,sum:24600,payable:21001}
  assert.throws(()=>send({...args,items:[chicken],sum:13800}))
  assert.throws(()=>send({...args,payable:21000}))
  const id=send(args)
  send(args);assert.throws(()=>send(args))
  move(id,'paid','packed','done')
  const o=order(id)
  assert.equal(o.lines.reduce((s,l)=>s+l.cut,0),3599)
  assert.equal(total(o).net,21001)
  const items=[{index:0,qty:1,restock:true}]
  const amount=returnOptions(o,items).amount
  assert.equal(amount,goodsValue(o,o.lines[0]))
  act({op:'returnItems',id,amount,items})
  const after=order(id)
  assert.equal(total(after).net,21001-amount)
  assert.equal(total(after).purchase,after.lines[1].cost)
  assert.equal(total(after).fee,Math.round(total(after).net*o.rate/10000)+o.piece)
  const summary=summarize(buildLedger(b).filter(x=>x.order?.id===id))
  assert.equal(summary.net,total(after).net)
  assert.equal(summary.profit+summary.shared,total(after).profit)
  restoreBook(b)
})
test('称重按优惠后比例结算，原路差额与退货基数一致',()=>{
  const {b,plan,claim,send,order,act,move}=setup()
  const p=b.products.find(p=>p.id==='chicken')
  act({op:'product',id:p.id,p:{...p,scale:{unit:'斤',each:5}}})
  const t=claim(plan({off:1800}))
  const id=send({ticketId:t.id,payable:12000})
  move(id,'paid')
  act({op:'weigh',id,items:[{index:0,actual:4.8}],delta:-480})
  act({op:'settleWeight',id,delta:-480,at:order(id).weigh.at})
  const o=order(id)
  assert.equal(total(o).net,11520)
  assert.equal(grossValue(o,o.lines[0]),12000)
  assert.equal(goodsValue(o,o.lines[0]),11520)
  assert.equal(returnOptions(o,[{index:0,qty:1,restock:true}]).amount,11520)
  restoreBook(b)
})
test('备份拒绝错误分摊、优惠金额与凭据，未启用营销的旧账本可正常恢复',()=>{
  const {plan,b,claim,send}=setup()
  restoreBook(b)
  assert.deepEqual(restoreBook({...b,deals:emptyDeals()}).deals,emptyDeals())
  const t=claim(plan())
  send({ticketId:t.id,payable:12701})
  const bad=fn=>{const copy=structuredClone(b);fn(copy);assert.throws(()=>restoreBook(copy))}
  bad(db=>db.orders[0].lines[0].cut++)
  bad(db=>db.orders[0].deal.couponCut--)
  bad(db=>db.deals.tickets[0].owner='a'.repeat(64))
  bad(db=>db.deals.tickets.push(db.deals.tickets[0]))
  bad(db=>delete db.deals)
  assert.match(dealLabel(b,b.orders[0]),/尝鲜/)
})
