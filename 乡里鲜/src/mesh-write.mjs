import {backup,DatabaseSync} from 'node:sqlite'
import {setTimeout as pause} from 'node:timers/promises'

// Refresh an idle worker through SQLite's backup API. Never swap a live WAL
// file out from under its connection or expose a losing transaction to a reader.
export async function refreshWorker(replica,work){
  const source=new DatabaseSync(replica,{readOnly:true})
  try{await backup(source,work)}finally{source.close()}
}

export class VersionConflict extends Error {
  constructor(){super('已有机房先提交，本次变更未写入')}
}
export function describe(path,body){
  if(path.startsWith('/wxpay/notify/'))return path.endsWith('/refund')?'退款回调':'支付回调'
  if(path.startsWith('/session'))return '登录会话'
  if(path.startsWith('/team'))return '员工管理'
  if(body.length<800000){
    try{
      const {op,action}=JSON.parse(body.toString())
      const labels={submit:'创建订单',payPrepare:'创建支付单',payMock:'确认收款',refund:'申请退款',
        returnItems:'退货退款',replay:'回调重放',save:'保存业务单',browse:'浏览商品',login:'登录',stock:'库存调整'}
      if(Object.hasOwn(labels,op||action))return labels[op||action]
    }catch{}
  }
  return '业务请求'
}
export function committed(base,id,action,seq,at){
  const stats=base.writes||{}
  const prev=stats[id]||{total:0}
  return {...stats,[id]:{seq,at,action,total:prev.total+1}}
}

// Re-execution is allowed only on a definite failed CAS. A lost RPC reply
// has unknown outcome and must never cause a payment to be sent again.
export async function localTransaction({load,execute,commit,discard,record,retry=true,wait=pause}){
  let first,retries=0
  for(;;){
    const base=await load()
    const response=await execute(base)
    let next
    try{
      next=await commit(base)
    }catch(e){
      if(!(e instanceof VersionConflict))throw e
      discard()
      first??=base.seq
      retries++
      if(!retry||retries>=6){
        await record({base:first,latest:base.seq,attempts:retries,outcome:'未提交，请刷新'})
        return {rejected:true}
      }
      await wait(15*retries+Math.floor(Math.random()*45))
      continue
    }
    const written=next.seq>base.seq
    if(retries||response.status===409){
      const outcome=response.status>=400?'重新校验未通过':written?'重算后提交':'沿用已确认结果'
      await record({base:first??base.seq,latest:next.seq,attempts:retries,outcome,status:response.status})
    }
    return {response,next,written,retries}
  }
}
