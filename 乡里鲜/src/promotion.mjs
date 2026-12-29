import {randomBytes} from 'node:crypto'
import {ownerFor} from './portal.mjs'
import {channelOpen,codeOK} from './public/channels.js'
import {dateStr,valid} from './public/domain.js'
import {ticketImage} from './wechat.mjs'

const prefix=book=>book.startsWith('demo')?'D':'L'
export const newPromo=book=>prefix(book)+randomBytes(6).toString('hex')
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const limit=30000
// 首次访问独立于账本版本。扫码不抢占收银、分货、付款中的乐观锁。
// 仅保存现有订单的身份摘要，不保存 IP、原始 token、微信身份或联系方式。
export function visitStore(sql){
  sql.exec('CREATE TABLE IF NOT EXISTS promo_hits (book TEXT NOT NULL,owner TEXT NOT NULL,channel INTEGER NOT NULL,day TEXT NOT NULL,PRIMARY KEY(book,owner)) WITHOUT ROWID')
  const get=sql.prepare('SELECT channel FROM promo_hits WHERE book=? AND owner=?')
  const insert=sql.prepare('INSERT INTO promo_hits VALUES (?,?,?,?)')
  const size=sql.prepare('SELECT COUNT(*) AS n FROM promo_hits WHERE book=?')
  function touch(book,b,a){
    const owner=ownerFor(a.token)
    const first=get.get(book,owner)
    const entry=first?b.channels?.find(x=>x.id===first.channel):codeOK(a.promo)&&b.channels?.find(x=>x.code===a.promo)
    if(!channelOpen(b,entry))return null
    if(!first){
      if(size.get(book).n>=limit)return null
      insert.run(book,owner,entry.id,dateStr())
    }
    return entry
  }
  const list=book=>sql.prepare('SELECT owner,channel,day FROM promo_hits WHERE book=? ORDER BY owner').all(book)
  function restore(book,b,hits){
    const ids=new Set((b.channels||[]).map(x=>{
      check(x.code.startsWith(prefix(book)),'推广码不属于当前账本')
      return x.id
    }))
    check(Array.isArray(hits)&&hits.length<=limit,'推广访问记录格式错误或超出单机上限')
    const seen=new Set()
    sql.prepare('DELETE FROM promo_hits WHERE book=?').run(book)
    for(const {owner,channel,day} of hits){
      check(typeof owner==='string'&&/^[a-f0-9]{64}$/.test(owner)&&!seen.has(owner)&&ids.has(channel)&&valid(day),'访问记录错误、重复或对应渠道不存在')
      seen.add(owner)
      insert.run(book,owner,channel,day)
    }
  }
  return {touch,list,restore,limit}
}
export function promoImage(book,code,port){
  check(codeOK(code)&&code.startsWith(prefix(book)),'无效的推广码')
  const link='http://127.0.0.1:'+port+'/'+(book==='demo'?'':book)+'?promo='+code
  return {link,png:ticketImage(link),path:'pages/shop/index?company='+book+'&promo='+code}
}

// 仅正式账本的店主可主动请求正式小程序码。外部请求不在 SQLite 事务中执行。
export function nativeCodes(exchange=fetch){
  let cached
  const post=async(url,data)=>{
    try{
      return await exchange('https://api.weixin.qq.com/'+url,{method:'POST',redirect:'error',
        signal:AbortSignal.timeout(9000),headers:{'content-type':'application/json'},body:JSON.stringify(data)})
    }catch{throw Error('微信服务暂不可用，请稍后重试')}
  }
  return async function(settings,code){
    const {live,appid,secret}=settings
    check(live&&/^wx[a-zA-Z0-9]{16}$/.test(appid)&&secret&&codeOK(code)&&code.startsWith('L'),'请先配置正式微信登录并发布小程序')
    if(cached?.appid!==appid||cached.until<Date.now()){
      const res=await post('cgi-bin/stable_token',{grant_type:'client_credential',appid,secret})
      const data=await res.json().catch(()=>null)
      check(res.ok&&typeof data?.access_token==='string'&&data.access_token&&data.expires_in>0,'微信授权失败，请核对服务端配置')
      cached={appid,token:data.access_token,until:Date.now()+Math.max(0,data.expires_in-300)*1000}
    }
    const res=await post('wxa/getwxacodeunlimit?access_token='+encodeURIComponent(cached.token),
      {page:'pages/shop/index',scene:code,env_version:'release',check_path:true,width:430})
    const bytes=Buffer.from(await res.arrayBuffer())
    const mime=bytes.subarray(0,3).toString('hex')==='ffd8ff'?'jpeg':bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'png':''
    if(!res.ok||!mime||bytes.length>2*1024*1024){
      cached=null
      throw Error('生成小程序码失败，请核对微信权限和正式版页面路径')
    }
    return {png:'data:image/'+mime+';base64,'+bytes.toString('base64')}
  }
}
