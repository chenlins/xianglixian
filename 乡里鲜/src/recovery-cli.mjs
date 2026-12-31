import {manifest,unpack,validId,insist,keyFor,safeDir,cleanUnder,atomic} from './archive.mjs'
import {explanation} from './recovery.mjs'
import {join,resolve,dirname,basename,isAbsolute} from 'node:path'
import {existsSync,mkdtempSync,renameSync,readdirSync} from 'node:fs'

const [command,source,keyFile,target]=process.argv.slice(2)
try{
  insist(['list','restore-to'].includes(command)&&source&&isAbsolute(source)&&keyFile&&isAbsolute(keyFile),'用法见 docs/运维与高可用/服务器部署与灾难恢复.md，请填写绝对路径')
  const key=keyFor({key:keyFile})
  const base=safeDir(resolve(source),false)
  if(command==='list'){
    for(const id of readdirSync(base).filter(validId).sort().reverse()){
      try{
        const m=manifest(join(base,id),key,id)
        console.log(id,m.version,m.kind,'账本数',m.stats.books.length)
      }catch{console.log(id,'清单验证失败');process.exitCode=1}
    }
  }else{
    const id=basename(base)
    insist(validId(id)&&target&&isAbsolute(target)&&!existsSync(target),'需指定完整备份目录及尚不存在的恢复目录')
    const parent=safeDir(dirname(resolve(target)),false)
    const tmp=mkdtempSync(join(parent,'.xlx-drill-'))
    try{
      const m=await unpack(base,key,id,tmp)
      safeDir(join(tmp,'.recovery'))
      atomic(join(tmp,'.recovery','settings-at-backup.json'),JSON.stringify(m.settings))
      insist(!existsSync(target),'目标目录已存在，取消操作')
      renameSync(tmp,target)
      console.log('隔离恢复通过',id,'版本',m.version,'账本数',m.stats.books.length,'请妥善保管已还原的明文文件')
    }finally{cleanUnder(parent,tmp)}
  }
}catch(e){console.error(explanation(e));process.exitCode=1}
