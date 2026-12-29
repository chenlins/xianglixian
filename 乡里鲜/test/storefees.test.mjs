import test from 'node:test'
import assert from 'node:assert/strict'
import {fresh,change,total,dateStr,stats,restoreBook,shift} from '../src/public/domain.js'
import {storeLedger,planStore,storeStatement} from '../src/public/storefees.js'
import {portal,reconcile,previous} from '../src/portal.mjs'
import {dueDate} from '../src/public/purchases.js'
const date=dateStr()
function setup(){
  const db=fresh()
  const write=a=>{const before=previous(db);change(db,a);reconcile(db,before)}
  write({op:'save',k:'suppliers',p:{name:'农场'}})
  for(const name of ['门店甲','门店乙'])write({op:'save',k:'stores',p:{name,rate:500,piece:100}})
  const move=(o,to)=>write({op:'move',ids:[o.id],to})
  function create(qty=1,store=2,done=true){
    write({op:'save',k:'orders',p:{date,store,status:'paid',customer:'保密客户',lines:[{kind:'chicken',qty,supplier:1,cost:5000,price:10000}]}})
    const o=db.orders[0]
    if(done){move(o,'packed');move(o,'done')}
    return o
  }
  const get=(id=2,day=date)=>storeLedger(db,total,id,day)[0]
  const draft=(amount,store=2)=>{
    const a=get(store),items=a.rows.filter(r=>r.remaining>0).map(r=>({id:r.id,limit:r.remaining}))
    const {cash,credit}=planStore(a,items,amount)
    return {op:'storePay',date,items,store,amount,cash,credit,method:'微信',ref:'凭证'+db.seq,note:'私密备注'}
  }
  const pay=(...args)=>write(draft(...args))
  const refund=(o,amount)=>write({op:'refund',id:o.id,amount,lost:false})
  const verify=()=>{
    assert.deepEqual(restoreBook(JSON.parse(JSON.stringify(db))),db)
    for(const a of storeLedger(db,total)){
      assert.equal(a.paid+a.due,a.commission+a.pickup+a.credit)
      assert.equal(a.paid,a.bills.reduce((n,b)=>n+b.lines.reduce((m,l)=>m+l.amount,0),0))
    }
  }
  return {db,write,move,create,get,pay,draft,refund,verify}
}
test('仅在核销后计应付，撤销未结算核销并重做不会重复计费，已结算不能撤销',()=>{
  const {db,create,move,get,pay,verify}=setup(),o=create(2,2,false)
  assert.deepEqual([get().estimate,get().due],[1200,0])
  move(o,'packed');assert.equal(get().rows.length,0)
  move(o,'done')
  assert.deepEqual([get().commission,get().pickup,get().now],[1000,200,1200])
  move(o,'packed');assert.equal(get().due,0)
  move(o,'done');pay(400)
  const before=structuredClone(db)
  assert.throws(()=>move(o,'packed'),/已有门店结算/)
  assert.deepEqual(db,before);verify()
})
test('已结算后部分退货，佣金与提货费均冲回，续单部分及批量结算自动扣回并保持利润',()=>{
  const {db,create,get,pay,verify,write}=setup()
  const o=create(3)
  pay(1800)
  write({op:'returnItems',id:o.id,items:[{index:0,qty:1,restock:true}],amount:10000,materials:[],note:'退一只'})
  assert.deepEqual([get().credit,get().due,total(o).fee],[600,0,1200])
  const a=create(),b=create()
  const before=stats(db.orders)
  pay(800)
  assert.deepEqual(db.storeBills[0].lines.map(l=>[l.id,l.amount]),[[o.id,-600],[a.id,600],[b.id,200]])
  assert.deepEqual([get().credit,get().due,db.storeBills[0].cash],[0,400,200])
  pay(400)
  assert.deepEqual(stats(db.orders),before)
  assert.equal(get().paid,2400);verify()
})
test('只退差价不退件，部分结算先冲应付，超付部分可跨多次扣至零',()=>{
  const {db,create,get,pay,refund,verify}=setup()
  const o=create(3);pay(1350);refund(o,6000)
  assert.deepEqual([get().due,get().pickup,get().commission],[150,300,1200])
  refund(o,24000)
  assert.equal(get().credit,1350)
  create();pay(600)
  assert.deepEqual([get().credit,db.storeBills[0].cash],[750,0])
  create(2);pay(1200)
  assert.equal(db.storeBills[0].cash,450)
  assert.equal(get().credit,0);verify()
})
test('未核销退款不计门店费用，待扣款不跨门店',()=>{
  const {create,pay,refund,get,verify}=setup()
  const a=create(1,2,false);refund(a,10000)
  assert.equal(get().rows.length,0)
  const b=create();pay(600);refund(b,10000)
  create(1,3);pay(600,3)
  assert.deepEqual([get().credit,get(3).credit,get(3).paid],[600,0,600]);verify()
})
test('费率和账期锁定到下单，周结及次月到期按核销日期提醒，结清移除',()=>{
  const {create,move,pay,write,get,verify}=setup()
  const set=(cycle,day,rate)=>write({op:'save',k:'stores',id:2,p:{name:'门店甲',rate,piece:100,term:{cycle,day}}})
  set('week',5,500)
  const a=create(1,2,false)
  set('next',15,700)
  move(a,'packed');move(a,'done')
  create()
  const due=dueDate(date,{cycle:'week',day:5})
  assert.equal(get().rows[0].rate,500)
  assert.equal(get(2,shift(due,-3)).soon,600)
  assert.equal(get(2,due).now,600)
  assert.equal(get(2,shift(due,1)).late,600)
  pay(600);assert.equal(get().due,800);verify()
})
test('拒绝跨店、未核销、重复订单、超额、跨日、伪造扣回与重复凭证，失败无写入',()=>{
  const {create,db,draft,write,verify}=setup()
  const a=create(),b=create(1,3),c=create(1,2,false)
  const p=draft(200)
  for(const patch of [{store:3},{cash:199},{credit:1},{amount:601},{date:shift(date,-1)},{items:[]},
    ...[a,b,c].map(o=>({items:p.items.concat({id:o.id,limit:1})}))]){
    const prev=structuredClone(db)
    assert.throws(()=>write({...p,...patch}))
    assert.deepEqual(db,prev)
  }
  write(p)
  assert.throws(()=>write({...draft(300),ref:p.ref}),/凭证/)
  verify()
})
test('旧核销单可结算，全退后保留原结算，损坏的账本拒绝导入',()=>{
  const {db,create,pay,refund,get,verify}=setup()
  const a=create()
  delete a.earning;delete a.storeTerm
  assert.equal(get().rows[0].legacy,true)
  pay(600);assert.equal(a.earning[0].legacy,true);verify()
  refund(a,10000);create();pay(600);verify()
  for(const edit of [b=>b.storeBills[0].cash++,b=>b.storeBills[0].lines[0].rev=1,b=>b.storeBills[0].store=3,b=>b.storeBills[1].lines[0].amount++,b=>b.orders[1].earning[0].commission++,b=>b.orders[1].earning.pop()]){
    const copy=structuredClone(db);edit(copy)
    assert.throws(()=>restoreBook(copy))
  }
})
test('门店对账权限、隐私与小程序核销，顾客和其他门店不可读取或付款',()=>{
  const {db,create,move,pay,refund,verify}=setup()
  const a=create(1,2,false);move(a,'packed')
  const call=(op,extra={},role='store')=>portal(db,role,'live',{store:2,access:'k2',rev:0,op,...extra},id=>'k'+id,0,true).data
  call('arrive',{ids:[a.id]});call('pickup',{id:a.id,confirm:true})
  pay(600);refund(a,10000)
  const s=call('earnings').statement
  assert.deepEqual(s,storeStatement(db,total,2))
  assert.equal(s.credit,600)
  assert.equal(s.rows[0].history.length,2)
  assert.doesNotMatch(JSON.stringify(s),/凭证|私密备注|保密客户|门店乙|supplier|cost|phone/)
  assert.throws(()=>call('earnings',{store:3}))
  assert.throws(()=>call('storePay'))
  assert.throws(()=>call('earnings',{},'customer'))
  assert.equal(call('earnings',{store:3,access:'k3'}).statement.bills.length,0)
  verify()
})

