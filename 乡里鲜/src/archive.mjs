import {scanBook} from './book-rows.mjs'
import {DatabaseSync,backup} from 'node:sqlite'
import {randomBytes,createCipheriv,createDecipheriv,createHash,randomUUID} from 'node:crypto'
import {createReadStream,createWriteStream,existsSync,mkdirSync,readFileSync,writeFileSync,lstatSync,readdirSync,realpathSync,renameSync,rmSync} from 'node:fs'
import {dirname,join,resolve,relative,isAbsolute,sep} from 'node:path'
import {createGzip,createGunzip} from 'node:zlib'
import {pipeline} from 'node:stream/promises'
import {Writable} from 'node:stream'
import {fileURLToPath} from 'node:url'

export const root=dirname(dirname(fileURLToPath(import.meta.url)))
export const dataDir=resolve(process.env.XLX_DATA||join(root,'data'))
export const managed=['shop.sqlite','amap.json','wechat.json','pay.json','images','uploads','config']
export const moving=[...managed,'shop.sqlite-wal','shop.sqlite-shm','shop.sqlite-journal']
export const validId=id=>typeof id==='string'&&/^B\d{17}-[a-f0-9]{12}$/.test(id)
export const idFor=t=>'B'+new Date(t+28800000).toISOString().replace(/\D/g,'')+'-'+randomBytes(6).toString('hex')
export function insist(ok,msg){if(!ok)throw Error(msg)}
const internal=(dir,file)=>{const r=relative(dir,file);return !r||(!isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep))}
export function safeDir(path,create=true){
  if(create)mkdirSync(path,{recursive:true,mode:0o700})
  const st=lstatSync(path)
  insist(st.isDirectory()&&!st.isSymbolicLink(),'目录不可用或是链接')
  return path
}
export function regular(file){
  const st=lstatSync(file)
  insist(st.isFile()&&!st.isSymbolicLink(),'备份源或目标含非常规文件')
  return st
}
export function cleanUnder(base,dir){
  insist(internal(resolve(base),resolve(dir))&&resolve(base)!==resolve(dir),'无法清理指定目录')
  if(!existsSync(dir))return
  const stat=lstatSync(dir)
  insist(!stat.isSymbolicLink()&&internal(realpathSync(base),realpathSync(dir)),'拒绝清理链接或越界目录')
  rmSync(dir,{recursive:true,force:true,maxRetries:3})
}
export function atomic(file,data){
  const temp=file+'.'+randomUUID()+'.tmp'
  writeFileSync(temp,data,{mode:0o600,flag:'wx',flush:true})
  renameSync(temp,file)
}
export function paths(folder=dataDir,env=process.env){
  const state=join(folder,'.recovery')
  const local=resolve(env.XLX_BACKUP_DIR||join(dirname(folder),'backups'))
  const mirror=resolve(env.XLX_OFFSITE_DIR||join(dirname(folder),'offsite-test'))
  const key=resolve(env.XLX_RECOVERY_KEY_FILE||join(state,'recovery.key'))
  const config=env.XLX_BACKUP_CONFIG_DIR?resolve(env.XLX_BACKUP_CONFIG_DIR):''
  // 只允许固定的运维路径，浏览器不能提交源路径或目的路径。
  for(const dest of [local,mirror]){
    insist(!internal(dest,folder)&&!internal(folder,dest)&&!internal(dest,key)&&(!config||!internal(config,dest)&&!internal(dest,config)),'备份目录不可与数据、配置或密钥目录交叉')
  }
  insist(!internal(local,mirror)&&!internal(mirror,local),'本地与副本目录必须独立')
  return {folder,state,key,local,mirror,config,external:!!env.XLX_OFFSITE_DIR,customKey:!!env.XLX_RECOVERY_KEY_FILE}
}
export function prepareRoot(p,source){
  const here=source==='mirror'?p.mirror:p.local
  safeDir(here,source!=='mirror'||!p.external)
  const real=realpathSync(here)
  insist(!internal(realpathSync(p.folder),real)&&!internal(real,realpathSync(p.folder)),'备份路径与数据路径重叠')
  if(source==='mirror'&&existsSync(p.local))insist(!internal(realpathSync(p.local),real)&&!internal(real,realpathSync(p.local)),'副本路径与本地重叠')
  return here
}
export function keyFor(p,create=false){
  if(create&&!existsSync(p.key)&&!p.customKey){
    // 旧归档存在时不能用新密钥悄悄替换丢失的密钥。
    for(const path of [p.local,p.mirror])if(existsSync(path)&&lstatSync(path).isDirectory())insist(!readdirSync(path).some(validId),'找不到历史恢复密钥，请先找回密钥')
    writeFileSync(p.key,randomBytes(32),{flag:'wx',mode:0o600,flush:true})
  }
  insist(existsSync(p.key)&&regular(p.key).size===32,'恢复密钥缺失或长度错误')
  return readFileSync(p.key)
}
function safeName(name){
  const parts=name.split('/')
  insist(parts.every(v=>v&&!/[\\:\x00-\x1f]/.test(v)&&v!=='.'&&v!=='..'&&!/[ .]$/.test(v)),'归档文件名无效')
  insist(parts.length===1?managed.slice(0,4).includes(name):['images','uploads','config','mounted'].includes(parts[0]),'归档文件范围不符')
  return name
}
export function assets(p){
  const files=[]
  const walk=(base,name)=>{
    const stat=lstatSync(base)
    insist(!stat.isSymbolicLink(),'源目录中存在链接，请核查')
    if(stat.isDirectory()){
      for(const v of readdirSync(base).sort())walk(join(base,v),name+'/'+v)
    }else{
      regular(base);safeName(name)
      if(existsSync(p.key))insist(realpathSync(base)!==realpathSync(p.key),'恢复密钥不能与数据一同归档')
      files.push({path:base,name})
    }
  }
  for(const f of managed.slice(1))if(existsSync(join(p.folder,f)))walk(join(p.folder,f),f)
  if(p.config)walk(safeDir(p.config,false),'mounted')
  return files
}
export function inspect(file,exercise=false){
  regular(file)
  const db=new DatabaseSync(file,{readOnly:!exercise})
  try{
    if(exercise)db.exec('PRAGMA journal_mode=DELETE')
    insist(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok'&&!db.prepare('PRAGMA foreign_key_check').get(),'数据库校验失败')
    const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name)
    const books=db.prepare('SELECT id,rev,body FROM books ORDER BY id').iterate().map(({id,rev,body})=>{
      const b=JSON.parse(body)
      if(b.__xlRows)for(const row of scanBook(db,id,rev,b)){}
      insist(Array.isArray(b.orders)&&Array.isArray(b.stores)&&Array.isArray(b.products),'订单或商品数据缺失')
      return {id,rev,orders:b.__xlRows?.orders??b.orders.length}
    }).toArray()
    insist(['demo','live'].every(id=>books.some(b=>b.id===id)),'账本缺失')
    const count=q=>db.prepare(q).get().n
    const photos=count('SELECT count(*) n FROM loss_photos')+count('SELECT count(*) n FROM driver_events WHERE image IS NOT NULL')
    const owners=count('SELECT count(*) n FROM staff_users WHERE role IS NULL AND enabled=1')
    if(exercise){
      db.exec('BEGIN IMMEDIATE; UPDATE books SET rev=rev+1 WHERE id=\'demo\'; ROLLBACK')
      insist(count("SELECT rev n FROM books WHERE id='demo'")===books.find(b=>b.id==='demo').rev,'演练回滚检查未通过')
    }
    return {tables:tables.length,books,photos,owners}
  }finally{db.close()}
}
const bind=(c,id,index)=>{c.setAAD(Buffer.from('xlx1/'+id+'/'+index));return c}
function seal(key,meta){
  const iv=randomBytes(12),c=bind(createCipheriv('aes-256-gcm',key,iv),meta.id,'index')
  return Buffer.concat([iv,c.update(Buffer.from(JSON.stringify(meta))),c.final(),c.getAuthTag()])
}
export function manifest(dir,key,id){
  insist(validId(id),'无效的备份编号')
  safeDir(dir,false)
  const f=join(dir,'index.bin')
  insist(regular(f).size<=32*1024*1024,'归档清单过大')
  const data=readFileSync(f),c=bind(createDecipheriv('aes-256-gcm',key,data.subarray(0,12)),id,'index')
  c.setAuthTag(data.subarray(-16))
  const m=JSON.parse(Buffer.concat([c.update(data.subarray(12,-16)),c.final()]))
  insist(m.id===id&&m.schema===1&&m.files[0].name==='shop.sqlite','归档清单无效')
  return m
}
export function publicMeta(m){
  const {id,at,stats,kind,version,bytes}=m
  return {id,at,stats,kind,version,bytes,files:m.files.length,
    photos:stats.photos+m.files.filter(x=>/^(uploads|images)\//.test(x.name)).length,
    configs:m.files.filter(x=>!x.name.startsWith('uploads/')&&!x.name.startsWith('images/')&&x.name!=='shop.sqlite').length}
}
const filename=i=>String(i).padStart(6,'0')+'.bin'
async function encrypt(path,dir,key,id,i){
  const before=regular(path),iv=randomBytes(12)
  const c=bind(createCipheriv('aes-256-gcm',key,iv),id,i)
  const dest=join(dir,filename(i))
  const input=createReadStream(path),hash=createHash('sha256')
  input.on('data',d=>hash.update(d))
  await pipeline(input,createGzip({level:4}),c,createWriteStream(dest,{flags:'wx',mode:0o600,flush:true}))
  const after=regular(path)
  insist(before.size===after.size&&before.mtimeMs===after.mtimeMs,'文件在备份时发生变化，请重试')
  return {size:before.size,bytes:regular(dest).size,hash:hash.digest('hex'),iv:iv.toString('hex'),tag:c.getAuthTag().toString('hex')}
}
export async function unpack(dir,key,id,out){
  const m=manifest(dir,key,id)
  if(out){safeDir(out);insist(readdirSync(out).length===0,'恢复目录必须为空')}
  for(const [i,f] of m.files.entries()){
    const input=join(dir,filename(i))
    insist(regular(input).size===f.bytes,'归档文件缺失或不完整')
    safeName(f.name)
    const c=bind(createDecipheriv('aes-256-gcm',key,Buffer.from(f.iv,'hex')),id,i)
    c.setAuthTag(Buffer.from(f.tag,'hex'))
    const hash=createHash('sha256'),inflate=createGunzip()
    let size=0
    inflate.on('data',d=>{size+=d.length;hash.update(d);if(size>f.size)inflate.destroy(Error('文件大小不符'))})
    const dest=out&&join(out,f.name)
    if(out)safeDir(dirname(dest))
    await pipeline(createReadStream(input),c,inflate,dest?createWriteStream(dest,{flags:'wx',mode:0o600,flush:true}):new Writable({write(_d,_e,done){done()}}))
    insist(size===f.size&&hash.digest('hex')===f.hash,'文件校验未通过')
    if(dest&&['wechat.json','amap.json','pay.json'].includes(f.name))JSON.parse(readFileSync(dest,'utf8').replace(/^\uFEFF/,''))
  }
  if(out){
    const result=inspect(join(out,'shop.sqlite'),true)
    insist(JSON.stringify(result)===JSON.stringify(m.stats),'恢复后库表或账本数量不符')
  }
  return m
}
export async function capture(p,key,id,info){
  const base=prepareRoot(p,'local'),tmp=join(base,'.writing-'+id)
  const snap=join(p.state,id+'.tmp')
  mkdirSync(tmp,{mode:0o700})
  try{
    const file=join(p.folder,'shop.sqlite')
    regular(file)
    const db=new DatabaseSync(file,{readOnly:true})
    try{await backup(db,snap,{rate:128})}finally{db.close()}
    const stats=inspect(snap,true)
    const files=[]
    for(const {name,path} of [{name:'shop.sqlite',path:snap},...assets(p)]){
      if(['wechat.json','amap.json','pay.json'].includes(name))JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''))
      files.push({name,...await encrypt(path,tmp,key,id,files.length)})
    }
    const m={id,...info,schema:1,files,stats,bytes:files.reduce((n,f)=>n+f.bytes,0)}
    atomic(join(tmp,'index.bin'),seal(key,m))
    await unpack(tmp,key,id)
    renameSync(tmp,join(base,id))
    return publicMeta(m)
  }finally{cleanUnder(base,tmp);cleanUnder(p.state,snap)}
}
export async function mirrorCopy(p,key,id){
  insist(validId(id),'备份编号无效')
  const base=prepareRoot(p,'mirror'),from=join(p.local,id),target=join(base,id)
  const m=manifest(from,key,id)
  if(existsSync(target)){await unpack(target,key,id);return}
  const staging=join(base,'.copy-'+id+'-'+randomUUID())
  mkdirSync(staging,{mode:0o700})
  try{
    for(const f of ['index.bin',...m.files.map((_,i)=>filename(i))]){
      regular(join(from,f))
      await pipeline(createReadStream(join(from,f)),createWriteStream(join(staging,f),{flags:'wx',mode:0o600,flush:true}))
    }
    await unpack(staging,key,id)
    renameSync(staging,target)
  }finally{cleanUnder(base,staging)}
}
