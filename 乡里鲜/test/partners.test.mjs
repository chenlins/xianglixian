import test from 'node:test'
import assert from 'node:assert/strict'
import {change,fresh,restoreBook,total,demo,dateStr,shift} from '../src/public/domain.js'
import {buildLedger,summarize} from '../src/public/profit.js'
import {policy,standard,contractState} from '../src/public/partnership.js'
import {storeReport,performance,assess} from '../src/public/storestats.js'
import {storeLedger} from '../src/public/storefees.js'
import {partnerAlerts} from '../src/public/partnerdesk.js'
import {portal} from '../src/portal.mjs'
import {restrict,staffView} from '../src/work.mjs'
const day=dateStr(),prior=shift(day,-1)
const terms={ref:'A-01',start:day,end:shift(day,10),rate:700,piece:45,term:{cycle:'week',day:5},targets:standard,terms:'到店清点',note:'内部地址'}
function setup(){
  const b=fresh(),save=(k,p)=>change(b,{op:'save',k,p})
  save('suppliers',{name:'供应商'})
  for(const name of ['一号店','二号店'])save('stores',{name,rate:500,piece:0})
  const move=(o,to)=>change(b,{op:'move',ids:[o.id],to})
  function add(store=2,date=day,finish=true,phone='18000000111'){
    save('orders',{store,date,status:'paid',customer:'顾客',phone,lines:[{kind:'chicken',qty:1,cost:8000,price:10000,supplier:1}]})
    const o=b.orders[0];move(o,'packed');if(finish)move(o,'done')
    return o
  }
  const sign=(p={},store=2)=>change(b,{op:'partner',store,action:'sign',p:{...terms,...p}})
  const view=(d=day,to=day,id=2)=>storeReport(b,d,to).rows.find(x=>x.id===id)
  return {b,view,sign,add,move,save}
}
test('跨店首单按交付日、订单号去重，本店跨日复购，同日拆单不重复',()=>{
  const {view,add,b}=setup()
  const first=add(2,prior);add(3,prior);add(3);add(2);add(2);add(2,day,true,'18000000121')
  assert.equal(view(prior,prior).now.newPeople,1)
  assert.equal(view(prior,prior,3).now.newPeople,0)
  assert.equal(view().now.repeatRate,.5)
  assert.equal(view().now.newPeople,1)
  assert.equal(view().before.repeatRate,0)
  assert.equal(view().before.pickupRate,1)
  change(b,{op:'refund',id:first.id,amount:10000})
  assert.equal(view().now.repeatRate,0)
  assert.equal(view(prior,prior,3).now.newPeople,1)
  assert.equal(view(prior,prior).now.picked,1)
  assert.equal(view(prior,prior).now.after,1)
})
test('费用统一分摊，未核销不提前计收入，全部门店与未分摊合计逐分一致',()=>{
  const b=demo(),from=shift(day,-24)
  change(b,{op:'save',k:'expenses',p:{category:'运输冷藏',amount:1099,date:from,note:'未分摊'}})
  const {rows,unassigned}=storeReport(b,from,day),ledger=buildLedger(b)
  for(const r of rows){
    const s=summarize(ledger.filter(x=>x.store===r.id))
    for(const k of ['gross','net','refund','profit','delivery','purchase','commission','pickup','packaging','other','writeOff'])assert.equal(r.now[k],s[k],k)
    assert.equal(r.now.commission+r.now.pickup,r.account.commission+r.account.pickup)
    assert.deepEqual(storeReport(b,from,day,r.id).rows[0].now,r.now)
  }
  assert.equal(unassigned,-1099)
  assert.equal(rows.reduce((n,r)=>n+r.now.profit,unassigned),summarize(ledger).profit)
  assert.equal(storeReport(fresh(),from,day).rows.length,0)
})
test('改约、未到店、售后去重、未成团退款与空分母',()=>{
  const {b,view,add}=setup()
  const late=add(2,prior,false),moved=add(2,prior,false)
  add(2,prior,false)
  const done=add(2,prior)
  const group=add(2,prior)
  change(b,{op:'refund',id:group.id,amount:10000})
  group.campaign=9;b.campaigns=[{id:9,result:'failed',expenses:[]}]
  late.arrived=moved.arrived=new Date().toISOString()
  b.pickup={runs:[{order:moved.id,arrival:moved.arrived,limit:prior+'T12:00',actions:[{kind:'schedule',until:shift(day,1)+'T18:00'}]}]}
  assert.equal(view().now.afterRate,null)
  assert.equal(view(prior).now.newPeople,1)
  const x=view(prior).now
  assert.deepEqual([x.orders,x.eligible,x.picked,x.after,x.pickupRate],[4,2,1,0,.5])
  change(b,{op:'refund',id:done.id,amount:129})
  change(b,{op:'refund',id:done.id,amount:55})
  assert.equal(view(prior).now.afterRate,.25)
})
test('实称退差仅调净收入，发生后续售后才计入售后率',()=>{
  const {b,view,save,move}=setup()
  change(b,{op:'product',p:{name:'称重鲜肉',category:'禽类',unit:'斤',tracked:true,service:false,enabled:true,price:3000,cost:1800,scale:{unit:'斤',each:1}}})
  const kind=b.products.at(-1).id
  change(b,{op:'receive',p:{kind,supplier:1,cost:1800,qty:10,batch:'CX',date:day}})
  const lines=[{kind,qty:5,batch:'CX',supplier:1,lot:b.lots[0].id,price:3000,cost:1800}]
  save('orders',{customer:'试验',store:2,date:day,lines,status:'paid'})
  const id=b.orders[0].id
  change(b,{op:'weigh',id,items:[{index:0,actual:4.8}],delta:-600})
  change(b,{op:'settleWeight',id,at:b.orders[0].weigh.at,delta:-600})
  move(b.orders[0],'packed');move(b.orders[0],'done')
  assert.equal(view().now.net,14400)
  assert.equal(view().now.after,0)
  change(b,{op:'refund',id,amount:1})
  assert.equal(view().now.after,1)
})
test('协议不重叠、有效期含结束日、到期回落、续签与终止不改旧订单',()=>{
  const {b,sign,add,view}=setup()
  const early=add()
  sign()
  const c=b.partners.contracts[0]
  assert.equal(early.rate,500);assert.equal(partnerAlerts(b,day),1)
  assert.equal(contractState(c,prior),'待生效')
  assert.equal(policy(b,b.stores[1],c.end).rate,700)
  assert.equal(policy(b,b.stores[1],shift(c.end,1)).rate,500)
  const current=add()
  assert.equal(current.agreement,c.id)
  assert.deepEqual(current.storeTerm,terms.term)
  assert.equal(view().now.commission,1200)
  assert.equal(view().now.pickup,45)
  assert.throws(()=>sign({ref:'X',start:c.end}),/重叠/)
  assert.throws(()=>sign({},3),/编号/)
  assert.throws(()=>sign({ref:'Y',rate:-1}))
  sign({ref:'B',start:shift(c.end,1),end:shift(c.end,80),rate:400})
  assert.equal(partnerAlerts(b,day),0)
  assert.equal(policy(b,b.stores[1],shift(c.end,1)).rate,400)
  assert.throws(()=>change(b,{op:'partner',action:'end',id:c.id,store:3,p:{reason:'错误'}}))
  change(b,{op:'partner',action:'end',id:c.id,store:2,p:{reason:'重签'}})
  assert.equal(add().rate,500)
  assert.equal(current.rate,700)
  assert.deepEqual(restoreBook(b),b)
  const bad=structuredClone(b);bad.partners.contracts[1].rate++
  assert.throws(()=>restoreBook(bad),/协议/)
})
test('佣金付款不会重复扣利润，退款后按原协议调减并留待扣回',()=>{
  const {b,sign,add,view}=setup()
  sign()
  const o=add(),before=view().now.profit
  change(b,{op:'storePay',store:2,date:day,items:[{id:o.id,limit:745}],amount:745,credit:0,cash:745,method:'微信'})
  assert.equal(view().now.profit,before)
  change(b,{op:'refund',id:o.id,amount:2000})
  const row=view()
  assert.equal(row.now.commission,560);assert.equal(row.now.afterRate,1)
  assert.equal(row.now.profit,before-2000+140)
  assert.equal(row.account.credit,140)
  assert.deepEqual(restoreBook(b),b)
  assert.equal(storeLedger(b,total,2)[0].netDue,0)
})
test('据实保存考核快照，复查关闭、权限隔离、备份验证和历史防删',()=>{
  const {b,add,sign,view}=setup()
  sign();add()
  const p={from:prior,to:day,decision:'跟进优化',note:'私密反馈',message:'请及时通知',next:day,snapshot:{profit:999999}}
  const record={op:'partner',store:2,action:'review',p}
  change(b,record)
  const x=b.partners.reviews[0]
  assert.equal(x.snapshot.profit,view(prior).now.profit)
  add()
  assert.notEqual(x.snapshot.profit,view(prior).now.profit)
  assert.equal(view().tasks.length,1)
  const close={op:'partner',store:2,id:x.id,action:'finish',p:{result:'已完成'}}
  change(b,close);assert.throws(()=>change(b,close))
  assert.equal(view().tasks.length,0)
  assert.deepEqual(restoreBook(b),b)
  const bad=structuredClone(b);bad.partners.reviews[0].snapshot.picked=500
  assert.throws(()=>restoreBook(bad))
  assert.throws(()=>change(b,{op:'delete',k:'stores',id:2}),/协议/)
  const response=JSON.stringify(performance(b,2,30))
  assert.match(response,/请及时通知/)
  assert.doesNotMatch(response,/内部地址|私密反馈|profit|sample|margin|assessment|reasons|delivery|二号店|1800000|purchase|decision/)
  assert.doesNotMatch(JSON.stringify(performance(b,3)),/请及时通知|A-01/)
  assert.throws(()=>performance(b,2,5))
  assert.throws(()=>portal(b,'store','live',{op:'performance',access:'bad',store:2},()=> 'right',1),/访问码/)
  const employee={name:'受限',rights:{stores:'r',payout:'r'},stores:[2]}
  assert.throws(()=>restrict(employee,b,record))
  assert.doesNotMatch(JSON.stringify(staffView(employee,{db:b,rev:1})),/私密反馈|内部地址/)
})
test('样本保护、目标与连续两期亏损的建议互斥，停用不会自动恢复',()=>{
  const r={orders:12,closed:12,profit:1,buyers:10,eligible:12,margin:.08,pickupRate:.95,repeatRate:.2,afterRate:.05}
  const loss={...r,profit:-12,margin:-.2}
  const grade=(now,prev=loss,t=standard)=>assess(now,prev,t).grade
  assert.equal(grade(r),'长期合作')
  assert.equal(grade(r,null,{...standard,repeat:30}),'重点优化')
  assert.equal(grade({...loss,closed:2}),'继续观察')
  assert.equal(grade(loss,loss),'评估退出')
  assert.equal(grade(loss,null),'重点优化')
  assert.equal(grade(loss,{...loss,closed:1}),'重点优化')
  assert.equal(assess(r,r,standard,false).grade,'已停用')
})

