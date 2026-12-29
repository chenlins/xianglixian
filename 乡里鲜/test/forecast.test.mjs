import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {dateStr,shift,change,fresh} from '../src/public/domain.js'
import {calendar,indexSales,learn,score,fit,project,historical,stockPlan} from '../src/forecast.mjs'
import {forecasts} from '../src/forecast-store.mjs'
const day=dateStr(),next=shift(day,1),cal=calendar()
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
  return {b,order,stock}
}
const item=(r,k='chicken')=>r.items.find(p=>p.id===k)
const result=b=>project(b,day,cal,indexSales(b,day))
function series(n=56){
  const s={events:[],byDay:new Map(),orders:new Map(),service:new Map(),unscheduled:0}
  for(let i=1;i<=n;i++){
    const date=shift(day,-i),qty=cal(date).type==='work'?2:9
    s.events.push({day:date,qty,customer:i%7,area:'A'+i%3,store:i%2})
    s.byDay.set(date,qty)
  }
  return s
}
test('年度日历含调休，覆盖跨年、闰日、自定义与恢复',()=>{
  assert.equal(cal('2026-02-22').type,'holiday')
  assert.equal(cal('2026-02-28').type,'work')
  assert.equal(cal('2027-01-02').name,'元旦')
  assert.equal(cal('2027-01-31').type,'work')
  assert.equal(cal('2027-02-13').name,'春节')
  assert.equal(cal('2027-02-14').name,'调休上班')
  assert.equal(cal('2028-02-29').known,false)
  const manual=calendar([{day:'2027-01-31',type:'holiday',name:'集市'}])
  assert.equal(manual('2027-01-31').name,'集市')
  assert.equal(cal('2027-01-31').type,'work')
})
test('按单采购扣除已分货，排除取消、全退和待付款，样本不足仍保障预订',()=>{
  const {b,order}=fixture()
  order(next,2);order(next,3,{status:'unpaid'})
  const packed=order(next,1)
  change(b,{op:'move',ids:[packed.id],to:'packed'})
  const returned=order(shift(day,-1),1)
  change(b,{op:'refund',id:returned.id,amount:13000})
  b.orders.push({...b.orders[0],date:next,status:'cancel'})
  const p=item(result(b)),d=p.days[0]
  assert.equal(p.stats.ready,false)
  assert.equal(p.stats.salesDays,0)
  assert.deepEqual([d.predicted,d.paid,d.covered,d.unpaid,d.firm,d.optional],[3,3,1,3,2,0])
  assert.equal(p.stores[0].days[0].qty,3)
})
test('按枚扣库只扣一次，排除过期与停用供应商批次',()=>{
  const {b,order,stock}=fixture()
  const lot=stock(12,'A',next)
  stock(50,'B',day)
  order(next,10,{lot})
  const egg=item(result(b),'egg'),d=egg.days[0]
  assert.deepEqual([egg.available,egg.excluded,d.covered,d.firm,d.free,egg.days[1].expired],[2,50,10,0,2,2])
  b.suppliers[0].enabled=false
  assert.equal(item(result(b),'egg').available,0)
})
test('售后破损退款冲销销量，补发预留库存，完成后不重复备货',()=>{
  const {b,order,stock}=fixture()
  const o=order(day,10,{lot:stock(12)})
  change(b,{op:'service',id:o.id,kind:'damage',qty:2,index:0,amount:360,note:'破损'})
  change(b,{op:'service',id:o.id,kind:'resend',action:'register',qty:3,index:0,due:next,note:'补货'})
  assert.equal(indexSales(b,day).get('egg').byDay.get(day),8)
  const d=item(result(b),'egg').days[0]
  assert.deepEqual([d.service,d.firm,d.predicted],[3,1,0])
  change(b,{op:'service',id:o.id,caseId:1,action:'send',ship:{lot:stock(20,'B')}})
  assert.equal(item(result(b),'egg').days[0].service,0)
})
test('优先预留远期已经确认的订单与售后，按到期日先后抵扣并保留三位小数',()=>{
  const days=[{day,paid:0,covered:0,service:0,extra:3.5},{day:next,paid:7,covered:2,service:1.2,extra:.501}]
  const lots=[{qty:7,expiry:next},{qty:1.2,expiry:day}]
  stockPlan(days,lots)
  assert.deepEqual(days.map(d=>[d.firm,d.optional,d.free]),[[0,1.5,0],[0,.501,0]])
  assert.equal(lots[0].qty,7)
})
test('复购节奏、周末和节日进入预测，今天、将来销量不能影响模型',()=>{
  const s=series(),m=learn(s,day,cal)
  assert.equal(m.stats.repeat,7)
  assert.ok(m.run(next).pulse>0)
  const date=shift(next,(6-new Date(next).getUTCDay()+7)%7)
  const runs=['work','weekend','holiday'].map(type=>learn(s,day,calendar([{day:date,type,name:'测试'}])).run(date))
  assert.ok(runs[0].models[1]<runs[1].models[1])
  assert.ok(runs[0].models[1]<runs[2].models[1])
  for(const d of [day,next]){
    s.events.push({...s.events[0],day:d,qty:9000})
    s.byDay.set(d,9000)
  }
  assert.deepEqual(learn(s,day,cal).run(next),m.run(next))
  assert.equal(learn(s,day,cal,false).run(next),null)
  assert.equal(learn(series(13),day,cal).run(next),null)
  assert.ok(learn(series(14),day,cal).run(next))
  assert.equal(learn(s,shift(day,18),cal).run(shift(day,19)),null)
})
test('7 天是 30 天的前段，门店和小区逐日加总各自等于商品总数，预订只做下限',()=>{
  const {b,order}=fixture()
  order(next,30);order(next,7,{status:'unpaid'})
  const before=structuredClone(b),index=indexSales(b,day),s=series()
  s.orders=index.get('chicken').orders
  index.set('chicken',s)
  const plan=project(b,day,cal,index),p=item(plan)
  assert.deepEqual(b,before)
  assert.equal(p.days.length,30)
  assert.equal(p.days[0].day,next)
  assert.equal(p.days[6].day,shift(day,7))
  assert.equal(p.days[29].day,shift(day,30))
  assert.equal(p.days[0].predicted,30)
  for(const d of p.days){
    assert.ok(Number.isInteger(d.predicted)&&d.predicted>=d.paid)
    for(const groups of [p.stores,p.areas]){
      const rows=groups.flatMap(g=>g.days.filter(x=>x.day===d.day))
      for(const key of ['paid','unpaid','qty'])assert.equal(rows.reduce((n,r)=>n+r[key],0),key==='qty'?d.predicted:d[key])
    }
  }
  assert.doesNotMatch(JSON.stringify(plan),/18000001111|匿名甲/)
})
test('滚动回测本次预测不会使用目标日或未来销量',()=>{
  const s=series(),rows=historical(s,day,cal,true)
  assert.equal(rows.length,30)
  const d=rows.at(-1).day
  s.byDay.set(d,5000)
  s.events[0].qty=5000
  const nextRows=historical(s,day,cal,true)
  assert.deepEqual(nextRows.map(x=>x.predicted),rows.map(x=>x.predicted))
  assert.equal(nextRows.at(-1).actual,5000)
})
test('未结算、无预测和无实际销量分别处理，误差方向正确',()=>{
  assert.deepEqual(score([{actual:2,predicted:5},{actual:0,predicted:1},{actual:null,predicted:1},{actual:7,predicted:null}]),
    {n:2,actual:2,predicted:6,mae:2,bias:4,wape:200})
  assert.equal(score([{predicted:1,actual:0}]).wape,null)
  assert.equal(score([]).mae,null)
})
test('同一天多份预测不重复放大，实测达标后按误差调整并分别训练短期与远期',()=>{
  const hist=Array.from({length:12},(_,i)=>({actual:10,models:[10,40,20],day:shift(day,-i-1),lead:1}))
  assert.equal(fit(Array(6).fill(hist[0]),[]).source,'初始')
  const back=fit([],hist),real=fit(hist,[])
  assert.equal(back.source,'回测')
  assert.equal(real.source,'实测')
  assert.ok(real.weights[0]>.5)
  const db=fresh(),idx=indexSales(db,day)
  idx.set('chicken',series())
  const feedback=new Map([['chicken',hist.concat(hist.map(r=>({...r,lead:10,models:[40,10,20]})))]])
  const p=item(project(db,day,cal,idx,feedback))
  assert.ok(p.short.weights[0]>.5&&p.long.weights[1]>.5)
})
test('跨日实销、迟到退款、重启、断档和账本重置均保留正确的实测边界',()=>{
  const {b,order}=fixture()
  for(let i=1;i<=24;i++)order(shift(day,-i),2)
  const sql=new DatabaseSync(':memory:')
  sql.exec("CREATE TABLE books(id TEXT PRIMARY KEY);INSERT INTO books VALUES('demo'),('live')")
  let rev=1,today=day
  const create=()=>forecasts(sql,key=>({db:key==='demo'?b:fresh(),rev}),()=>new Date(today+'T08:00:00Z'))
  const a=create()
  a.tick()
  const issued=a.get('demo').review
  const o=order(next,15)
  rev++
  assert.equal(item(a.get('demo')).days[0].predicted,15)
  assert.deepEqual(a.get('demo').review,issued)
  const second=create()
  assert.deepEqual(second.get('demo').review,issued)
  today=next
  const inspect=()=>second.get('demo',day).review.rows.find(p=>p.id==='chicken').days[0]
  assert.equal(inspect().actual,null)
  today=shift(day,2)
  assert.equal(inspect().actual,15)
  change(b,{op:'refund',id:o.id,amount:15*13000})
  rev++
  assert.equal(inspect().actual,0)
  assert.equal(inspect().predicted,issued.rows.find(p=>p.id==='chicken').days[0].predicted)
  today=shift(day,5)
  const measured=item(second.get('demo'))
  assert.equal(measured.short.source,'实测')
  assert.equal(measured.long.source,'初始')
  assert.deepEqual(measured.measured.map(r=>r.n),[3,0,0])
  today=shift(day,31)
  assert.deepEqual(item(second.get('demo')).measured.map(r=>r.n),[4,4,1])
  today=shift(day,5)
  assert.throws(()=>second.get('demo',shift(day,4)),/没有留存/)
  second.reset('demo')
  assert.deepEqual(second.get('demo').origins,[today])
  assert.ok(second.get('live').origins.includes(day))
  sql.close()
})
