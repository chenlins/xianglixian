import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {dateStr,shift,fresh,change,restoreBook} from '../src/public/domain.js'
import {analyzeCare,carePlans} from '../src/care.mjs'
const day=dateStr(),ago=n=>shift(day,-n)
function fixture(){
  const db=fresh()
  const save=(k,p)=>change(db,{op:'save',k,p})
  save('suppliers',{name:'农户'})
  save('stores',{name:'自提点',rate:100,piece:0})
  function order(days,qty=1,{num=1,kind='chicken',status='done'}={}){
    const line={kind,supplier:1,cost:6000,price:10000,qty}
    save('orders',{customer:'模拟客户'+num,phone:String(18000000000+num),store:2,date:ago(days),lines:[line],status:status==='unpaid'?'unpaid':'paid'})
    const o=db.orders[0]
    if(status==='done')for(const to of ['packed','done'])change(db,{op:'move',ids:[o.id],to})
    return o
  }
  const info=(d=day,id=db.customers[0].id)=>analyzeCare(db,d).find(r=>r.id===id)
  return {db,order,info}
}
test('按客户和购买日汇总，排除未收、全退及取消，不改变账本或暴露电话备注',()=>{
  const {db,order,info}=fixture()
  order(20);order(10,2);order(10,3);order(4,1,{kind:'duck'})
  order(3,2,{status:'unpaid'})
  const o=order(16)
  change(db,{op:'refund',id:o.id,amount:10000})
  db.customers[0].note='私有档案备注'
  const before=structuredClone(db),r=info()
  assert.deepEqual([r.days,r.count,r.net,r.cycle,r.gap],[3,4,70000,8,4])
  assert.equal(r.preferences[0].name,'土鸡')
  assert.equal(r.preferences[0].days,2)
  assert.equal(r.preferences[0].qty,6)
  assert.deepEqual(db,before)
  assert.doesNotMatch(JSON.stringify(r),/私有档案备注|18000000001|模拟客户/)
})
test('个人周期以最近六段中位数为准，同日多单不缩短周期',()=>{
  const {order,info}=fixture()
  for(const d of [190,100,53,46,39,32,25,18,18])order(d)
  const r=info()
  assert.equal(r.cycle,7);assert.match(r.basis,/6 次/)
  assert.equal(r.type,'repeat');assert.match(r.draft,/土鸡/)
})
test('相似客户按同品和购物篮选邻居，跨商品不混用，少量样本不猜周期',()=>{
  const {order,info}=fixture()
  const id=order(3).customerId
  for(let i=2;i<=6;i++){
    const data={num:i,kind:i>3?'duck':'chicken'}
    order(11,1,data);order(4,1,data)
  }
  assert.equal(info(day,id).cycle,null)
  order(17,1,{num:7});order(2,1,{num:7})
  const r=info(day,id)
  assert.equal(r.cycle,7);assert.match(r.basis,/3 位/)
  assert.equal(r.type,'first')
})
test('两倍周期且至少 21 天才提醒，单次购买至少 30 天，预订和待提货抑制营销',()=>{
  const {info,order}=fixture()
  order(30);order(23);order(16)
  assert.equal(info().risk,false)
  assert.equal(info(shift(day,5)).type,'risk')
  assert.equal(info(shift(day,5)).threshold,21)
  order(-6,1,{status:'paid'})
  assert.equal(info(shift(day,5)).type,'booked')
  assert.equal(info(shift(day,5)).risk,false)
  assert.equal(info(shift(day,7)).draft,'')
  order(29,1,{num:2})
  assert.equal(info().risk,false)
  assert.equal(info(shift(day,1)).type,'risk')
  order(55,1,{num:3});order(0,1,{num:3,status:'unpaid'})
  assert.equal(info().type,'booked')
})
test('明日约定不抢先，当天优先回访，停用商品不引导下单',()=>{
  const {db,order,info}=fixture()
  order(28);order(20);order(12)
  db.products.find(p=>p.id==='chicken').enabled=false
  assert.equal(info().preferences[0].off,true)
  assert.doesNotMatch(info().draft,/补一点|再订/)
  db.customers[0].next=shift(day,1)
  assert.equal(info().draft,'')
  assert.equal(info(shift(day,1)).type,'appointment')
  db.customers[0].quiet=true
  assert.equal(info(shift(day,1)).task,false)
  assert.equal(info(shift(day,1)).draft,'')
})
test('未结顾客申请和门店异常覆盖营销，核实原单后优先问体验',()=>{
  const {db,order,info}=fixture()
  const o=order(45)
  const time=ago(2)+'T10:00:00Z'
  const request={orderId:o.id,source:'customer',state:'open',created:time,updated:time}
  db.requests=[request,{...request,source:'store',state:'working'}]
  assert.equal(info().type,'service');assert.equal(info().support.open,2)
  assert.equal(info().support.order,o.id)
  assert.equal(info().risk,false)
  assert.doesNotMatch(info().draft,/再订|补一点/)
  db.requests=[{...request,state:'done'}]
  assert.match(info().draft,/解决/)
  db.customers[0].visits.push({date:ago(1),text:'已经回访'})
  assert.equal(info().task,false)
})
test('实际待补发优先，关怀不会自动办结售后',()=>{
  const {order,info,db}=fixture()
  const o=order(5,2)
  change(db,{op:'service',id:o.id,kind:'resend',action:'register',qty:1,index:0,due:shift(day,1),note:'补发'})
  assert.equal(info().support.pending,1);assert.match(info().advice,/补发/)
  change(db,{op:'visit',id:o.customerId,p:{date:day,outcome:'support',text:'待核对'}})
  assert.equal(info().done,true)
  assert.equal(info(shift(day,1)).task,false)
  assert.equal(info(shift(day,2)).type,'service')
  assert.equal(db.orders[0].services[0].state,'pending')
})
test('跟进结果与下次约定通过备份往返，拒绝非法状态、跨日和重复提交',()=>{
  const {order,info,db}=fixture()
  const id=order(12).customerId
  const log=p=>change(db,{op:'visit',id,p:{date:day,outcome:'interest',text:'下周联系',...p}})
  for(const p of [{outcome:'constructor'},{outcome:'invalid'},{date:ago(1)},{next:day},{outcome:'quiet',next:shift(day,2)}])assert.throws(()=>log(p))
  log({next:shift(day,3)})
  assert.throws(()=>log({}))
  assert.equal(info().done,true)
  assert.equal(info().draft,'')
  assert.equal(info(shift(day,1)).type,'later')
  assert.match(info(shift(day,3)).draft,/再订/)
  assert.deepEqual(restoreBook(structuredClone(db)).customers,db.customers)
})
test('未回复、暂时不需要、已联系按不同时间暂停，指定日期优先',()=>{
  for(const [outcome,n] of [['silent',14],['later',30],['replied',7]]){
    const {db,info,order}=fixture()
    const id=order(50).customerId
    change(db,{op:'visit',id,p:{date:day,outcome,text:'沟通结果'}})
    assert.equal(info(shift(day,n-1)).task,false)
    assert.equal(info(shift(day,n)).task,true)
    db.customers[0].next=shift(day,1)
    assert.equal(info(shift(day,1)).type,'appointment')
  }
})
test('不再联系原子写入和清除回访，后续风险与话术关闭，旧访谈完整保留',()=>{
  const {db,info,order}=fixture()
  const id=order(42).customerId
  change(db,{op:'visit',id,p:{date:ago(2),text:'旧回访',next:day}})
  change(db,{op:'visit',id,p:{date:day,outcome:'quiet',text:'不再联系'}})
  assert.equal(db.customers[0].next,'')
  assert.equal(db.customers[0].quiet,true)
  assert.equal(info().done,true)
  const later=info(shift(day,40))
  assert.equal(later.type,'quiet');assert.equal(later.draft,'');assert.equal(later.risk,false)
  assert.deepEqual(restoreBook(structuredClone(db)).customers,db.customers)
})
test('按北京时间跨日自动生成，版本未变不重复，重启、重置和账本隔离',t=>{
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  sql.exec("CREATE TABLE books(id TEXT PRIMARY KEY);INSERT INTO books VALUES('demo'),('live')")
  let dt=new Date(day+'T15:59:59Z')
  const {db,order}=fixture();order(29)
  const states={demo:{rev:1,db},live:{rev:1,db:fresh()}}
  const start=()=>carePlans(sql,b=>states[b],()=>dt)
  const api=start();api.tick()
  assert.equal(api.get('demo').rows[0].risk,false)
  assert.deepEqual(api.get('live').rows,[])
  const before=api.get('demo')
  dt=new Date(+dt+500)
  assert.deepEqual(start().get('demo'),before)
  dt=new Date(+dt+500);api.tick()
  assert.equal(start().get('demo').rows[0].type,'risk')
  db.customers[0].quiet=true;states.demo.rev++
  assert.equal(api.get('demo').rows[0].type,'quiet')
  api.reset('demo')
  assert.equal(sql.prepare('SELECT book FROM care_plans').get().book,'live')
  assert.throws(()=>api.get('wrong'))
})
