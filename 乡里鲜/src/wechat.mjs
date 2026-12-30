import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {existsSync,readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {crc32,deflateSync} from 'node:zlib'
import QRCode from './vendor/QRCode/index.js'
import levels from './vendor/QRCode/QRErrorCorrectLevel.js'

const check=(ok,message,status=400)=>{if(!ok)throw Object.assign(Error(message),{status})}
const random=()=>randomBytes(24).toString('base64url')
function asUUID(value){
  const s=createHash('sha256').update(value).digest('hex')
  return `${s.slice(0,8)}-${s.slice(8,12)}-4${s.slice(13,16)}-8${s.slice(17,20)}-${s.slice(20,32)}`
}
export function readSettings(folder){
  const path=process.env.XLX_WX_SETTINGS||resolve(folder,'wechat.json')
  const local=existsSync(path)?JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')):{}
  return {appid:process.env.XLX_WX_APPID||local.appid,secret:process.env.XLX_WX_SECRET||local.secret,live:local.live===true}
}
async function getIdentity(settings,code,exchange){
  const {appid,secret}=settings
  check(/^wx[a-zA-Z0-9]{16}$/.test(appid)&&secret,'请先在服务端配置微信 AppID 和 AppSecret',503)
  check(typeof code==='string'&&code.length>0&&code.length<256,'微信登录凭证无效，请重试')
  const url=new URL('https://api.weixin.qq.com/sns/jscode2session')
  url.search=new URLSearchParams({appid,secret,js_code:code,grant_type:'authorization_code'}).toString()
  let body
  try{
    const r=await exchange(url,{signal:AbortSignal.timeout(9000),redirect:'error'})
    if(!r.ok)throw Error()
    body=await r.json()
  }catch{throw Object.assign(Error('暂时无法连接微信登录服务'),{status:503})}
  check(!body?.errcode&&typeof body?.openid==='string'&&body.openid.length>0,'微信登录失败，请核对小程序 AppID 和服务端配置',401)
  return {owner:asUUID('wx:'+appid+':'+body.openid),openid:body.openid,appid}
}
// 二维码只编码随机提货凭证。留出四个模块的白边，8 位灰度无损 PNG。
function chunk(type,bytes){
  const out=Buffer.alloc(bytes.length+12)
  out.writeUInt32BE(bytes.length)
  out.write(type,4)
  bytes.copy(out,8)
  out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4)
  return out
}
const cache=new Map()
export function ticketImage(text){
  if(cache.has(text))return cache.get(text)
  const qr=new QRCode(text.length>46?6:4,levels.Q)
  qr.addData(text);qr.make()
  const scale=10,w=(qr.getModuleCount()+8)*scale
  const rows=Buffer.alloc((w+1)*w,255)
  for(let y=0;y<w;y++){
    const start=y*(w+1)
    rows[start]=0
    const row=qr.modules[Math.floor(y/scale)-4]
    if(row)row.forEach((v,x)=>{if(v)rows.fill(0,start+1+(x+4)*scale,start+1+(x+5)*scale)})
  }
  const header=Buffer.alloc(13)
  header.writeUInt32BE(w,0);header.writeUInt32BE(w,4);header[8]=8
  const bytes=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))])
  const png='data:image/png;base64,'+bytes.toString('base64')
  if(cache.size>=64)cache.delete(cache.keys().next().value)
  cache.set(text,png)
  return png
}
import {sharedSessions,expire} from './mesh-session.mjs'
export function miniAPI(config,write,exchange=fetch,pay=null,known=b=>['demo','live'].includes(b),driver=null,notices=null,sessionDb=null){
  const sessions=sharedSessions(sessionDb,'wx')
  const alive=()=>expire(sessions,v=>v.end<=Date.now())
  return async (path,input,auth)=>{
    const {mode,book}=input
    if(process.env.XLX_CLOUD==='live')check(known(book)&&book.startsWith('live')&&mode==='wechat','云端仅允许正式微信登录',403)
    if(path==='/wx/login'){
      let settings
      try{settings=typeof config==='function'?config():config}
      catch{throw Object.assign(Error('请检查服务端 wechat.json 的配置格式'),{status:503})}
      check(known(book)&&['mock','wechat'].includes(mode),'请选择登录方式和账本')
      check(book.startsWith('demo')||mode==='wechat'&&settings.live,'正式账本必须启用真实微信登录',403)
      let owner,device,wxid
      if(mode==='mock'){
        device=input.device||random()
        check(typeof device==='string'&&/^[\w-]{32}$/.test(device),'演示设备无效')
        owner=asUUID('local:'+device)
      }else{
        check(input.appid===settings.appid,'微信项目 AppID 与服务端配置不同，请先核对配置',403)
        wxid=await getIdentity(settings,input.code,exchange);owner=wxid.owner
      }
      alive()
      check(sessions.size<2048,'请稍后登录',429)
      const session=random(),end=Date.now()+12*3600*1000
      sessions.set(session,{owner,end,book,mode,...wxid})
      return {session,device,end,book,mode}
    }
    const sid=auth?.startsWith('Bearer ')?auth.slice(7):''
    const identity=sessions.get(sid)
    check(identity&&identity.end>Date.now(),'登录已过期，请重新登录',401)
    if(path==='/wx/logout'){sessions.delete(sid);return {ok:true}}
    check(identity.book===book&&identity.mode===mode,'登录信息已变化，请重新登录',401)
    if(driver&&path==='/wx/driver')return driver(book,input,identity)
    check(path==='/wx/customer'||path==='/wx/store','接口不存在',404)
    const role=path==='/wx/customer'?'customer':'store'
    if(role==='customer'&&input.op==='notices'&&notices)return notices(book,identity,input)
    if(role==='customer'&&pay&&['payPrepare','payCheck','payClose','payMock'].includes(input.op))return pay.mini(book,{...input,token:identity.owner},identity)
    const data=write(book,{...input,token:identity.owner},role,true)
    if(role==='customer'){
      if(pay){pay.decorate(book,data);data.payMode=pay.enabled(book)?book.startsWith('demo')?'mock':'wechat':'off'}
      data.nextNonce=randomUUID()
      for(const o of data.orders||[])if(o.ticket)o.png=ticketImage(o.ticket)
    }
    return data
  }
}
