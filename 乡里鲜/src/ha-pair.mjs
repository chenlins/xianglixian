import {openSync,closeSync,fsyncSync,copyFileSync,renameSync,existsSync,unlinkSync,statSync,constants} from 'node:fs'
import {join,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import {DatabaseSync,backup} from 'node:sqlite'
import {safeDir,regular,insist,inspect} from './archive.mjs'
import {audit,verify} from './ha-copy.mjs'

function flush(file){
  const fd=openSync(file,'r+')
  try{fsyncSync(fd)}finally{closeSync(fd)}
}
function idle(file){
  for(const s of ['-wal','-shm','-journal'])insist(!existsSync(file+s),'目标副本仍有活动日志')
}
// 两个槽轮流用。只有独立监督进程原子保存 cluster.json 后，新槽才成为已确认版本。
// 任何一步中断，原来的两个槽都仍可用。失败后不允许从工作库推测确认结果。
export async function preparePair({source,targets,prior,expected,force=false}){
  const start=Date.now()
  regular(source)
  const files=targets.map(dir=>join(dir,'shop.sqlite'))
  const protectedFiles=[source,...prior].map(x=>resolve(x).toLowerCase())
  insist(files.length===2&&new Set(files.map(f=>resolve(f).toLowerCase())).size===2,'主备目标重复')
  for(const f of files)insist(!protectedFiles.includes(resolve(f).toLowerCase()),'禁止覆盖已确认副本')
  if(expected)for(const f of prior)verify(f,expected)
  const before=audit(source)
  if(!force&&expected&&before.hash===expected.hash){
    insist(prior.length===2,'未完成双份确认')
    return {...before,at:Date.now(),bytes:statSync(prior[0]).size,ms:Date.now()-start,written:false}
  }
  const temp=targets.map(dir=>join(dir,'pending-'+randomUUID()+'.sqlite'))
  try{
    for(let i=0;i<2;i++){
      safeDir(targets[i])
      const tmp=temp[i],target=files[i]
      if(i===0){
        const db=new DatabaseSync(source,{readOnly:true,timeout:2000})
        try{await backup(db,tmp,{rate:256})}finally{db.close()}
        inspect(tmp,true)
      }else copyFileSync(files[0],tmp,constants.COPYFILE_EXCL)
      idle(tmp);idle(target)
      flush(tmp)
      renameSync(tmp,target)
      verify(target,before)
    }
    insist(audit(source).hash===before.hash,'复制期间工作库发生变化')
    return {...before,at:Date.now(),bytes:statSync(files[0]).size,ms:Date.now()-start,written:true}
  }finally{
    for(const f of temp)if(existsSync(f))try{unlinkSync(f)}catch{}
  }
}
