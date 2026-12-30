import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
import {exercise} from './mesh-flow.mjs'
import {reservations} from '../src/public/campaigns.js'
import {balanceRows} from '../src/public/stock.js'
import {ready,complete} from '../tools/vm.mjs'

const ids=['a','b','c']
const gatewayFor=id=>'g'+(ids.indexOf(id)+1)
const owner=s=>ids[s.gateway.rows.findIndex(g=>g.holder)]
const machine=(s,id)=>s.nodes.find(n=>n.id===id).machine
export async function exerciseVM(lab){
  const {ops,base,regional,preview=async()=>{}}=lab
  const before=await ready(lab,complete)
  for(const k of ['ip','boot','engine'])assert.equal(new Set(before.nodes.map(n=>n.machine[k])).size,3)
  async function ingress(s){
    if(regional){
      const online=s.nodes.filter(n=>n.up)
      const dest=online.map(n=>n.machine.ip).sort().join(',')
      let records,confirmations=0
      for(let i=0;i<6&&confirmations<2;i++){
        records=JSON.parse(lab.lan(['node','/opt/client.mjs','check']))
        const ok=records.every(r=>online.some(n=>n.machine.ip===r.server)?r.address===dest&&r.ttl===2:!r.address)
        confirmations=ok?confirmations+1:0
        if(!ok)console.log('等待 DNS 收敛',records)
        if(confirmations<2)await sleep(450)
      }
      assert.equal(confirmations,2,'未连续两轮确认解析结果')
      assert.equal(s.regions.address,dest)
      assert.equal(s.regions.domain,'shop.xlx.test')
      assert.equal(s.regions.confirmed,online.length)
      for(const row of records){
        if(online.some(x=>x.machine.ip===row.server)){
          assert.equal(row.address,dest)
          assert.equal(row.ttl,2)
        }else assert.equal(row.address,'')
      }
      const rows=s.regions.traffic.rows
      assert.equal(rows.filter(x=>x.ready).length,online.length)
      const seen=new Set()
      // Sampling only three requests immediately after a cold boot can
      // select the same idle site while the other two warm up.
      for(let round=0;round<12;round++){
        if(round)await sleep(600)
        for(const zone of ids){
        const r=await fetch('http://127.0.0.1:'+(base+1)+'/health',{headers:{'x-xlx-zone':zone},signal:AbortSignal.timeout(6000)})
        const edge=r.headers.get('x-xlx-site')
        assert.equal(r.status,200)
        assert.equal(r.headers.get('x-xlx-gateway'),gatewayFor(edge))
        assert.equal(r.headers.get('x-xlx-node'),edge)
        assert.ok(online.some(n=>n.id===edge))
        seen.add(edge)
        await r.arrayBuffer()
        }
        if(online.length<3||seen.size===3)break
      }
      if(online.length===3)assert.ok(seen.size>=2)
      for(const i of [0,2,3,4]){
        const r=await fetch('http://127.0.0.1:'+(base+i)+(i===4?'/status':'/health'))
        await r.arrayBuffer()
        assert.equal(r.status,i===4?403:200)
        assert.ok(online.some(n=>gatewayFor(n.id)===r.headers.get('x-xlx-gateway')))
      }
      return
    }
    const id=owner(s)
    assert.ok(id)
    assert.equal(s.gateway.rows.filter(g=>g.holder).length,1)
    const ports=await Promise.all([0,1,2,3,4].map(async i=>{
      const r=await fetch('http://127.0.0.1:'+(base+i)+(i===4?'/status':'/health'),{signal:AbortSignal.timeout(6000)})
      await r.arrayBuffer()
      assert.equal(r.status,i===4?403:200)
      assert.equal(r.headers.get('x-xlx-gateway'),gatewayFor(id))
      return r.headers.get('x-xlx-node')
    }))
    assert.ok(ports.every(v=>!v||s.nodes.find(x=>x.id===v)?.up))
    const arp=lab.lan(['ip','neigh','show','10.203.65.100','dev','xlxlan'])
    assert.ok(arp.includes('52:54:00:64:00:'+(11+ids.indexOf(id))),'实际 MAC 与租约不符 '+arp)
  }
  await ingress(before)
  if(regional){
    assert.equal(new Set(before.nodes.map(n=>n.machine.ip.split('.').slice(0,3).join('.'))).size,3)
    console.log('三机房独立内核、引擎与路由网段，DNS 实查和域名访问通过',before.regions.address)
  }else console.log('三套独立内核和 Docker 引擎，虚拟 IP 和 MAC 核对通过',before.nodes.map(n=>n.machine.engine).join(' '))
  async function gateDrill({sessions,admin,readOrder,buy,id,p,args,password,snap,raw,ownerToken}){
    async function local(i,data,zone){
      const r=await raw(i,'/api/demo',data,i===0?ownerToken:null,zone)
      const value=await r.json()
      const site=r.headers.get('x-xlx-site')
      assert.ok(ids.includes(site))
      assert.equal(r.headers.get('x-xlx-executor'),site,JSON.stringify(value.error))
      assert.equal(r.headers.get('x-xlx-node'),site)
      return {status:r.status,site,mode:r.headers.get('x-xlx-mode'),seq:Number(r.headers.get('x-xlx-commit')),value}
    }
    function purchase(zone,count){
      return local(1,{...p,token:randomUUID(),nonce:randomUUID(),op:'submit',
        sum:count*180,items:[{kind:'egg',count,label:'枚',size:0,price:180}]},zone)
    }
    async function compete(){
      const placed=new Set()
      const initial=await snap()
      let count=0
      for(let i=0;i<4&&placed.size<3;i++){
        const batch=await Promise.all(ids.filter(x=>!placed.has(x)).map(zone=>purchase(zone,1)))
        for(const a of batch){
          assert.equal(a.status,200,a.value.error)
          assert.ok(a.value.submitted)
          assert.equal(a.mode,'write')
          placed.add(a.site)
          count++
        }
        assert.equal(new Set(batch.map(x=>x.value.submitted)).size,batch.length)
        // Orders at one executor may share a commit, never across executors.
        for(const row of batch)assert.ok(batch.every(x=>x.seq!==row.seq||x.site===row.site))
      }
      assert.equal(placed.size,3,'三个机房必须各自完成订单提交')
      const qty=b=>balanceRows(b).filter(l=>l.kind==='egg').reduce((n,x)=>n+x.qty,0)
      const remain=qty(initial.db)-count
      assert.ok(remain>0)
      const responses=await Promise.all(ids.map(zone=>purchase(zone,remain)))
      const wins=responses.filter(x=>x.status===200&&x.value.submitted)
      assert.equal(wins.length,1,JSON.stringify(responses.map(r=>[r.site,r.status,r.value.error])))
      for(const a of responses.filter(x=>x.status!==200))assert.match(a.value.error,/库存/)
      const held=await snap()
      const db=held.db
      assert.equal(db.orders.length,initial.db.orders.length+count+1)
      assert.equal(qty(db),qty(initial.db),'待付款仅预占，实物库存保持不变')
      assert.equal([...reservations(db).lots.values()].reduce((n,x)=>n+x,0),qty(db))
      const accepted=db.orders.slice(0,count+1).map(x=>x.id)
      assert.ok(accepted.includes(wins[0].value.submitted))
      await admin('/api/demo',{op:'move',ids:accepted,to:'paid',rev:held.rev})
      const paid=(await snap()).db
      assert.equal(qty(paid),0)
      assert.equal(reservations(paid).lots.size,0)
      assert.ok(accepted.every(id=>paid.orders.find(x=>x.id===id).status==='paid'))
      const state=await admin('/regions',{})
      assert.ok(state.nodes.every(x=>x.writes.total>0&&x.serving))
      assert.ok(state.races.some(r=>r.attempts>0&&r.latest>r.base))
      assert.ok(state.races.every(r=>ids.includes(r.id)&&r.outcome))
      const stable=await ready(lab,complete)
      assert.ok(stable.nodes.every(x=>x.hash===stable.hash))
      assert.equal(stable.feed.shards.length,16)
      assert.ok(stable.nodes.every(x=>x.performance?.sent>0&&x.performance.received>0))
      console.log('本地写入',Array.from(placed),'抢购最后',remain,'枚，仅一单成功，库存 0，三地追平',stable.seq,'冲突记录',state.races.length)
    }
    const offline=async(cmd,target)=>{
      const prior=await ready(lab,complete)
      const started=Date.now()
      ops(cmd,target)
      const d=await ready(lab,s=>s.active&&s.leader!==target&&s.gateway.active&&owner(s)!==target&&
        s.nodes.filter(n=>n.up).length===2&&!s.nodes.find(n=>n.id===target).up&&
        !s.gateway.rows.find(g=>g.id===gatewayFor(target)).up)
      const elapsed=Date.now()-started
      if(prior.leader===target)assert.ok(d.epoch>prior.epoch)
      if(owner(prior)===target)assert.ok(d.gateway.epoch>prior.gateway.epoch)
      await ingress(d)
      await sessions()
      const ui=await admin(regional?'/regions':'/vm',{})
      if(regional)assert.equal(ui.regions.address,d.regions.address)
      assert.equal(ui.gateway.active,d.gateway.active)
      assert.equal(ui.leader,d.leader)
      console.log(cmd,target,elapsed+'ms','业务',prior.leader,'→',d.leader,'入口',regional?prior.gateway.active:owner(prior),'→',regional?d.gateway.active:owner(d),'原登录与五端口通过')
      return prior
    }
    const recover=async(target,old,cycle)=>{
      ops('recover',target)
      const s=await ready(lab,complete)
      assert.equal(machine(s,target).engine,machine(old,target).engine)
      assert.equal(machine(s,target).boot!==machine(old,target).boot,cycle)
      assert.ok(s.nodes.every(n=>n.hash===s.hash))
      console.log('追平',target,s.seq,cycle?'已重启，磁盘保留':'仅重连，启动标识不变')
      return s
    }
    if(regional){
      // Submit the same purchase concurrently at all three physical entry points.
      const repeated=await Promise.all(ids.map(zone=>buy('submit',p,zone)))
      assert.ok(repeated.every(r=>r.submitted===id))
      assert.equal((await readOrder()).status,'paid')
      console.log('三地并发重提同一订单，订单、收款、库存均唯一')
      await preview('三地接入',password)
      const pick=async()=>{
        const r=await fetch('http://127.0.0.1:'+(base+1)+'/health',{headers:{'x-xlx-zone':'c'},signal:AbortSignal.timeout(4000)})
        await r.arrayBuffer()
        return r.ok?r.headers.get('x-xlx-site'):''
      }
      async function expectSite(pred){
        for(let i=0;i<25;i++){
          const site=await pick().catch(()=>'')
          if(site&&pred(site))return site
          await sleep(480)
        }
        throw Error('未观察到预期的链路调度')
      }
      await expectSite(v=>v==='c')
      try{
        lab.delay('c',80)
        const other=await expectSite(v=>v!=='c')
        console.log('深圳网卡单向延迟调至 80 ms，深圳顾客分流至',other)
      }finally{lab.delay('c','reset')}
      await expectSite(v=>v==='c')
      await ready(lab,complete)
      console.log('恢复深圳链路后自动就近回切')
    }
    const first=(await ready(lab,complete)).leader
    const old=await offline('kill',first)
    assert.equal((await buy('submit',p)).submitted,id)
    const refundCommand={op:'refund',id,amount:360,rev:(await snap()).rev}
    if(regional){
      const refunds=await Promise.all(ids.map(zone=>local(0,refundCommand,zone)))
      assert.equal(refunds.filter(x=>x.status===200).length,1,JSON.stringify(refunds.map(x=>[x.status,x.value.error])))
      for(const r of refunds)assert.ok([200,400,409].includes(r.status))
      console.log('断电期间并发申请同一笔部分退款，只有一次通过',refunds.map(x=>x.status))
    }else await admin('/api/demo',refundCommand)
    let refunded=false
    for(let i=0;i<30&&!refunded;i++){await sleep(500);refunded=(await readOrder()).returned===360}
    assert.ok(refunded)
    if(regional)assert.equal((await admin('/wxpay/demo',{action:'list'})).rows.filter(r=>r.kind==='refund'&&r.parent===args.number).length,1)
    console.log('断电后模拟退款 3.60 元已入账')
    await preview('整机断电',password)
    const s=await recover(first,old,true)
    const second=regional?s.leader:owner(s)
    const old2=await offline('disconnect',second)
    if(regional){
      for(const entry of ids)assert.ok((await buy('browse',{},entry)).orders)
    }
    await admin('/wxpay/demo',{action:'replay',...args})
    const refund=(await admin('/wxpay/demo',{action:'list'})).rows.find(x=>x.kind==='refund')
    await admin('/wxpay/demo',{action:'replay',...refund})
    assert.equal((await readOrder()).returned,360)
    const stock=b=>balanceRows(b).filter(l=>l.kind==='egg').reduce((v,l)=>v+l.qty,0)
    const initial=stock((await snap()).db)
    const next={...p,nonce:(await buy('browse')).nextNonce}
    const other=(await buy('submit',next)).submitted
    assert.ok(other&&other!==id)
    const pay=await buy('payPrepare',{id:other,amount:3360})
    await buy('payMock',{id:other,number:pay.number,amount:3360})
    async function check(){
      const b=(await snap()).db
      assert.equal(stock(b),initial-20)
      assert.equal(b.orders.filter(o=>o.id===other||o.id===id).length,2)
      assert.equal(b.orders.find(o=>o.id===other).status,'paid')
      assert.equal(b.orders.find(o=>o.id===id).returned,360)
      for(const ref of [args.number,refund.number,pay.number])assert.equal(b.funds.events.filter(e=>e.ref===ref).length,1)
    }
    await check()
    console.log('入口所在主机整机断网后原顾客再次下单，模拟收款 33.60 元，回调重放未重复')
    await recover(second,old2,false)
    for(const action of ['kill','disconnect']){
      const done=action==='kill'?first:second
      for(const target of ids.filter(x=>x!==done)){
        const last=await offline(action,target)
        await check()
        await recover(target,last,action==='kill')
      }
    }
    const stable=await ready(lab,complete)
    const [x,y]=ids.filter(i=>i!==stable.leader)
    const rev=(await snap()).rev
    ops('disconnect',x)
    ops('disconnect',y)
    await sleep(8000)
    if(regional){
      const records=JSON.parse(lab.lan(['node','/opt/client.mjs','check']))
      assert.ok(records.every(x=>!x.address),'失去多数后仍在应答')
      await assert.rejects(lab.diagnostics())
    }
    await assert.rejects(admin('/api/demo',{op:'save',k:'suppliers',rev,p:{name:'禁止单机写入'}}))
    ops('recover',x)
    await ready(lab,d=>d.active&&d.gateway.active&&d.nodes.filter(n=>n.up).length===2)
    ops('recover',y)
    const final=await ready(lab,complete)
    if(regional)console.log('两机隔离时停写，重连后进入最后库存竞争测试')
    await ingress(final)
    await sessions()
    await check()
    assert.ok(!(await snap()).db.suppliers.some(v=>v.name==='禁止单机写入'))
    assert.ok(final.events.some(e=>e.from===first&&e.to!==first))
    if(regional){
      await compete()
      const traffic=final.regions.traffic
      assert.ok(traffic.events.some(e=>e.reason==='机房摘除'))
      assert.ok(traffic.rows.every(x=>x.ready&&x.total>0))
      console.log('三地请求量',traffic.rows.map(x=>x.total),'切换记录',traffic.events.length)
    }else assert.ok(final.gateway.events.some(e=>e.from===gatewayFor(second)&&e.to!==gatewayFor(second)))
    await preview('三机恢复',password)
    console.log('少数派停写、双重切换记录、订单库存和引擎持久化验证通过')
  }
  await exercise({...lab,gateDrill})
}
