import {countOrders} from './book-rows.mjs'
import {DatabaseSync,backup} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import {existsSync,renameSync,statSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {safeDir,regular,insist,inspect} from './archive.mjs'

const sha=()=>createHash('sha256')
const encode=v=>JSON.stringify(v,(_k,item)=>typeof item==='bigint'?{int:String(item)}:item instanceof Uint8Array?{blob:Buffer.from(item).toString('base64')}:item)
const quote=s=>'"'+s.replaceAll('"','""')+'"'
// 使用同一个 SQLite 读事务校验表结构与每一行内容，物理页号及 WAL 布局不参与核对。
export function audit(dbFile){
  regular(dbFile)
  const db=new DatabaseSync(dbFile,{readOnly:true,timeout:1000})
  try{
    db.exec('BEGIN')
    const objects=db.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type,name").all()
    const tables={}
    for(const {type,name,sql} of objects){
      if(type!=='table'||name.startsWith('sqlite_')&&name!=='sqlite_sequence')continue
      const hash=sha().update(sql)
      const stmt=db.prepare('SELECT * FROM '+quote(name)+' ORDER BY '+(/WITHOUT\s+ROWID/i.test(sql)?'1':'rowid'))
      stmt.setReturnArrays(true)
      stmt.setReadBigInts(true)
      let rows=0
      for(const row of stmt.iterate()){hash.update(encode(row)+'\n');rows++}
      tables[name]={rows,hash:hash.digest('hex')}
    }
    const books=db.prepare('SELECT id,rev,'+countOrders+' AS orders FROM books ORDER BY id').all()
    insist(books.some(x=>x.id==='demo')&&books.some(x=>x.id==='live'),'演练账本不完整')
    return {books,tables,hash:sha().update(encode([objects,tables])).digest('hex')}
  }finally{db.close()}
}
export const changed=(a,b)=>[...new Set([...Object.keys(a?.tables||{}),...Object.keys(b?.tables||{})])].filter(k=>a?.tables?.[k]?.hash!==b?.tables?.[k]?.hash)
export function verify(file,expected){
  insist(expected?.hash,'没有完成同步的副本')
  inspect(file)
  const found=audit(file)
  insist(found.hash===expected.hash,'副本内容与上次校验结果不一致，已阻止接管')
  return found
}
const solitary=path=>{
  for(const suffix of ['-wal','-shm','-journal'])insist(!existsSync(path+suffix),'备库含活动日志文件，禁止覆盖')
}
export async function replicate(source,directory,expected){
  const start=Date.now()
  regular(source)
  safeDir(directory)
  const target=join(directory,'shop.sqlite')
  insist(source!==target,'主备目录不可相同')
  solitary(target)
  if(expected){
    regular(target)
    const before=audit(source)
    if(before.hash===expected.hash){
      verify(target,expected)
      return {...before,bytes:statSync(target).size,ms:Date.now()-start,written:false,at:Date.now()}
    }
    verify(target,expected)
  }else insist(!existsSync(target),'空白备机目录已存在数据，禁止覆盖')
  const tmp=join(directory,'receive-'+randomUUID()+'.sqlite')
  try{
    const db=new DatabaseSync(source,{readOnly:true,timeout:1200})
    try{await backup(db,tmp,{rate:256})}finally{db.close()}
    inspect(tmp,true)
    const result=audit(tmp)
    const current=audit(source)
    insist(current.hash===result.hash,'同步期间有新写入，请稍后再同步')
    solitary(target);solitary(tmp)
    renameSync(tmp,target)
    return {...result,bytes:statSync(target).size,ms:Date.now()-start,written:true,at:Date.now()}
  }finally{
    if(existsSync(tmp))unlinkSync(tmp)
  }
}
