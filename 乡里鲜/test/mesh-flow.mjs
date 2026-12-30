import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {balanceRows} from '../src/public/stock.js'
import {dateStr} from '../src/public/domain.js'

export async function exercise({regional,base,ops,observer,compose,gateDrill,preview=async()=>{}}){
  const url=i=>'http://127.0.0.1:'+(base+i)
  const raw=(i,path,p,token,zone)=>fetch(url(i)+path,{method:p?'POST':'GET',headers:{origin:url(i),...(zone?{'x-xlx-zone':zone}:{}),
    'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{}),...(i===3?{'x-xlx-client':'miniprogram'}:{})},
    body:p?JSON.stringify(p):undefined,signal:AbortSignal.timeout(18000)})
  async function call(i,path,p,token,status=200,zone){
    const r=await raw(i,path,p,token,zone)
    const v=await r.text()
    if(regional&&r.status===200){
      const site=r.headers.get('x-xlx-site')
      assert.ok(['a','b','c'].includes(site),path)
      assert.equal(r.headers.get('x-xlx-node'),site,path)
      assert.equal(r.headers.get('x-xlx-executor'),site,path)
      assert.equal(r.headers.get('x-xlx-writer'),site,path)
    }
    assert.equal(r.status,status,path+' '+r.status+' '+(r.status>=400?v.slice(0,160):''))
    return JSON.parse(v)
  }
  const wait=async (fn,timeout=55000)=>{
    const until=Date.now()+timeout
    while(Date.now()<until){
      try{const s=await observer();if(s.active&&fn(s))return s}catch{}
      await sleep(450)
    }
    throw Error('多数派未在时限内就绪')
  }
  const full=()=>wait(s=>s.nodes.every(n=>n.matched))
  const start=await full()
  const edges=new Set()
  for(let i=0;i<45&&edges.size<3;i++){
    const r=await raw(0,'/health')
    if(r.ok)edges.add(r.headers.get('x-xlx-node'))
    await r.arrayBuffer()
    if(i%3===2)await sleep(550)
  }
  assert.deepEqual([...edges].sort(),['a','b','c'])
  const password=randomUUID()
  const initial=await call(0,'/session',{action:'state'})
  assert.ok(initial.setup&&initial.mesh,'仅限新建的隔离测试组')
  const owner=(await call(0,'/session',{action:'setup',name:'演练店主',login:'owner',password})).token
  const admin=(path,p)=>call(0,path,p,owner)
  const access=await admin('/access/live')
  assert.deepEqual(Object.values(access.ports),[base,base+1,base+2,base+3])
  const snap=()=>admin('/api/demo')
  const team=(action,args={})=>admin('/team',{action,...args})
  await team('role',{name:'单店测试',rights:{orders:'rcu',dispatch:'ru',counter:'ru',customers:'r',products:'r',after:'ru'}})
  const role=(await team('list')).roles.find(r=>r.name==='单店测试')
  const credentials={login:'member1',password:randomUUID()}
  await team('user',{role:role.id,book:'demo',stores:[1],name:'单店员工',...credentials})
  const tmp=(await call(0,'/session',{action:'login',...credentials})).token
  const old=credentials.password
  credentials.password=randomUUID()
  await call(0,'/session',{action:'password',old,password:credentials.password},tmp)
  const restricted=(await call(0,'/session',{action:'login',...credentials})).token
  if(regional){
    await call(0,'/regions',{},restricted,403)
    await call(0,'/regions',{},null,401)
    assert.ok(initial.regions)
  }
  await call(0,'/mesh',{},restricted,403)
  await call(0,'/mesh',{},null,401)
  assert.equal((await admin('/mesh',{})).leader,start.leader)
  const shop={store:1,op:'staffLogin',...credentials}
  const webShop=(p,status)=>call(2,'/api/demo',p,null,status)
  const web=(await webShop(shop)).staffToken
  const wx=(path,p={},auth,status=200)=>call(3,'/wx/'+path,{book:'demo',mode:'mock',...p},auth,status)
  const customer=(await wx('login')).session
  const store=(await wx('login')).session
  const staff=(await wx('store',shop,store)).staffToken
  const buy=(op,p={},zone)=>call(3,'/wx/customer',{book:'demo',mode:'mock',op,...p},customer,200,zone)
  const who=randomUUID()
  const visit=(op,p={})=>call(1,'/api/demo',{op,token:who,...p})
  const sessions=async()=>{
    assert.ok((await admin('/session',{action:'state'})).user.owner)
    await webShop({op:'list',store:1,staffToken:web})
    await webShop({op:'list',store:2,staffToken:web},403)
    await wx('store',{op:'list',store:1,staffToken:staff},store)
    await visit('browse')
    await buy('browse')
    await call(0,'/api/demo',null,tmp,401)
  }
  const stock=b=>balanceRows(b).filter(l=>l.kind==='egg').reduce((v,l)=>v+l.qty,0)
  const before=stock((await snap()).db)
  const p={date:dateStr(),store:1,name:'独立集群',community:'模拟小区',phone:'18000001111',
    nonce:(await buy('browse')).nextNonce,sum:3360,items:[{kind:'egg',count:2,label:'盒',size:10,price:1680}]}
  const submitted=regional?await Promise.all(['a','b','c'].map(zone=>buy('submit',p,zone))):[await buy('submit',p)]
  const id=submitted[0].submitted
  assert.ok(id&&submitted.every(x=>x.submitted===id))
  const selected={id,amount:3360}
  const pay=await buy('payPrepare',selected)
  const args={...selected,number:pay.number}
  if(regional){
    const payments=await Promise.all(['a','b','c'].map(zone=>buy('payMock',args,zone)))
    assert.ok(payments.every(x=>x.number===args.number&&x.status===payments[0].status))
    console.log('三地并发确认同一支付单，返回相同支付单号和状态')
  }else await buy('payMock',args)
  if(regional)console.log('首次下单从三地并发提交，返回相同订单号')
  await sessions()
  const readOrder=async()=>{const b=(await snap()).db;assert.equal(stock(b),before-20)
    assert.equal(b.orders.filter(o=>o.id===id).length,1)
    assert.equal(b.funds.events.filter(e=>e.ref===pay.number).length,1)
    return b.orders.find(o=>o.id===id)
  }
  assert.equal((await readOrder()).status,'paid')
  console.log('三个入口后端轮询，店主、网页门店、微信顾客和微信门店会话已建立，收款 33.60 元')
  if(gateDrill)return gateDrill({sessions,admin,readOrder,buy,id,p,args,password,snap,raw,ownerToken:owner})
  const stop=start.leader
  await ops('kill',stop)
  const after=await wait(s=>s.leader!==stop&&s.epoch>start.epoch&&s.nodes.filter(n=>n.up).length===2)
  await sessions()
  assert.equal((await buy('submit',p)).submitted,id)
  await admin('/api/demo',{op:'refund',id,amount:360,rev:(await snap()).rev})
  let refunded=false
  for(let i=0;i<30&&!refunded;i++){await sleep(350);refunded=(await readOrder()).returned===360}
  assert.ok(refunded,'退款未入账')
  console.log('整机强制结束',stop,'→',after.leader,'原会话可用，余两机退款 3.60 元')
  await preview('单机离线',password)
  await ops('recover',stop)
  const joined=await full()
  const lost=joined.leader
  await ops('disconnect',lost)
  const split=await wait(s=>s.leader!==lost&&s.epoch>joined.epoch&&!s.nodes.find(n=>n.id===lost).up)
  await sessions()
  await admin('/wxpay/demo',{action:'replay',...args})
  const refund=(await admin('/wxpay/demo',{action:'list'})).rows.find(x=>x.kind==='refund')
  await admin('/wxpay/demo',{action:'replay',...refund})
  assert.equal((await readOrder()).returned,360)
  assert.equal((await snap()).db.funds.events.filter(x=>x.ref===refund.number).length,1)
  console.log('主机断网',lost,'→',split.leader,'重发付款及退款回调，库存和资金均未重复')
  const another=split.nodes.find(n=>n.id!==lost&&n.id!==split.leader).id
  const next={...p,nonce:(await buy('browse')).nextNonce}
  const other=(await buy('submit',next)).submitted
  assert.ok(other&&other!==id)
  const second=await buy('payPrepare',{id:other,amount:3360})
  await buy('payMock',{id:other,amount:3360,number:second.number})
  const recheck=async()=>{
    const b=(await snap()).db
    assert.equal(stock(b),before-40)
    assert.equal(b.orders.find(o=>o.id===other).status,'paid')
    assert.equal(b.orders.find(o=>o.id===id).returned,360)
    for(const ref of [pay.number,second.number,refund.number])assert.equal(b.funds.events.filter(x=>x.ref===ref).length,1)
  }
  await recheck()
  console.log('断网后原顾客再次下单并支付 33.60 元，订单和流水唯一')
  const rev=(await snap()).rev
  await ops('kill',another)
  await sleep(5300)
  const failed=await raw(0,'/api/demo',{op:'save',k:'suppliers',rev,p:{name:'禁止少数派写入'}},owner).catch(()=>null)
  assert.ok(!failed||failed.status>=500)
  await ops('recover',another)
  await wait(s=>s.leader!==lost)
  await ops('recover',lost)
  await full()
  await sessions()
  assert.ok(!(await snap()).db.suppliers.some(x=>x.name==='禁止少数派写入'))
  await recheck()
  await preview('独立集群运行',password)
  await wx('logout',{},customer)
  await webShop({op:'staffLogout',staffToken:web,store:1})
  const leader=(await full()).leader
  await ops('kill',leader)
  await wait(s=>s.leader!==leader)
  await wx('customer',{op:'browse'},customer,401)
  await webShop({op:'list',store:1,staffToken:web},403)
  await wx('store',{op:'list',store:1,staffToken:staff},store)
  await ops('recover',leader)
  await recheck()
  const done=await full()
  console.log('仅一台停写、重新追平、退出不复活、未退出仍有效，版本',done.seq,'任期',done.term)
  compose(['stop','--timeout','8','xlxa','xlxb','xlxc'])
  compose(['start','xlxa','xlxb','xlxc'])
  const cold=await wait(s=>s.epoch>done.epoch&&s.nodes.every(n=>n.matched))
  assert.ok(cold.seq>=done.seq)
  await sleep(1500)
  await recheck()
  await wx('customer',{op:'browse'},customer,401)
  await wx('store',{op:'list',store:1,staffToken:staff},store)
  console.log('三台全停再启动，数据持久化、原门店会话及顾客退出状态核对通过')
}
