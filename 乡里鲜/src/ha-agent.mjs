// 独立的备机探测进程。只接受本机监督进程的 IPC 指令，无公网控制端口。
import {voter} from './ha-voter.mjs'
import {preparePair} from './ha-pair.mjs'
import {reconcile,reserveRange} from './ha-reconcile.mjs'
import {replicate,audit,verify} from './ha-copy.mjs'
import {explanation} from './recovery.mjs'
const member=process.env.XLX_VOTER_DIR?voter(process.env.XLX_VOTER_DIR,process.env.XLX_VOTER_ID,process.env.XLX_VOTER_GROUP):null
const roles=['admin','customer','store','wechat']
async function check(port,secret){
  return Promise.all(roles.map(async(role,i)=>{
    const t=Date.now()
    try{
      const r=await fetch('http://127.0.0.1:'+(port+i)+'/health',{signal:AbortSignal.timeout(1100),redirect:'error',headers:{'x-xlx-lab':secret}})
      const body=await r.json()
      return {role,ms:Date.now()-t,ok:r.ok&&body.ok===true&&body.role===role&&body.app==='xianglixian'}
    }catch{return {role,ms:Date.now()-t,ok:false}}
  }))
}
if(!process.send)throw Error('请从管理后台启动双机演练')
process.on('disconnect',()=>process.exit(0))
process.on('message',async m=>{
  try{
    let result
    if(m.op==='probe')result=await check(m.port,m.secret)
    else if(m.op==='member'&&member)result=member(m)
    else if(m.op==='pair')result=await preparePair(m)
    else if(m.op==='merge')result=reconcile(m)
    else if(m.op==='reserve')result=reserveRange(m.file)
    else if(m.op==='copy')result=await replicate(m.source,m.target,m.expected)
    else if(m.op==='verify')result=verify(m.file,m.expected)
    else if(m.op==='audit')result=audit(m.file)
    else throw Error('未知指令')
    if(process.connected)process.send({id:m.id,result})
  }catch(e){if(process.connected)process.send({id:m.id,error:explanation(e)})}
})
