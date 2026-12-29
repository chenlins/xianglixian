import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {sign,verify,generateKeyPairSync,createHash} from 'node:crypto'
import {simulation,decode,parseBill,paymentArgs,wechatGateway} from '../src/wxgateway.mjs'
import {compareBill} from '../src/payments.mjs'

test('支付和退款回调都校验原始报文、平台标识、事件类型、时间及解密密钥',()=>{
  const db=new DatabaseSync(':memory:')
  try{
    const g=simulation(db),trade={number:'P1',amount:3360},r={number:'R1',amount:360}
    g.prepay(trade)
    const payment=g.collect(trade),refund=g.refund(r,trade)
    assert.deepEqual(g.refund(r,trade),refund)
    assert.throws(()=>g.refund({number:'R2',amount:3001},trade))
    for(const [kind,data] of [['pay',payment],['refund',refund]]){
      const {raw,headers}=g.encode(kind,data,'E1')
      assert.deepEqual(decode(g.config,headers,raw,kind),{id:'E1',data})
      assert.throws(()=>decode(g.config,headers,raw+' ',kind),/验签/)
      assert.throws(()=>decode(g.config,{...headers,'wechatpay-serial':'foreign'},raw,kind),/签名/)
      assert.throws(()=>decode(g.config,{...headers,'wechatpay-timestamp':'1000000000'},raw,kind),/时间/)
      assert.throws(()=>decode(g.config,headers,raw,kind==='pay'?'refund':'pay'),/通知类型/)
      assert.throws(()=>decode({...g.config,secret:Buffer.alloc(32)},headers,raw,kind))
    }
  }finally{db.close()}
})

const csv=['商户号,微信订单号,商户订单号,交易状态,商户退款单号,微信退款单号,订单金额,申请退款金额,退款状态',
  '123456,wx1,P1,SUCCESS,0,0,33.60,0.00,','123456,wx1,P1,REFUND,R1,rf1,33.60,3.60,SUCCESS',
  '总交易单数,应结订单总金额','2,33.60'].join('\r\n')
const lines=[{number:'P1',kind:'pay',channel:'wx1',amount:3360,state:'SUCCESS'},
  {number:'R1',kind:'refund',channel:'rf1',amount:360,state:'SUCCESS'}]
