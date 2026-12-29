import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {change,demo,total,restoreBook,dateStr,shift} from '../src/public/domain.js'
import {stockValues} from '../src/public/stock.js'
import {supplyValues} from '../src/public/materials.js'
import {planReturn} from '../src/public/returns.js'
import {portal,previous,reconcile} from '../src/portal.mjs'

const date=dateStr(),spec=(kind,label,size,count,price)=>({kind,label,size,count,price})
const eggs=spec('egg','盒',10,2,1680),duckeggs=spec('duckegg','盒',10,1,2180),hen=spec('chicken','只',0,1,13800)
function fixture(){
  const db=demo(),token=randomUUID(),nonce=randomUUID()
  const call=(role,a,book='demo')=>portal(db,role,book,a,()=> 'test-visit-pass',5).data
  const user=(args={})=>call('customer',{op:'browse',date,token,...args})
  const order=(extra={})=>user({op:'submit',nonce,name:'李姐',phone:'18000001111',community:'江阳小区',store:1,
    sum:19340,items:[eggs,duckeggs,hen],...extra})
  const clerk=(op='list',args={},book)=>call('store',{store:1,op,rev:5,...args},book)
  const admin=a=>{const before=previous(db);change(db,a);reconcile(db,before)}
  const move=to=>admin({op:'move',ids:[db.orders[0].id],to})
  const ready=()=>{
    const {submitted:id}=order()
    move('paid');move('packed')
    clerk('arrive',{ids:[id]})
    const code=user().orders[0].code
    return {id,code}
  }
  return {db,user,order,clerk,admin,move,ready}
}
const amounts=db=>stockValues(db).filter(p=>p.tracked).map(x=>x.qty).concat(supplyValues(db).map(x=>x.qty))
const roundtrip=db=>assert.deepEqual(restoreBook(JSON.parse(JSON.stringify(db))),db)
test('用户端只提供售价，购物单不能指定成本、供应商或收款状态，重试不会再下单',()=>{
  const {db,user,order}=fixture()
  const before=amounts(db),buyers=db.customers.length
  const result=order({status:'done',items:[{...eggs,cost:1,supplier:299},duckeggs,hen]})
  assert.equal(order().submitted,result.submitted)
  assert.equal(db.customers.length,buyers+1)
  const o=db.orders[0]
  assert.equal(o.status,'unpaid')
  assert.equal(total(o).sum,19340)
  assert.deepEqual(amounts(db),before)
  assert.equal(o.lines[0].cost,115)
  assert.equal(user().orders[0].code,undefined)
  assert.doesNotMatch(JSON.stringify(user()),/"(?:web|owner|nonce|supplier|cost|batch|rate|fee|lot|phone|note|visits|recipe)"/)
  roundtrip(db)
})
test('更改计价、规格、过量拆单、跨日期、不可用门店、虚假手机号均不能下单',()=>{
  const {db,order}=fixture()
  const before=structuredClone(db)
  for(const args of [{sum:1},{items:[{...eggs,price:1}],sum:2},{items:[{...eggs,size:7}],sum:3360},
      {items:[{...hen,count:.5}],sum:6900},{items:[duckeggs,spec('duckegg','枚',0,9,230)],sum:4250},
      {date:shift(date,8)},{date:shift(date,-1)},{store:9000},{phone:'abc'}])
    assert.throws(()=>order(args))
  assert.deepEqual(db,before)
})
test('优先近效期，整包装自动分配多批次，交付日失效与停用供应商均排除',()=>{
  const {db,order,user}=fixture()
  const lots=db.lots.filter(l=>l.kind==='egg')
  const first=lots.find(l=>l.batch==='JD-02')
  first.expiry=date
  assert.equal(user({date:shift(date,1)}).products.find(p=>p.id==='egg').available,120)
  order({items:[{...eggs,count:9}],sum:15120})
  assert.deepEqual(db.orders[0].lines.map(l=>[l.batch,l.qty]),[['JD-02',60],['JD-01',30]])
  db.suppliers.find(s=>s.id===first.supplier).enabled=false
  assert.equal(user().products.find(p=>p.id==='egg').available,120)
})
test('其他浏览器不能查单或取消，未收款订单不展示给店员，取消不扣库存',()=>{
  const {db,user,order,clerk}=fixture()
  const before=amounts(db),{submitted:id}=order(),token=randomUUID()
  assert.deepEqual(user({token}).orders,[])
  assert.throws(()=>user({op:'cancel',id,token}))
  assert.equal(clerk().orders.some(o=>o.id===id),false)
  user({op:'cancel',id})
  assert.deepEqual(amounts(db),before)
  assert.equal(db.orders[0].status,'cancel')
  roundtrip(db)
})
test('后台确认后只扣一次，店员不能跨店看单、提前收货或改写收款',()=>{
  const {db,user,order,clerk,move}=fixture()
  const {submitted:id}=order()
  move('paid')
  const after=amounts(db)
  assert.deepEqual(after.slice(0,2),[160,8])
  assert.throws(()=>user({op:'cancel',id}))
  assert.throws(()=>clerk('arrive',{ids:[id]}))
  assert.throws(()=>clerk('move',{ids:[id],to:'done'}))
  move('packed')
  assert.equal(user().orders[0].code,undefined)
  assert.equal(clerk('list',{store:2}).orders.some(o=>o.id===id),false)
  assert.throws(()=>clerk('arrive',{ids:[id],store:2}))
  assert.throws(()=>clerk('arrive',{ids:[id],rev:1}),/刷新/)
  assert.throws(()=>clerk('arrive',{ids:[id,99999]}))
  assert.equal(db.orders[0].arrived,undefined)
  clerk('arrive',{ids:[id]})
  const code=user().orders[0].code
  assert.match(code,/^[1-9]\d{5}$/)
  assert.throws(()=>clerk('find',{code,store:2}))
  assert.doesNotMatch(JSON.stringify(clerk()),/"(?:code|phone|web|owner|nonce|supplier|cost|batch|lot|note)"/)
  assert.equal(clerk('find',{code}).match.id,id)
  assert.throws(()=>clerk('pickup',{id,code:'000000',confirm:true}))
  clerk('pickup',{code,id})
  assert.throws(()=>clerk('pickup',{code,id}))
  assert.equal(user().orders[0].code,undefined)
  assert.equal(db.orders[0].status,'done')
  assert.deepEqual(amounts(db),after)
  assert.equal(total(db.orders[0]).net,19340)
  roundtrip(db)
})
test('撤销提货后换码，撤销分货清空到货记录，重新到货前不发码',()=>{
  const {db,user,clerk,move,ready}=fixture()
  const {id,code}=ready()
  clerk('pickup',{id,code})
  move('packed')
  assert.notEqual(user().orders[0].code,code)
  assert.throws(()=>clerk('find',{code}))
  move('paid')
  move('packed')
  assert.equal(user().orders[0].code,undefined)
  assert.equal(db.orders[0].arrived,undefined)
  roundtrip(db)
})
test('退货后重新清点，顾客和门店收到变化，全退后不能核销',()=>{
  const {db,user,admin,clerk,ready}=fixture()
  const {id,code}=ready()
  const o=db.orders[0]
  const request={op:'returnItems',id,items:[{index:1,qty:1,restock:true}],materials:[]}
  admin({...request,amount:planReturn(o,request).event.amount})
  assert.equal(user().orders[0].paid,17160)
  assert.equal(user().orders[0].history.length,1)
  assert.equal(user().orders[0].status,'packed')
  assert.equal(clerk().orders.find(x=>x.id===id).lines.length,2)
  assert.throws(()=>clerk('find',{code}))
  admin({op:'refund',id,amount:17160,lost:false,materialsLost:false})
  assert.equal(user().orders[0].status,'refund')
  assert.equal(clerk().orders.some(x=>x.id===id),false)
  roundtrip(db)
})
test('正式门店需单独访问码，线下单必须勾选核对凭据再交付',()=>{
  const {db,clerk}=fixture()
  assert.throws(()=>clerk('list',{},'live'),/访问码/)
  const point=db.orders.find(o=>o.status==='packed')
  const auth={store:point.store,access:'test-visit-pass'}
  const go=(op,extra)=>clerk(op,{...auth,...extra},'live')
  const id=point.id
  assert.ok(go('list').orders.some(o=>o.id===id))
  go('arrive',{ids:[id]})
  assert.throws(()=>go('pickup',{id}))
  go('pickup',{id,confirm:true})
  assert.equal(point.status,'done')
  roundtrip(db)
})
