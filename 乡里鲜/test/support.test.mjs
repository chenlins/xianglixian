import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {demo,change,total,dateStr} from '../src/public/domain.js'
import {portal,reconcile,previous} from '../src/portal.mjs'
import {support} from '../src/support.mjs'
import {miniAPI} from '../src/wechat.mjs'
const book='demo'
const sample={line:0,qty:2,note:'两枚破了',reason:'refund'}
function fixture(t){
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  sql.exec("CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER); INSERT INTO books VALUES('demo',3),('live',1)")
  const requests=support(sql),db=demo(),token=randomUUID()
  const call=(role,a)=>portal(db,role,book,{rev:3,...a},()=> 'test-key',3,true,requests).data
  const user=(op='browse',a={})=>call('customer',{op,token,...a})
  const clerk=(op='list',a={})=>call('store',{op,store:1,...a})
  const {submitted:id}=user('submit',{nonce:randomUUID(),store:1,date:dateStr(),name:'试用顾客',phone:'18000001111',community:'本地小区',sum:3360,items:[{kind:'egg',label:'盒',count:2,size:10,price:1680}]})
  const o=db.orders[0]
  const admin=a=>{
    const before=previous(db),old={id,net:total(o).net}
    requests.guard(book,a)
    change(db,a);reconcile(db,before)
    requests.onChange(book,db,a,old)
  }
  const move=to=>admin({op:'move',ids:[id],to})
  const apply=(a={})=>user('apply',{...sample,id,...a})
  const report=(a={})=>clerk('report',{...sample,id,reason:'missing',note:'到货少两枚',...a})
  const act=(requestId,state,note='已核实')=>requests.action(book,{requestId,state,note})
  const rows=()=>requests.rows(book)
  return {id,o,sql,requests,db,user,clerk,admin,move,apply,report,act,rows}
}
test('未收款、跨用户、跨门店、旧版本、数量和说明校验',t=>{
  const {id,apply,move,report,rows}=fixture(t)
  assert.throws(()=>apply(),/状态/)
  move('paid')
  for(const a of [{qty:0},{qty:0.5},{qty:21},{note:' '},{note:'x'.repeat(201)},{reason:'constructor'},{line:2},{rev:2},{token:randomUUID()}])assert.throws(()=>apply(a))
  assert.throws(()=>report())
  move('packed')
  assert.throws(()=>report({store:2}))
  assert.throws(()=>report({rev:2}))
  assert.equal(rows().length,0)
  assert.equal(apply().orders[0].id,id)
})
test('两端各自一笔申请，单据、库存和成本不变，记录按账本和来源隔离',t=>{
  const {db,apply,report,move,rows,user,clerk,requests,id}=fixture(t)
  move('paid');move('packed')
  const before=structuredClone(db)
  apply();report()
  assert.throws(()=>apply(),/已有/)
  assert.throws(()=>report(),/已有/)
  assert.equal(rows().length,2)
  assert.deepEqual(requests.rows('live'),[])
  assert.deepEqual(db,before)
  assert.deepEqual(user().orders[0].requests.map(x=>x.source),['customer'])
  assert.deepEqual(clerk().orders.find(x=>x.id===id).requests.map(x=>x.source),['store'])
  assert.deepEqual(user('browse',{token:randomUUID()}).orders,[])
})
test('撤回只能由原渠道在受理前进行，允许重新申请，拒绝无说明办结',t=>{
  const {id,move,apply,rows,user,clerk,act}=fixture(t)
  move('paid');move('packed');apply()
  const requestId=rows()[0].id
  assert.throws(()=>clerk('withdraw',{id,requestId}))
  assert.throws(()=>user('withdraw',{id,requestId,token:randomUUID()}))
  user('withdraw',{id,requestId})
  assert.equal(rows()[0].state,'withdrawn')
  apply({reason:'other'})
  const second=rows()[0].id
  assert.throws(()=>act(second,'done'))
  act(second,'working')
  assert.throws(()=>user('withdraw',{id,requestId:second}))
  assert.throws(()=>act(second,'done',' '))
  act(second,'done')
  assert.throws(()=>act(second,'working'))
})
test('异常拦截到货、后台强制交付、凭码及扫码核销，撤回或处理后恢复',t=>{
  const {id,move,report,rows,user,clerk,act}=fixture(t)
  move('paid');move('packed');report()
  assert.throws(()=>clerk('arrive',{ids:[id]}),/异常/)
  assert.throws(()=>move('done'),/异常/)
  assert.throws(()=>move('paid'),/异常/)
  clerk('withdraw',{id,requestId:rows()[0].id})
  clerk('arrive',{ids:[id]})
  const {ticket,code}=user().orders[0]
  assert.ok(ticket&&code)
  report()
  const r=rows()[0]
  act(r.id,'working')
  const held=user().orders[0]
  assert.ok(held.blocked&&!held.code&&!held.ticket)
  assert.throws(()=>clerk('find',{ticket}),/异常/)
  assert.throws(()=>clerk('pickup',{id,code}),/异常/)
  act(r.id,'done')
  assert.equal(clerk('find',{ticket}).match.id,id)
  clerk('pickup',{id,code})
  assert.equal(user().orders[0].status,'done')
})
test('破损退款只记一次，办结不重复退款，回传处理金额与剩余可申请量',t=>{
  const {id,move,apply,user,admin,act,rows,o,db}=fixture(t)
  move('paid');apply()
  const r=rows()[0]
  act(r.id,'working')
  assert.throws(()=>act(r.id,'done'),/登记/)
  admin({op:'service',id,kind:'damage',index:0,qty:2,amount:336,note:'破损'})
  const before=structuredClone(db)
  act(r.id,'done')
  const order=user().orders[0]
  assert.equal(total(o).net,3024)
  assert.equal(order.options[0].max,18)
  assert.match(order.requests[0].events.at(-2).note,/退回 ¥3\.36/)
  assert.deepEqual(db,before)
  assert.throws(()=>apply({qty:19}))
})
test('退差价及待发登记不能代替补发，实际发出才能办结',t=>{
  const {id,o,move,apply,admin,act,rows}=fixture(t)
  move('paid');apply({reason:'replace'})
  const r=rows()[0];act(r.id,'working')
  admin({op:'refund',id,amount:100})
  admin({op:'service',kind:'resend',action:'register',id,index:0,qty:2,note:'下次补两枚'})
  assert.throws(()=>act(r.id,'done'),/登记/)
  admin({op:'service',id,caseId:1,action:'send',ship:{lot:o.lines[0].lot}})
  act(r.id,'done')
  assert.match(rows()[0].events.at(-2).note,/补发/)
})
test('全退自动结束交付和两端申请',t=>{
  const {move,id,apply,report,rows,admin,requests}=fixture(t)
  move('paid');move('packed');apply();report()
  admin({op:'refund',id,amount:3360})
  assert.deepEqual(rows().map(x=>x.state),['done','done'])
  assert.equal(requests.blocked(book).size,0)
})
test('申请记录可无损往返，伪造状态、缺单、过量和重复恢复全部回滚',t=>{
  const {move,apply,rows,db,sql,requests}=fixture(t)
  move('paid');apply()
  const copy=JSON.parse(JSON.stringify(rows()))
  const restore=list=>{
    sql.exec('BEGIN')
    try{requests.restore(book,db,list);sql.exec('COMMIT')}
    catch(e){sql.exec('ROLLBACK');requests.invalidate(book);throw e}
  }
  restore(copy)
  assert.deepEqual(rows(),copy)
  for(const extra of [{state:'done'},{events:[]},{orderId:-1},{quantity:21000},{id:2}]){
    assert.throws(()=>restore([...(extra.id?copy:[]),{...copy[0],...extra}]))
    assert.deepEqual(rows(),copy)
  }
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[])
})
test('微信测试配置重新读取，空密钥不发网络请求，演示会话不能进入正式账本',async()=>{
  const settings={appid:'wx1234567890abcdef',secret:'',live:false}
  let calls=0
  const api=miniAPI(()=>settings,()=>({orders:[]}),async()=>{calls++;return {ok:true,json:async()=>({openid:'synthetic'})}})
  const req={mode:'wechat',book,code:'test-code',appid:settings.appid}
  await assert.rejects(()=>api('/wx/login',req),/AppSecret/)
  assert.equal(calls,0)
  settings.secret='fixture-only'
  const auth=await api('/wx/login',req)
  assert.equal(calls,1)
  assert.doesNotMatch(JSON.stringify(auth),/fixture-only|synthetic/)
  await assert.rejects(()=>api('/wx/customer',{...req,book:'live'},'Bearer '+auth.session),/登录/)
  await assert.rejects(()=>api('/wx/login',{...req,book:'live'}),/正式/)
})