test('交易账单按表头和整数分读取，排除汇总，拒绝错误商户或小数精度',()=>{
  assert.deepEqual(parseBill(csv.replaceAll('123456','\x60123456'),'123456'),lines)
  assert.throws(()=>parseBill(csv,'654321'),/商户号/)
  assert.throws(()=>parseBill(csv.replace('3.60,SUCCESS','3.600,SUCCESS'),'123456'),/金额/)
  assert.throws(()=>parseBill(csv.replace('订单金额','应结订单金额'),'123456'),/列名/)
})
test('双向对账独立发现缺失、重复、错款和资金流水异常',()=>{
  const records=lines.map(o=>({...o,status:'posted',oid:12}))
  const events=lines.map(o=>({ref:o.number,kind:'auto',amount:o.kind==='pay'?o.amount:-o.amount,key:o.kind==='pay'?'sale:12':'refund:12'}))
  assert.deepEqual(compareBill(records,lines,events),{count:2,paid:3360,refunded:360,diff:[]})
  const changes=[{...lines[0],amount:1},lines[0],{...lines[1],number:'R2'}]
  const drift=compareBill(records,changes,[...events,events[0]])
  assert.equal(drift.diff.length,5)
  assert.equal(drift.paid,1)
  assert.deepEqual(compareBill(records,[lines[0],{...lines[1],state:'PROCESSING'}],events).diff,[])
})
test('离线演练直连 API v3 请求签名、响应验签、调起支付、查单、退款及账单摘要',async()=>{
  const keys=()=>generateKeyPairSync('rsa',{modulusLength:2048})
  const merchant=keys(),platform=keys()
  const c={appid:'wx1234567891234567',mchid:'123456',serial:'AB1234',keyId:'PUB_KEY_ID_0001',origin:'https://pay.example.com',publicKey:platform.publicKey,privateKey:merchant.privateKey}
  const t={amount:3360,number:'P1',kind:'pay',expires:new Date(Date.now()+600000).toISOString(),label:'XL1'}
  const r={amount:360,number:'R1',kind:'refund'}
  let damage=false
  const send=async(url,init)=>{
    const u=new URL(url),path=u.pathname+u.search
    assert.equal(u.origin,'https://api.mch.weixin.qq.com')
    const auth=Object.fromEntries(Array.from(init.headers.Authorization.matchAll(/(\w+)="([^"]+)"/g),m=>m.slice(1)))
    const msg=[init.method||'GET',path,auth.timestamp,auth.nonce_str,init.body||'',''].join('\n')
    assert.equal(auth.mchid,c.mchid)
    assert.ok(verify('RSA-SHA256',Buffer.from(msg),merchant.publicKey,Buffer.from(auth.signature,'base64')))
    const body=JSON.parse(init.body||'{}')
    let answer
    if(path.endsWith('/jsapi')){
      assert.equal(body.amount.total,t.amount)
      assert.equal(body.payer.openid,'buyer')
      assert.equal(body.notify_url,c.origin+'/wxpay/notify/pay')
      answer={prepay_id:'test-id'}
    }else if(path.endsWith('/refunds')){
      assert.equal(body.notify_url,c.origin+'/wxpay/notify/refund')
      assert.deepEqual(body.amount,{refund:360,total:3360,currency:'CNY'})
      answer={status:'PROCESSING'}
    }else if(path.startsWith('/v3/bill/')){
      answer={download_url:u.origin+'/v3/billdownload/file?token=test',hash_type:'SHA1',hash_value:createHash('sha1').update(csv).digest('hex')}
    }else if(path.startsWith('/v3/billdownload/'))return new Response(csv+(damage?'!':''))
    else if(path.endsWith('/close'))answer=null
    else if(path.endsWith('/refunds/R1'))answer={status:'SUCCESS'}
    else if(path.endsWith('/P1?mchid=123456'))answer={trade_state:'SUCCESS'}
    else assert.fail(path)
    const raw=answer?JSON.stringify(answer):'',ts=String(Math.floor(Date.now()/1000))
    const sig=sign('RSA-SHA256',Buffer.from([ts,'nonce',raw,''].join('\n')),platform.privateKey).toString('base64')
    return new Response(answer?raw+(damage&&path.endsWith('/jsapi')?'!':''):null,{status:answer?200:204,headers:{
      'wechatpay-timestamp':ts,'wechatpay-nonce':'nonce','wechatpay-serial':c.keyId,'wechatpay-signature':sig}})
  }
  const gateway=wechatGateway(c,send)
  const args=paymentArgs(c,await gateway.prepay(t,'buyer'))
  assert.equal(args.package,'prepay_id=test-id')
  const text=[c.appid,args.timeStamp,args.nonceStr,args.package,''].join('\n')
  assert.ok(verify('RSA-SHA256',Buffer.from(text),merchant.publicKey,Buffer.from(args.paySign,'base64')))
  assert.equal((await gateway.query(t)).trade_state,'SUCCESS')
  assert.equal((await gateway.refund(r,t)).status,'PROCESSING')
  assert.equal((await gateway.query(r)).status,'SUCCESS')
  assert.deepEqual(await gateway.close(t),{})
  assert.deepEqual(await gateway.bill('2026-12-20'),lines)
  damage=true
  await assert.rejects(gateway.prepay(t,'buyer'),/验签/)
  await assert.rejects(gateway.bill('2026-12-20'),/摘要/)
})

test('小程序调起微信后只依赖服务端查单，连点、取消或客户端成功都不能直接入账',async()=>{
  const {createRequire}=await import('node:module')
  const load=createRequire(import.meta.url)
  let page,launch=0,verified=false,clientSuccess=true
  const apps=[],toasts=[]
  const o={id:21,status:'unpaid',sum:3360,paid:0,lines:[],wepay:{mode:'wechat',number:'P1',available:true}}
  const params={timeStamp:'1000000000',signType:'RSA',nonceStr:'unit',package:'prepay_id=unit',paySign:'unit'}
  globalThis.wx={
    requestPayment(args){
      assert.equal(args.package,params.package)
      launch++
      if(clientSuccess)args.success({})
      else args.fail({errMsg:'requestPayment:fail cancel'})
    },
    showToast:e=>toasts.push(e.title),
    showModal:e=>assert.fail(e.content)
  }
  globalThis.getApp=()=>({cfg:{book:'live',mode:'wechat'},customer:async(op,request)=>{
    apps.push(op)
    if(op==='payPrepare')return {amount:3360,mode:'wechat',number:'P1',params}
    if(op==='payCheck'){
      assert.equal(request.number,'P1')
      return {status:verified?'posted':'wait'}
    }
    if(op==='browse')return {rev:verified?2:1,orders:[verified?{...o,status:'paid',paid:3360,wepay:{available:false}}:o]}
    assert.fail(op)
  }})
  globalThis.Page=p=>{page=p}
  try{
    load('../wechat/miniprogram/pages/detail/index.js')
    page.setData=d=>Object.assign(page.data,d)
    page.onLoad({id:21})
    await page.refresh()
    await Promise.all([page.pay(),page.pay()])
    assert.equal(launch,1)
    assert.equal(page.data.o.status,'unpaid')
    assert.deepEqual(apps,['browse','payPrepare','payCheck','browse'])
    clientSuccess=false
    await page.pay()
    assert.equal(page.data.o.status,'unpaid')
    verified=true
    await page.checkPay()
    assert.equal(page.data.o.status,'paid')
    await page.pay()
    assert.equal(launch,2)
  }finally{delete globalThis.Page;delete globalThis.getApp;delete globalThis.wx}
})
