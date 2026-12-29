import test from 'node:test'
import assert from 'node:assert/strict'
import {fresh,change,restoreBook,total,dateStr,stats} from '../src/public/domain.js'
import {supplyValues} from '../src/public/materials.js'
import {stockValues,productSales} from '../src/public/stock.js'
import {remainingLines,returnOptions,planReturn} from '../src/public/returns.js'
import {profiles} from '../src/public/customers.js'
const date=dateStr()
function setup(bags=10){
  const b=fresh()
  change(b,{op:'save',k:'suppliers',p:{name:'农场'}})
  change(b,{op:'save',k:'stores',p:{name:'门店',rate:0,piece:0}})
  change(b,{op:'receive',p:{kind:'egg',supplier:1,batch:'JD',qty:180,cost:115,date}})
  for(const [name,cost,opening] of [['盒',80,20],['托',50,10],['袋',20,bags],['贴',5,12]]){
    change(b,{op:'material',p:{name,cost,opening,unit:'个'}})
  }
  const [box,tray,bag,tag]=b.materials.map(m=>m.id)
  const r=material=>({material,per:1})
  const shared={material:bag,per:1,mode:'order'}
  const packs=[{label:'盒',size:10,price:1680,recipe:[r(box),shared]},{label:'盘',size:30,price:4500,recipe:[r(tray),shared]}]
  const config=(specs=packs)=>change(b,{op:'product',id:'egg',p:{...b.products[2],packs:specs}})
  config()
  const line=(i,n)=>({kind:'egg',supplier:1,lot:3,batch:'JD',price:packs[i].price,cost:115,qty:n*packs[i].size,pack:{label:packs[i].label,size:packs[i].size,count:n}})
  const order=(overrides,status='paid',lines=[line(0,2),line(1,1)])=>{
    change(b,{op:'save',k:'orders',p:{customer:'何姐',store:2,status,date,lines,overrides}})
    return b.orders[0]
  }
  return {b,box,tray,tag,bag,config,packs,line,order}
}
const left=b=>[stockValues(b)[2].qty,...supplyValues(b).map(m=>m.qty)]
const item=(index,qty=1,restock=true)=>({index,qty,restock})
const ret=(b,o,items,choose=({released})=>released)=>{
  const {options,amount}=returnOptions(o,items)
  const materials=options.map(x=>({key:x.m.key,qty:choose(x)})).filter(x=>x.qty)
  change(b,{op:'returnItems',id:o.id,items,materials,amount,note:'检查退货'})
  return amount
}
function check(b){
  const restored=restoreBook(JSON.parse(JSON.stringify(b)))
  assert.deepEqual(restored,b)
  const s=stats(b.orders)
  for(const packed of [true,false]){
    const r=productSales(b.orders,packed)
    for(const key of ['packaging','net','cost'])assert.equal(r.reduce((n,x)=>n+x[key],0),s[key])
  }
}

