import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demo,fresh,change,restoreBook,dateStr,shift} from '../src/public/domain.js'
import {advise,adopt} from '../src/advisor.mjs'
import {calendar,project,indexSales} from '../src/forecast.mjs'
import {emptyStrategy} from '../src/public/strategy.js'
import {buildLedger,summarize} from '../src/public/profit.js'
import {portal,generatePeriods} from '../src/portal.mjs'
const day=dateStr(),later=n=>shift(day,n)
const plan=b=>({...project(b,day,calendar(),indexSales(b,day)),rev:10,version:3})
const run=(b,days=30,n=7)=>advise(b,plan(b),days,n)
const save=(b,action,p)=>change(b,{op:'strategy',action,p},true)
const price=(d,id,index=0)=>d.prices.find(x=>x.kind===id&&x.index===index)
const source=(v,price,age=0)=>({kind:'egg',unit:'枚',price,date:later(-age),source:v})
const terms=(supplier,extra={})=>({kind:'chicken',unit:'只',supplier,cost:9100,date:day,until:later(10),lead:0,minimum:1,life:2,...extra})
const base={rev:10,version:3,day,days:30,depth:7}
const buy=(b,r)=>{
  const v=r.candidates[0]
  return adopt(b,plan(b),{...base,action:'buy',kind:r.kind,group:r.group,supplier:v.id,cost:v.cost,qty:v.qty,eta:v.eta})
}
const restore=b=>restoreBook(JSON.parse(JSON.stringify(b)))
test('空账本只给出缺样本提示，不模拟市场价、销量、客户或供货方',()=>{
  const b=fresh(),before=structuredClone(b),d=run(b)
  assert.deepEqual(b,before)
  assert.equal(d.sites.length,0)
  assert.ok(d.buys.every(r=>!r.total&&!r.canBuy))
  assert.ok(d.prices.every(r=>!r.recommended&&!r.market&&!r.promo))
})
test('行情按日同源更新、最新来源去重、中位价和单位换算，排除过期与错误输入',()=>{
  const b=demo()
  save(b,'markets',[source('A',200,2),source('A',210),source('A',190),source('B',220),source('C',999,14)])
  const d=run(b)
  assert.equal(d.config.markets.length,4)
  assert.equal(price(d,'egg').market,205)
  assert.equal(price(d,'egg',1).market,2050)
  assert.equal(price(d,'egg',1).packaging,100)
  assert.throws(()=>save(b,'markets',[source('D',120),source('E',50,-1)]),/日期/)
  assert.equal(b.strategy.markets.length,4)
  assert.throws(()=>save(b,'markets',[{...source('F',122),unit:'盒'}]),/计量/)
  assert.equal(restore(b).strategy.markets.length,4)
})
test('调高目标只影响新建议，按包装独立改价，不改历史订单和供应商进价',()=>{
  const b=demo(),original=structuredClone(b)
  save(b,'policy',{...emptyStrategy().policy,margin:35})
  const d=run(b),r=price(d,'egg',1)
  assert.ok(r.recommended>=r.target&&r.target>=r.floor)
  const cmd=adopt(b,plan(b),{...base,action:'price',kind:'egg',index:1,old:r.price,price:r.recommended})
  change(b,cmd,true)
  const p=restore(b).products.find(x=>x.id==='egg')
  assert.equal(p.packs[0].price,r.recommended)
  assert.equal(p.price,180)
  assert.deepEqual(b.suppliers,original.suppliers)
  assert.deepEqual(b.orders,original.orders)
})
test('过期、停用、隔离库存不促销。临期完整盒数不超过余量，排除高佣金门店',()=>{
  const b=demo(),l=b.lots.find(x=>x.kind==='egg')
  b.stores.find(x=>x.id===1).rate=7000
  l.expiry=later(1)
  const r=price(run(b),'egg',1)
  assert.ok(r.risk>0&&r.promo.price>=r.floor)
  assert.ok(!r.promo.stores.includes(1))
  assert.ok(r.promo.cap<=r.risk/10)
  change(b,{op:'quality',p:{type:'review',actor:'测试人员',state:'hold',lot:l.id,note:'待查'}})
  const d=run(b)
  assert.equal(price(d,'egg').risk,0)
  assert.equal(price(d,'egg').promo,null)
  assert.match(d.buys.find(x=>x.kind==='egg').candidates.find(x=>x.id===l.supplier).blocked,/隔离/)
  const another=b.lots.find(x=>x.kind==='egg'&&x.id!==l.id)
  another.date=later(-4);another.expiry=later(-1)
  assert.equal(price(run(b),'egg').available,0)
})
test('小区订单不按商品行重计，分摊配送和实际净利润与原利润表一致',()=>{
  const b=demo(),d=run(b),x=d.sites[0]
  const people=b.customers.filter(c=>c.community===x.area).map(c=>c.id)
  const hist=summarize(buildLedger(b).filter(r=>r.included&&people.includes(r.order?.customerId)))
  assert.equal(x.orders,hist.orders)
  assert.equal(x.profit,hist.profit)
  assert.equal(x.delivery,hist.delivery)
  assert.ok(x.buyers<=x.profiles&&x.repeat>0)
  const input={area:x.area,address:'测试点',share:50,store:0,trip:200,fixed:10000,frequency:8}
  save(b,'sites',input)
  const site=()=>run(b).sites.find(s=>s.area===x.area)
  assert.equal(site().delta,Math.round(x.delivery*.5)-11600)
  save(b,'sites',{...input,store:2})
  assert.equal(site().reason,'已有覆盖')
  assert.equal(restore(b).strategy.sites[0].store,2)
})
test('采购按交期拆出加急数，剩余保质期限定本批。新在途抵扣，不回填在途到货前的缺口',()=>{
  const b=demo()
  save(b,'terms',terms(6,{lead:2,life:1,cost:8000}))
  let row=run(b).buys.find(x=>x.kind==='chicken')
  const v=row.candidates[0]
  assert.equal(v.id,6)
  assert.equal(v.eta,later(2))
  assert.ok(v.urgent>0)
  assert.equal(v.qty,row.days[2].gap)
  change(b,buy(b,row),true)
  const next=run(b).buys.find(x=>x.kind==='chicken')
  assert.equal(next.total,row.total-v.qty)
  assert.equal(next.days[0].gap,row.days[0].gap)
  assert.equal(next.days[2].gap,0)
})
test('缺失报价、过期报价、起订量不足及停用供应商不进入建议',()=>{
  const b=demo()
  save(b,'terms',terms(6,{minimum:9999}))
  save(b,'terms',terms(7))
  b.strategy.terms[0].date=later(-5);b.strategy.terms[0].until=later(-1)
  b.suppliers.find(x=>x.id===5).enabled=false
  const row=run(b).buys.find(x=>x.kind==='chicken')
  assert.equal(row.canBuy,false)
  assert.equal(row.candidates.length,2)
  assert.ok(row.candidates.some(v=>/过期/.test(v.blocked)))
  assert.ok(row.candidates.some(v=>/起订/.test(v.blocked)))
  b.suppliers.find(x=>x.id===6).quotes.chicken=0
  assert.ok(run(b).buys.find(x=>x.kind==='chicken').candidates.some(v=>/无有效/.test(v.blocked)))
})
test('验收迟到和拒收降低评分，低报价不一定胜出，退供不重复扣减',()=>{
  const b=demo()
  for(const supplier of [6,7]){
    save(b,'terms',terms(supplier,{cost:supplier===6?8900:9300}))
    change(b,{op:'purchase',action:'create',eta:day,lines:[{supplier,kind:'chicken',qty:10,cost:9000}]},true)
    const po=b.purchases[0]
    if(supplier===6)po.created=po.eta=later(-1)
    change(b,{op:'purchase',id:po.id,action:'receive',date:day,note:'验收测试',items:[{kind:'chicken',qty:supplier===6?6:10,rejected:supplier===6?4:0,cost:9000}]},true)
  }
  const lot=b.lots.find(l=>l.kind==='chicken'&&l.supplier===6)
  change(b,{op:'adjust',p:{type:'sendback',lot:lot.id,qty:2,note:'退供测试'}},true)
  const choices=run(b).buys.find(r=>r.kind==='chicken').candidates
  const lower=choices.find(x=>x.id===6)
  assert.equal(lower.quality,.4)
  assert.equal(lower.timely,0)
  assert.equal(choices[0].id,7)
})
test('已付未出订购按预测下限计入，生成专属订单后切换到团购采购、在途只计一次',()=>{
  const b=demo(),p={name:'试测',phone:'18000000011',store:1,mode:'once',title:'家庭鲜禽',price:230000,items:[{kind:'chicken',label:'只',size:0,count:20}],lead:0,count:1,step:1,cycle:'week',start:later(2),copies:1}
  change(b,{op:'family',action:'plan',p},true)
  portal(b,'customer','demo',{op:'subscribe',rev:1,token:randomUUID(),nonce:randomUUID(),p:{...p,plan:b.family.plans[0].id}},null,1)
  const bill=b.family.bills[0]
  change(b,{op:'family',action:'collect',id:bill.id,amount:bill.amount},true)
  const all=()=>run(b).buys.filter(x=>x.kind==='chicken')
  const before=all()[0]
  assert.equal(before.subscriptions,20)
  assert.equal(before.days[2].predicted,20)
  generatePeriods(b,later(2))
  const special=all().find(x=>x.group)
  assert.equal(special.total,20)
  assert.equal(all().find(x=>!x.group).days[2].gap,0)
  const total=all().reduce((n,r)=>n+r.total,0)
  change(b,buy(b,special),true)
  assert.equal(all().reduce((n,r)=>n+r.total,0),total-20)
  assert.equal(all().length,1)
  assert.equal(restore(b).campaigns[0].purchases.length,1)
})
test('修改日历、过期建议或伪造规格均不可直接应用',()=>{
  const b=demo(),f=plan(b),a={...base,kind:'egg',action:'price',index:1,price:2800,old:1680}
  assert.throws(()=>adopt(b,f,{...a,version:2}),/更新/)
  assert.throws(()=>adopt(b,f,{...a,day:later(-1)}),/更新/)
  assert.throws(()=>adopt(b,f,{...a,index:50}),/规格/)
  assert.throws(()=>adopt(b,f,{...a,price:1}),/建议价/)
})
test('优化资料严格校验备份，兼容旧账本，报价修改后要求重核条件',()=>{
  const b=demo()
  assert.equal(restore(b).strategy,undefined)
  save(b,'terms',terms(6))
  save(b,'markets',[source('店一',175)])
  b.suppliers.find(s=>s.id===6).quotes.chicken=9500
  assert.match(run(b).buys.find(x=>x.kind==='chicken').candidates.find(x=>x.id===6).blocked,/报价已变/)
  for(const mutate of [
    s=>s.policy.margin=100,s=>s.terms[0].supplier=8000,s=>s.markets[0].unit='盒',
    s=>s.markets.push(s.markets[0]),s=>s.terms[0].life=0
  ]){
    const d=structuredClone(b)
    mutate(d.strategy)
    assert.throws(()=>restore(d))
  }
})

