import test from 'node:test'
import assert from 'node:assert/strict'
import {dateStr,shift,demo,fresh,change,stats,restoreBook,total} from '../src/public/domain.js'
import {lossExpenses} from '../src/public/stock.js'
import {dimensions,distribute,routeKey,buildLedger,summarize,groupRows,compareRows,previousRange} from '../src/public/profit.js'

const day=dateStr()
const sum=(xs,fn)=>Array.from(xs).reduce((n,x)=>n+fn(x),0)
function audit(db){
  const original=structuredClone(db)
  for(const include of [true,false]){
    const costs=[...db.expenses,...lossExpenses(db)]
    const rows=buildLedger(db,include)
    const stat=stats(db.orders.filter(o=>include||['refund','done'].includes(o.status)),costs)
    const s=summarize(rows)
    assert.deepEqual([s.gross,s.refund,s.net,s.purchase,s.packaging+s.delivery+s.writeOff+s.other,s.commission+s.pickup,s.profit],
      [stat.gross,stat.returned,stat.net,stat.purchase,stat.packaging+stat.extra,stat.fee,stat.profit])
    assert.equal(s.loss,s.retained+s.writeOff)
    assert.equal(s.direct-s.shared,s.profit)
    for(const name in dimensions){
      const groups=groupRows(rows,name)
      for(const k of ['gross','refund','net','profit','loss','delivery','commission','packaging','pickup','other','writeOff','purchase']){
        assert.equal(sum(groups.values(),r=>r[k]),s[k],name+'/'+k)
      }
    }
    for(const e of costs)assert.equal(sum(rows.flatMap(r=>r.entries).filter(x=>x.e.id===e.id),x=>x.amount),e.amount)
  }
  assert.deepEqual(db,original)
}
function sample(){
  const b=fresh()
  const save=(k,p)=>change(b,{op:'save',k,p})
  save('suppliers',{name:'黄舣'})
  save('stores',{name:'社区甲',rate:700,piece:45})
  save('stores',{name:'社区乙',rate:400,piece:30})
  change(b,{op:'receive',p:{kind:'egg',supplier:1,date:shift(day,-2),qty:100,cost:103,batch:'JD'}})
  const lot=b.lots[0].id
  const lines=[{kind:'egg',qty:10,lot,cost:103,price:169,batch:'JD',supplier:1},{kind:'chicken',qty:1,cost:9100,price:13000,batch:'TJ',supplier:1}]
  const add=(store,status,date=day,items=lines)=>{
    save('orders',{store,status,date,customer:'测试',lines:items})
    return b.orders[0].id
  }
  const pay=(category,amount,date=day)=>save('expenses',{category,amount,date,note:'凭据'})
  const finish=(...ids)=>{for(const to of ['packed','done'])change(b,{op:'move',ids,to})}
  return {b,lot,add,lines,pay,finish}
}
test('空账本、原有演示单和恢复后的账本五个利润维度均逐分一致，不改原始数据',()=>{
  audit(fresh())
  const b=demo()
  audit(b)
  audit(restoreBook(b))
})
test('保留退款损失和历史成本，库存报损按商品归集，包装及手工运费不会再次扣除',()=>{
  const {b,lot,pay,add,finish,lines}=sample()
  const id=add(2,'paid')
  finish(id)
  const lost=add(3,'paid',day,[lines[0]])
  change(b,{op:'refund',id:lost,amount:1690,lost:true})
  change(b,{op:'adjust',p:{type:'loss',lot,qty:2,note:'仓损'}})
  pay('运输冷藏',113);pay('包装物料',53);pay('损耗补差',111)
  change(b,{op:'material',p:{name:'蛋托',unit:'个',cost:11,opening:10}})
  change(b,{op:'supply',p:{material:b.materials[0].id,type:'loss',qty:2,note:'压坏',date:day}})
  audit(b)
  const rows=buildLedger(b)
  const s=summarize(rows),egg=groupRows(rows,'product').get('egg')
  assert.equal(s.retained,1030)
  assert.equal(s.writeOff,206+22+111)
  assert.equal(s.commission,Math.round(14690*.07))
  assert.equal(s.pickup,total(b.orders.find(x=>x.id===id)).fee-s.commission)
  assert.equal(s.packaging,53)
  assert.ok(egg.writeOff>=206)
  assert.equal(s.delivery,113)
  assert.equal(s.refund,1690)
  assert.equal(s.purchase,11160)
  assert.equal(s.profit,14690-s.purchase-53-113-s.writeOff-s.commission-s.pickup)
})
test('预估单和已发生成本分开，取消及未付款不入账，无订单日支出保留',()=>{
  const {b,add,pay}=sample()
  const id=add(2,'paid')
  const other=add(3,'unpaid')
  add(3,'unpaid')
  change(b,{op:'move',ids:[other],to:'cancel'})
  pay('人工帮工',1299);pay('人工帮工',1001,shift(day,-1))
  audit(b)
  const actual=summarize(buildLedger(b))
  assert.equal(actual.pending,1)
  assert.equal(actual.orders,0)
  assert.equal(actual.profit,-2300)
  assert.equal(summarize(buildLedger(b,true)).profit,total(b.orders.find(x=>x.id===id)).profit-2300)
  assert.equal(groupRows(buildLedger(b),'store').get(0).profit,-1001)
})
test('前期等天数覆盖闰日，保留仅前期的门店，交叉查看不重分摊',()=>{
  assert.deepEqual(previousRange('2024-03-01','2024-03-02'),['2024-02-28','2024-02-29'])
  assert.equal(previousRange('2000-01-01','2099-12-31'),null)
  assert.throws(()=>previousRange('2024-02-30','2024-03-05'))
  const {b,add,pay,finish}=sample(),prev=shift(day,-1)
  finish(add(2,'paid'),add(3,'paid',prev))
  pay('营销推广',501);pay('人工帮工',325,prev)
  const lines=buildLedger(b),a=compareRows(lines,'store',[day,day],[prev,prev])
  assert.equal(a.list.length,2)
  assert.equal(a.list.find(x=>x.id===3).delta,-a.before.profit)
  assert.equal(a.list.find(x=>x.id===2).b,undefined)
  const f=compareRows(lines,'product',[prev,day],null,{dim:'store',id:2})
  assert.equal(f.now.profit,a.now.profit)
  assert.equal(f.now.shared,501)
  audit(b)
})
test('同站序与返程方式跨日期车辆归为同线，调整方向、仓或返程分开',()=>{
  const t={depot:'仓库',stops:[1,2],back:false}
  assert.equal(routeKey(t),routeKey({...t,vehicle:'五菱',id:10}))
  for(const change of [{back:true},{depot:'二号仓'},{stops:[2,1]}])assert.notEqual(routeKey(t),routeKey({...t,...change}))
})
test('按分分配，零权重、尾差和大金额精确守恒',()=>{
  assert.deepEqual(distribute(2,[0,0,0]),[1,1,0])
  assert.deepEqual(distribute(1,[1,2,2]),[0,1,0])
  assert.deepEqual(distribute(7,[0,1,2]),[0,2,5])
  assert.equal(sum(distribute(1999999999999,[1e12,1e12,3]),n=>n),1999999999999)
})