test('实际补发分次累计，同一申请未足量不能办结，进度可恢复',t=>{
  const {move,id,o,apply,admin,rows,act,requests,db,user}=fixture(t)
  move('paid');apply({reason:'replace'})
  const requestId=rows()[0].id
  const send=()=>admin({op:'service',id,kind:'resend',index:0,qty:1,action:'send',ship:{lot:o.lines[0].lot},note:'补一枚'})
  send()
  assert.equal(rows()[0].remaining,1)
  assert.match(user().orders[0].requests[0].events.at(-1).note,/1\/2枚/)
  assert.throws(()=>act(requestId,'done'),/足量/)
  const saved=structuredClone(rows())
  requests.restore(book,db,saved)
  assert.equal(rows()[0].remaining,1)
  send()
  assert.equal(rows()[0].remaining,0)
  act(requestId,'done')
  assert.equal(rows()[0].handled,2)
})
test('退一盒按十枚匹配顾客申请，不能重复记账',t=>{
  const {move,id,apply,admin,rows,act,db}=fixture(t)
  move('paid');apply({qty:10})
  admin({op:'returnItems',id,items:[{index:0,qty:1,restock:true}],materials:[],note:'整盒退回',amount:1680})
  assert.equal(rows()[0].handled,10)
  const before=structuredClone(db)
  act(rows()[0].id,'done')
  assert.deepEqual(db,before)
})
test('只退差价不能自动办结商品退款，处理一枚破损后仍差一枚',t=>{
  const {move,id,apply,admin,rows,act}=fixture(t)
  move('paid');apply()
  const requestId=rows()[0].id
  act(requestId,'working')
  admin({op:'refund',id,amount:200})
  assert.equal(rows()[0].handled,0)
  admin({op:'service',id,index:0,qty:1,kind:'damage',amount:158,note:'一枚破损'})
  assert.equal(rows()[0].remaining,1)
  assert.throws(()=>act(requestId,'done'),/足量/)
})
