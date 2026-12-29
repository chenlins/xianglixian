import {test} from 'node:test'
import assert from 'node:assert/strict'
import {dateStr,shift,fresh,change,restoreBook,total} from '../src/public/domain.js'
import {buildLedger,summarize} from '../src/public/profit.js'
import {channelStats} from '../src/public/channelstats.js'
import {nativeCodes,promoImage} from '../src/promotion.mjs'
import {restrict,staffView} from '../src/work.mjs'
const day=dateStr(),prev=shift(day,-1)
function env(){
  const b=fresh(),act=a=>change(b,a,true)
  const save=(k,p,id)=>act({op:'save',k,p,id})
  save('suppliers',{name:'黄舣'})
  save('stores',{name:'甲店',rate:700,piece:30})
  const add=(name,code,store=0)=>act({op:'channel',p:{name,kind:store?'门店推荐':'微信群',code,store,note:'内部',active:true}})
  add('A','D0123456789ab',2);add('B','D000000000000')
  const [y,x]=b.channels
  const order=(c,date=day,customerId=0,finish=true)=>{
    save('orders',{customer:'某某',date,origin:c.id,customerId,store:2,status:'paid',lines:[{kind:'chicken',qty:1,cost:7500,price:12000,batch:'TJ',supplier:1}]})
    const id=b.orders[0].id
    if(finish)for(const to of ['packed','done'])act({op:'move',ids:[id],to})
    return b.orders[0]
  }
  const fee=(c,amount,date=day,id)=>save('expenses',{date,category:'营销推广',amount,channel:c.id,note:'传单'},id)
  const report=(c,open=false,from=prev,to=day)=>channelStats(b,[],from,to,open).find(r=>r.id===c.id)
  return {b,act,save,add,order,fee,report,x,y}
}
test('渠道码不可换店或重用，停用保留历史，新客不可使用停用渠道，旧客户编辑不丢来源',()=>{
  const {b,act,save,add,x,order,report}=env()
  assert.throws(()=>add('再来',x.code))
  assert.throws(()=>act({op:'channel',id:x.id,p:{...x,kind:'微信群',store:0}}))
  assert.throws(()=>act({op:'delete',k:'stores',id:2}))
  const o=order(x)
  act({op:'channel',id:x.id,p:{...x,name:'门店推荐 A',active:false,code:'其他'}})
  assert.equal(b.channels[1].code,x.code)
  assert.throws(()=>order(x))
  save('customers',{name:'甲'},o.customerId)
  assert.equal(b.customers[0].origin,x.id)
  assert.equal(report(x).net,12000)
  assert.equal(restoreBook(b).customers[0].origin,x.id)
})
test('同日多单不算复购，首次付款获取成本、部分退、全退与两日对比',()=>{
  const {x,order,fee,report,act}=env()
  const o=order(x,prev)
  order(x,prev,o.customerId)
  assert.equal(report(x).repeat,0)
  const id=order(x,day,o.customerId).id
  fee(x,1234)
  let r=report(x)
  assert.deepEqual([r.firstPaid,r.newPeople,r.cac,r.buyers,r.repeatRate,r.net],[1,1,1234,1,1,36000])
  assert.equal(report(x,false,day).cac,null)
  assert.equal(report(x,false,day).repeatRate,1)
  act({op:'refund',id,amount:320,lost:false})
  assert.equal(report(x).net,35680)
  act({op:'refund',id,amount:11680,lost:true})
  r=report(x)
  assert.deepEqual([r.firstPaid,r.repeat,r.refund,r.net,r.profit],[1,0,12000,24000,2*total(o).profit-7500-1234])
})
test('营销支出定向分配，无订单仍扣费用，不污染其他渠道，费用改账和撤销只记差额',()=>{
  const {b,act,x,y,order,fee,report}=env()
  const a=order(x),o=order(y)
  fee(x,101)
  const id=b.expenses[0].id
  fee(y,233,prev)
  assert.equal(report(x).profit,total(a).profit-101)
  assert.equal(report(y,false,day).profit,total(o).profit)
  assert.equal(report(y,false,prev,prev).profit,-233)
  fee(y,201,day,id)
  assert.equal(report(x).profit,total(a).profit)
  assert.equal(report(y).profit,total(o).profit-434)
  act({op:'delete',k:'expenses',id})
  assert.equal(report(y).spend,233)
  assert.deepEqual(b.funds.events.filter(e=>e.key==='expense:'+id).map(e=>e.amount),[-101,-100,201])
  restoreBook(b)
})
test('客户改绑与合并重算全部归属，待提和实际两套利润都与全店相等',()=>{
  const {b,act,save,x,y,order,fee,report}=env()
  const first=order(x),second=order(y,day,0,false)
  fee(x,251);fee(y,129)
  save('expenses',{category:'人工帮工',date:day,amount:127})
  save('customers',{name:'客户甲',origin:y.id},first.customerId)
  assert.equal(report(x).net,0)
  assert.equal(report(y).net,12000)
  assert.equal(report(y,true).net,24000)
  act({op:'merge',id:second.customerId,target:first.customerId})
  assert.equal(report(y).buyers,1)
  for(const mode of [true,false]){
    const grouped=channelStats(b,[],prev,day,mode)
    assert.equal(grouped.reduce((s,r)=>s+r.profit,0),summarize(buildLedger(b,mode)).profit)
  }
})
test('备份拒绝伪造渠道、重复编号和错误推广费用，权限受限不可操作推广',()=>{
  const {b,x,order,fee}=env()
  order(x);fee(x,101)
  const bad=f=>{const a=structuredClone(b);f(a);assert.throws(()=>restoreBook(a))}
  bad(a=>a.customers[0].origin=9999)
  bad(a=>a.channels[0].id=a.stores[0].id)
  bad(a=>a.expenses[0].channel=9999)
  bad(a=>a.expenses[0].category='其他费用')
  const u={rights:{customers:'r'},stores:null}
  assert.throws(()=>restrict(u,b,{op:'channel',p:x}))
  assert.doesNotMatch(JSON.stringify(staffView(u,{db:b,rev:1})),/0123456789ab|内部|channelStats/)
})
test('正式小程序码凭据只在服务端，演示码不能请求微信，缓存与错误处理',async()=>{
  const cfg={live:true,appid:'wx'+'0'.repeat(16),secret:'unit-test-only'}
  const code='L0123456789ab',calls=[]
  const mock=nativeCodes(async (url,{body})=>{
    calls.push([url,JSON.parse(body)])
    if(url.includes('stable_token'))return Response.json({access_token:'test',expires_in:7200})
    if(calls.length===3)return Response.json({errcode:40001})
    return new Response(Buffer.from(promoImage('live',code,5187).png.split(',')[1],'base64'))
  })
  await assert.rejects(()=>mock(cfg,'D0123456789ab'))
  assert.equal(calls.length,0)
  assert.match((await mock(cfg,code)).png,/^data:image\/png;base64,/)
  assert.equal(calls[1][1].scene,code)
  assert.equal(calls[1][1].page,'pages/shop/index')
  assert.equal(calls[1][1].env_version,'release')
  await assert.rejects(()=>mock(cfg,code),/小程序码失败/)
  assert.equal(calls.length,3)
})
