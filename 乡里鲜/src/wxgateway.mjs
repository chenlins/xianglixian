// 微信支付 API v3 直连商户。营业密钥只从服务端文件读取，演示通道使用进程临时密钥。
import {randomBytes,generateKeyPairSync,createPrivateKey,createPublicKey,createHash,sign,verify,createDecipheriv,createCipheriv} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {dateStr} from './public/domain.js'
export const need=(condition,message,status=400)=>{if(!condition)throw Object.assign(Error(message),{status})}
export const randomNo=prefix=>prefix+randomBytes(14).toString('hex')
const seconds=()=>String(Math.floor(Date.now()/1000))
const nonce=()=>randomBytes(16).toString('hex')
const signature=(key,text)=>sign('RSA-SHA256',Buffer.from(text),key).toString('base64')
const header=(headers,key)=>headers.get?headers.get(key):headers[key]
export function verifyBody(config,headers,raw){
  const [ts,n,s,k]=['timestamp','nonce','signature','serial'].map(name=>header(headers,'wechatpay-'+name))
  need(k===config.keyId&&typeof n==='string'&&n&&typeof s==='string'&&/^\d{10}$/.test(ts)&&Math.abs(+ts-Number(seconds()))<=300,'微信支付签名或时间不符',401)
  need(verify('RSA-SHA256',Buffer.from(ts+'\n'+n+'\n'+raw+'\n'),config.publicKey,Buffer.from(s,'base64')),'微信支付验签失败',401)
}
export function decode(config,headers,raw,kind){
  verifyBody(config,headers,raw)
  const {id,event_type:event,resource:r}=JSON.parse(raw)
  need(typeof id==='string'&&id&&id.length<128&&r?.algorithm==='AEAD_AES_256_GCM','通知格式有误')
  const bytes=Buffer.from(r.ciphertext,'base64')
  const decipher=createDecipheriv('aes-256-gcm',config.secret,r.nonce)
  decipher.setAuthTag(bytes.subarray(-16));decipher.setAAD(Buffer.from(r.associated_data||''))
  const data=JSON.parse(Buffer.concat([decipher.update(bytes.subarray(0,-16)),decipher.final()]).toString())
  need(kind==='pay'?event==='TRANSACTION.SUCCESS'&&data.trade_state==='SUCCESS':event==='REFUND.'+data.refund_status&&['SUCCESS','CLOSED','ABNORMAL'].includes(data.refund_status),'通知类型不匹配')
  return {id,data}
}
export function liveConfig(file){
  const c=JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
  need(/^wx[a-zA-Z0-9]{16}$/.test(c.appid)&&/^\d{6,15}$/.test(c.mchid)&&/^[A-F0-9]+$/i.test(c.serial)&&/^PUB_KEY_ID_\d+$/.test(c.keyId)&&/^https:\/\/[a-z0-9.-]+$/i.test(c.origin),'微信支付商户配置不完整')
  const secret=Buffer.from(readFileSync(c.apiKeyFile,'utf8').trim())
  const privateKey=createPrivateKey(readFileSync(c.privateKeyFile)),publicKey=createPublicKey(readFileSync(c.publicKeyFile))
  need(secret.length===32&&[privateKey,publicKey].every(k=>k.asymmetricKeyType==='rsa'&&k.asymmetricKeyDetails.modulusLength>=2048),'请检查支付密钥文件')
  return {...c,secret,privateKey,publicKey}
}
export function paymentArgs(c,prepay){
  need(typeof prepay==='string'&&/^[\w-]+$/.test(prepay),'微信未返回预支付凭证')
  const timeStamp=seconds(),nonceStr=nonce(),pkg='prepay_id='+prepay
  return {timeStamp,nonceStr,package:pkg,signType:'RSA',paySign:signature(c.privateKey,[c.appid,timeStamp,nonceStr,pkg,''].join('\n'))}
}
export function parseBill(text,mchid){
  const lines=text.replace(/^\uFEFF/,'').trim().split(/\r?\n/)
  const cells=s=>s.split(',').map(x=>x.trim().replace(/^`/,''))
  const head=cells(lines.shift()),rows=[]
  need(['商户订单号','商户退款单号','微信订单号','订单金额','申请退款金额','交易状态','商户号','微信退款单号','退款状态'].every(x=>head.includes(x)),'微信交易账单列名不匹配')
  for(const line of lines){
    if(!line||line.startsWith('总交易单数'))break
    const parts=cells(line),get=k=>parts[head.indexOf(k)]
    need(parts.length===head.length&&get('商户号')===mchid,'账单格式或商户号有误')
    const refund=!!get('商户退款单号')&&get('商户退款单号')!=='0'
    need(!head.includes('货币种类')||get('货币种类')==='CNY','账单币种不正确')
    const kind=refund?'refund':'pay',number=get(refund?'商户退款单号':'商户订单号')
    const value=get(refund?'申请退款金额':'订单金额')
    need(number&&/^\d+(\.\d{1,2})?$/.test(value),'账单金额或单号错误')
    rows.push({number,kind,amount:Math.round(Number(value)*100),channel:get(refund?'微信退款单号':'微信订单号'),state:get(refund?'退款状态':'交易状态')})
  }
  return rows
}
export function wechatGateway(c,send=fetch){
  async function request(path,object,allowEmpty=false){
    const method=object?'POST':'GET',body=object?JSON.stringify(object):'',ts=seconds(),n=nonce()
    const sig=signature(c.privateKey,[method,path,ts,n,body,''].join('\n'))
    const auth='WECHATPAY2-SHA256-RSA2048 mchid="'+c.mchid+'",nonce_str="'+n+'",timestamp="'+ts+'",serial_no="'+c.serial+'",signature="'+sig+'"'
    const res=await send('https://api.mch.weixin.qq.com'+path,{method,body:body||undefined,redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:auth,Accept:'application/json','Content-Type':'application/json','User-Agent':'XiangLiXian/3.9','Wechatpay-Serial':c.keyId}})
    const text=await res.text()
    verifyBody(c,res.headers,text)
    const data=text?JSON.parse(text):{}
    if(!res.ok){
      if(allowEmpty&&data.code==='NO_STATEMENT_EXIST')return null
      throw Object.assign(Error('微信接口返回 '+String(data.code||res.status).slice(0,60)),{wxcode:data.code})
    }
    return data
  }
  return {
    config:c,
    async prepay(t,openid){
      const d=await request('/v3/pay/transactions/jsapi',{appid:c.appid,mchid:c.mchid,description:(t.parent?'乡里鲜称重补款 ':'乡里鲜自提订单 ')+t.label,out_trade_no:t.number,
        notify_url:c.origin+'/wxpay/notify/pay',time_expire:t.expires.replace(/\.\d{3}Z$/,'+00:00'),amount:{total:t.amount,currency:'CNY'},payer:{openid}})
      return d.prepay_id
    },
    query:t=>request(t.kind==='pay'?'/v3/pay/transactions/out-trade-no/'+t.number+'?mchid='+c.mchid:'/v3/refund/domestic/refunds/'+t.number),
    close:t=>request('/v3/pay/transactions/out-trade-no/'+t.number+'/close',{mchid:c.mchid}),
    refund:(t,trade)=>request('/v3/refund/domestic/refunds',{out_trade_no:trade.number,out_refund_no:t.number,reason:'乡里鲜订单退款',notify_url:c.origin+'/wxpay/notify/refund',amount:{total:trade.amount,refund:t.amount,currency:'CNY'}}),
    async bill(day){
      const meta=await request('/v3/bill/tradebill?bill_date='+day+'&bill_type=ALL',null,true)
      if(!meta)return []
      const url=new URL(meta.download_url)
      need(url.origin==='https://api.mch.weixin.qq.com'&&url.pathname==='/v3/billdownload/file'&&!url.username&&!url.password,'微信账单下载地址无效')
      const path=url.pathname+url.search,ts=seconds(),n=nonce(),sig=signature(c.privateKey,['GET',path,ts,n,'',''].join('\n'))
      const r=await send(url,{redirect:'error',signal:AbortSignal.timeout(20000),headers:{Authorization:'WECHATPAY2-SHA256-RSA2048 mchid="'+c.mchid+'",nonce_str="'+n+'",timestamp="'+ts+'",serial_no="'+c.serial+'",signature="'+sig+'"','User-Agent':'XiangLiXian/3.9'}})
      need(r.ok,'微信账单下载失败')
      const data=Buffer.from(await r.arrayBuffer()),algo=String(meta.hash_type).toLowerCase()
      need(['sha1','sha256'].includes(algo)&&createHash(algo).update(data).digest('hex')===String(meta.hash_value).toLowerCase(),'微信账单摘要不符')
      return parseBill(data.toString('utf8'),c.mchid)
    }
  }
}

// 模拟渠道单独持久化，不用业务流水反推渠道结果。测试通知也必须走 RSA 验签和 GCM 解密。
export function simulation(sql){
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
  const c={appid:'wxTESTLOCALDEMO001',mchid:'demo',keyId:'LOCAL_TEST',publicKey,secret:randomBytes(32)}
  sql.exec('CREATE TABLE IF NOT EXISTS wx_sim(number TEXT PRIMARY KEY,day TEXT,body TEXT NOT NULL)')
  const read=no=>JSON.parse(sql.prepare('SELECT body FROM wx_sim WHERE number=?').get(no)?.body||'null')
  const save=(no,data)=>{
    sql.prepare('INSERT INTO wx_sim VALUES(?,?,?) ON CONFLICT(number) DO UPDATE SET day=excluded.day,body=excluded.body').run(no,dateStr(),JSON.stringify(data))
    return data
  }
  const query=t=>read(t.number)
  function encode(kind,data,eventId=randomNo('E')){
    const iv=nonce().slice(0,12),aad=kind==='pay'?'transaction':'refund'
    const cipher=createCipheriv('aes-256-gcm',c.secret,iv)
    cipher.setAAD(Buffer.from(aad))
    const bytes=Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final(),cipher.getAuthTag()])
    const raw=JSON.stringify({id:eventId,event_type:kind==='pay'?'TRANSACTION.SUCCESS':'REFUND.'+data.refund_status,resource:{algorithm:'AEAD_AES_256_GCM',nonce:iv,associated_data:aad,ciphertext:bytes.toString('base64')}})
    const ts=seconds(),n=nonce()
    return {raw,headers:{'Content-Type':'application/json','wechatpay-timestamp':ts,'wechatpay-nonce':n,'wechatpay-serial':c.keyId,'wechatpay-signature':signature(privateKey,ts+'\n'+n+'\n'+raw+'\n')}}
  }
  return {config:c,query,encode,
    prepay(t){
      if(!query(t))save(t.number,{appid:c.appid,mchid:c.mchid,out_trade_no:t.number,trade_state:'NOTPAY',amount:{total:t.amount,currency:'CNY'}})
      return 'mock_'+t.number
    },
    collect(t){
      const data=query(t)
      need(data&&data.trade_state!=='CLOSED','该模拟支付单已关闭')
      if(data.trade_state==='SUCCESS')return data
      return save(t.number,{...data,trade_state:'SUCCESS',transaction_id:randomNo('WX'),success_time:new Date().toISOString()})
    },
    close(t){
      const data=query(t)
      need(data?.trade_state!=='SUCCESS','已支付，不能关单')
      save(t.number,{...data,trade_state:'CLOSED'})
    },
    refund(r,t){
      if(query(r))return query(r)
      const pay=query(t)
      need(pay?.trade_state==='SUCCESS','渠道未确认原交易')
      const used=sql.prepare("SELECT coalesce(sum(json_extract(body,'$.amount.refund')),0) AS n FROM wx_sim WHERE json_extract(body,'$.out_trade_no')=?").get(t.number).n
      need(used+r.amount<=pay.amount.total,'渠道可退余额不足')
      return save(r.number,{out_trade_no:t.number,out_refund_no:r.number,mchid:c.mchid,transaction_id:pay.transaction_id,refund_id:randomNo('RF'),refund_status:'SUCCESS',amount:{total:t.amount,refund:r.amount,currency:'CNY'},success_time:new Date().toISOString()})
    },
    bill(day){
      return sql.prepare('SELECT * FROM wx_sim WHERE day=?').all(day).flatMap(x=>{
        const d=JSON.parse(x.body)
        if((d.refund_status||d.trade_state)!=='SUCCESS')return []
        return [{number:x.number,kind:d.refund_id?'refund':'pay',state:'SUCCESS',channel:d.refund_id||d.transaction_id,amount:d.amount.refund??d.amount.total}]
      })
    }
  }
}
