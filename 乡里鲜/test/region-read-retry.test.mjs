import {test} from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {createBalance} from '../deploy/regions/balance.mjs'
import {createRelay} from '../deploy/regions/client.mjs'

async function listen(t,handler){
  const s=http.createServer(handler)
  s.listen(0,'127.0.0.1')
  await once(s,'listening')
  t.after(()=>{s.close();s.closeAllConnections()})
  return s.address().port
}
async function fixture(t,fault,options={}){
  const calls=[],pool=createBalance()
  for(const row of pool.rows)for(let i=0;i<2;i++)pool.update(row,{cpu:0,pending:0,rtt:1})
  pool.reconcile(options.only?['a']:['a','b','c'])
  const backend=await listen(t,async(req,res)=>{
    let raw=''
    for await(const part of req)raw+=part
    const site=req.headers['x-test-received']
    calls.push({site,raw})
    if(site==='a'||options.all){
      if(fault==='empty'){res.writeHead(200,{'content-length':0});res.end();return}
      if(fault==='reset')return req.socket.destroy()
      if(fault==='timeout')return
      if(['cut','late','big','large-ok'].includes(fault)){
        const size=fault.startsWith('big')||fault==='large-ok'?160000:64
        res.writeHead(200,{'content-length':size})
        res.write(Buffer.alloc(size-1,97))
        if(fault==='late')return
        if(fault==='large-ok')return res.end('b')
        setTimeout(()=>req.socket.destroy(),35)
        return
      }
      res.writeHead(fault)
    }
    res.end('reply-'+site)
  })
  const relay=createRelay({pool,refresh(){},readTimeout:160,send:(args,callback)=>{
    const site='abc'[Number(args.hostname.split('.')[2])-11]
    return http.request({...args,hostname:'127.0.0.1',port:backend,headers:{...args.headers,'x-test-received':site}},callback)
  }})
  const port=await listen(t,(req,res)=>relay(options.n??2,req,res))
  const url='http://127.0.0.1:'+port+(options.path||'/api/demo')
  const post=(body='{"op":"points"}')=>fetch(url,{method:'POST',body,signal:AbortSignal.timeout(5000),
    headers:{'x-xlx-zone':'a','content-type':'application/json',...options.headers}})
  return {calls,post,pool,url}
}

for(const fault of ['reset','timeout','empty',502,503,504]){
  test('只读门店查询在 '+fault+' 后只切到一个其他健康站',async t=>{
    const {calls,post,pool}=await fixture(t,fault)
    const r=await post()
    assert.equal(r.status,200)
    assert.equal(r.headers.get('x-xlx-read-attempts'),'2')
    assert.notEqual(r.headers.get('x-xlx-ingress'),'a')
    assert.equal(await r.text(),'reply-'+calls[1].site)
    assert.equal(calls.length,2)
    assert.equal(calls[0].site,'a')
    assert.equal(calls[0].raw,calls[1].raw)
    assert.equal(pool.rows[0].errors,1)
    assert.ok(pool.rows.every(x=>x.inflight===0))
  })
}
test('两站都异常、仅有一站或业务拒绝时不循环重试',async t=>{
  for(const [status,options,n,code] of [[504,{all:true},2,504],[503,{only:true},1,503],[403,{},1,403],[500,{},1,500]]){
    const {calls,post}=await fixture(t,status,options)
    const r=await post()
    await r.text()
    assert.equal(calls.length,n);assert.equal(r.status,code)
  }
})
test('同长度下单、支付和退款即使响应丢失也只发送一次',async t=>{
  for(const op of ['submit','payPrepare','payMock','refund','returnItems']){
    for(const fault of [502,503,504,'reset']){
      const {calls,post}=await fixture(t,fault)
      const body=JSON.stringify({op})
      const r=await post(body)
      await r.text()
      assert.deepEqual(calls,[{site:'a',raw:body}])
      assert.equal(r.headers.get('x-xlx-read-attempts'),null)
    }
  }
})
test('其他入口、重复键和编码不明的 POST 不重放',async t=>{
  for(const options of [{n:0},{n:1},{n:3,path:'/wx/customer'},{headers:{'content-type':'text/plain'}},{path:'/api/demo?x=1'},{headers:{'content-encoding':'gzip'}},{body:'{"op":"points","op":"submit"}'}]){
    const {calls,post}=await fixture(t,503,options)
    const r=await post(options.body)
    await r.text()
    assert.equal(calls.length,1)
  }
})
test('客户端先离开时取消待选站请求',async t=>{
  const {calls,url,pool}=await fixture(t,503)
  const c=http.request(url,{method:'POST',headers:{'content-type':'application/json','content-length':15,'x-xlx-zone':'a'}})
  c.on('error',()=>{})
  c.end('{"op":"points"}')
  for(let i=0;i<100&&!pool.rows[0].errors;i++)await wait(5)
  c.destroy()
  await wait(250)
  assert.equal(calls.length,1)
  assert.ok(pool.rows.every(x=>x.inflight===0))
})
for(const fault of ['cut','late'])test('只读查询收到 200 后正文中途'+(fault==='cut'?'断开':'超时')+'，不交付残缺响应，切换一次',async t=>{
  const {post,calls}=await fixture(t,fault)
  const reply=await post()
  const text=await reply.text()
  assert.equal(calls.length,2)
  assert.equal(reply.headers.get('x-xlx-read-attempts'),'2')
  assert.equal(text,'reply-'+calls[1].site)
})
test('大响应继续按流转发，开始交付后禁止重试',async t=>{
  const {post,calls}=await fixture(t,'big')
  await assert.rejects(async()=>{const r=await post();await r.text()})
  assert.equal(calls.length,1)
  const good=await fixture(t,'large-ok')
  const body=await (await good.post()).text()
  assert.equal(body.length,160000)
  assert.equal(body.at(-1),'b')
  assert.equal(good.calls.length,1)
})
test('下单、支付、退款在 200 后中断不重试，两个查询响应都损坏时不得交付半截内容',async t=>{
  for(const op of ['submit','payMock','refund']){
    const {post,calls}=await fixture(t,'cut')
    await assert.rejects(async()=>{const r=await post(JSON.stringify({op}));await r.text()})
    assert.equal(calls.length,1)
  }
  const {post,calls}=await fixture(t,'cut',{all:true})
  const r=await post()
  assert.equal(r.status,503)
  assert.ok((await r.json()).error)
  assert.equal(calls.length,2)
})
