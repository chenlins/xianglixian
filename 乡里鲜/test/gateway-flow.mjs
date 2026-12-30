import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
import {exercise} from './mesh-flow.mjs'

export async function exerciseGateways(lab){
  const {base,ops,diagnostics,observer,compose,preview=async()=>{}}=lab
  const endpoint=i=>'http://127.0.0.1:'+(base+i)
  async function waitFor(fn,ms=48000){
    const end=Date.now()+ms
    while(Date.now()<end){
      let s
      try{s=await diagnostics()}catch{}
      if(s&&fn(s.gateway,s))return s
      await sleep(350)
    }
    throw Error('等待网关超时')
  }
  const both=()=>waitFor(g=>g.active&&g.rows.every(x=>x.up))
  async function check(id){
    const seen=new Set()
    for(let i=0;i<9;i++){
      const r=await fetch(endpoint(0)+'/health',{signal:AbortSignal.timeout(3800)})
      assert.ok(r.ok)
      await r.arrayBuffer()
      assert.equal(r.headers.get('x-xlx-gateway'),id)
      seen.add(r.headers.get('x-xlx-node'))
    }
    assert.deepEqual([...seen].sort(),['a','b','c'])
    for(const i of [1,2,3,4]){
      const r=await fetch(endpoint(i)+(i===4?'/status':'/health'),{signal:AbortSignal.timeout(3800)})
      assert.equal(r.status,i===4?403:200)
      assert.equal(r.headers.get('x-xlx-gateway'),id)
      await r.arrayBuffer()
    }
    const g=(await observer()).gateway
    assert.equal(g.active,id)
    assert.equal(g.rows.filter(x=>x.holder).length,1)
  }
  const actual=(id,vip)=>compose(['exec','-T',id,'ip','-4','addr','show'],true).includes('inet '+vip+'/32')
  async function gateDrill({sessions,admin,readOrder,buy,id,p,args,password,snap}){
    for(const i of [5,6,7]){
      const r=await fetch(endpoint(i)+'/status')
      assert.equal(r.status,403)
      await r.arrayBuffer()
    }
    // Keep advancing the head while standbys fetch snapshots. Even under
    // load, an unauthorized store must still receive its exact 403.
    for(let i=0;i<6;i++){
      await Promise.all(Array.from({length:5},()=>admin('/access/live')))
      await sessions()
    }
    console.log('连续 30 次审计写入与跨店权限、会话核验通过')
    const initial=await both()
    const vip=initial.gateway.vip
    await check(initial.gateway.active)
    const status=async()=> (await admin('/mesh',{})).gateway
    const restore=async(id,expected)=>{
      ops('recover',id)
      const s=await both()
      assert.equal(s.gateway.active,expected)
      assert.ok(actual(expected,vip))
      assert.ok(!actual(id,vip))
      assert.equal(s.epoch,initial.epoch)
    }
    for(const cmd of ['kill','disconnect','cut-front']){
      const before=await both()
      const old=before.gateway.active
      const next=old==='g1'?'g2':'g1'
      const start=Date.now()
      ops(cmd,old)
      const after=await waitFor(g=>g.active===next&&!g.rows.find(x=>x.id===old).up)
      const elapsed=Date.now()-start
      assert.equal(after.epoch,initial.epoch)
      assert.equal(after.gateway.epoch,before.gateway.epoch+1)
      const event=after.gateway.events[0]
      assert.equal(event.from,old)
      assert.equal(event.to,next)
      await check(next)
      assert.ok(actual(next,vip))
      if(cmd!=='kill')assert.ok(!actual(old,vip))
      await sessions()
      assert.equal((await status()).active,next)
      assert.equal((await buy('submit',p)).submitted,id)
      await admin('/wxpay/demo',{action:'replay',...args})
      const order=await readOrder()
      assert.equal(order.status,'paid')
      console.log(cmd,old,'→',next,elapsed+'ms，五端口、轮询、凭据、唯一订单、库存和流水核对通过')
      if(cmd==='kill')await preview('单网关接管',password)
      await restore(old,next)
    }
    const g=await status()
    const standby=g.rows.find(x=>!x.holder).id
    ops('kill',standby)
    await waitFor(x=>x.active===g.active&&!x.rows.find(r=>r.id===standby).up)
    await sessions()
    assert.equal((await status()).epoch,g.epoch)
    ops('kill',g.active)
    const down=await waitFor(x=>!x.active&&x.rows.every(r=>!r.up))
    assert.equal(down.gateway.epoch,g.epoch)
    const r=await fetch(endpoint(0)+'/health',{signal:AbortSignal.timeout(1500)}).catch(()=>null)
    assert.ok(!r?.ok)
    ops('recover',standby)
    await waitFor(x=>x.active===standby)
    await restore(g.active,standby)
    await check(standby)
    assert.ok((await status()).events.some(x=>x.epoch===g.epoch))
    await sessions()
    await admin('/api/demo',{op:'refund',id,amount:360,rev:(await snap()).rev})
    let refunded=false
    for(let i=0;i<35&&!refunded;i++){
      await sleep(400)
      refunded=(await readOrder()).returned===360
    }
    assert.ok(refunded)
    const refund=(await admin('/wxpay/demo',{action:'list'})).rows.find(x=>x.kind==='refund')
    await admin('/wxpay/demo',{action:'replay',...refund})
    assert.equal((await snap()).db.funds.events.filter(x=>x.ref===refund.number).length,1)
    await preview('双网关运行',password)
    console.log('备用停机不切换、双网关离线独立监控、全恢复后原会话退款 3.60 元及回调去重、切换记录保留通过')
  }
  await exercise({...lab,gateDrill})
}
