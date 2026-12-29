import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {change,demo,dateStr,total,restoreBook} from '../src/public/domain.js'
import {portal,previous,reconcile} from '../src/portal.mjs'
import {miniAPI} from '../src/wechat.mjs'
const day=dateStr()
const dev={mode:'mock',book:'demo'}
function setup(){
  let book=demo(),rev=0
  const write=(id,a,role,mini)=>{
    const staged=structuredClone(book)
    const {data,changed}=portal(staged,role,id,a,()=> 'key1',rev,mini)
    if(changed){rev++;book=staged}
    return data
  }
  const wx=miniAPI({},write)
  const admin=a=>{
    const before=previous(book)
    change(book,a);reconcile(book,before);rev++
  }
  const move=(id,to)=>admin({op:'move',ids:[id],to})
  return {wx,move,admin,book:()=>book}
}
const login=async(wx,info=dev)=>{
  const {session,device}=await wx('/wx/login',info)
  const call=(role,op,args)=>wx('/wx/'+role,{...info,op,...args},'Bearer '+session)
  return {session,device,buy:(op='browse',args)=>call('customer',op,args),shop:(op='list',args)=>call('store',op,{store:1,...args})}
}
const order=()=>({name:'顾客甲',phone:'18000001111',date:day,store:1,nonce:randomUUID(),items:[{kind:'egg',label:'盒',count:2,size:10,price:1680}],sum:3360})
test('访客不能访问正式账本，伪造身份无效，退出后会话失效',async()=>{
  const {wx}=setup()
  await assert.rejects(()=>wx('/wx/login',{...dev,book:'live'}),/正式/)
  await assert.rejects(()=>wx('/wx/customer',{...dev,op:'browse'}),/登录/)
  const first=await login(wx),another=await login(wx)
  await first.buy('submit',order())
  assert.equal((await another.buy('browse',{token:first.session})).orders.length,0)
  await assert.rejects(()=>first.buy('browse',{book:'live'}),/登录/)
  await wx('/wx/logout',{},'Bearer '+first.session)
  await assert.rejects(()=>first.buy(),/登录/)
  const same=await login(wx,{...dev,device:first.device})
  assert.equal((await same.buy()).orders.length,1)
})
test('微信凭证仅在服务器交换，相同 OpenID 能跨会话认领原订单，不返回密钥',async()=>{
  const appid='wx1234567890abcdef',settings={appid,secret:'test-only-server',live:true}
  const received=[]
  const wx=miniAPI(settings,(_id,a)=>{received.push(a.token);return {orders:[]}},async url=>{
    assert.equal(url.origin+url.pathname,'https://api.weixin.qq.com/sns/jscode2session')
    assert.equal(url.searchParams.get('secret'),settings.secret)
    assert.equal(url.searchParams.get('grant_type'),'authorization_code')
    const code=url.searchParams.get('js_code')
    return {ok:true,json:async()=>code==='bad'?{errcode:40029}:{openid:code==='other'?'openid2':'openid1',session_key:'server-only'}}
  })
  const p={appid,book:'live',mode:'wechat',code:'one'}
  for(const code of ['one','two','other']){
    const auth=await wx('/wx/login',{...p,code})
    assert.doesNotMatch(JSON.stringify(auth),/server-only|openid|session_key|secret|test-only-server/)
    await wx('/wx/customer',{...p,op:'browse'},'Bearer '+auth.session)
  }
  assert.equal(received[0],received[1]);assert.notEqual(received[1],received[2])
  await assert.rejects(()=>wx('/wx/login',{...p,code:'bad'}),/失败/)
  await assert.rejects(()=>wx('/wx/login',{...p,appid:'untrusted'}),/AppID/)
})
test('下单即发码，到店前拒绝，交付只成功一次，跨店、伪码和过期版本都无效',async()=>{
  const {wx,move,book}=setup(),{buy,shop}=await login(wx)
  const req=order()
  const {orders:[o]}=await buy('submit',req)
  const {ticket,id}=o
  assert.match(ticket,/^XLX1:D:[\w-]{32}$/)
  assert.match(o.png,/^data:image\/png;base64,iVBOR/)
  assert.equal((await buy('submit',req)).orders[0].ticket,ticket)
  await assert.rejects(()=>shop('find',{ticket}),/到货/)
  move(id,'paid');move(id,'packed')
  await assert.rejects(()=>shop('find',{ticket}),/到货/)
  const prev=await shop()
  assert.doesNotMatch(JSON.stringify(prev),/"ticket"|"code"|"phone"|"png"/)
  const received=await shop('arrive',{ids:[id],rev:prev.rev})
  assert.equal((await buy()).orders[0].ticket,ticket)
  assert.deepEqual(restoreBook(JSON.parse(JSON.stringify(book()))),book())
  await assert.rejects(()=>shop('find',{ticket,store:2}),/到货/)
  await assert.rejects(()=>shop('find',{ticket:ticket.replace(':D:',':L:')}),/到货/)
  await assert.rejects(()=>shop('find',{ticket:'https://example.org/'}),/扫描/)
  const {match,rev}=await shop('find',{ticket})
  assert.equal(rev,received.rev)
  assert.equal(match.id,id)
  const paid=total(book().orders[0])
  const counts=JSON.stringify([book().movements,book().supplyMoves])
  await assert.rejects(()=>shop('pickup',{id,ticket,rev:rev-1}),/更新/)
  await shop('pickup',{id,ticket,rev})
  await assert.rejects(()=>shop('pickup',{id,ticket,rev:rev+1}),/清单/)
  assert.equal(JSON.stringify([book().movements,book().supplyMoves]),counts)
  assert.deepEqual(total(book().orders[0]),paid)
  assert.equal((await buy()).orders[0].ticket,undefined)
  move(id,'packed')
  const next=(await buy()).orders[0]
  assert.notEqual(next.ticket,ticket)
  await assert.rejects(()=>shop('find',{ticket}))
  assert.equal((await shop('find',{code:next.code})).match.id,id)
  assert.deepEqual(restoreBook(JSON.parse(JSON.stringify(book()))),book())
})
test('已取消和已全退的二维码不能使用。备份拒绝重复二维码',async()=>{
  const {wx,move,admin,book}=setup(),{buy,shop}=await login(wx)
  const {orders:[a]}=await buy('submit',order())
  await buy('cancel',{id:a.id})
  const {orders:[b]}=await buy('submit',order())
  move(b.id,'paid');move(b.id,'packed')
  await shop('arrive',{ids:[b.id],rev:(await shop()).rev})
  admin({op:'refund',id:b.id,amount:b.sum,lost:false,materialsLost:false})
  for(const v of [a,b])await assert.rejects(()=>shop('find',{ticket:v.ticket}))
  assert.ok((await buy()).orders.every(o=>!o.ticket&&!o.png))
  const copy=structuredClone(book())
  copy.orders[1].web.ticket=copy.orders[0].web.ticket
  assert.throws(()=>restoreBook(copy),/二维码重复/)
})
