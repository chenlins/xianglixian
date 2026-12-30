// One consistent WAL snapshot, one authenticated record at a time. The
// file's random salt gives each export a fresh key. Frame numbers are AAD
// through their unique nonces, and an explicit final frame prevents truncation.
import {createHash,createCipheriv,createDecipheriv,randomBytes,hkdfSync} from 'node:crypto'
import {existsSync,mkdirSync,readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {pipeline} from 'node:stream/promises'
import {scanBook} from './book-rows.mjs'

const magic=Buffer.from('XLBOOK01'),limit=32*1024*1024,batch=128
const check=(ok,msg='备份不完整、密钥不匹配或内容已损坏')=>{if(!ok)throw Error(msg)}
function secret(folder,salt,create=false){
  const path=join(folder,'config','ledger-v1.key')
  if(!existsSync(path)&&create){
    mkdirSync(join(folder,'config'),{recursive:true})
    writeFileSync(path,randomBytes(32),{mode:0o600,flag:'wx',flush:true})
  }
  check(existsSync(path),'缺少原机账本密钥，请恢复完整系统备份')
  const key=readFileSync(path)
  check(key.length===32)
  return hkdfSync('sha256',key,salt,magic,32)
}
function iv(i){
  const n=Buffer.alloc(12)
  n.writeBigUInt64BE(BigInt(i),4)
  return n
}
function paymentHash(sql,id){
  const hash=createHash('sha256')
  for(const t of sql.prepare("SELECT number,oid,bind,kind,parent,amount,status,channel FROM wx_jobs WHERE book=? AND status<>'closed' ORDER BY number").iterate(id)){
    check(['posted','reversed'].includes(t.status),'有未完成的微信交易，请先查单核实')
    hash.update(JSON.stringify(t)+'\n')
  }
  return hash.digest('hex')
}
const side=[
  ['request','SELECT id,order_id,store_id,source,reason,line,quantity,product,state,created,updated FROM xl_requests WHERE book=? ORDER BY id',
   'INSERT INTO xl_requests(book,id,order_id,store_id,source,reason,line,quantity,product,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)'],
  ['event','SELECT e.request,e.state,e.note,e.created,e.fulfilled FROM xl_request_events e JOIN xl_requests r ON r.id=e.request WHERE r.book=? ORDER BY e.id',
   'INSERT INTO xl_request_events(request,state,note,created,fulfilled) VALUES(?,?,?,?,?)'],
  ['hit','SELECT owner,channel,day FROM promo_hits WHERE book=? ORDER BY owner','INSERT INTO promo_hits(book,owner,channel,day) VALUES(?,?,?,?)']
]
async function* dump(sql,id,meta,key,salt){
  let i=0
  function frame(row){
    const c=createCipheriv('aes-256-gcm',key,iv(i++))
    const data=Buffer.concat([c.update(JSON.stringify(row),'utf8'),c.final(),c.getAuthTag()])
    check(data.length<=limit,'单条记录超过 32 MiB，请使用系统备份')
    const size=Buffer.alloc(4);size.writeUInt32BE(data.length)
    return Buffer.concat([size,data])
  }
  yield Buffer.concat([magic,salt])
  yield frame(['book',id,meta.rev,meta.body,meta.pay])
  for(const r of scanBook(sql,id,meta.rev,JSON.parse(meta.body))){
    yield frame(['row',r.kind,r.entity,r.pos,r.payload])
    if(i%batch===0)await new Promise(r=>setImmediate(r))
  }
  for(const [kind,q] of side){
    const stmt=sql.prepare(q);stmt.setReturnArrays(true)
    for(const data of stmt.iterate(id)){
      yield frame([kind,...data])
      if(i%batch===0)await new Promise(r=>setImmediate(r))
    }
  }
  yield frame(['end',i])
}
export async function sendBook(folder,id,rev,res){
  const sql=new DatabaseSync(join(folder,'shop.sqlite'),{readOnly:true})
  try{
    sql.exec('BEGIN')
    const meta=sql.prepare('SELECT body,rev FROM books WHERE id=?').get(id)
    check(meta?.rev===rev&&JSON.parse(meta.body).__xlRows,'请刷新账本后重试')
    meta.pay=paymentHash(sql,id)
    const salt=randomBytes(32),key=secret(folder,salt,true)
    res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="'+id+'-'+rev+'.xlbook"'})
    await pipeline(dump(sql,id,meta,key,salt),res)
  }finally{sql.close()}
}
async function* decode(req,folder){
  let need=40,used=0,buf=Buffer.alloc(need),key,i=0
  for await(const chunk of req){
    let at=0
    while(at<chunk.length){
      const n=Math.min(need-used,chunk.length-at)
      chunk.copy(buf,used,at,at+n);at+=n;used+=n
      if(used!==need)continue
      if(!key){
        check(buf.subarray(0,8).equals(magic))
        key=secret(folder,buf.subarray(8));need=4
      }else if(need===4){
        need=buf.readUInt32BE();check(need>16&&need<=limit)
      }else{
        const c=createDecipheriv('aes-256-gcm',key,iv(i++))
        c.setAuthTag(buf.subarray(-16))
        let plain
        try{plain=Buffer.concat([c.update(buf.subarray(0,-16)),c.final()])}catch{check(false)}
        yield JSON.parse(plain.toString('utf8'))
        need=4
      }
      buf=Buffer.allocUnsafe(need);used=0
    }
  }
  check(key&&need===4&&used===0)
}
export async function receiveBook(folder,id,req,apply){
  const dir=mkdtempSync(join(folder,'.book-import-'))
  let stage
  try{
    stage=new DatabaseSync(join(dir,'rows.sqlite'))
    stage.exec(`CREATE TABLE xl_records(book TEXT,kind TEXT,entity TEXT,pos INTEGER,born INTEGER,ended INTEGER,payload TEXT,UNIQUE(book,kind,entity));
      CREATE INDEX xl_list ON xl_records(book,kind,pos) WHERE ended IS NULL;
      CREATE TABLE extra(kind TEXT,fields TEXT); BEGIN`)
    const put=stage.prepare('INSERT INTO xl_records(book,kind,entity,pos,born,payload) VALUES(?,?,?,?,?,?)')
    const extra=stage.prepare('INSERT INTO extra VALUES(?,?)')
    let meta,done=false,i=0
    for await(const [kind,...v] of decode(req,folder)){
      check(!done)
      if(!i){
        check(kind==='book'&&v[0]===id,'请选择同一个账本的备份')
        meta={rev:v[1],body:v[2],pay:v[3]}
      }else if(kind==='row')put.run(id,v[0],v[1],v[2],meta.rev,v[3])
      else if(kind==='end'){check(v[0]===i);done=true}
      else{check(side.some(x=>x[0]===kind));extra.run(kind,JSON.stringify(v))}
      if(++i%batch===0){stage.exec('COMMIT; BEGIN');await new Promise(r=>setImmediate(r))}
    }
    check(done)
    stage.exec('COMMIT')
    const b=JSON.parse(meta.body)
    let checked=0
    for(const _ of scanBook(stage,id,meta.rev,b))if(++checked%batch===0)await new Promise(r=>setImmediate(r))
    // Synchronous by design. No other request can use this connection
    // between revalidating the session/revision and committing the swap.
    return apply((sql,rev)=>{
      check(sql.isTransaction)
      check(meta.pay===paymentHash(sql,id),'微信收退款记录已变化，请恢复完整系统备份并对账')
      sql.prepare('INSERT INTO history(id,rev,body) SELECT id,rev,body FROM books WHERE id=?').run(id)
      sql.prepare('DELETE FROM history WHERE id=? AND rev<?').run(id,rev-9)
      sql.prepare('UPDATE xl_records SET ended=? WHERE book=? AND ended IS NULL').run(rev+1,id)
      const insert=sql.prepare('INSERT INTO xl_records(book,kind,entity,pos,born,payload) VALUES(?,?,?,?,?,?)')
      for(const r of stage.prepare('SELECT kind,entity,pos,payload FROM xl_records').iterate())
        insert.run(id,r.kind,r.entity,r.pos,rev+1,r.payload)
      sql.prepare('DELETE FROM xl_records WHERE book=? AND ended IS NOT NULL AND ended<=?').run(id,rev-9)
      sql.prepare('DELETE FROM xl_requests WHERE book=?').run(id)
      sql.prepare('DELETE FROM promo_hits WHERE book=?').run(id)
      const add=new Map(side.map(([kind,,q])=>[kind,sql.prepare(q)]))
      for(const r of stage.prepare('SELECT * FROM extra ORDER BY rowid').iterate())
        add.get(r.kind).run(...(r.kind==='event'?[]:[id]),...JSON.parse(r.fields))
      check(sql.prepare('UPDATE books SET body=?,rev=rev+1 WHERE id=? AND rev=?').run(meta.body,id,rev).changes===1)
      return {source:meta.rev,rows:checked,orders:b.__xlRows.orders}
    })
  }finally{
    stage?.close()
    rmSync(dir,{recursive:true,force:true})
  }
}
