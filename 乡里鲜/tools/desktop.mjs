import {spawn} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {dirname,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'

const root=dirname(dirname(fileURLToPath(import.meta.url)))
const folder=resolve(process.env.XLX_DATA||resolve(root,'data'))
const url='http://127.0.0.1:'+Number(process.env.XLX_PORT||5186)
async function listening(){
  try{
    const r=await fetch(url+'/health',{signal:AbortSignal.timeout(1500)})
    return (await r.json()).app==='xianglixian'
  }catch{return false}
}
async function run(){
  if(Number(process.versions.node.split('.')[0])<24)throw Error('请使用 Node.js 24 或更高版本')
  if(process.argv.includes('--stop')){
    if(!await listening())return console.log('服务当前未启动。')
    const res=await fetch(url+'/quit',{method:'POST',headers:{'x-local-key':readFileSync(resolve(folder,'local.key'),'utf8')}})
    if(!res.ok)throw Error('无法关闭，请核对启动目录。')
    console.log('本地服务已停止。')
    return
  }
  if(!await listening()){
    const proc=spawn(process.execPath,['src/host.mjs'],{cwd:root,detached:true,stdio:'ignore',windowsHide:true})
    proc.unref()
    for(let n=0;n<30;n++){
      await wait(200)
      if(await listening())break
      if(proc.exitCode!==null)break
    }
    if(!await listening())throw Error('启动失败，请在项目目录运行 node src/host.mjs 查看原因。')
  }
  console.log('乡里鲜  '+url)
  if(!process.argv.includes('--no-open')){
    const offset=process.argv.includes('--customer')?1:process.argv.includes('--store')?2:0
    const dest=offset?'http://127.0.0.1:'+(Number(process.env.XLX_PORT||5186)+offset):url+(process.argv.includes('--ports')?'/ports':'')
    spawn('explorer.exe',[dest],{stdio:'ignore',windowsHide:true,detached:true}).unref()
  }
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
