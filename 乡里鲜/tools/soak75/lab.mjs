import {randomBytes,createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readFileSync,existsSync,statfsSync,createReadStream,writeFileSync,renameSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
export const home=fileURLToPath(new URL('.',import.meta.url))
export const root='D:/xianglixian',reports=resolve(root,'乡里鲜/data/soak')
export const fixture=resolve(root,'.调试/fee74.sqlite')
export const expected={"node":"sha256:2961cf472b63b0983718e638c56b773735edb8ee0d6d419754ea09216afed4c8","gateway":"sha256:dcb5ab5a71e267b757dbe3d0e3373dd5c2b646d8d77b95fd6166cc2155a62fd4"}
export const sha='4fdb2500a7c11f2ae7b4308ba877f7e3e47cb8612831b67088f196624a83116a'
export const production=['xlx-probe75-final-d25a5a3e','xlx-million75-final-7ef51d92']
export const zones=['a','b','c']
export const stamp=()=>new Date().toISOString()
export const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''))
export function save(p,obj){
  writeFileSync(p+'.tmp',JSON.stringify(obj,null,2)+'\n',{flush:true})
  renameSync(p+'.tmp',p)
}
export function cmd(args,env=process.env){
  return execFileSync('docker',args,{cwd:home,env,encoding:'utf8',maxBuffer:16000000,timeout:120000,windowsHide:true,stdio:['ignore','pipe','pipe']}).trim()
}
export const free=drive=>{const f=statfsSync(drive+':/');return Math.floor(f.bavail*f.bsize/2**30)}
export async function hash(p){
  const h=createHash('sha256')
  for await(const data of createReadStream(p))h.update(data)
  return h.digest('hex')
}
export async function until(fn,ms,pause=1100){
  let e
  const end=performance.now()+ms
  do{
    try{const value=await fn();if(value)return value}catch(error){e=error}
    await wait(pause)
  }while(performance.now()<end)
  throw Error('等待超时 '+(e?.message||'节点未能达到要求').slice(0,115))
}
export const url=(z,i)=>{assert.ok([...zones,'entry'].includes(z));return 'http://127.0.0.1:'+(39186+100*[...zones,'entry'].indexOf(z)+i)}
const image=k=>'xlx-region-'+k+':7.5'
const netIP=z=>'10.219.'+(11+zones.indexOf(z))+'.11'
export function definition(small,fast,patch=false){
  assert.ok(!patch||small)
  assert.ok(!fast||small)
  const ports=(z,n)=>Array.from({length:n},(_,i)=>url(z,i).slice(7)+':'+(29186+i))
  const services={},volumes={}
  if(!small){
    services.prepare={image:image('node'),volumes:['fixture:/state'],command:['node','-e',"require('node:fs').mkdirSync('/state/seed')"],networks:['sample']}
    volumes.fixture={}
  }
  for(const [idx,z] of zones.entries()){
    const environment={XLX_MEMBER:z,XLX_MESH_KEY:'${XLX_LAB_TOKEN:?isolated}',XLX_HOST_MODE:'1',XLX_REGION:'1',
      XLX_COMPARE_TEST:'4',XLX_HOST_IP:netIP(z),XLX_ENGINE_ID:'${XLX_LAB_ENGINE:?required}',XLX_ENGINE_VERSION:'${XLX_LAB_VERSION:?required}',
      XLX_MESH_PUBLIC:String(39186+100*idx),XLX_GUARD_DRILL:fast?'1':'0',XLX_75_ISOLATED:'1'}
    const node=services['xlx'+z]={image:image('node'),init:true,environment,networks:{sample:{ipv4_address:netIP(z)}},
      volumes:[z+'_data:/state'],ports:ports(z,5)}
    volumes[z+'_data']={}
    if(!small){
      node.environment.XLX_MILLION='isolated'
      node.depends_on={prepare:{condition:'service_completed_successfully'}}
      node.volumes.push('fixture:/fixture',{type:'bind',source:fixture,target:'/fixture73.sqlite',read_only:true},'./pinned-init.mjs:/app/million-init.mjs:ro')
      node.command=['sh','-c','node million-init.mjs && exec node src/mesh-node.mjs']
    }
    if(z==='b'){
      node.volumes.push('./delay.mjs:/app/delay.mjs:ro')
      environment.NODE_OPTIONS='--import=/app/delay.mjs'
    }
    services['gate'+z]={image:image('gateway'),init:true,cap_drop:['ALL'],network_mode:'service:xlx'+z,
      environment:{XLX_GATEWAY:'g'+(idx+1),XLX_MESH_KEY:environment.XLX_MESH_KEY,XLX_REGION:'1'}}
  }
  if(patch)for(const z of zones){
    services['xlx'+z].volumes.push('../../src/mesh-node.mjs:/app/src/mesh-node.mjs:ro','../../src/mesh-consensus.mjs:/app/src/mesh-consensus.mjs:ro','../../src/mesh-feed.mjs:/app/src/mesh-feed.mjs:ro')
    services['gate'+z].volumes=['../../src/region-gateway.mjs:/app/region-gateway.mjs:ro']
  }
  services.client={image:image('node'),init:true,networks:['sample'],ports:ports('entry',4),
    volumes:['./client.mjs:/app/client.mjs:ro','./balance.mjs:/app/balance.mjs:ro'],command:['node','client.mjs']}
  return {services,volumes,networks:{sample:{ipam:{config:[{subnet:'10.219.0.0/16'}]}}}}
}
export function lab(id,small,fast,patch=false){
  assert.ok(small?/^xlx-guard75-[a-f0-9]{10}$/.test(id):production.includes(id))
  const cfg=join(home,'compose-'+(patch?'compare':small?fast?'fast':'pilot':'million')+'.json')
  assert.deepEqual(read(cfg),definition(small,fast,patch))
  const docker=(...args)=>cmd(args,env)
  const env={...process.env,XLX_LAB_TOKEN:randomBytes(32).toString('hex'),XLX_LAB_ENGINE:cmd(['info','--format','{{.ID}}']),XLX_LAB_VERSION:cmd(['version','--format','{{.Server.Version}}'])}
  const compose=(...args)=>docker('compose','-p',id,'-f',cfg,...args)
  const label='{{index .Config.Labels "com.docker.compose.project"}}'
  const network=id+'_sample'
  function owner(z){
    assert.ok(zones.includes(z))
    const container=compose('ps','-q','xlx'+z)
    assert.match(container,/^[a-f0-9]{12,64}$/)
    assert.equal(docker('inspect','-f',label,container),id)
    assert.equal(docker('inspect','-f','{{.Image}}',container),expected.node)
    return container
  }
  function link(up,z){
    const c=owner(z)
    assert.equal(docker('network','inspect','-f','{{index .Labels "com.docker.compose.project"}}',network),id)
    const attached=()=>Object.hasOwn(JSON.parse(docker('inspect','-f','{{json .NetworkSettings.Networks}}',c)),network)
    if(attached()!==up){
      if(up)docker('network','connect','--ip',netIP(z),'--alias','xlx'+z,network,c)
      else docker('network','disconnect',network,c)
    }
    assert.equal(attached(),up)
  }
  function inject(kind,pid,z){
    if(kind==='network')return link(false,z)
    if(kind==='lag')return docker('exec','-u','node',owner('b'),'touch','/state/inject-once')
    assert.equal(kind,'freeze');assert.ok(Number.isInteger(pid)&&pid>1)
    const c=owner('a'),exec=(...a)=>docker('exec','-u','node',c,...a)
    assert.ok(exec('cat','/proc/'+pid+'/cmdline').includes('mesh-node.mjs'))
    exec('kill','-STOP',String(pid))
  }
  async function query(z,path='/status'){
    const r=await fetch(url(z,4)+path,{headers:{'x-xlx-observer':env.XLX_LAB_TOKEN},signal:AbortSignal.timeout(3900),redirect:'error'})
    if(!r.ok){await r.body.cancel();throw Error('监控 HTTP '+r.status)}
    return r.json()
  }
  const status=()=>Promise.any(zones.map(z=>query(z)))
  const complete=async()=>{
    const s=await status()
    if(!s.active||s.nodes.length!==3||s.regions?.confirmed!==3||!s.nodes.every(n=>n.up&&n.matched&&n.serving&&n.guard?.checks===2&&n.storage.orders===s.orders))return
    const proofs=await Promise.all(zones.map(z=>query(z,'/_guard-proof')))
    if(proofs.every((p,i)=>p.ready&&p.id===zones[i]&&p.seq===s.seq&&p.orders===s.orders&&p.hash===s.feed.digest&&p.epoch===s.epoch))return s
  }
  let own=false
  function up(){
    assert.ok(free('D')>=(small?8:50)&&free('C')>=6)
    for(const k of Object.keys(expected))assert.equal(docker('image','inspect','-f','{{.Id}}',image(k)),expected[k])
    for(const what of ['container','network','volume'])assert.ok(!docker(what,'ls',...(what==='container'?['-a']:[]),'-q','--filter','label=com.docker.compose.project='+id))
    own=true
    compose('up','-d','--no-build','--pull','never')
    for(const z of zones){
      owner(z)
      assert.equal(docker('inspect','-f','{{.Image}}',compose('ps','-q','gate'+z)),expected.gateway)
    }
  }
  const down=()=>{if(own)compose('down','--volumes','--timeout','12')}
  return {status,inject,complete,link,compose,up,down}
}
