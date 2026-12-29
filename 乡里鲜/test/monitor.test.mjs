import test from 'node:test'
import assert from 'node:assert/strict'
import {join,dirname,basename,resolve} from 'node:path'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {connect,createServer} from 'node:net'
import {once} from 'node:events'
import {Monitor} from '../src/monitor.mjs'
import {channels,deliver,smtp} from '../src/alert-channel.mjs'
import {database,roles} from '../src/probe.mjs'

function watch(t,options={}){
  const home=mkdtempSync(join(tmpdir(),'watch-unit-'))
  let now=Date.now()
  t.after(()=>{if(dirname(home)===resolve(tmpdir())&&basename(home).startsWith('watch-unit-'))rmSync(home,{recursive:true,force:true,maxRetries:3})})
  return {m:new Monitor(home,{clock:()=>now,channel:channels({}),...options}),home,add:n=>now+=n}
}
const point=(value=40,down=false)=>({at:Date.now(),cpu:value,memory:{used:value},disk:{used:value},db:{ok:!down},
  services:Object.keys(roles).map(role=>({role,ok:!(down&&role==='wechat')}))})

test('连续超限、恢复回差、重复故障合并及历史容量',async t=>{
 const {m}=watch(t)
 for(let i=0;i<2;i++)assert.equal(m.sample(point(91)),false)
 assert.equal(m.d.incidents.length,0)
 for(let i=0;i<140;i++)m.sample(point(94))
 assert.equal(m.d.history.length,120)
 assert.equal(m.d.incidents.length,3)
 assert.equal(m.d.outbox.length,6)
 m.sample(point(89));assert.ok(m.active('cpu'))
 m.sample(point(87));assert.equal(m.active('cpu'),undefined)
 await m.flush()
 assert.equal(m.d.outbox.length,12)
 assert.ok(m.d.outbox.every(j=>j.status==='mock'))
})
test('数据库异常和端口故障分开判断，需连续三次探测失败才重启',t=>{
 const {m,home}=watch(t)
 assert.equal(database(home).ok,false)
 assert.equal(m.sample(point(20,true)),false)
 assert.ok(m.active('db'))
 assert.equal(m.sample(point(20,true)),false)
 assert.ok(m.active('service:wechat'))
 assert.equal(m.sample(point(20,true)),true)
 assert.equal(m.sample(point()),false)
 assert.equal(m.active('db'),undefined)
 assert.equal(m.active('service:wechat'),undefined)
})
test('自动重启退避和十分钟预算持久化，允许暂停',t=>{
 const {m,home,add}=watch(t)
 assert.deepEqual([1,2,3].map(()=>m.restart('演练')),[1000,5000,15000])
 assert.equal(new Monitor(home,{channel:channels({})}).restart('演练'),null)
 add(600001);assert.equal(m.restart('演练'),1000)
 m.change({...m.d.settings,auto:false},'测试')
 assert.equal(m.restart('演练'),null)
 assert.throws(()=>m.change({...m.d.settings,cpu:0},'测试'))
 assert.throws(()=>m.change({...m.d.settings,wecom:false,email:false},'测试'))
})
test('接口服务端错误和慢请求合并，过滤普通鉴权，跟进记录不外发',t=>{
 const {m}=watch(t),args={role:'admin',path:'/api',ms:20,code:401}
 m.request(args)
 assert.equal(m.d.incidents.length,0)
 m.request({...args,code:500});m.request({...args,ms:4200,code:502})
 assert.equal(m.d.incidents.length,2)
 const x=m.active('api:admin:/api')
 assert.equal(x.count,2)
 m.action({action:'ack',id:x.id,note:'内部备注'},'张三')
 m.action({action:'resolve',id:x.id,note:'保密记录'},'李四')
 assert.equal(x.by,'李四');assert.equal(x.status,'resolved')
 assert.doesNotMatch(JSON.stringify(m.d.outbox),/内部备注|保密记录/)
 assert.equal(m.action({action:'badge'}).count,1)
})
test('告警投递失败按 1 和 5 分钟重试，手动重试、凭据脱敏及环境隔离',async t=>{
 let failed=true
 const channel={mode:'live',ready:{email:true,wecom:false},config:{password:'不可返回'}}
 const {m,add}=watch(t,{channel,send:async()=>{if(failed)throw Error('不可返回')}})
 m.change({...m.d.settings,wecom:false},'店主')
 m.raise('mock','用例','演练')
 await m.flush()
 const job=m.d.outbox[0]
 assert.equal(job.status,'retry')
 add(59000);await m.flush();assert.equal(job.attempts,1)
 add(1000);await m.flush();assert.equal(job.attempts,2)
 add(300000);await m.flush();assert.equal(job.status,'failed')
 assert.ok(m.active('delivery:email'))
 assert.doesNotMatch(JSON.stringify(m.action({action:'list'})),/不可返回/)
 failed=false
 m.action({action:'retry',id:job.id},'店主')
 add(5000);await m.flush()
 assert.equal(job.status,'sent')
 assert.equal(m.active('delivery:email'),undefined)
 await assert.rejects(deliver(channel,{mode:'mock'}))
})
test('企微机器人发送协议、响应业务错误及模拟模式零网络',async t=>{
 const {home}=watch(t),file=join(home,'alert.json')
 writeFileSync(file,JSON.stringify({wecomKey:'key-for-local-tests'}))
 const channel=channels({XLX_MONITOR_LIVE:'enabled',XLX_MONITOR_CONFIG:file})
 let calls=0
 const payload={mode:'live',channel:'wecom',text:'故障测试'}
 const fetcher=async(url,opts)=>{
   assert.equal(new URL(url).hostname,'qyapi.weixin.qq.com')
   assert.deepEqual(JSON.parse(opts.body),{msgtype:'text',text:{content:payload.text}})
   return {ok:true,json:async()=>({errcode:calls++})}
 }
 await deliver(channel,payload,fetcher)
 await assert.rejects(deliver(channel,payload,fetcher))
 await deliver(channels({}),{...payload,mode:'mock'},fetcher)
 assert.equal(calls,2)
})
test('SMTP 本地协议演练，验证多行响应、授权、正文和失败拦截',async t=>{
 const rows=[]
 const stub=createServer(s=>{
   s.write('220 local ready\r\n')
   let buf='',step=0
   s.on('data',chunk=>{
     buf+=chunk
     while(buf.includes('\r\n')){
       const n=buf.indexOf('\r\n'),line=buf.slice(0,n);buf=buf.slice(n+2)
       rows.push(line)
       const answer=['250-local\r\n250 AUTH LOGIN','334 user','334 pass','235 ok','250 ok','250 ok','354 body'][step++]
       if(answer)s.write(answer+'\r\n')
       if(line==='.')s.write('250 queued\r\n')
     }
   })
 })
 stub.listen(0,'127.0.0.1');await once(stub,'listening')
 t.after(()=>stub.close())
 const cfg={host:'local.test',port:465,user:'me',password:'demo',from:'a@example.test',to:'b@example.test'}
 await smtp(cfg,'中文测试',opt=>{assert.ok(opt.rejectUnauthorized);return connect(stub.address().port,'127.0.0.1')})
 assert.ok(rows.includes('RCPT TO:<b@example.test>'))
 assert.ok(rows.includes(Buffer.from('中文测试').toString('base64')))
 await assert.rejects(smtp(cfg,'测试',()=>{throw Error('连接失败')}))
})
