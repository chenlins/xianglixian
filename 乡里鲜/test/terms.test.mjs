import test from 'node:test'
import assert from 'node:assert/strict'
import {fresh,change,restoreBook,dateStr,shift,stats} from '../src/public/domain.js'
import {purchaseStats,supplierStatement,supplierTotals,batchPlan,reminders,dueDate,termLabel} from '../src/public/purchases.js'
import {balanceRows} from '../src/public/stock.js'
const day=dateStr()
const ago=n=>shift(day,-n)
const terms=(cycle,day)=>({cycle,day})
function context(){
  const db=fresh()
  const write=a=>change(db,a)
  const buy=(action,a)=>write({op:'purchase',action,...a})
  for(const name of ['供应商甲','供应商乙'])write({op:'save',k:'suppliers',p:{name}})
  const set=term=>write({op:'save',k:'suppliers',id:1,p:{name:'供应商甲',term}})
  const create=(amount=0,supplier=1)=>{
    const lines=[{supplier,kind:'egg',qty:100,cost:100}]
    buy('create',{lines,eta:day,funding:amount?[{supplier,kind:'deposit',method:'微信',amount}]:[]})
    const o=db.purchases[0]
    o.created=ago(40)
    if(amount)o.payments[0].date=ago(40)
    return o.id
  }
  const hold=amount=>buy('close',{id:create(amount),note:'确认留款',keep:true})
  const get=id=>purchaseStats(db).find(x=>x.id===id)
  const receive=(id,qty=100,date=day)=>buy('receive',{id,date,items:[{kind:'egg',qty,cost:100}]})
  const back=(lot,qty)=>write({op:'adjust',p:{lot,type:'sendback',qty,note:'退货'}})
  const draft=(ids,amount,auto=true)=>{
    const items=ids.map(id=>({id,limit:get(id).due}))
    const {credit,cash}=batchPlan(purchaseStats(db),1,items,amount,auto)
    return {action:'batch',supplier:1,items,amount,auto,date:day,method:'微信',ref:'交易凭证',note:'结算',cash,credit}
  }
  const verify=()=>{
    assert.deepEqual(restoreBook(JSON.parse(JSON.stringify(db))),db)
    const orders=purchaseStats(db)
    for(const o of orders)assert.equal(o.schedule.reduce((n,x)=>n+x.amount,0),Math.max(0,o.due))
    for(const t of supplierTotals(orders)){
      assert.equal(t.cash+t.due,t.actual+t.refund+t.balance+t.reserved)
      const rows=supplierStatement(orders,t.id)
      assert.equal(rows.reduce((n,r)=>n+r.cash,0),t.cash)
      assert.equal(rows.reduce((n,r)=>n+r.cost,0),t.actual)
      assert.equal(rows.at(-1)?.balance||0,t.balance)
    }
  }
  return {db,buy,set,create,hold,get,receive,back,draft,verify}
}
test('周结含当天，月结跨年、月末、闰年和次月结算',()=>{
  assert.equal(dueDate('2026-12-28'),'2026-12-28')
  assert.equal(dueDate('2026-12-28',terms('week',1)),'2026-12-28')
  assert.equal(dueDate('2026-12-29',terms('week',1)),'2027-01-04')
  assert.equal(dueDate('2026-12-27',terms('week',7)),'2026-12-27')
  assert.equal(dueDate('2026-12-28',terms('month',15)),'2027-01-15')
  assert.equal(dueDate('2028-02-29',terms('month',31)),'2028-02-29')
  assert.equal(dueDate('2027-01-01',terms('next',30)),'2027-02-28')
  assert.equal(dueDate('2027-02-28',terms('month',30)),'2027-02-28')
  assert.equal(dueDate('2026-12-28',terms('next',31)),'2027-01-31')
  assert.throws(()=>termLabel(terms('week',8)))
  assert.throws(()=>termLabel(terms('cash',1)))
  assert.throws(()=>termLabel(terms('month',0)))
})
test('每单保存账期，改供应商不改历史，老版本无账期按现结',()=>{
  const {db,set,create,get,receive,verify}=context()
  set(terms('week',4))
  const a=create()
  set(terms('next',12))
  const b=create()
  receive(a,30,ago(20));receive(a,70,day);receive(b)
  assert.deepEqual(get(a).schedule.map(x=>x.date),[dueDate(ago(20),terms('week',4)),dueDate(day,terms('week',4))])
  assert.equal(get(b).schedule[0].date,dueDate(day,terms('next',12)))
  verify()
  delete db.purchases[0].term
  assert.equal(get(b).schedule[0].date,day)
  assert.throws(()=>set(terms('week',0)))
  verify()
})
test('定金、余额、实付依次抵扣，跨单逐批按最早到期分配，利润和库存不变',()=>{
  const {db,buy,hold,create,get,receive,draft,verify}=context()
  hold(3500)
  const a=create(1000),b=create()
  receive(a,30,ago(15));receive(a,70,day);receive(b,60,ago(4))
  const inv=balanceRows(db),profit=stats(db.orders,db.expenses),p=draft([a,b],9500)
  assert.deepEqual([p.credit,p.cash],[3500,6000])
  buy('batch',p)
  assert.deepEqual(db.settlements[0].lines,[{id:a,credit:2000,cash:1500},{id:b,credit:1500,cash:4500}])
  assert.deepEqual([get(a).due,get(a).schedule[0].date,get(b).due],[5500,day,0])
  assert.equal(supplierStatement(purchaseStats(db),1).filter(r=>r.batch).length,4)
  assert.deepEqual(balanceRows(db),inv)
  assert.deepEqual(stats(db.orders,db.expenses),profit)
  verify()
})
test('到期分桶只算未结部分，归还原批次优先冲掉该批应付',()=>{
  const {db,buy,create,receive,back,get,verify}=context()
  const a=create()
  receive(a,25,ago(10));receive(a,50,ago(5));receive(a,25)
  back(db.lots.find(l=>l.date===ago(5)).id,10)
  assert.deepEqual(get(a).schedule.map(r=>r.amount),[2500,4000,2500])
  buy('pay',{id:a,amount:3000,date:day,method:'微信'})
  assert.deepEqual(reminders([get(a)],day),{count:1,late:3500,now:2500,soon:0,later:0,next:ago(5)})
  const r=reminders([get(a)],ago(8))
  assert.deepEqual([r.soon,r.later],[3500,2500])
  verify()
})
test('单张设上限，只抵余额可零实付，结清后提醒消失，退供重新生成应退',()=>{
  const {db,buy,hold,create,get,receive,back,verify}=context()
  hold(10000)
  const a=create(),b=create()
  receive(a,30);receive(b,30)
  const items=[{id:a,limit:1000},{id:b,limit:3000}]
  buy('batch',{supplier:1,date:day,items,amount:4000,cash:0,credit:4000})
  assert.deepEqual([get(a).due,get(b).due,db.settlements[0].method],[2000,0,'供应商余额'])
  const lot=db.lots.find(l=>l.id===get(b).receipts[0].items[0].lot)
  back(lot.id,10)
  assert.equal(get(b).due,-1000)
  assert.equal(reminders(purchaseStats(db)).count,1)
  verify()
})
test('可关闭自动抵扣、分多次付清，多张单共用一个凭证，凭证不可再登记',()=>{
  const {db,buy,hold,create,get,receive,draft,verify}=context()
  hold(2000)
  const a=create(),b=create()
  receive(a,50);receive(b,30)
  buy('batch',draft([a,b],5500,false))
  assert.equal(get(b).due,2500)
  assert.equal(get(b).availableCredit,2000)
  assert.throws(()=>buy('batch',draft([b],2500)),/凭证/)
  assert.throws(()=>buy('pay',{id:b,amount:500,method:'微信',ref:'交易凭证',date:day}),/凭证/)
  buy('batch',{...draft([b],2500),ref:'凭证2'})
  assert.equal(reminders(purchaseStats(db)).count,0)
  verify()
})
test('分批到货、部分退供留款后，同一供应商原单后续应付也可批量抵扣',()=>{
  const {buy,create,get,receive,draft,back,verify}=context()
  const a=create()
  receive(a,50)
  buy('pay',{id:a,amount:5000,date:day,method:'微信'})
  back(get(a).ledger[0].lot,10)
  buy('hold',{id:a,amount:1000})
  receive(a,50)
  buy('batch',draft([a],5000))
  assert.deepEqual([get(a).due,get(a).balance,get(a).cash],[0,0,9000])
  verify()
})
test('拒绝跨供应商、重复、超额、金额错配、跨日和未验收采购单，整批回滚',()=>{
  const {db,buy,create,receive,draft}=context()
  const a=create(),b=create(0,2),c=create()
  receive(a,30);receive(b,30)
  const p=draft([a],3000),prev=structuredClone(db)
  for(const patch of [{supplier:2},{date:ago(1)},{amount:3001},{amount:0},{cash:2999},{credit:1},{auto:1},{method:'未知'},
     ...[a,b,c].map(id=>({items:p.items.concat({id,limit:100})})),{items:[]},{items:[{id:a,limit:3001}]}]){
    assert.throws(()=>buy('batch',{...p,...patch}))
    assert.deepEqual(db,prev)
  }
})
test('拒绝损坏的分摊明细、批次金额、凭证、来源、供应商和账期',()=>{
  const {db,hold,buy,create,receive,draft,verify}=context()
  hold(500)
  const a=create(),b=create()
  receive(a,40);receive(b,20)
  buy('batch',draft([a,b],6000))
  verify()
  for(const change of [d=>delete d.settlements,d=>d.settlements[0].cash++,d=>d.settlements[0].supplier=2,
    d=>d.settlements[0].lines[0].credit++,d=>d.purchases[0].payments[0].ref='其他',d=>delete d.purchases[1].payments[0].batch,
    d=>d.purchases[1].term.cycle='abc',d=>d.suppliers[0].term=terms('week',-1)]){
    const copy=structuredClone(db);change(copy)
    assert.throws(()=>restoreBook(copy))
  }
})
