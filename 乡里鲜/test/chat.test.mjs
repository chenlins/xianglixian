import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {chats} from '../src/chat.mjs'
import {classify,retrieve} from '../src/bot.mjs'
import {portal} from '../src/portal.mjs'
import {miniAPI} from '../src/wechat.mjs'
import {demo,fresh,dateStr,shift,change,restoreBook} from '../src/public/domain.js'
function fixture(t){
  const sql=new DatabaseSync(':memory:')
  t.after(()=>sql.close())
  sql.exec("PRAGMA foreign_keys=ON;CREATE TABLE books(id TEXT PRIMARY KEY);INSERT INTO books VALUES('demo'),('live')")
  const db=demo(),token=randomUUID()
  const start=()=>chats(sql,id=>({db:id==='demo'?db:fresh(),rev:7}))
  const api=start()
  const visitor=(args={},mini=false,book='demo')=>api.visitor(book,{token,action:'read',...args},mini)
  const say=(text,extra={})=>visitor({text,action:'send',nonce:randomUUID(),...extra})
  const reply=(text,extra={})=>say(text,extra).messages.at(-1).text
  const act=(action,args={})=>api.admin('demo',{action,...args})
  const order=(qty=1)=>{
    const id=portal(db,'customer','demo',{op:'submit',date:dateStr(),token,nonce:randomUUID(),store:1,phone:'18000001111',name:'模拟',items:[{kind:'egg',count:qty,label:'盒',size:10,price:1680}],sum:1680*qty},null,7).data.submitted
    return db.orders.find(o=>o.id===id)
  }
  return {db,token,visitor,say,reply,act,order,start,api,sql}
}
test('按当前售价、基本单位、包装和批次库存报价，变更后追问使用新数据',t=>{
  const {db,order,reply}=fixture(t)
  assert.match(reply('鸡蛋两盒多少钱'),/33.60 元/)
  const o=order(2)
  change(db,{op:'move',ids:[o.id],to:'paid'})
  assert.match(reply('还有多少盒？'),/可用 160枚/)
  db.products.find(p=>p.id==='egg').packs.find(p=>p.label==='盒').price=1750
  const text=reply('那一盒呢？')
  assert.match(text,/17.50 元/);assert.match(text,/16盒/)
  assert.doesNotMatch(text,/供应商|进价|利润|农场|手机号|1800000/)
  assert.match(reply('土鸡还有多少只'),/按单采购/)
  assert.doesNotMatch(reply('土鸡库存'),/99999/)
})
test('询问明天的库存排除过期批次，明确指定无效日期时不使用今天的库存',t=>{
  const {db,reply}=fixture(t)
  for(const l of db.lots)if(l.kind==='egg')l.expiry=dateStr()
  assert.match(reply('鸡蛋明天还有货吗'),/暂不可订/)
  assert.match(reply('那一盒呢'),/暂不可订/)
  assert.match(reply('今天鸡蛋多少钱'),/180枚/)
  assert.match(reply('2099-01-01鸡蛋还有货吗'),/请指定/)
})
test('公开提货时段及地址按门店更新，未填不捏造，停用点不出现在可选门店',t=>{
  const {db,reply}=fixture(t),s=db.stores.find(x=>x.id===1)
  assert.match(reply('在哪提货',{store:1}),/暂未填写/)
  change(db,{op:'save',k:'stores',id:1,p:{...s,hours:'周六 16:00 至 18:00',note:'内部专用'}})
  const a=reply('明天几点可以取货',{store:1})
  assert.ok(a.includes(shift(dateStr(),1)));assert.ok(a.includes(s.address))
  assert.match(a,/周六 16:00/);assert.doesNotMatch(a,/内部专用/)
  assert.equal(restoreBook(structuredClone(db)).stores.find(s=>s.id===1).hours,'周六 16:00 至 18:00')
  db.stores.find(x=>x.id===1).enabled=false
  assert.ok(!reply('所有自提点').includes(s.name))
})
test('仅可见本人订单，另一身份不能用订单号代查，提货凭证与私人信息不进聊天',t=>{
  const {db,order,reply,visitor}=fixture(t)
  const o=order()
  const first=reply('我的订单进度')
  assert.match(first,/待确认收款/)
  const no=first.match(/XL\d+/)[0]
  const token=randomUUID()
  assert.deepEqual(visitor({token}).messages,[])
  assert.match(reply('查订单'+no,{token}),/未找到/)
  assert.match(reply('我的订单',{orderId:o.id,token}),/未找到/)
  for(const to of ['paid','packed'])change(db,{op:'move',ids:[o.id],to})
  o.arrived=new Date().toISOString()
  const result=reply('提货码呢？')
  assert.match(result,/已确认到货/);assert.ok(!result.includes(o.web.code))
  assert.doesNotMatch(result,/18000001111|XLX1:|模拟/)
  assert.throws(()=>visitor({token:'not-an-id'}))
})
test('多单要求选择，不能默认猜单。售后查询仅提供进度和办理入口',t=>{
  const {order,reply,db}=fixture(t)
  const o=order();order()
  assert.match(reply('查订单'),/多笔/)
  assert.match(reply('未付款可以退款吗',{orderId:o.id}),/取消预订/)
  change(db,{op:'move',ids:[o.id],to:'paid'})
  change(db,{op:'refund',id:o.id,amount:1680})
  const before=structuredClone(db)
  assert.match(reply('我的退款',{orderId:o.id}),/累计退款 16.80/)
  assert.deepEqual(db,before)
})
test('常见问题按账本启停、编辑、删除，实时字段优先，旧版本拒绝覆盖',t=>{
  const {reply,act,api}=fixture(t)
  const row={question:'怎么付款',answer:'请联系店主',keywords:'如何付钱，支付方式，鸡蛋价格',enabled:true}
  const f=act('faq',row).faqs[0]
  assert.equal(reply('你好，如何付钱？'),row.answer)
  assert.match(reply('鸡蛋价格'),/16.80/)
  assert.equal(api.admin('live',{action:'list'}).faqs.length,0)
  const next=act('faq',{...f,enabled:false}).faqs[0]
  assert.match(reply('支付方式'),/转人工/)
  assert.throws(()=>act('faq',{...f,enabled:true}),/已变更/)
  const updated=act('faq',{...next,answer:'新答复',enabled:true}).faqs[0]
  assert.equal(reply('怎么付款'),updated.answer)
  act('remove',updated)
  assert.match(reply('怎么付款'),/转人工/)
})
test('本地检索能识别口语问法，冲突或没有依据时建议人工，不编造认证',t=>{
  const {reply}=fixture(t)
  assert.equal(classify('请问去什么地方拿呀'),'pickup')
  assert.equal(classify('收到了少了两枚'),'after')
  assert.equal(retrieve('支付方式',[1,2].map(id=>({answer:String(id),keywords:'支付方式',enabled:true,question:'问题'+id}))),undefined)
  assert.match(reply('土鸡有有机认证吗'),/转人工/)
  assert.match(reply('有现货吗',{product:'egg'}),/鸡蛋/)
})
test('人工排队和接管期间 AI 静默，防止并发抢答，重启后仍能回复和恢复',t=>{
  const {say,visitor,act,start,token,api}=fixture(t)
  const a=say('转人工')
  assert.equal(a.mode,'waiting')
  const id=act('list').threads[0].id
  assert.equal(act('badge').count,1)
  assert.throws(()=>act('reply',{id,last:a.last,text:'回复'}),/接管/)
  const extra=say('我想买鸡蛋')
  assert.equal(extra.messages.at(-1).sender,'customer')
  assert.throws(()=>act('take',{id,last:a.last}),/新消息/)
  const take=act('take',{id,last:extra.last})
  assert.equal(take.mode,'staff')
  const b=say('价格');assert.equal(b.messages.at(-1).sender,'customer')
  assert.throws(()=>act('reply',{id,last:take.last,text:'旧答复'}))
  assert.throws(()=>api.admin('live',{action:'read',id}))
  const res=start().admin('demo',{action:'reply',id,last:b.last,text:'商家回复'})
  assert.equal(visitor().messages.at(-1).text,'商家回复')
  assert.equal(act('badge').count,0)
  assert.deepEqual(start().visitor('demo',{action:'read',token},false),res)
  act('resume',{id,last:res.last})
  assert.equal(say('鸡蛋价格').messages.at(-1).sender,'bot')
})
test('微信会话从登录身份取值，不能借 token 串到网页或其他设备，重新登录保留记录',async t=>{
  const {api,token,reply}=fixture(t)
  reply('测试网页记录')
  const wx=miniAPI({},(book,a,role,mini)=>api.visitor(book,a,mini))
  const cfg={book:'demo',mode:'mock'}
  const login=device=>wx('/wx/login',{...cfg,device})
  const a=await login(),b=await login()
  const ask=(session,data={})=>wx('/wx/customer',{...cfg,token,op:'chat',action:'read',...data},'Bearer '+session)
  assert.deepEqual((await ask(a.session)).messages,[])
  const result=await ask(a.session,{action:'send',nonce:randomUUID(),text:'鸡蛋多少钱'})
  assert.equal(result.messages.length,2)
  assert.deepEqual((await ask(b.session)).messages,[])
  await wx('/wx/logout',cfg,'Bearer '+a.session)
  await assert.rejects(ask(a.session),/登录/)
  assert.deepEqual((await ask((await login(a.device)).session)).messages,result.messages)
})
test('追问不会拿上一件商品替代未上架商品或答复无关承诺',t=>{
  const {reply}=fixture(t)
  assert.match(reply('有鸡蛋吗'),/鸡蛋/)
  assert.match(reply('那牛奶呢'),/转人工/)
  assert.doesNotMatch(reply('土鸡提供有机证书吗'),/元/)
})
test('重复消息去重、历史翻页和渠道隔离，重置只清本账本，事务失败可回滚',t=>{
  const {say,visitor,api,sql}=fixture(t)
  const nonce=randomUUID()
  const a=say('你好',{nonce})
  assert.equal(say('你好',{nonce}).last,a.last)
  assert.equal(visitor({last:a.last}).unchanged,true)
  assert.deepEqual(visitor({},true).messages,[])
  visitor({action:'send',nonce,text:'测试'},true,'live')
  for(let i=0;i<26;i++)say('你好')
  const recent=visitor();assert.equal(recent.messages.length,50)
  assert.equal(recent.more,true)
  assert.equal(visitor({before:recent.messages[0].id}).messages.length,4)
  sql.exec('BEGIN');api.reset('demo');sql.exec('ROLLBACK')
  assert.equal(visitor().last,recent.last)
  api.reset('demo');assert.equal(visitor().messages.length,0)
  assert.equal(visitor({},true,'live').messages.length,2)
  assert.throws(()=>say('a'.repeat(501)));assert.throws(()=>say(' '))
})
