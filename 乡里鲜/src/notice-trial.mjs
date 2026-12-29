// 仅演示主公司、服务端显式开启、已验证的微信登录可使用体验版通道。
export function templateData(mapping,values){
  const fields={}
  const types={order:'character_string',store:'thing',event:'thing',status:'thing',time:'time',deadline:'time',amount:'amount'}
  for(const item of mapping.split(/[，,\n]/)){
    const match=/^([a-z_]+)([1-9]\d?)\s*=\s*([a-z]+)$/.exec(item.trim())
    if(!match||types[match[3]]!==match[1])throw Error('字段格式或类型不符，请按模板关键词配置')
    const key=match[1]+match[2]
    if(fields[key]||Object.keys(fields).length>=10)throw Error('字段重复或数量过多')
    if(values&&!values[match[3]])throw Error('订单缺少模板所需字段')
    const raw=values?.[match[3]]||''
    fields[key]={value:match[1]==='thing'?[...raw].slice(0,20).join(''):raw}
  }
  return fields
}

export function trialSender(settings,exchange=fetch){
  let cache
  const post=async(path,body)=>{
    const res=await exchange('https://api.weixin.qq.com/'+path,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{'content-type':'application/json'},body:JSON.stringify(body)})
    if(!res.ok)throw Error('微信服务异常')
    return res.json()
  }
  return async function deliver({openid,appid,rule,values,page,valid}){
    let sent=false
    try{
      const config=settings()
      if(!openid||!appid||config.appid!==appid||!config.secret)return {error:'微信登录配置已变化，需重新订阅',fatal:true}
      let data
      try{data=templateData(rule.mapping,values)}catch(e){return {error:e.message,fatal:true}}
      if(cache?.appid!==appid||cache.until<=Date.now()){
        const t=await post('cgi-bin/stable_token',{grant_type:'client_credential',appid,secret:config.secret})
        if(!t?.access_token||!(t.expires_in>0))return {error:'获取微信凭证失败，请核实体验版设置'}
        cache={appid,token:t.access_token,until:Date.now()+Math.max(0,t.expires_in-300)*1000}
      }
      if(!valid())return {cancel:true}
      sent=true
      const r=await post('cgi-bin/message/subscribe/send?access_token='+encodeURIComponent(cache.token),{
        touser:openid,template_id:rule.template,page,miniprogram_state:'trial',lang:'zh_CN',data
      })
      if(r?.errcode===0)return {ok:true}
      if(!Number.isInteger(r?.errcode))throw Error()
      if([40001,40014,42001].includes(r.errcode))cache=null
      if(r.errcode===43101)return {error:'微信未授权或次数已用完，请重新订阅',expired:true}
      return {error:'微信接口错误 '+r.errcode,fatal:![40001,40014,42001,-1,45009].includes(r.errcode)}
    }catch{
      return sent?{error:'微信响应不确定，暂停重发，请人工核实',unknown:true}:{error:'微信凭证服务暂时不可用'}
    }
  }
}
