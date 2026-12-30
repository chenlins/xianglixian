import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {randomBytes} from 'node:crypto'
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs'

const root=fileURLToPath(new URL('..',import.meta.url))
export function lab(project,base,key){
  if(!/^xlx-mesh(?:-qa[a-z0-9]+)?$/.test(project)||!Number.isInteger(base)||base<1024||base>65528||!/^[0-9a-f]{32,64}$/.test(key))throw Error('本地集群参数无效')
  const env={...process.env,XLX_MESH_KEY:key,XLX_FRONT:project==='xlx-mesh'?'10.203.63':'10.203.64'}
  for(let i=0;i<8;i++)env['XLX_PORT_'+i]=String(base+i)
  function docker(args,silent=false){
    const p=spawnSync('docker',args,{cwd:root,env,stdio:silent?'pipe':'inherit',encoding:'utf8',windowsHide:true})
    if(p.error||p.status!==0)throw Error('Docker 操作失败 '+args[0]+' '+args.at(-1))
    return p.stdout?.trim()
  }
  const compose=(args,silent)=>docker(['compose','-f','compose.mesh.yaml','-p',project,...args],silent)
  const observer=async()=>{
    const r=await fetch('http://127.0.0.1:'+(base+4)+'/status',{headers:{'x-xlx-observer':key},signal:AbortSignal.timeout(4500)})
    if(!r.ok)throw Error('尚未取得多数派状态')
    return r.json()
  }
  const ops=(cmd,id)=>{
    const gateway=['g1','g2'].includes(id)
    if(!gateway&&!['a','b','c'].includes(id))throw Error('指定节点 a、b、c 或网关 g1、g2')
    const name=gateway?id:'xlx'+id,net=project+'_ring',front=project+'_front'
    const container=compose(['ps','-a','-q',name],true)
    if(!/^[0-9a-f]{12,64}$/.test(container))throw Error('请先启动指定节点')
    const state=JSON.parse(docker(['inspect','--format','{{json .State.Running}}',container],true))
    const connected=n=>Object.hasOwn(JSON.parse(docker(['inspect','--format','{{json .NetworkSettings.Networks}}',container],true)),n)
    if(cmd==='kill'){
      if(!state)throw Error('该节点已停止')
      return compose(['kill','-s','SIGKILL',name])
    }
    if(cmd==='disconnect'||cmd==='cut-front'&&gateway){
      const n=cmd==='cut-front'?front:net
      if(!state||!connected(n))throw Error('节点已断开')
      return docker(['network','disconnect',n,container])
    }
    if(cmd==='recover'){
      if(!state)compose(['start',name])
      if(!connected(net))docker(['network','connect','--alias',name,net,container])
      if(gateway&&!connected(front))docker(['network','connect','--alias',name,front,container])
      return
    }
    throw Error('未知节点操作')
  }
  const up=()=>{
    compose(['build','xlxa','g1'])
    compose(['up','-d','--no-build'])
  }
  const diagnostics=()=>Promise.any([5,6,7].map(async i=>{
    const r=await fetch('http://127.0.0.1:'+(base+i)+'/status',{headers:{'x-xlx-observer':key},redirect:'error',signal:AbortSignal.timeout(2600)})
    if(!r.ok)throw Error()
    return r.json()
  }))
  return {ops,observer,up,compose,base,diagnostics}
}
export async function main(cmd='status',id){
  if(['test','test-gateways'].includes(cmd)){
    const group='xlx-mesh-qa'+randomBytes(5).toString('hex')
    const test=lab(group,28186,randomBytes(32).toString('hex'))
    try{
      test.up()
      if(cmd==='test-gateways')await (await import('../test/gateway-flow.mjs')).exerciseGateways(test)
      else await (await import('../test/mesh-flow.mjs')).exercise(test)
    }finally{
      // Generated project name only. Never target the persistent demonstration stack.
      if(/^xlx-mesh-qa[0-9a-f]{10}$/.test(group))test.compose(['down','--volumes','--timeout','4'])
    }
    return
  }
  const folder=join(root,'data','.mesh'),path=join(folder,'observer.key')
  if(cmd==='up'&&!existsSync(path)){
    mkdirSync(folder,{recursive:true})
    writeFileSync(path,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600,flush:true})
  }
  if(!existsSync(path))throw Error('请先执行 npm run mesh -- up')
  const item=lab('xlx-mesh',27186,readFileSync(path,'utf8').trim())
  if(cmd==='stop')return item.compose(['stop'])
  if(cmd==='up')item.up()
  else if(cmd!=='status')item.ops(cmd,id)
  const edges=new Set()
  for(let i=0;i<35;i++){
    try{
      const s=cmd==='status'?await item.diagnostics().catch(()=>item.observer()):await item.observer()
      const g=s.gateway,target=g?.rows.find(x=>x.id===id)
      if(cmd!=='status'&&(!s.active||!g?.active))throw Error()
      if(cmd==='up'&&!g.rows.every(x=>x.up)&&i<14)throw Error()
      if(target&&['kill','disconnect','cut-front'].includes(cmd)&&target.up)throw Error()
      if(['kill','disconnect'].includes(cmd)&&s.nodes.some(n=>n.id===id&&n.up))throw Error()
      if(cmd==='recover'&&!(target?target.up:s.nodes.find(n=>n.id===id)?.matched))throw Error()
      if(cmd==='up'){
        for(let j=0;j<4;j++){
          const res=await fetch('http://127.0.0.1:'+item.base+'/health',{signal:AbortSignal.timeout(4000)})
          if(res.ok)edges.add(res.headers.get('x-xlx-node'))
          await res.arrayBuffer()
        }
        if(i<14&&(!s.nodes.every(n=>n.matched)||edges.size<3))throw Error()
        if(edges.size<2)throw Error()
        console.log('入口健康检查已覆盖',Array.from(edges).sort().join(' / '))
      }
      console.log('任期',s.term,'主机',s.leader,'确认序号',s.seq,'入口 http://127.0.0.1:27186/')
      console.log('虚拟 IP',g.vip,'当前网关',g.active||'等待接管','入口任期',g.epoch)
      console.table(g.rows.map(x=>({网关:x.id,在线:x.up,持有地址:x.holder})))
      console.table(s.nodes.map(x=>({节点:x.id,在线:x.up,已同步:x.matched,序号:x.seq,落后:x.lag})))
      return
    }catch{if(i===34||cmd==='status'||cmd!=='up'&&i>=16)throw Error('集群未就绪或失去多数，请检查 Docker 与三个节点')}
    await new Promise(resolve=>setTimeout(resolve,900))
  }
}
if(process.argv[1]===fileURLToPath(import.meta.url))main(...process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1})
