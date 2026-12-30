import {test} from 'node:test'
import assert from 'node:assert/strict'
import {answer,addresses,sites,domain,ttl} from '../src/region-dns.mjs'
import {vmConfig,vmLab} from '../tools/vm.mjs'
function question(name=domain,kind=1){
  const head=Buffer.from([7,17,1,0,0,1,0,0,0,0,0,0])
  const labels=name.split('.').map(s=>Buffer.from(String.fromCharCode(s.length)+s))
  return Buffer.concat([head,...labels,Buffer.from([0,0,kind,0,1])])
}
test('三地配置为独立网段，不与局域网演练共用端口和磁盘',()=>{
  for(const x of sites){
    const b=vmConfig(x.id,31186,'a'.repeat(64),'b'.repeat(32))
    const env=b.toString().split('\n')
    assert.ok(env.includes('HOST_IP='+x.ip)&&env.includes('XLX_REGION=1'))
    assert.ok(env.includes('PREFIX='+x.ip.slice(0,-3)))
  }
  assert.equal(vmLab('xlx-regions').base,31186)
  assert.equal(vmLab('xlx-regions-qaab').base,32186)
  assert.throws(()=>vmLab('xlx-regions-prod'))
  assert.throws(()=>vmLab('xlx-regions').ops('disconnect','gateway'))
})
test('DNS 只发布已就绪且地址与机房匹配的多活站点',async()=>{
  const s={active:true,nodes:sites.map(x=>({id:x.id,machine:{ip:x.ip},up:true})),gateway:{rows:sites.map(x=>({id:x.gateway,up:true}))}}
  const ips=sites.map(x=>x.ip)
  assert.deepEqual(addresses(s),ips)
  const a=await answer(question(),async()=>addresses(s))
  assert.equal(a.readUInt16BE(6),3)
  for(let i=0;i<3;i++)assert.equal(a.subarray(question().length+16*i+12,question().length+16*i+16).join('.'),ips[i])
  s.gateway.rows[0].up=false
  assert.deepEqual(addresses(s),ips.slice(1))
  s.nodes[1].up=false
  assert.deepEqual(addresses(s),ips.slice(2))
  s.nodes[2].machine.ip='127.0.0.1'
  assert.deepEqual(addresses(s),[])
  assert.deepEqual(addresses({...s,active:false}),[])
})
test('权威 A 应答保留编号，短 TTL，无递归和额外记录',async()=>{
  const q=question(domain.toUpperCase())
  q.writeUInt16BE(1,10)
  const packet=Buffer.concat([q,Buffer.from([0,0,41,4,208,0,0,0,0,0,0])])
  const a=await answer(packet,async()=>sites[0].ip)
  assert.equal(a.readUInt16BE(0),q.readUInt16BE(0))
  assert.equal(a.readUInt16BE(2),0x8500)
  assert.equal(a.readUInt16BE(6),1)
  assert.equal(a.readUInt16BE(10),0)
  assert.equal(a.readUInt32BE(q.length+6),ttl)
  assert.equal(a.subarray(-4).join('.'),sites[0].ip)
})
test('无多数、地址无效或读取失败返回 SERVFAIL，禁止把域外内容转发',async()=>{
  for(const get of [()=>'',()=>null,()=> '127.0.0.1',()=>{throw Error('quorum')} ]){
    const a=await answer(question(),get)
    assert.equal(a.readUInt16BE(6),0)
    assert.equal(a[3]&15,2)
  }
  let called=false
  const run=q=>answer(q,()=>{called=true;return sites[0].ip})
  assert.equal((await run(question('invalid.test')))[3]&15,5)
  assert.equal((await run(question(domain,28))).readUInt16BE(6),0)
  const q=question()
  for(let i=0;i<q.length;i++)assert.equal(await run(q.subarray(0,i)),undefined)
  q[12]=192
  assert.equal(await run(q),undefined)
  assert.equal(called,false)
})
import {area} from '../src/site-area.mjs'
import {createBalance,choose} from '../deploy/regions/balance.mjs'
test('位置来自门店坐标或地址，未知位置保留自动分流',()=>{
  assert.equal(area({lat:28.87,lng:105.4}),'a')
  assert.equal(area({lat:31.22,lng:121.52},'成都'),'b')
  assert.equal(area(null,'广东省深圳市'),'c')
  assert.equal(area({lat:999,lng:0},'泸州'),'a')
  assert.equal(area(null,'泰安街道'),'')
  assert.equal(area(null,'泰安街道','泰安自提点'),'a')
  assert.equal(area(null,'黄舣镇'),'a')
  assert.equal(area(null,'上海市黄浦区','黄舣镇店'),'b')
  assert.equal(area(null),'')
})
function healthy(){
  const b=createBalance()
  for(const x of b.rows){
    for(let i=0;i<2;i++)b.update(x,{cpu:15,rtt:10,pending:0})
  }
  b.reconcile(['a','b','c'])
  return b
}
test('就近、延迟、CPU、并发、排队和小幅抖动均影响接入选择',()=>{
  const {rows}=healthy()
  for(const x of rows)assert.equal(choose(rows,x.id),x)
  for(const k of ['cpu','rtt','inflight','pending']){
    const before=rows[0][k]
    rows[0][k]=96
    assert.notEqual(choose(rows,'a','a').id,'a')
    rows[0][k]=before
  }
  rows[0].rtt=51
  assert.equal(choose(rows,'a','a').id,'a')
  rows[0].ready=false
  assert.equal(choose(rows,'a','a').id,'c')
})
test('流量按成功与失败分别累计，接管后记录保留，不保存用户身份',()=>{
  const b=healthy()
  const q=b.begin(1,'a')
  q.finish(false);q.finish(true)
  b.update(b.rows[0],null)
  b.reconcile(['a','b','c'])
  const p=b.begin(1,'a')
  assert.equal(p.id,'c')
  p.finish(true)
  const s=b.summary()
  assert.equal(s.events[0].reason,'故障接管')
  assert.equal(s.rows[0].errors,1)
  assert.equal(s.rows[0].inflight,0)
  assert.equal(s.rows[0].total,1)
  assert.equal(s.rows[2].kinds[1],1)
  const t=createBalance(s)
  assert.equal(t.summary().rows[2].total,1)
  assert.equal(t.summary().events[0].from,'a')
  assert.equal(t.begin(1,'a'),undefined)
})
test('恢复后连续两次健康才能接入，无定位流量向低压力机房倾斜，失去多数不再选点',()=>{
  const b=healthy(),a=b.rows[0]
  b.update(a,null)
  b.update(a,{cpu:15,pending:0,rtt:10})
  b.reconcile(['a','b','c'])
  assert.equal(a.ready,false)
  b.update(a,{cpu:95,pending:0,rtt:10})
  b.reconcile(['a','b','c'])
  for(let i=0;i<180;i++)b.begin(2,'').finish(true)
  assert.ok(a.total>0&&a.total<b.rows[1].total/3&&b.rows[2].total>0)
  b.reconcile([])
  assert.equal(b.begin(2,'b'),undefined)
})

import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
test('微信模拟端参考自提点并保留会话，手动城市只在三地演练生效',async()=>{
  const script=readFileSync(new URL('../wechat/miniprogram/app.js',import.meta.url),'utf8')
  for(const port of [31189,5189]){
    const config={baseURL:'http://127.0.0.1:'+port,mode:'mock',book:'demo'}
    const calls=[],storage=new Map()
    let app
    const wx={getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),
      request(q){
        calls.push(q)
        const data=q.url.endsWith('/login')?{session:'local-token',end:Date.now()+360000}:{stores:[{id:2,zone:'b'}]}
        q.success({statusCode:200,data})
      }}
    runInNewContext(script,{wx,App:a=>{app=a},require:()=>config})
    await app.call('store','points')
    await app.call('store','list',{store:2})
    assert.equal(calls.at(-1).header['X-XLX-Zone'],port===31189?'b':undefined)
    app.cfg.testCity='深圳'
    await app.customer('browse',{point:2})
    assert.equal(calls.at(-1).header['X-XLX-Zone'],port===31189?'c':undefined)
    assert.equal(calls.at(-1).header.Authorization,'Bearer local-token')
    assert.equal(calls.filter(x=>x.url.endsWith('/login')).length,1)
  }
})
