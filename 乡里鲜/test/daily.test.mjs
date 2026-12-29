import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {dateStr,shift,stats,change,demo,fresh} from '../src/public/domain.js'
import {lossExpenses} from '../src/public/stock.js'
import {analyze,forecast} from '../src/daily.mjs'
import {reports} from '../src/reports.mjs'
const day=dateStr(),next=shift(day,1),prev=shift(day,-1)
function fixture(){
  const b=fresh()
  const save=(k,p)=>change(b,{op:'save',k,p})
  save('suppliers',{name:'农场'})
  save('stores',{name:'门店',rate:100,piece:0})
  const stock=(qty,batch='A',expiry='')=>{
    change(b,{op:'receive',p:{kind:'egg',supplier:1,qty,cost:110,date:day,batch,expiry}})
    return b.lots[0].id
  }
  const order=(date,qty,{status='paid',phone='18000001111',lot=0}={})=>{
    const line=lot?{kind:'egg',lot,batch:b.lots.find(l=>l.id===lot).batch,cost:110,price:180}:{kind:'chicken',cost:9000,price:13000}
    save('orders',{customer:'匿名甲',phone,store:2,date,status,lines:[{...line,qty,supplier:1}]})
    return b.orders[0]
  }
  return {b,order,stock,save}
}
const find=(r,k)=>r.plan.find(p=>p.id===k)
test('当日净收款、耗材与门店费用、其他支出和报损与财务页一致',()=>{
  const b=demo(),before=structuredClone(b)
  for(let i=0;i<8;i++){
    const d=shift(day,-i),r=analyze(b,d)
    assert.deepEqual(r.sales,stats(b.orders.filter(o=>o.date===d),[...b.expenses,...lossExpenses(b)].filter(x=>x.date===d)))
    assert.equal(r.trend.at(-1).profit,r.sales.profit)
    assert.equal(r.sales.profit,r.sales.net-r.sales.cost-r.sales.fee-r.sales.extra)
  }
  assert.deepEqual(b,before)
})
test('按不同交付日判复购，同日拆单、待收款、未来订单和全退不增加复购买家',()=>{
  const {b,order}=fixture()
  order(prev,1);order(day,1);order(day,2)
  const p={phone:'18000002222'}
  order(day,1,p);order(day,1,p);order(next,1,p)
  order(day,2,{status:'unpaid',phone:'18000003333'})
  const refund=order(day,1,{phone:'18000004444'})
  change(b,{op:'refund',id:refund.id,amount:13000})
  b.customers[0].quiet=true;b.customers[0].next=day
  const r=analyze(b,day)
  assert.equal(r.sales.count,4)
  assert.equal(r.orders.refund,1)
  assert.equal(r.orders.unpaid,1)
  assert.deepEqual(r.clients,{buyers:2,newBuyers:1,repeat:1,due:0})
  assert.doesNotMatch(JSON.stringify(r),/1800000|匿名甲/)
})
test('按单采购只落实尚未分货的已付款，待收款另列，不重复采购已分货',()=>{
  const {b,order}=fixture()
  order(next,2);order(next,3,{status:'unpaid'})
  const packed=order(next,1)
  change(b,{op:'move',ids:[packed.id],to:'packed'})
  const r=analyze(b,day),p=find(r,'chicken')
  assert.deepEqual([p.sold,p.firm,p.covered,p.paid,p.unpaid,p.optional],[0,2,1,3,3,0])
  assert.equal(r.tomorrow.pending,39000)
  assert.equal(r.sales.net,0)
})
test('按枚计算明日可用量，排除过期和禁用供应商，付款扣库不重复计入缺口',()=>{
  const {b,order,stock}=fixture()
  const lot=stock(12,'A',next)
  stock(50,'B',day)
  order(next,10,{lot})
  const p=find(analyze(b,day),'egg')
  assert.deepEqual([p.available,p.expired,p.soon,p.paid,p.covered,p.firm],[2,50,2,10,10,0])
  b.suppliers[0].enabled=false
  assert.equal(find(analyze(b,day),'egg').available,0)
})
test('补发到期计入备货，已发出后解除，破损退款降低实收而非重复报损',()=>{
  const {b,order,stock}=fixture()
  const lot=stock(12)
  const o=order(day,10,{lot})
  change(b,{op:'service',id:o.id,kind:'damage',qty:2,index:0,amount:360,note:'破损'})
  change(b,{op:'service',id:o.id,kind:'resend',action:'register',qty:3,index:0,due:next,note:'补货'})
  const r=analyze(b,day),p=find(r,'egg')
  assert.deepEqual([p.sold,p.available,p.service,p.firm],[8,2,3,1])
  assert.deepEqual([r.sales.net,r.sales.extra,r.care.damage,r.care.due],[1440,0,1,1])
  const lot2=stock(20,'C')
  change(b,{op:'service',id:o.id,caseId:1,action:'send',ship:{lot:lot2}})
  const done=analyze(b,day)
  assert.equal(done.care.due,0)
  assert.equal(done.care.resend,1)
  assert.equal(find(done,'egg').service,0)
})
test('按北京时间截断申请事件，未决不能读取未来办结结果',()=>{
  const b=fresh()
  b.requests=['customer','store'].map(source=>({source,created:'2026-05-01T16:30:00.000Z',updated:'2026-05-02T16:30:00.000Z',state:'done',
    events:[{state:'open',created:'2026-05-01T16:30:00.000Z'},{state:'done',created:'2026-05-02T16:30:00.000Z'}]}))
  const a=analyze(b,'2026-05-02').care,z=analyze(b,'2026-05-03').care
  assert.deepEqual([a.customers,a.stores,a.waiting,a.held,a.resolved],[1,1,1,1,0])
  assert.deepEqual([z.waiting,z.held,z.resolved],[0,0,2])
})
test('无数据、样本稀少及近期停卖不编造销量；稳定销量预测和误差可复现',()=>{
  for(const values of [[],[100],Array(13).fill(2),[...Array(26).fill(6),...Array(7).fill(0)]]){
    assert.equal(forecast(values).value,null)
  }
  const est=forecast(Array(30).fill(10))
  assert.equal(est.value,10);assert.equal(est.error,0)
  for(const n of [3,5,7,9,13,17])assert.equal(forecast(Array(25).fill(n)).value,n)
  assert.equal(forecast(Array(20).fill(1.375),false).value,1.375)
  const r=analyze(fresh(),day)
  assert.ok(r.plan.every(p=>p.optional===0&&p.firm===0))
  assert.doesNotMatch(JSON.stringify(r),/NaN|Infinity/)
})
test('预测不使用当天未结束的销量，次日预订会抵扣预计增备',()=>{
  const {b,order}=fixture()
  for(let i=1;i<=20;i++)order(shift(day,-i),5)
  const before=find(analyze(b,day),'chicken')
  order(day,45);order(next,2)
  const after=find(analyze(b,day),'chicken')
  assert.deepEqual(after.estimate,before.estimate)
  assert.equal(after.firm,2);assert.equal(after.optional,3)
})
function harness(t){
  const sql=new DatabaseSync(':memory:')
  sql.exec("CREATE TABLE books(id TEXT PRIMARY KEY);INSERT INTO books VALUES('demo'),('live')")
  const accounts={demo:{rev:1,db:demo()},live:{rev:1,db:fresh()}}
  let clock=new Date(day+'T20:59:00+08:00')
  const create=()=>reports(sql,id=>accounts[id],()=>clock)
  t.after(()=>sql.close())
  return {sql,accounts,create,at:x=>{clock=new Date(x+'+08:00')}}
}
test('定时归档、到点重启补算、版本自动刷新、不重复归档、演示和正式隔离',t=>{
  const {create,at,accounts}=harness(t)
  const api=create()
  api.tick()
  assert.equal(api.get('demo').report.origin,'preview')
  assert.equal(api.get('live').report.body.sales.net,0)
  assert.equal(api.get('demo').history.length,8)
  at(day+'T21:00:00');api.tick()
  const archived=api.get('demo').report
  assert.equal(archived.origin,'scheduled')
  at(day+'T21:05:00');api.tick()
  assert.deepEqual(api.get('demo').report,archived)
  accounts.demo.rev++
  api.tick()
  assert.equal(api.get('demo').report.rev,2)
  const later=shift(day,4)
  at(later+'T08:00:00')
  const restart=create();restart.tick()
  assert.equal(restart.get('demo',next).report.origin,'catchup')
  assert.equal(restart.get('demo',day).report.rev,2)
  assert.equal(restart.get('demo').day,later)
})
test('连续停机后分批补算，跨午夜重启仍保留中间手工报告并补全历史',t=>{
  const {create,at}=harness(t)
  const api=create()
  api.tick()
  at(shift(day,17)+'T23:59:00')
  api.tick()
  const custom=shift(day,10)
  api.get('demo',custom,'rebuild')
  assert.equal(api.get('demo',shift(day,8)).report,null)
  at(shift(day,18)+'T00:01:00')
  const restart=create()
  restart.tick();restart.tick()
  for(let i=0;i<18;i++){
    const row=restart.get('demo',shift(day,i)).report
    assert.equal(row.origin,i===10?'manual':i===17?'scheduled':'catchup')
  }
})
test('最近有单定位最近的有效交付，不把待付款与未来预订算进去',()=>{
  const {b,order}=fixture()
  order(shift(day,-3),1);order(prev,1,{status:'unpaid'});order(next,4)
  assert.equal(analyze(b,day).lastSale,shift(day,-3))
  order(day,2)
  assert.equal(analyze(b,day).lastSale,null)
})
test('手动重算与归档时间按账本保存，无效日期、未来和错误时刻被拒绝',t=>{
  const {create,accounts,sql}=harness(t),api=create()
  api.tick()
  assert.equal(api.get('demo',day,'time','19:30').report.origin,'scheduled')
  assert.equal(create().get('demo').at,'19:30')
  assert.equal(api.get('live').at,'21:00')
  const prior=api.get('demo',prev).report
  accounts.demo.rev++
  assert.deepEqual(api.get('demo',prev).report,prior)
  assert.equal(api.get('demo',prev,'rebuild').report.origin,'manual')
  assert.throws(()=>api.get('demo',next));assert.throws(()=>api.get('live','2026-02-30'))
  assert.throws(()=>api.get('demo',day,'time','24:60'))
  assert.throws(()=>api.get('other'))
  sql.exec('BEGIN');api.reset('demo');sql.exec('ROLLBACK')
  assert.ok(api.get('demo',prev).report)
  api.reset('demo')
  assert.equal(api.get('demo',prev).report,null)
  assert.ok(api.get('live',prev).report)
})
