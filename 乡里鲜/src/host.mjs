import {fork} from 'node:child_process'
import {Trio} from './ha-trio.mjs'
import {StrongFailover as Failover} from './ha-strong.mjs'
import {Monitor} from './monitor.mjs'
import {sampler} from './probe.mjs'
import {Recovery,explanation} from './recovery.mjs'
import {paths,cleanUnder} from './archive.mjs'
import {join} from 'node:path'
import {existsSync,readdirSync,readFileSync,writeFileSync,unlinkSync} from 'node:fs'

const p=paths()
// 掉电时优先恢复到上次确认可启动的站点。未加密的预检目录仅存在于受控工作区。
const startup=new Recovery(p)
const lock=join(p.state,'host.pid')
if(existsSync(lock)){
  const pid=Number(readFileSync(lock,'utf8'))
  if(!Number.isSafeInteger(pid)||pid<1)throw Error('请检查备份服务锁')
  try{if(pid!==process.pid){process.kill(pid,0);throw Error('该数据目录已有服务运行')}}
  catch(e){if(e.code!=='ESRCH')throw e}
  unlinkSync(lock)
}
writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600})
process.on('exit',()=>{
  try{if(readFileSync(lock,'utf8')===String(process.pid))unlinkSync(lock)}catch{}
})
const monitor=new Monitor(p.folder)
const ha=new Failover(p.folder,monitor)
const trio=new Trio(p.folder,monitor)
startup.finish(false)
for(const f of readdirSync(p.state)){
  if(/^[a-f0-9-]{36}$/.test(f)||/^B\d{17}-[a-f0-9]{12}\.tmp$/.test(f))cleanUnder(p.state,join(p.state,f))
}
const dbFile=join(p.folder,'shop.sqlite')
if(startup.data.records.length&&!existsSync(dbFile)){
  monitor.raise('db','数据库文件缺失','请在独立目录离线恢复并核查，已禁止创建空站')
  await monitor.flush()
  throw Error('找不到原数据库，请先离线恢复')
}


const probe=sampler(p.folder,Number(process.env.XLX_PORT||5186))
let live,probing=false,closing=false
const phase=(state,pid=0)=>monitor.service={state,pid,since:Date.now()}
const flush=()=>monitor.flush().catch(()=>console.error('提醒队列异常'))
const jobs=setInterval(()=>{monitor.checkBackup();flush()},1000)
const samplerTimer=setInterval(sample,5000)
async function sample(){
  const unit=live
  if(probing||!unit?.active||unit.stop||closing)return
  probing=true
  try{
    const metrics=await probe()
    if(unit!==live||unit.stop||!unit.active)return
    const needsRestart=monitor.sample(metrics)
    if(needsRestart&&monitor.d.settings.auto){
      const delay=monitor.restart('连续三次未通过健康检查')
      if(delay!==null){
        unit.restart=delay
        unit.stop=true
        phase('restarting')
        unit.child.kill('SIGKILL')
      }
    }
  }catch{monitor.raise('sampling','系统指标采集异常','请检查系统资源读取权限')}
  finally{probing=false;flush()}
}
async function finish(){
  closing=true;clearInterval(jobs);clearInterval(samplerTimer)
  await Promise.all([ha.close(),trio.close()])
  monitor.checkBackup();monitor.save(true)
  await flush()
}
function serve(testing=false,restarted=false){
  if(restarted&&!existsSync(dbFile)){
    phase('stopped')
    monitor.raise('db','数据库文件缺失','请检查数据目录，避免创建空库')
    monitor.save()
    setTimeout(()=>serve(false,true),30000)
    return
  }
  phase('starting')
  const child=fork(new URL('./server.mjs',import.meta.url),[],{windowsHide:true,env:{...process.env,XLX_SUPERVISED:'1'},execArgv:[]})
  const unit=live={child,active:false,stop:false}
  let pending,ready=false,intended=false
  const timer=setTimeout(()=>{if(!ready)child.kill('SIGKILL')},90000)
  const reply=m=>{if(child.connected)child.send(m,()=>{})}
  child.on('message',message=>{
    if(message.type==='restore')pending=message.request
    if(message.type==='drain'){
      unit.stop=true
      intended=message.reason==='quit'
      phase(message.reason==='quit'?'stopping':'restoring')
    }
    if(message.type==='request')monitor.request(message)
    if(message.type==='failover'||message.type==='cluster'){
      const lab=message.type==='cluster'?trio:ha
      lab.action(message.a,message.who)
        .then(value=>reply({type:'result',id:message.id,value}))
        .catch(e=>reply({type:'result',id:message.id,error:explanation(e)}))
    }
    if(message.type==='monitor'){
      try{
        const value=monitor.action(message.a,message.who)
        reply({type:'result',id:message.id,value})
        flush()
      }catch(e){reply({type:'result',id:message.id,error:explanation(e)})}
    }
    if(message.type==='ready'){
      clearTimeout(timer)
      if(testing)new Recovery(p).finish(true)
      ready=true
      reply({type:'active'})
    }
    if(message.type==='running'){
      unit.active=true
      phase('running',child.pid)
      monitor.log(restarted?'自动重启完成':testing?'恢复完成':'服务启动','四项服务已监听')
      monitor.save()
      sample()
    }
  })
  child.on('error',e=>console.error('服务进程异常',explanation(e)))
  child.on('close',async(code,signal)=>{
    clearTimeout(timer)
    unit.active=false
    if(!ready&&testing){
      new Recovery(p).finish(false)
      return serve()
    }
    if(pending){
      const recovery=new Recovery(p)
      try{
        await recovery.install(pending)
        serve(true)
      }catch(e){
        console.error('恢复失败，重新打开原站点',explanation(e))
        if(existsSync(recovery.journal))recovery.finish(false)
        serve()
      }
      return
    }
    if(intended||closing)return finish()
    const detail=unit.restart?'健康检查失败，已停止异常进程':'业务进程意外退出 · '+(signal||'退出码 '+code)
    monitor.raise('process','业务服务中断',detail)
    const delay=unit.restart??monitor.restart(detail)
    phase('restarting')
    flush()
    if(delay!==null)return setTimeout(()=>serve(false,true),delay)
    phase('stopped')
    if(!monitor.d.settings.auto){process.exitCode=1;return finish()}
    // 多次失败后暂停到限流窗口结束。不可用期间也继续尝试投递告警。
    setTimeout(()=>serve(false,true),Math.max(1000,monitor.d.restarts[0]+601000-Date.now()))
  })
}
serve()
ha.resume()
trio.resume()