import {servicePlan,serviceRows,caseCosts} from '../src/public/after.js'
import {returnState} from '../src/public/returns.js'
const single=()=>{
  const setupData=setup(),{order,line,b}=setupData
  const o=order([],'paid',[line(0,1)])
  const apply=p=>change(b,{op:'service',id:o.id,index:0,qty:2,note:'两枚碎了',...p})
  return {...setupData,o,apply}
}
test('一盒10枚退2枚，按整盒实收折算3.36元，不退商品和耗材，客户净购8枚',()=>{
  const {b,o,apply}=single()
  const orig=structuredClone(o.lines)
  apply({kind:'damage',amount:336})
  const t=total(o)
  assert.deepEqual([t.sum,t.net,t.purchase,t.packaging,t.profit,t.count],[1680,1344,1150,100,94,8])
  assert.equal(remainingLines(o)[0].qty,8)
  assert.deepEqual(left(b),[170,19,10,9,12])
  assert.deepEqual(o.lines,orig)
  const p=profiles(b)[0]
  assert.deepEqual([p.count,p.net,p.items.egg.qty],[1,1344,8])
  assert.equal(serviceRows(p.orders)[0].c.amount,336)
  check(b)
  assert.equal(ret(b,o,[item(0)]),1344)
  assert.equal(o.status,'refund')
  assert.deepEqual(left(b),[178,20,10,10,12])
  assert.equal(total(o).profit,-230)
  check(b)
})
test('补发待办不占库存，实际发出扣2枚和1个袋，不增加销售额或购买次数',()=>{
  const {b,o,apply,bag}=single()
  apply({kind:'resend',action:'register'})
  assert.deepEqual(left(b),[170,19,10,9,12])
  assert.equal(total(o).profit,430)
  check(b)
  const ship={lot:3,overrides:[{material:bag,qty:1}]}
  apply({caseId:1,action:'send',ship})
  const t=total(o)
  assert.deepEqual(left(b),[168,19,10,8,12])
  assert.deepEqual([t.net,t.purchase,t.packaging,t.serviceCost,t.profit],[1680,1380,120,250,180])
  assert.equal(b.movements[0].type,'resend')
  assert.equal(b.supplyMoves[0].type,'resend')
  assert.equal(profiles(b)[0].count,1)
  assert.equal(profiles(b)[0].items.egg.qty,10)
  assert.equal(stats(b.orders).sold.egg,10)
  assert.throws(()=>apply({caseId:1,action:'send',ship}))
  assert.throws(()=>apply({kind:'resend',action:'send',qty:9,ship}))
  check(b)
})
test('待办不能被重叠退款，取消后释放对应售后数量，取消不扣成本',()=>{
  const {b,o,apply}=single()
  apply({kind:'exchange',action:'register',qty:9,due:date})
  const before=structuredClone(b)
  assert.throws(()=>apply({kind:'damage',amount:336}))
  assert.throws(()=>ret(b,o,[item(0)]))
  assert.throws(()=>change(b,{op:'refund',id:o.id,amount:1680}))
  assert.deepEqual(before,b)
  apply({caseId:1,action:'cancel'})
  apply({kind:'damage',amount:336})
  assert.equal(o.services[0].state,'cancel')
  assert.equal(total(o).serviceCost,0)
  check(b)
})
test('同批次可用商品换货保留出入库两笔流水，净成本只含新增包装',()=>{
  const {b,o,apply,tag}=single()
  apply({kind:'exchange',action:'send',ship:{lot:3,restock:true,overrides:[{material:tag,qty:1}]}})
  assert.deepEqual(b.movements.slice(0,2).map(x=>[x.type,x.qty]),[['exchangeIn',2],['exchange',-2]])
  assert.equal(total(o).profit,425)
  assert.equal(total(o).serviceCost,5)
  assert.equal(caseCosts(o,o.services[0]).recovered,230)
  check(b)
})
test('跨批次换货、旧货报废或回库、售后再退清能退回正确的批次',()=>{
  for(const restock of [true,false]){
    const {b,o,apply}=single()
    change(b,{op:'receive',p:{kind:'egg',supplier:1,batch:'JD2',qty:50,cost:130,date}})
    apply({kind:'exchange',action:'send',ship:{lot:b.lots[0].id,restock}})
    assert.equal(total(o).purchase,restock?1180:1410)
    assert.deepEqual(stockValues(b)[2].lots.map(l=>l.qty),[48,restock?172:170])
    check(b)
    change(b,{op:'refund',id:o.id,amount:1680})
    assert.deepEqual(stockValues(b)[2].lots.map(l=>l.qty),[50,restock?180:178])
    assert.equal(total(o).profit,restock?0:-230)
    check(b)
  }
})
test('已先退差价再退破损，按剩余实收计算，允许连续处理直至整单退清',()=>{
  const {b,o,apply}=single()
  change(b,{op:'refund',id:o.id,amount:100})
  apply({kind:'damage',amount:316})
  assert.equal(total(o).net,1264)
  apply({kind:'damage',qty:8,amount:1264})
  assert.equal(total(o).profit,-1250)
  assert.deepEqual(left(b),[170,19,10,9,12])
  assert.equal(o.status,'refund')
  check(b)
})
test('多商品只减指定行，先退一盒后补发、再退破损，分行销售和财务汇总勾稽',()=>{
  const {b,order}=setup(),o=order()
  ret(b,o,[item(0)])
  change(b,{op:'service',id:o.id,kind:'resend',index:0,qty:2,action:'send',ship:{lot:3}})
  change(b,{op:'service',id:o.id,kind:'damage',index:1,qty:2,amount:300})
  assert.equal(productSales(b.orders,true).find(x=>x.label==='盘').net,4200)
  assert.equal(total(o).net,5880)
  assert.equal(total(o).count,38)
  assert.equal(total(o).purchase,4830)
  check(b)
})
test('超量、耗材不足、商品不足、过期、伪造退款额、重复操作整笔回滚',()=>{
  const {b,o,apply,bag}=single()
  change(b,{op:'receive',p:{kind:'egg',supplier:1,batch:'SMALL',qty:1,cost:120,date}})
  change(b,{op:'receive',p:{kind:'egg',supplier:1,batch:'OLD',qty:10,cost:125,date:'2020-01-01',expiry:'2020-02-02'}})
  const before=structuredClone(b)
  for(const ship of [{lot:3,overrides:[{material:bag,qty:30}]},{lot:b.lots[1].id},{lot:b.lots[0].id},{lot:3,restock:true}]){
    assert.throws(()=>apply({kind:'resend',action:'send',ship}))
  }
  for(const qty of [-1,0,1.5,11])assert.throws(()=>apply({kind:'resend',qty,action:'register'}))
  assert.throws(()=>apply({kind:'damage',amount:1}))
  assert.deepEqual(b,before)
  assert.equal(servicePlan(b,o,{kind:'damage',index:0,qty:2}).event.amount,336)
})
test('按单采购补发以实际进价计算，非库存商品不产生虚构库存',()=>{
  const {b,order}=setup()
  const o=order([],'paid',[{kind:'chicken',supplier:1,qty:2,cost:9000,price:13000}])
  change(b,{op:'service',id:o.id,kind:'resend',index:0,qty:1,action:'send',ship:{supplier:1,cost:8800}})
  assert.equal(total(o).purchase,26800)
  assert.equal(total(o).profit,-800)
  assert.equal(b.movements.length,1)
  check(b)
})
test('整盒补发按现有规格重新领料，历史进价与耗材流水随备份恢复，篡改被拒',()=>{
  const {b,o,apply}=single()
  apply({kind:'resend',qty:10,action:'send',ship:{lot:3,packed:true}})
  assert.deepEqual(left(b),[160,18,10,8,12])
  assert.equal(total(o).packaging,200)
  assert.equal(returnState(o).rows[0].eligible,0)
  check(b)
  for(const corrupt of [x=>x.movements.shift(),x=>x.supplyMoves.shift(),x=>x.orders[0].services[0].ship.cost++,x=>x.orders[0].services[0].qty++,x=>x.orders[0].services[0].ship.uses[0].qty++]){
    const copy=structuredClone(b);corrupt(copy)
    assert.throws(()=>restoreBook(copy))
  }
})
function swapSetup(){
  const ctx=single(),{b,o,box,bag}=ctx
  change(b,{op:'receive',p:{kind:'duckegg',supplier:1,batch:'YD',qty:40,cost:150,date}})
  const lot=b.lots.find(l=>l.kind==='duckegg').id
  const duck=b.products.find(p=>p.id==='duckegg')
  change(b,{op:'product',id:duck.id,p:{...duck,packs:[{label:'盒',size:10,price:2180,recipe:[{material:box,per:1},{material:bag,mode:'order',per:1}]}]}})
  const make=(kind,label,size,count=1)=>({kind,qty:size*count,pack:{label,size,count}})
  const ducks=make('duckegg','盒',10),tray=make('egg','盘',30),eggs=make('egg','盒',10)
  const swap=(target=ducks,params={})=>({op:'service',kind:'exchange',action:'send',id:o.id,index:0,qty:10,target,ship:{lot:target.kind==='duckegg'?lot:3,restock:true},...params})
  function post(a){
    const {record}=servicePlan(b,o,a)
    change(b,{...a,credit:record.credit,delta:record.delta})
    return record
  }
  return {...ctx,lot,ducks,tray,eggs,swap,post}
}
test('鸡蛋换鸭蛋，补收5元，只售出一盒鸭蛋，旧包装未退则保留成本',()=>{
  const {b,o,swap,post}=swapSetup()
  const c=post(swap())
  assert.deepEqual([c.credit,c.delta,total(o).gross,o.returned,total(o).net,total(o).purchase,total(o).packaging,total(o).profit],[1680,500,2180,0,2180,1500,200,480])
  assert.equal(caseCosts(o,c).net,450)
  assert.deepEqual(left(b),[180,18,10,8,12])
  assert.equal(stockValues(b)[3].qty,30)
  const p=profiles(b)[0]
  assert.deepEqual([p.count,p.net,p.items.egg,p.items.duckegg.qty],[1,2180,undefined,10])
  assert.equal(serviceRows(p.orders).length,1)
  assert.equal(returnState(o).rows[1].eligible,10)
  assert.equal(stats(b.orders).sold.duckegg,10)
  check(b)
  assert.equal(ret(b,o,[item(1)]),2180)
  assert.equal(stockValues(b)[3].qty,40)
  assert.equal(total(o).profit,-100)
  check(b)
})
test('换盘再换盒、退差和全退，原进价、库存和支付余额逐次核对',()=>{
  const {b,o,swap,post,tray,eggs}=swapSetup()
  assert.equal(post(swap(tray)).delta,2820)
  assert.deepEqual(left(b),[150,19,9,8,12])
  assert.equal(total(o).net,4500)
  assert.equal(post(swap(eggs,{index:1,qty:30})).delta,-2820)
  assert.deepEqual([total(o).gross,o.returned,total(o).net],[4500,2820,1680])
  assert.deepEqual(left(b),[170,18,9,7,12])
  assert.equal(remainingLines(o)[0].pack.label,'盒')
  assert.equal(serviceRows([o]).length,2)
  check(b)
  change(b,{op:'refund',id:o.id,amount:1680,lost:false,materialsLost:false})
  assert.equal(total(o).net,0)
  assert.deepEqual(left(b),[180,19,9,8,12])
  check(b)
})
test('旧盒回库和新盒领用各有流水，新包装可手动免袋',()=>{
  const {b,o,lot,box,bag,swap,post,ducks}=swapSetup()
  const c=post(swap(ducks,{ship:{lot,restock:false,back:[{key:'L0-'+box,qty:1}],overrides:[{material:bag,qty:0}]}}))
  assert.equal(c.ship.packBack,80)
  assert.deepEqual(left(b),[170,19,10,9,12])
  assert.deepEqual(b.supplyMoves.slice(0,2).map(m=>[m.type,m.qty]),[['exchange',-1],['exchangeIn',1]])
  assert.deepEqual([total(o).purchase,total(o).packaging,total(o).profit],[2650,100,-570])
  check(b)
})
test('待换货不提前扣库或收款，保留登记价格，实际发货时处理差价',()=>{
  const {b,o,lot,swap,post,ducks}=swapSetup()
  const before=left(b)
  post(swap(ducks,{action:'register'}))
  assert.deepEqual(left(b),before)
  assert.equal(total(o).net,1680)
  assert.equal(o.lines.length,1)
  check(b)
  assert.throws(()=>post(swap()),/超/)
  b.products[3].packs[0].price=3000
  const action={op:'service',id:o.id,action:'send',caseId:1,ship:{lot,restock:true}}
  assert.equal(post(action).delta,500)
  assert.throws(()=>post(action))
  assert.equal(total(o).net,2180)
  check(b)
})
test('先退差价再用部分鸡蛋换散卖，剩余数量与实际金额一致，换入品支持继续售后',()=>{
  const {b,o,post,swap}=swapSetup()
  change(b,{op:'refund',id:o.id,amount:80})
  const c=post(swap({kind:'duckegg',qty:2},{qty:2}))
  assert.equal(c.credit,320)
  assert.equal(c.delta,140)
  assert.equal(total(o).net,1740)
  assert.deepEqual(remainingLines(o).map(l=>l.qty),[8,2])
  change(b,{op:'service',id:o.id,kind:'damage',index:1,qty:1,amount:230})
  assert.equal(total(o).net,1510)
  check(b)
})
test('换成按单采购商品，使用新货进价和原门店计件规则',()=>{
  const {b,o,post,swap}=swapSetup()
  o.piece=300
  const c=post(swap({kind:'chicken',qty:1},{ship:{supplier:1,cost:9800,restock:true}}))
  assert.equal(c.delta,12120)
  assert.deepEqual([total(o).purchase,total(o).fee,total(o).net],[9800,300,13800])
  assert.equal(profiles(b)[0].chickenTimes,1)
  check(b)
})
test('错误差价、库存不足和非法回库均整单拒绝，备份校验换货价格及出库批次',()=>{
  const {b,o,lot,post,swap,ducks}=swapSetup()
  const original=structuredClone(b)
  assert.throws(()=>change(b,{...swap(),credit:1680,delta:0}),/差价/)
  assert.throws(()=>post(swap(ducks,{ship:{lot:3}})))
  assert.throws(()=>post(swap(ducks,{ship:{lot,back:[{key:'x',qty:1}]}})))
  assert.throws(()=>post(swap({kind:'duckegg',qty:50})))
  assert.throws(()=>post(swap({...ducks,qty:11})))
  assert.deepEqual(b,original)
  post(swap())
  for(const corrupt of [x=>x.lines[1].price++,x=>x.services[0].delta++,x=>x.services[0].ship.to=0,x=>x.returns[0].caseId=2,x=>x.services[0].ship.packBack++]){
    const copy=structuredClone(b);corrupt(copy.orders[0])
    assert.throws(()=>restoreBook(copy))
  }
  check(b)
})
test('取消跨商品换货不记补收，释放原单可售后数量，等价换货现金不变',()=>{
  const {b,o,post,swap,ducks}=swapSetup()
  const before=total(o)
  post(swap(ducks,{action:'register'}))
  change(b,{op:'service',id:o.id,caseId:1,action:'cancel',note:'客户改期'})
  assert.deepEqual(total(o),before)
  assert.equal(returnState(o).rows[0].eligible,10)
  b.products[3].packs[0].price=1680
  assert.equal(post(swap()).delta,0)
  assert.deepEqual([total(o).net,total(o).gross,o.returned],[1680,1680,0])
  check(b)
})
test('换货待办期间退过差价，结算重新核对抵扣，旧预览不能重复入账',()=>{
  const {b,o,post,swap,ducks,lot}=swapSetup()
  const planned=post(swap(ducks,{action:'register'}))
  change(b,{op:'refund',id:o.id,amount:80})
  const finish={op:'service',id:o.id,action:'send',caseId:1,ship:{lot,restock:true}}
  assert.throws(()=>change(b,{...finish,credit:planned.credit,delta:planned.delta}),/差价/)
  assert.equal(post(finish).delta,580)
  assert.equal(total(o).net,2180)
  check(b)
})
test('分次换货支持新包装回库、部分退款和未换商品，汇总到同一个客户原单',()=>{
  const {b,order,line}=setup()
  const o=order([],'paid',[line(0,2),line(1,1)])
  const a={op:'service',id:o.id,action:'send',kind:'exchange',index:0,qty:10,target:{kind:'egg',qty:30,pack:{label:'盘',size:30,count:1}},credit:1680,delta:2820,ship:{lot:3,restock:true}}
  change(b,a)
  assert.deepEqual([total(o).net,total(o).count,profiles(b)[0].count],[10680,70,1])
  assert.equal(ret(b,o,[item(2)]),4500)
  assert.equal(total(o).net,6180)
  assert.deepEqual(left(b),[140,18,9,9,12])
  check(b)
  change(b,{op:'refund',id:o.id,amount:6180,lost:false,materialsLost:false})
  assert.deepEqual(left(b),[180,19,10,10,12])
  check(b)
})

