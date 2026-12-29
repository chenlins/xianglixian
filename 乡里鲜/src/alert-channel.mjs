// 凭据只从服务端配置读取。测试收件箱不访问网络。
import {readFileSync} from 'node:fs'
import {connect} from 'node:tls'
import {createInterface} from 'node:readline'
import {randomUUID} from 'node:crypto'
import {isAbsolute} from 'node:path'
const valid=(ok,msg)=>{if(!ok)throw Error(msg)}
const addr=/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i
export function channels(env=process.env){
  if(env.XLX_MONITOR_LIVE!=='enabled')return {mode:'mock',ready:{email:true,wecom:true}}
  try{
    valid(isAbsolute(env.XLX_MONITOR_CONFIG),'路径错误')
    const config=JSON.parse(readFileSync(env.XLX_MONITOR_CONFIG,'utf8').replace(/^\uFEFF/,''))
    const {email:m,wecomKey}=config
    const email=!!(m&&typeof m.host==='string'&&/^[a-z0-9.-]+$/i.test(m.host)&&Number.isInteger(m.port)&&m.port>=1&&m.port<=65535&&
      [m.from,m.to].every(x=>typeof x==='string'&&addr.test(x))&&[m.user,m.password].every(x=>typeof x==='string'&&x.length>0&&!/[\r\n]/.test(x)))
    const wecom=typeof wecomKey==='string'&&/^[a-zA-Z0-9_-]{12,128}$/.test(wecomKey)
    return {mode:'live',ready:{email,wecom},config}
  }catch{return {mode:'live',ready:{email:false,wecom:false}}}
}
const b64=s=>Buffer.from(s,'utf8').toString('base64')
export async function smtp(m,text,dial=connect){
  const sock=dial({host:m.host,port:m.port,servername:m.host,rejectUnauthorized:true})
  const timer=setTimeout(()=>sock.destroy(Error('邮件响应超时')),15000)
  const lines=createInterface({input:sock,crlfDelay:Infinity})
  const reader=lines[Symbol.asyncIterator]()
  async function expect(command,code){
    if(command!==null)sock.write(command+'\r\n')
    for(let i=0;i<80;i++){
      const {done,value}=await reader.next()
      valid(!done&&Number(value.slice(0,3))===code,'邮件服务未接受请求')
      if(value[3]!=='-')return
    }
    throw Error('邮件协议返回异常')
  }
  try{
    await expect(null,220)
    await expect('EHLO xlx.local',250)
    await expect('AUTH LOGIN',334)
    await expect(b64(m.user),334)
    await expect(b64(m.password),235)
    await expect('MAIL FROM:<'+m.from+'>',250)
    await expect('RCPT TO:<'+m.to+'>',250)
    await expect('DATA',354)
    const message=['From: '+m.from,'To: '+m.to,'Date: '+new Date().toUTCString(),
      'Message-ID: <'+randomUUID()+'@'+m.from.split('@')[1]+'>',
      'Subject: =?UTF-8?B?'+b64(text.split('\n')[0].slice(0,30))+'?=',
      'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',
      ...b64(text).match(/.{1,76}/g),'.'].join('\r\n')
    await expect(message,250)
    sock.end('QUIT\r\n')
  }finally{clearTimeout(timer);lines.close();sock.destroy()}
}
export async function deliver(config,job,transport=fetch,mail=smtp){
  valid(config.mode===job.mode,'投递环境已切换')
  if(job.mode==='mock')return
  valid(config.ready[job.channel],'服务端通道未配置')
  if(job.channel==='email')return mail(config.config.email,job.text)
  valid(job.channel==='wecom','投递通道错误')
  const response=await transport('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key='+config.config.wecomKey,{
    method:'POST',headers:{'content-type':'application/json'},redirect:'error',signal:AbortSignal.timeout(8000),
    body:JSON.stringify({msgtype:'text',text:{content:job.text}})
  })
  valid(response.ok&&(await response.json()).errcode===0,'企业微信未接受请求')
}
