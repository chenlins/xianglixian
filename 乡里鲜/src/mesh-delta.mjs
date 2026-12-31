// Logical SQL replication. The confirmed SQLite file never carries bookkeeping
// tables. TEMP triggers live only on the application's writing connection.
import {refreshFacts,localNames} from './facts.mjs'
import {rowDDL,rowEnabled,indexPayments} from './book-rows.mjs'
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
import {insist} from './archive.mjs'
const quote=s=>'"'+s.replaceAll('"','""')+'"'
export const hash=b=>createHash('sha256').update(b).digest('hex')
export const count=16
export const bucket=key=>parseInt(hash(String(key)).slice(0,8),16)%count
const sqlTables=db=>db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT IN ("+localNames+") AND (name NOT LIKE 'sqlite_%' OR name='sqlite_sequence') ORDER BY name").all()
export function captureChanges(db){
  db.exec('PRAGMA recursive_triggers=ON;CREATE TEMP TABLE xlx_changed(t TEXT,k TEXT)')
  for(const {name,sql} of sqlTables(db)){
    if(name==='sqlite_sequence')continue
    const key=alias=>/WITHOUT\s+ROWID/i.test(sql)?"'*'":'CAST('+alias+'._rowid_ AS TEXT)'
    const mark=a=>"INSERT INTO xlx_changed VALUES('"+name.replaceAll("'","''")+"',"+key(a)+");"
    for(const op of ['INSERT','DELETE','UPDATE']){
      db.exec('CREATE TEMP TRIGGER '+quote('xlx_'+op+name)+' AFTER '+op+' ON main.'+quote(name)+' BEGIN '+
        (op!=='INSERT'?mark('OLD'):'')+(op!=='DELETE'?mark('NEW'):'')+'END')
    }
  }
  return ()=>{
    const rows=db.prepare('SELECT DISTINCT t,k FROM xlx_changed').all()
    db.exec('DELETE FROM xlx_changed')
    return rows
  }
}
const columns=(db,name)=>db.prepare('PRAGMA table_info('+quote(name)+')').all().map(x=>x.name)
const encode=v=>typeof v==='bigint'?{i:String(v)}:v instanceof Uint8Array?{b:Buffer.from(v).toString('base64')}:v
const decode=v=>v&&typeof v==='object'?(v.i!==undefined?BigInt(v.i):Buffer.from(v.b,'base64')):v
// A captured row is immutable for the lifetime of its candidate.
const signatures=new WeakMap()
function signature(row){
  if(!row)return null
  let value=signatures.get(row)
  if(!value){
    // Avoid escaping and copying large JSON columns on every hash.
    const i=row.findIndex(v=>typeof v==='string'&&v.length>=16384)
    if(i<0)value=hash(JSON.stringify(row))
    else{
      const meta=row.slice()
      meta[i]=null
      value=createHash('sha256').update('text:'+i+':'+JSON.stringify(meta)+'\n').update(row[i]).digest('hex')
    }
    signatures.set(row,value)
  }
  return value
}
const equal=(a,b)=>a===b||JSON.stringify(a)===JSON.stringify(b)
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const keyOf=x=>obj(x)&&x.id!=null?'id:'+x.id:JSON.stringify(x)
// Arrays reference unchanged runs by position in the verified previous image.
// A prepend is one added record plus one run, independent of order count.
function patch(a,b,put,path){
  if(equal(a,b))return null
  if(Array.isArray(b)){
    const from=Array.isArray(a)?a:[],byKey=new Map()
    for(let i=0;i<from.length;i++)byKey.set(keyOf(from[i]),i)
    const ops=[]
    for(const x of b){
      const k=keyOf(x),i=byKey.get(k)
      if(i!==undefined&&equal(from[i],x)){
        const last=ops.at(-1)
        if(Array.isArray(last)&&last[0]+last[1]===i)last[1]++
        else ops.push([i,1])
      }else ops.push(put(path+'/'+k,x))
    }
    return ['a',ops]
  }
  if(obj(a)&&obj(b)){
    const edits=[]
    for(const k of Object.keys(b)){
      const diff=patch(Object.hasOwn(a,k)?a[k]:undefined,b[k],put,path+'/'+k)
      if(diff!==null)edits.push([k,diff])
    }
    const keys=Object.keys(b)
    return ['o',equal(Object.keys(a),keys)?null:keys,edits]
  }
  return ['v',put(path,b)]
}
function unpatch(a,p,get){
  if(!p)return a
  if(p[0]==='v')return get(p[1])
  if(p[0]==='a'){
    const out=[]
    for(const x of p[1])if(Array.isArray(x)){
      insist(x[0]>=0&&x[1]>0&&x[0]+x[1]<=a.length,'增量数组越界')
      for(let i=x[0];i<x[0]+x[1];i++)out.push(a[i])
    }else out.push(get(x))
    return out
  }
  insist(p[0]==='o','增量类型无效')
  const edits=new Map(p[2])
  return Object.fromEntries((p[1]||Object.keys(a)).map(k=>[k,edits.has(k)?unpatch(a[k],edits.get(k),get):a[k]]))
}
export function schema(db){
  return db.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END,name").all().map(x=>x.sql)
}
export function empty(file,sql){
  const db=new DatabaseSync(file)
  try{db.exec('BEGIN');for(const s of sql)db.exec(s);db.exec('COMMIT')}finally{db.close()}
}
function scan(db){
  const tables=new Map()
  for(const {name,sql} of sqlTables(db)){
    const keyed=/WITHOUT\s+ROWID/i.test(sql)
    const names=columns(db,name),cols=keyed?names:['_rowid_',...names]
    const pk=keyed?db.prepare('PRAGMA table_info('+quote(name)+')').all().filter(x=>x.pk).sort((a,b)=>a.pk-b.pk).map(x=>x.name):['_rowid_']
    const match=pk.map(k=>quote(k)+'=?').join(' AND ')
    const sel='SELECT '+cols.map(quote).join(',')+' FROM '+quote(name)
    function query(q){
      const s=db.prepare(q)
      s.setReadBigInts(true);s.setReturnArrays(true)
      return s
    }
    const all=query(sel),single=query(sel+' WHERE '+match)
    const key=row=>keyed?JSON.stringify(pk.map(n=>row[cols.indexOf(n)])):row[0].i
    const args=k=>keyed?JSON.parse(k).map(decode):[BigInt(k)]
    let del,insert
    tables.set(name,{name,cols,keyed,key,
      *rows(){for(const row of all.iterate())yield row.map(encode)},
      get:k=>single.get(...args(k))?.map(encode),
      remove(k){del??=db.prepare('DELETE FROM '+quote(name)+' WHERE '+match);del.run(...args(k))},
      put(row){
        insert??=db.prepare('INSERT INTO '+quote(name)+'('+cols.map(quote).join(',')+') VALUES('+cols.map(()=>'?').join(',')+')')
        insert.run(...row.map(decode))
      }
    })
  }
  return tables
}
// The 6.9 digest is a lexicographically sorted byte stream. Keep that
// stream identical, but copy and re-encode only the affected prefixes.
// A rejected candidate never mutates the confirmed row map.
class RecordIndex{
  constructor(prev){
    this.blocks=new Map(prev?.blocks)
    this.owned=new Set()
    this.size=prev?.size||0
  }
  edit(key){
    const prefix=key.slice(0,3)
    if(!this.owned.has(prefix)){
      this.blocks.set(prefix,{values:new Map(this.blocks.get(prefix)?.values)})
      this.owned.add(prefix)
    }
    const block=this.blocks.get(prefix)
    block.bytes=null
    return block.values
  }
  get(key){return this.blocks.get(key.slice(0,3))?.values.get(key)}
  set(key,sig){
    const values=this.edit(key)
    if(!values.has(key))this.size++
    values.set(key,sig)
  }
  delete(key){if(this.edit(key).delete(key))this.size--}
  *keys(){for(const block of this.blocks.values())yield* block.values.keys()}
  append(sum){
    for(const prefix of [...this.blocks.keys()].sort()){
      const block=this.blocks.get(prefix)
      block.bytes??=Buffer.from([...block.values.keys()].sort().map(k=>k+':'+block.values.get(k)+'\n').join(''))
      sum.update(block.bytes)
    }
  }
}
function root(tables){
  const sum=createHash('sha256')
  for(const [t,rows] of [...tables].sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0)){
    if(t==='xl_records'&&!rows.size)continue // 6.8 empty schema extension preserves the base digest
    sum.update(t+'\n')
    if(rows instanceof RecordIndex){rows.append(sum);continue}
    for(const k of [...rows.keys()].sort())sum.update(k+':'+rows.get(k)+'\n')
  }
  return sum.digest('hex')
}
function writeRows(db,sql,edits,side){
  // Keys come from sqlite_master, never from quoted application data.
  const changed=edits.filter(x=>x.t!=='sqlite_sequence')
  const sequences=edits.filter(x=>x.t==='sqlite_sequence')
  const save=list=>{
    for(const e of list)sql.get(e.t).remove(e.k)
    for(const e of list)if(e[side])sql.get(e.t).put(e[side])
  }
  db.exec('BEGIN IMMEDIATE')
  try{
    save(changed);save(sequences)
    refreshFacts(db)
    for(const e of edits)insist(signature(sql.get(e.t).get(e.k))===signature(e[side]),'应用后的记录不一致')
    db.exec('COMMIT')
  }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e}
}
export function verifyDisk(path,digest){
  const db=new DatabaseSync(path,{readOnly:true})
  try{
    db.exec('PRAGMA temp_store=FILE; PRAGMA cache_size=-8192; BEGIN')
    const sum=createHash('sha256')
    for(const [name,t] of scan(db)){
      if(name==='xl_records'){
        // Read large payloads once in physical row order. Keep just the
        // decimal keys and their digests in a file-backed temporary index,
        // bounded independently of the number of historical orders.
        db.exec('PRAGMA temp.cache_size=-4096; CREATE TEMP TABLE xl_verify_keys(k TEXT PRIMARY KEY COLLATE BINARY, sig TEXT NOT NULL) WITHOUT ROWID')
        const put=db.prepare('INSERT INTO temp.xl_verify_keys VALUES(?,?)')
        for(const row of t.rows())put.run(t.key(row),signature(row))
        let started=false
        const keys=db.prepare('SELECT k,sig FROM temp.xl_verify_keys ORDER BY k')
        keys.setReturnArrays(true)
        for(const [k,sig] of keys.iterate()){
          if(!started){sum.update(name+'\n');started=true}
          sum.update(k+':'+sig+'\n')
        }
        db.exec('DROP TABLE temp.xl_verify_keys')
      }else{
        sum.update(name+'\n')
        const rows=new Map()
        for(const r of t.rows())rows.set(t.key(r),signature(r))
        for(const k of [...rows.keys()].sort())sum.update(k+':'+rows.get(k)+'\n')
      }
    }
    insist(sum.digest('hex')===digest&&db.prepare('PRAGMA quick_check').get().quick_check==='ok','恢复基线内容校验失败')
  }finally{db.close()}
}
export class Replica{
  constructor(file){
    const db=this.db=new DatabaseSync(file,{timeout:4000,enableForeignKeyConstraints:false})
    try{
      db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL')
      this.sql=scan(db)
      this.ddl=schema(db)
      this.index=new Map()
      for(const [name,t] of this.sql){
        const rows=name==='xl_records'?new RecordIndex():new Map()
        for(const row of t.rows())rows.set(t.key(row),signature(row))
        this.index.set(name,rows)
      }
      this.digest=root(this.index)
      this.book=db.prepare('SELECT body FROM books WHERE id=?')
    }catch(e){db.close();throw e}
  }
  closeWork(){this.work?.close();this.work=null;this.active=null}
  close(){this.closeWork();this.db.close()}
  extend(){
    if(this.sql.has('xl_records'))return
    this.db.exec(rowDDL)
    this.sql=scan(this.db)
    this.ddl=schema(this.db)
    this.index.set('xl_records',new RecordIndex())
  }
  connect(file){
    this.closeWork()
    this.work=new DatabaseSync(file,{timeout:4000,enableForeignKeyConstraints:false})
    this.work.exec('PRAGMA synchronous=NORMAL')
    if(rowEnabled(this.work)){
      this.extend()
      // Upgrade both 6.9 copies before comparing their schema. Indexes are
      // derived locally and never become replicated rows or alter the root.
      this.work.exec(rowDDL)
      this.db.exec(rowDDL)
      indexPayments(this.work);indexPayments(this.db)
      this.ddl=schema(this.db)
    }
    this.active=scan(this.work)
    insist(equal(schema(this.work),this.ddl),'新旧账本结构不一致')
    this.version=this.work.prepare('PRAGMA data_version')
    this.seen=-1
  }
  dirty(){return this.seen!==this.version.get().data_version}
  capture(keys){
    const iter=this.captureChunks(keys)
    for(;;){const step=iter.next();if(step.done)return step.value}
  }
  async captureAsync(keys){
    // The site queue excludes other writers. Yield for lease checks and
    // telemetry, and reject the scan if any other connection wrote anyway.
    const version=this.version.get().data_version,iter=this.captureChunks(keys)
    for(;;){
      const step=iter.next()
      if(step.done){
        insist(version===this.seen,'扫描期间工作库发生变化')
        return step.value
      }
      await new Promise(resolve=>setImmediate(resolve))
    }
  }
  *captureChunks(keys){
    let n=0
    const tables=new Map()
    const watch=(t,k)=>{
      if(!tables.has(t))tables.set(t,new Set())
      tables.get(t).add(k)
    }
    if(this.seen<0||!keys)for(const name of this.active.keys())watch(name,'*')
    else for(const {t,k} of keys)watch(t,k)
    if(this.sql.has('sqlite_sequence'))watch('sqlite_sequence','*')
    const edits=[]
    for(const [t,set] of tables){
      const src=this.active.get(t),rows=this.index.get(t)
      const compare=(k,after)=>{
        const sig=signature(after)
        if(sig===(rows.get(k)||null))return
        edits.push({t,k,before:this.sql.get(t).get(k),after})
      }
      if(set.has('*')){
        let existing=0
        for(const row of src.rows()){
          const key=src.key(row)
          if(rows.get(key))existing++
          compare(key,row)
          if(++n%1024===0)yield
        }
        if(existing!==rows.size)for(const k of rows.keys())if(!src.get(k))compare(k,undefined)
      }else for(const k of set)compare(k,src.get(k))
    }
    this.seen=this.version.get().data_version
    return edits
  }
  stage(edits){
    const index=new Map(this.index)
    for(const {t,k,before,after} of edits){
      const original=this.index.get(t)
      insist(original&&(original.get(k)||null)===signature(before),'增量基础行不匹配')
      if(original===index.get(t))index.set(t,original instanceof RecordIndex?new RecordIndex(original):new Map(original))
      if(after)index.get(t).set(k,signature(after))
      else index.get(t).delete(k)
    }
    return {index,digest:root(index)}
  }
  rollback(edits){
    writeRows(this.work,this.active,edits,'before')
    this.seen=this.version.get().data_version
  }
  apply(edits,stage,remote){
    writeRows(this.db,this.sql,edits,'after')
    this.index=stage.index
    this.digest=stage.digest
    if(remote&&this.work){
      writeRows(this.work,this.active,edits,'after')
      this.seen=this.version.get().data_version
    }
  }
  bases(){
    const cache=new Map()
    return id=>{
      if(!cache.has(id)){
        const text=this.book.get(id)?.body||'{}'
        cache.set(id,{text,get parsed(){return this.value??=JSON.parse(text)}})
      }
      return cache.get(id)
    }
  }
  encode(edits){
    const base=this.bases(),refs=new Map()
    const blocks=Array.from({length:count},()=>[])
    const put=(path,value)=>{
      // Multiple snapshots from one batch can contain the same new order.
      const prev=refs.get(path)
      if(prev&&equal(prev.value,value))return prev.ref
      const n=bucket(path),i=blocks[n].push(value)-1
      const ref=i*count+n
      refs.set(path,{value,ref})
      return ref
    }
    const rows=[]
    for(const {t,k,before,after} of edits){
      let ref=null
      if(after){
        if(t==='books'||t==='history'){
          const old=base(after[1])
          const body=after[3],meta=after.slice()
          meta[3]=null
          let change=null
          // history is usually an exact copy of the preceding book.
          if(old.text!==body){
            const parsed=JSON.parse(body)
            change=JSON.stringify(parsed)===body?patch(old.parsed,parsed,put,after[1]):['raw',put('body/'+k,body)]
          }
          ref=put(t+'/'+after[1],{meta,change})
        }else ref=put(t+'/'+k,after)
      }
      rows.push([t,k,signature(before),ref])
    }
    const parts=[]
    for(let n=0;n<count;n++)if(blocks[n].length){
      const plain=Buffer.from(JSON.stringify(blocks[n]))
      parts.push({shard:n,items:blocks[n].length,bytes:gzipSync(plain,{level:2})})
    }
    return {rows,parts}
  }
  decode(rows,parts){
    if(rows.some(x=>x[0]==='xl_records'))this.extend()
    const base=this.bases()
    const blocks=new Map(parts.map(x=>[x.shard,JSON.parse(gunzipSync(x.bytes,{maxOutputLength:256*1024*1024}))]))
    const get=r=>{
      const value=blocks.get(r%count)?.[Math.floor(r/count)]
      insist(value!==undefined,'缺少分片内容')
      return value
    }
    return rows.map(([t,k,prior,ref])=>{
      const table=this.sql.get(t)
      insist(table,'分片表不存在')
      const before=table.get(k)
      insist(signature(before)===prior,'分片前置条件不符')
      let after
      if(ref!==null){
        if(t==='books'||t==='history'){
          const {meta,change}=get(ref)
          const old=base(meta[1])
          after=meta.slice()
          after[3]=change?.[0]==='raw'?get(change[1]):change?JSON.stringify(unpatch(old.parsed,change,get)):old.text
        }else after=get(ref)
        insist(table.key(after)===k,'分片键不匹配')
      }
      return {t,k,before,after}
    })
  }
}
// Replay only into an unpublished private checkpoint. The final verifier
// subsequently streams the entire root plus SQLite integrity checks.
export function replayCheckpoint(file,read,base,seq,digest){
  const db=new DatabaseSync(file,{enableForeignKeyConstraints:false,timeout:3000})
  try{
    db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA temp_store=FILE; PRAGMA cache_size=-8192')
    db.exec(rowDDL)
    refreshFacts(db)
    const decoder=Object.create(Replica.prototype)
    Object.assign(decoder,{db,sql:scan(db),book:db.prepare('SELECT body FROM books WHERE id=?')})
    let previous=base.digest
    for(let n=base.seq+1;n<=seq;n++){
      const {entry,rows,parts}=read(n)
      insist(entry.seq===n&&entry.prev===previous,'快照重放链断开')
      writeRows(db,decoder.sql,decoder.decode(rows,parts),'after')
      previous=entry.digest
    }
    insist(previous===digest,'快照重放版本不匹配')
  }finally{db.close()}
}
