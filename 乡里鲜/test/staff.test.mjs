import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {staff} from '../src/staff.mjs'
import {staffView,restrict,grants,catalog} from '../src/work.mjs'
import {change,dateStr,demo} from '../src/public/domain.js'
import {fundState} from '../src/public/funds.js'

const access=(rights,stores=null)=>({name:'经办人',rights:grants(rights,stores,true),stores})
const view=(b,u)=>staffView(u,{db:b,rev:0}).work
const shell=()=>({headers:{}})
function users(){
  const sql=new DatabaseSync(':memory:'),s=staff(sql,()=>({db:demo()}))
  const args={name:'店主',action:'setup',login:'owner',password:randomUUID()}
  const token=s.login(shell(),args).token
  const owner=s.identify({headers:{authorization:'Bearer '+token}})
  return {sql,s,args,owner}
}
test('账号初始化互斥，密码盐及密文和会话不进入成员列表、日志或账本',()=>{
  const {s,sql,args,owner}=users()
  assert.throws(()=>s.login(shell(),args))
  const secret=sql.prepare('select credential from staff_users').get().credential
  assert.ok(!secret.includes(args.password))
  const txt=JSON.stringify([s.team(owner,{action:'list'}),s.team(owner,{action:'detail',id:1})])
  assert.ok(!txt.includes(args.password)&&!txt.includes(secret))
  assert.doesNotMatch(txt,/credential|password|secret|session/)
  assert.throws(()=>s.team(owner,{action:'toggle',id:owner.id,ver:owner.ver}))
  sql.close()
})
test('权限矩阵只接受已定义的字段与操作，敏感功能显式依赖，限定范围去除全局权限',()=>{
  for(const r of [{fake:'r'},{orders:'d'},{cash:'rc'},{daily:'r'},{transfer:'ru'}])assert.throws(()=>grants(r,null,true))
  const all=Object.fromEntries(catalog.map(c=>[c.key,c.all]))
  const rights=grants(all,[1])
  assert.equal(rights.stores,'r');assert.equal(rights.payout,'r')
  assert.ok(!rights.cash&&!rights.purchase&&!rights.care&&!rights.desk&&!rights.inventory)
  const w=view(demo(),access(all))
  assert.ok(w.profit.length&&w.cash.accounts.length&&w.orders.length&&w.materials.length)
})
test('门店读取服务端重新计算授权门店的购买次数、消费及利润，排除顾客跨店备注及内部成本',()=>{
  const b=demo(),a=b.orders.find(x=>x.store===1&&x.status==='done'),other=b.orders.find(x=>x.store===2)
  other.customerId=a.customerId;other.note='其他店私密记录'
  const c=b.customers.find(c=>c.id===a.customerId)
  c.note='客户内部档案';c.visits=[{text:'另一店回访'}]
  const w=view(b,access({orders:'r',customers:'r',profit:'r',products:'r',cash:'r'},[1]))
  assert.ok(w.profit.length&&w.profit.every(r=>r.store===1))
  assert.equal(w.shops.length,1)
  assert.doesNotMatch(JSON.stringify(w),/其他店私密记录|客户内部档案|另一店回访|"cost"|"web"|"quotes"|"funds"|"cash"/)
  assert.deepEqual(w.customers.find(x=>x.id===c.id).stores,[1])
})
test('收款权限不授予退款、备份、批量跨店和改绑客户，不能自选进价或强行写入已收',()=>{
  const b=demo(),u=access({orders:'rcu'},[1]),p={customer:'试卖',date:dateStr(),store:1,status:'paid',lines:[{kind:'egg',count:1,price:1,cost:1}]}
  change(b,restrict(u,b,{op:'save',k:'orders',p}),true)
  const o=b.orders[0]
  assert.equal(o.status,'unpaid');assert.ok(o.lines[0].cost>1&&o.lines[0].price>1)
  for(const a of [{op:'refund',id:o.id},{op:'restore'},{op:'move',ids:[o.id,b.orders.find(t=>t.store!==1).id],to:'paid'},{op:'relink',id:o.id}])assert.throws(()=>restrict(u,b,a))
  const edited=restrict(u,b,{op:'save',k:'orders',id:o.id,p:{...p,customerId:99}})
  assert.equal(edited.p.customerId,o.customerId)
})
test('采购、库存、支出与账户操作使用原业务账，员工编辑商品不覆盖隐藏进价',()=>{
  const b=demo(),u=access({products:'ru',purchase:'rcu',expenses:'rcud',cash:'ru'})
  const run=a=>change(b,restrict(u,b,a),true),old=b.products[0].cost
  run({op:'product',id:b.products[0].id,p:{cost:1,price:16000}})
  assert.equal(b.products[0].cost,old)
  const day=dateStr()
  run({op:'purchase',action:'create',eta:day,lines:[{supplier:b.suppliers[0].id,kind:'egg',qty:10,cost:100}],note:''})
  const id=b.purchases[0].id
  run({op:'purchase',action:'receive',id,date:day,items:[{kind:'egg',qty:10,cost:100}],note:'',inspector:'店主'})
  assert.equal(b.purchases[0].receipts[0].inspector,u.name)
  run({op:'purchase',action:'pay',id,date:day,method:'现金',amount:1000,note:'',ref:''})
  run({op:'save',k:'expenses',p:{date:day,amount:500,category:'其他费用'}})
  assert.equal(fundState(b.funds).rows.length,2)
  run({op:'delete',k:'expenses',id:b.expenses[0].id})
  assert.equal(fundState(b.funds).rows.length,3)
  assert.throws(()=>run({op:'funds',action:'transfer'}))
  assert.ok(!view(b,u).profit)
})
test('日志隐藏凭据、保留修改前后差异、禁止应用内改删，事务回滚不残留事件',()=>{
  const {s,sql,owner}=users()
  s.log(owner,'demo','订单修改','#8',{orders:[{id:8,note:'旧'}]},{orders:[{id:8,note:'新',web:{ticket:'隐私'}}]})
  const row=s.team(owner,{action:'logs',actor:owner.id,book:'demo',search:'#8'}).rows[0]
  const log=s.team(owner,{action:'detail',id:row.id})
  assert.deepEqual(log.detail,[{field:'orders #8.note',before:'旧',after:'新'}])
  assert.throws(()=>sql.exec('DELETE FROM staff_audit'))
  assert.throws(()=>sql.exec("UPDATE staff_audit SET who='x'"))
  sql.exec('BEGIN');s.log(owner,'demo','回滚样本');sql.exec('ROLLBACK')
  assert.equal(s.team(owner,{action:'logs',search:'回滚样本'}).rows.length,0)
  sql.close()
})
test('恢复后撤销指定门店账号，旧令牌及原门店号不再有效',()=>{
  const {sql,s,owner}=users()
  const x={action:'user',role:1,login:'member',password:randomUUID(),stores:[1],book:'demo',name:'成员'}
  s.team(owner,x)
  const token=s.login(shell(),{...x,action:'login'}).token
  const req={headers:{authorization:'Bearer '+token}}
  assert.equal(s.identify(req).renew,true)
  s.revokeScopes('demo',owner)
  assert.throws(()=>s.identify(req))
  const user=s.team(owner,{action:'list'}).users[1]
  assert.deepEqual(user.stores,[]);assert.equal(user.enabled,false)
  sql.close()
})

test('质检和验收经办人由登录身份写入，门店角色无法处置全局批次',()=>{
  const b=demo(),u=access({trace:'ru'}),a={op:'quality',p:{type:'review',lot:b.lots[0].id,state:'hold',note:'核查中',actor:'其他人'}}
  change(b,restrict(u,b,a),true)
  assert.equal(b.quality.events.at(-1).actor,u.name)
  assert.throws(()=>restrict(access({trace:'ru'},[1]),b,a))
})
test('角色重置临时密码后旧密码、旧会话同时失效，员工不能查阅管理日志',()=>{
  const {sql,s,owner}=users()
  const x={action:'user',role:1,login:'member',password:randomUUID(),stores:[1],book:'demo',name:'成员'}
  s.team(owner,x)
  const auth=()=>s.login(shell(),{...x,action:'login'})
  const t=auth()
  const req={headers:{authorization:'Bearer '+t.token}},user=s.identify(req)
  assert.throws(()=>s.team(user,{action:'logs'}))
  const next=randomUUID()
  s.team(owner,{action:'reset',id:user.id,ver:user.ver,password:next})
  assert.throws(auth);assert.throws(()=>s.identify(req))
  x.password=next
  assert.equal(auth().renew,true)
  sql.close()
})
