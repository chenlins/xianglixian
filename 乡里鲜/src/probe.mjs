import {cpus,totalmem,freemem,uptime} from 'node:os'
import {statfs} from 'node:fs/promises'
import {statSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'

export const roles={admin:'管理后台',customer:'顾客端',store:'自提门店',wechat:'微信接口'}
export const pct=(n,d)=>d>0?Math.min(100,Math.max(0,Math.round(1000*n/d)/10)):null
const cpuTimes=()=>cpus().reduce((v,c)=>{
  v.idle+=c.times.idle;v.all+=Object.values(c.times).reduce((a,b)=>a+b,0)
  return v
},{idle:0,all:0})
const elapsed=t=>Math.round((performance.now()-t)*10)/10
const bytes=f=>{try{return statSync(f).size}catch{return 0}}
export function database(folder){
  const begin=performance.now(),path=join(folder,'shop.sqlite')
  let sql
  try{
    sql=new DatabaseSync(path,{readOnly:true,timeout:500})
    const books=sql.prepare("SELECT count(*) n FROM books WHERE id IN ('demo','live')").get().n
    return {ok:books===2,ms:elapsed(begin),size:bytes(path)+bytes(path+'-wal')}
  }catch{return {ok:false,ms:elapsed(begin),size:bytes(path)}}
  finally{sql?.close()}
}
export async function health(role,port){
  const begin=performance.now()
  try{
    const res=await fetch('http://127.0.0.1:'+port+'/health',{redirect:'error',signal:AbortSignal.timeout(2000)})
    const x=await res.json()
    return {role,ok:res.ok&&x.app==='xianglixian'&&x.ok===true&&x.role===role,ms:elapsed(begin)}
  }catch{return {role,ok:false,ms:elapsed(begin)}}
}
export function sampler(folder,port){
  let last=cpuTimes()
  return async()=>{
    const current=cpuTimes(),delta=current.all-last.all
    const cpu=pct(delta-current.idle+last.idle,delta)
    last=current
    const total=totalmem(),available=freemem()
    const [volume,...services]=await Promise.all([statfs(folder).catch(()=>null),...Object.keys(roles).map((name,i)=>health(name,port+i))])
    const disk=volume&&{total:volume.bsize*volume.blocks,free:volume.bsize*volume.bavail,used:pct(volume.blocks-volume.bavail,volume.blocks)}
    return {at:Date.now(),cpu,memory:{total,free:available,used:pct(total-available,total)},disk,db:database(folder),services,uptime:uptime()}
  }
}
