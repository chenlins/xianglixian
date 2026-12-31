import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {join,resolve} from 'node:path'
import {readFileSync,writeFileSync,mkdirSync,existsSync,copyFileSync,realpathSync,unlinkSync,rmdirSync} from 'node:fs'
import {randomBytes,createHash} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'

const root=fileURLToPath(new URL('..',import.meta.url))
const storage=regional=>join(root,'data',regional?'.regions':'.vm')
const liveProject=regional=>regional?'xlx-regions':'xlx-vm'
const members=['a','b','c']
const check=(v,m)=>{if(!v)throw Error(m)}
function docker(args,env=process.env,silent=false){
  const r=spawnSync('docker',args,{env,cwd:root,encoding:'utf8',windowsHide:true,stdio:silent?'pipe':'inherit'})
  if(r.error||r.status!==0)throw Error('Docker 执行失败 '+args.slice(0,2).join(' ')+'，请检查 Docker Desktop、/dev/kvm 与 /dev/net/tun')
  return r.stdout?.trim()
}
export function vmConfig(id,base,secret,release){
  check(members.includes(id)&&[29186,30186,31186,32186].includes(base)&&/^[0-9a-f]{64}$/.test(secret)&&/^[0-9a-f]{12,64}$/.test(release),'虚拟机启动参数无效')
  const b=Buffer.alloc(4096)
  const n=members.indexOf(id)+11,regional=base>=31186
  const network=regional?['XLX_REGION=1','PREFIX=10.205.'+n,'HOST_IP=10.205.'+n+'.11']:['PREFIX=10.203.65','HOST_IP=10.203.65.'+n]
  b.write(['ID='+id,...network,'XLX_MESH_PUBLIC='+base,
    'XLX_MESH_KEY='+secret,'RELEASE='+release,''].join('\n'))
  return b
}
export function build(regional=false){
  const home=storage(regional)
  const images=regional?['xlx-region-node:7.5-dev','xlx-region-gateway:7.5-dev']:['xlx-host-node:6.4','xlx-host-gateway:6.4']
  mkdirSync(join(home,'bundle'),{recursive:true})
  const file=join(home,'bundle','images.tar')
  docker(['build','-f','deploy/vm/Dockerfile','--target',regional?'routed':'runner','-t',regional?'xlx-route-qemu:7.5-dev':'xlx-qemu:6.4','deploy'])
  for(const [i,name] of images.entries()){
    docker(['build','-f','deploy/mesh/Dockerfile','--target',i?(regional?'region-gateway':'host-gateway'):'node','-t',name,'.'])
  }
  const revision=createHash('sha256').update(docker(['image','inspect','--format','{{.Id}}',...images],process.env,true)).digest('hex')
  if(!existsSync(file)||!existsSync(file+'.id')||readFileSync(file+'.id','utf8')!==revision){
    // A temporary development build may coexist with the installed simulation.
    check(!docker(['ps','-q','--filter','label=com.docker.compose.project='+liveProject(regional),'--filter','label=com.docker.compose.project.working_dir='+resolve(root)],process.env,true),'更新前请先执行 npm run '+(regional?'regions':'vm')+' -- stop')
    docker(['image','save','-o',file,...images])
    writeFileSync(file+'.id',revision)
  }
  return file
}
export function vmLab(project='xlx-vm',dir){
  const regional=project.startsWith('xlx-regions'),home=storage(regional)
  const isTest=project!==liveProject(regional)
  check(!isTest||/^xlx-(vm|regions)-qa[0-9a-f]{2,12}$/.test(project),'项目名不合法')
  dir??=isTest?join(home,project):home
  const base=(regional?31186:29186)+(isTest?1000:0)
  const prefix=regional?'XLX_REGIONS_':'XLX_VM_'
  const env={...process.env,[prefix+'DIR']:resolve(dir).replaceAll('\\','/')}
  for(let i=0;i<8;i++)env[prefix+'PORT_'+i]=String(base+i)
  const extra=regional&&isTest&&process.env.XLX_SOAK_VM==='1'?['-f','deploy/regions/soak.yaml']:[]
  const compose=(args,silent)=>docker(['compose','-p',project,'-f',regional?'compose.regions.yaml':'compose.vm.yaml',...extra,...args],env,silent)
  const key=join(dir,'observer.key')
  const secret=()=>readFileSync(key,'utf8').trim()
  const up=()=>{
    const file=join(home,'bundle','images.tar')
    if(!existsSync(file)||!existsSync(file+'.id'))build(regional)
    if(isTest){
      mkdirSync(join(dir,'bundle'),{recursive:true})
      copyFileSync(file,join(dir,'bundle','images.tar'))
    }
    if(!existsSync(key)){
      check(!members.some(id=>existsSync(join(dir,id,'state.qcow2'))),'已有磁盘但缺少密钥，请先恢复原配置')
      writeFileSync(key,randomBytes(32).toString('hex'),{mode:0o600,flag:'wx',flush:true})
    }
    if(regional)mkdirSync(join(dir,'traffic'),{recursive:true})
    const revision=readFileSync(file+'.id','utf8')
    for(const id of members){
      mkdirSync(join(dir,id),{recursive:true})
      const p=join(dir,id,'config.bin'),cfg=vmConfig(id,base,secret(),revision)
      if(!existsSync(p)||!readFileSync(p).equals(cfg))writeFileSync(p,cfg,{flush:true,mode:0o600})
    }
    compose(['up','-d','--no-build'])
  }
  const endpoint=async index=>{
    const r=await fetch('http://127.0.0.1:'+(base+index)+'/status',{headers:{'x-xlx-observer':secret()},redirect:'error',signal:AbortSignal.timeout(3300)})
    check(r.ok,'尚未取得多数派确认')
    const s=await r.json()
    check(!!s.regions===regional&&s.hosts&&s.gateway?.rows.length===3,'不属于虚拟机集群')
    return s
  }
  const observer=()=>endpoint(4)
  const diagnostics=()=>Promise.any([5,6,7].map(endpoint))
  const lan=args=>compose(['exec','-T','lan',...args],true)
  const delay=(id,value)=>{
    check(regional&&members.includes(id),'请指定演练机房 a、b 或 c')
    const ms=value==='reset'?5+members.indexOf(id)*3:Number(value)
    check(Number.isInteger(ms)&&ms>=1&&ms<=85,'模拟延迟需为 1 至 85 毫秒或 reset')
    lan(['tc','qdisc','replace','dev','tap'+id,'root','netem','delay',ms+'ms'])
    return ms
  }
  const running=id=>!!compose(['ps','-q','--status','running','vm'+id],true)
  const ops=(cmd,id)=>{
    check(members.includes(id),'只允许操作虚拟机 a、b、c')
    if(cmd==='kill'){
      check(running(id),'虚拟机已关机')
      compose(['kill','-s','SIGKILL','vm'+id])
    }else if(cmd==='disconnect'){
      check(running(id),'请先启动该虚拟机')
      lan(['ip','link','set','tap'+id,regional?'down':'nomaster'])
    }else if(cmd==='recover'){
      if(!regional)lan(['ip','link','set','tap'+id,'master','xlxlan'])
      lan(['ip','link','set','tap'+id,'up'])
      if(!running(id))compose(['start','vm'+id])
    }else throw Error('请使用 up、status、kill、disconnect、recover、stop、build 或 test')
  }
  const stop=async()=>{
    const on=members.filter(running)
    for(const id of on)try{compose(['exec','-T','vm'+id,'sh','-c','echo stop | socat - UNIX-CONNECT:/run/clean.sock'],true)}catch{}
    for(let i=0;on.length&&i<14;i++){
      if(!compose(['ps','-q','--status','running',...on.map(id=>'vm'+id)],true))break
      await wait(1000)
    }
    compose(['down','--timeout','8'])
  }
  return {regional,delay,ops,observer,diagnostics,endpoint,compose,lan,base,up,stop}
}
export async function ready(lab,until,ms=100000){
  const end=Date.now()+ms
  let passed=''
  while(Date.now()<end){
    try{
      const s=await lab.diagnostics()
      if(until(s)&&(!lab.regional||lab.standalone70&&s.regions?.confirmed===3))return s
      if(lab.regional&&until(s)&&await liveDNS(lab,s)){
        const key=s.epoch+'-'+s.regions.address
        if(key===passed)return s
        passed=key
      }else passed=''
    }catch{passed=''}
    await wait(480)
  }
  throw Error('未能在时限内取得多数派与网关状态，请检查虚拟机和网络')
}
async function liveDNS(lab,s){
  if(!s.active||s.regions.confirmed<2||s.regions.addresses.length!==s.nodes.filter(n=>n.up).length)return false
  const fromClient=await lab.observer()
  const good=r=>r.active&&r.epoch===s.epoch&&r.regions.confirmed>=2&&r.regions.address===s.regions.address&&
    r.regions.traffic?.rows.every(x=>x.ready===r.nodes.find(n=>n.id===x.id)?.up)
  return good(s)&&good(fromClient)
}
export const complete=s=>s.active&&s.nodes.every(n=>n.matched&&n.machine?.engine)&&s.gateway.active&&s.gateway.rows.every(g=>g.up)
export async function test(regional=false,preview,drill){
  const home=storage(regional)
  const project=liveProject(regional)+'-qa'+randomBytes(5).toString('hex'),dir=join(home,project)
  const lab=vmLab(project,dir)
  if(!existsSync(join(home,'bundle','images.tar.id')))build(regional)
  mkdirSync(dir)
  try{
    lab.up()
    await ready(lab,complete,180000)
    if(drill)await drill(lab)
    else await (await import('../test/vm-flow.mjs')).exerciseVM({...lab,preview})
  }finally{
    await lab.stop()
    // Only the files in this turn's newly generated, nonpersistent test directory.
    check(realpathSync(dir)===join(realpathSync(home),project)&&/^xlx-(vm|regions)-qa[0-9a-f]{10}$/.test(project),'临时目录不匹配')
    for(const sub of [...members,'bundle',...(regional?['traffic']:[])]){
      const folder=join(dir,sub)
      if(!existsSync(folder))continue
      check(realpathSync(folder)===join(realpathSync(dir),sub),'测试目录已变化')
      for(const file of sub==='traffic'?['totals.json','next.json']:sub==='bundle'?['images.tar']:['config.bin','state.qcow2','first.qcow2']){
        const p=join(folder,file)
        if(existsSync(p))unlinkSync(p)
      }
      rmdirSync(folder)
    }
    if(existsSync(join(dir,'observer.key')))unlinkSync(join(dir,'observer.key'))
    rmdirSync(dir)
  }
}
async function main(regional,cmd='status',id,value){
  if(cmd==='test')return test(regional)
  if(cmd==='build'){console.log('镜像包',build(regional));return}
  const lab=vmLab(liveProject(regional))
  if(cmd==='stop')return lab.stop()
  if(regional&&cmd==='delay'){
    console.log('机房',id,'单向模拟延迟',lab.delay(id,value),'ms')
    return
  }
  if(regional&&cmd==='dns'){
    const records=JSON.parse(lab.lan(['node','/opt/client.mjs','check']))
    console.log('在模拟客户端查询 shop.xlx.test')
    console.table(records.map(row=>({服务器:row.server,解析:row.address||'无有效答案',缓存秒数:row.ttl||'—'})))
    check(records.some(x=>x.address&&records.filter(y=>y.address===x.address).length>=2),'未取得两处一致应答，暂停新连接')
    return
  }
  if(cmd==='up')lab.up()
  else if(cmd!=='status')lab.ops(cmd,id)
  const s=cmd==='status'?await lab.diagnostics().catch(()=>{throw Error('未能读取多数状态，请检查虚拟机及网络，暂勿重试付款')}):await ready(lab,s=>{
    if(cmd==='up')return complete(s)
    if(cmd==='recover')return s.active&&s.gateway.active&&s.nodes.find(n=>n.id===id)?.matched&&s.gateway.rows[members.indexOf(id)]?.up
    return s.active&&s.gateway.active&&s.nodes.filter(n=>n.up).length===2&&!s.nodes.find(n=>n.id===id).up
  },cmd==='up'?180000:65000)
  if(cmd!=='status'){
    const gate=await lab.observer()
    check(gate.gateway.active===s.gateway.active,'入口仍在切换，请稍后核对')
  }
  if(regional){
    console.log('三地多点写入 http://127.0.0.1:31186/#regions  协调节点',s.leader,s.regions.domain,'→',s.regions.address||'等待接管')
    console.table(s.regions.rows.map(x=>({机房:x.name,地址:x.ip,应答:x.value,一致:x.ok,毫秒:x.ms})))
    console.table(s.regions.traffic?.rows.map(x=>({机房:x.id,接入:x.ready,请求:x.total,延迟毫秒:x.rtt,CPU:x.cpu,处理中:x.inflight,排队:x.pending})))
    console.table(s.nodes.map(n=>({机房:n.id,可写:n.up&&n.serving,本次启动只读:n.readCount,提交:n.writes?.total,最后提交:n.writes?.seq,冲突:n.conflicts,落后:n.lag})))
    console.table(s.races?.slice(0,5)||[])
    console.log('增量版本',s.seq,'最近压缩字节',s.feed?.recent||0,'累计字节',s.feed?.bytes||0,'分片',s.feed?.shards.length||16)
    console.table(s.nodes.map(({id,performance:p})=>({机房:id,接收字节:p?.received,发出字节:p?.sent,最近同步毫秒:p?.delay,读每秒:p?.read.rps,写每秒:p?.write.rps,读P95:p?.read.p95,写P95:p?.write.p95})))
    console.log('归档',s.archive?.count||0,'次 清理至',s.archive?.cleaned||0,'未清理增量',(s.feed?.bytes||0)-(s.archive?.bytes||0),'字节')
    console.table(s.nodes.map(n=>({机房:n.id,数据库:n.storage?.allocated,业务行:n.storage?.rows,冷日志:n.cold?.archives,etcd:n.bytes,使用:n.inUse,恢复:n.cold?.restored,异常:n.cold?.error})))
    console.log('最近调度',s.regions.traffic?.events.slice(0,3))
  }else console.log('跨服务器演练 http://127.0.0.1:29186/#vm  主机',s.leader,'VIP',s.gateway.vip,'网关',s.gateway.active||'等待接管')
  console.table(s.nodes.map((n,i)=>({服务器:n.id,IP:n.machine?.ip,引擎:n.machine?.engine,启动:n.machine?.boot,在线:n.up,网关:s.gateway.rows[i].state,同步:n.matched,版本:n.seq})))
}
if(process.argv[1]===fileURLToPath(import.meta.url))main(process.argv[2]==='regions',...process.argv.slice(process.argv[2]==='regions'?3:2)).catch(e=>{console.error(e.message);process.exitCode=1})
