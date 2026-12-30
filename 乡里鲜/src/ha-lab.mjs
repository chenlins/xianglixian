import http from 'node:http'
import {fork} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {insist} from './archive.mjs'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {database} from './probe.mjs'

// 只转发本机固定的四个业务入口，直接访问节点内部端口没有代理令牌。
export class LabProxy {
  constructor(port){
    this.port=port
    this.servers=[]
    this.route=null
    this.inflight=0
  }
  async open(){
    if(this.servers.length)return
    try{
      for(let i=0;i<4;i++){
        const server=http.createServer((req,res)=>this.forward(i,req,res))
        this.servers.push(server)
        server.listen(this.port+i,'127.0.0.1')
        await once(server,'listening')
      }
    }catch{
      this.close()
      throw Error('演练入口端口被占用，请调整 XLX_HA_PORT')
    }
  }
  async drain(){
    this.route=null
    for(let i=0;i<50&&this.inflight;i++)await sleep(60)
    insist(!this.inflight,'仍有请求处理中，已暂停切换')
  }
  close(){
    this.route=null
    for(const s of this.servers){s.close();s.closeAllConnections()}
    this.servers=[]
  }
  forward(i,req,res){
    const host='127.0.0.1:'+(this.port+i)
    const fail=code=>{
      if(res.headersSent)return res.destroy()
      res.writeHead(code,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','retry-after':'2'})
      res.end(JSON.stringify({error:code===503?(this.unavailable|| (this.confirm?'双机尚未确认，已暂停业务请求。请恢复后核对原订单和流水，勿重复提交':'双机演练正在切换，请稍后刷新并核对订单状态')):'仅允许本机演练访问'}))
    }
    if(req.headers.host!==host||!req.url.startsWith('/')||req.url.startsWith('//')||req.url.startsWith('/quit')||
      (req.headers.origin&&req.headers.origin!=='http://'+host))return fail(403)
    const node=this.route
    if(!node||node.dead||node.offline)return fail(503)
    const headers={...req.headers,host:'127.0.0.1:'+(node.port+i),'x-xlx-lab':node.secret,connection:'close'}
    if(req.headers.origin)headers.origin='http://'+headers.host
    delete headers['x-local-key']
    // 动态请求的状态码、响应头和响应体都等到监督进程确认两份副本后才对外发送。
    if(this.confirm&&!(req.method==='GET'&&/^\/(?:health|[a-z0-9-]+\.(?:js|css|png))?$/.test(req.url))){
      if(req.url.startsWith('/_ha-'))return fail(403)
      const execute=()=>new Promise((resolve,reject)=>{
        if(req.aborted)return reject(Error('请求中止'))
        const proxy=http.request({hostname:'127.0.0.1',port:node.port+i,path:req.url,method:req.method,headers,agent:false},r=>{
          const parts=[]
          r.on('data',part=>parts.push(part))
          r.once('error',reject)
          r.once('end',()=>r.complete?resolve({code:r.statusCode,headers:r.headers,body:Buffer.concat(parts)}):reject(Error('响应不完整')))
        })
        const timer=setTimeout(()=>proxy.destroy(Error('业务响应超时')),15000)
        proxy.once('close',()=>clearTimeout(timer))
        proxy.on('error',reject)
        req.on('error',()=>proxy.destroy(Error('请求中断')))
        req.pipe(proxy)
      })
      return this.confirm(node,execute,req.method).then(({value,seq,epoch})=>{
        if(res.destroyed)return
        const h={...value.headers,'x-xlx-drill':node.name,'x-xlx-epoch':String(epoch),'x-xlx-commit':String(seq)}
        delete h['transfer-encoding']
        res.writeHead(value.code,h)
        res.end(value.body)
      }).catch(()=>fail(503))
    }

    const proxy=http.request({hostname:'127.0.0.1',port:node.port+i,path:req.url,method:req.method,headers,agent:false},r=>{
      res.writeHead(r.statusCode,{...r.headers,'x-xlx-drill':node.name})
      r.on('error',()=>res.destroy())
      r.pipe(res)
    })
    this.inflight++
    proxy.once('close',()=>this.inflight--)
    proxy.on('error',()=>fail(503))
    proxy.setTimeout(15000,()=>proxy.destroy())
    req.on('error',()=>proxy.destroy())
    req.pipe(proxy)
  }
}
function launch(script,env={}){
  const child=fork(new URL(script,import.meta.url),[],{execArgv:[],windowsHide:true,silent:true,env:{...process.env,...env}})
  child.stdout.resume();child.stderr.resume()
  const u={child,dead:false}
  u.exit=new Promise(resolve=>{
    const closed=()=>{u.dead=true;resolve()}
    child.on('error',()=>{if(!child.pid)closed()})
    child.once('exit',closed)
  })
  return u
}
export async function halt(u){
  if(!u||u.dead)return
  u.child.kill('SIGKILL')
  const timeout=new AbortController()
  try{
    await Promise.race([u.exit,sleep(3500,null,{signal:timeout.signal})])
    insist(u.dead,'无法确认旧业务进程已经退出，禁止切换')
  }finally{timeout.abort()}
}
export function standby(member){
  const u=launch('./ha-agent.mjs',member?{XLX_VOTER_DIR:member.folder,XLX_VOTER_ID:member.id,XLX_VOTER_GROUP:member.group}:{XLX_VOTER_DIR:''})
  const pending=new Map()
  u.child.on('message',m=>pending.get(m.id)?.(m))
  u.exit.then(()=>{for(const cb of pending.values())cb({error:'备机探测进程退出'})})
  u.call=(op,args={})=>new Promise((resolve,reject)=>{
    if(!u.child.connected)return reject(Error('备机探测进程未连接'))
    const id=randomUUID()
    const done=m=>{
      clearTimeout(timer);pending.delete(id)
      if(m.error)reject(Error(m.error))
      else resolve(m.result)
    }
    const timer=setTimeout(()=>done({error:'备机操作超时'}),op==='probe'?2800:op==='member'?3200:12000)
    pending.set(id,done)
    u.child.send({id,op,...args},e=>{if(e)done({error:'备机通信异常'})})
  })
  return u
}
export async function primary(name,folder,gateway,agent,locked=false,strict=false,trio=false){
  const port=gateway+(name==='A'?10:name==='B'?20:30),secret=randomUUID()
  const u=launch('./server.mjs',{XLX_PORT:String(port),XLX_DATA:folder,XLX_LAB_SECRET:secret,XLX_LAB_GATE:String(gateway),XLX_LAB_TRIO:trio?'1':'0',XLX_LAB_STRICT:strict?'1':'0',XLX_LAB_LEDGER_LOCK:locked?'1':'0',
    XLX_CLOUD:'',XLX_SUPERVISED:'',XLX_PAY_LIVE:'off',XLX_PAY_DEMO:'on',XLX_PAY_FILE:'',XLX_AMAP_KEY:'',
    XLX_MONITOR_LIVE:'off',XLX_NOTICE_TRIAL:'off',XLX_WX_SETTINGS:'',XLX_WX_APPID:'',XLX_WX_SECRET:''})
  Object.assign(u,{name,port,secret,offline:false})
  try{
    const warmup=strict&&process.env.XLX_REGION==='1'?450:55
    for(let i=0;i<warmup&&!u.dead;i++){
      await sleep(160)
      const rows=await agent.call('probe',{port,secret})
      if(rows.every(x=>x.ok)&&database(folder).ok){
        u.initial={at:Date.now(),dbOk:true,rows}
        return u
      }
    }
    throw Error('演练业务节点启动失败，请检查内部端口和账本')
  }catch(e){await halt(u);throw e}
}
