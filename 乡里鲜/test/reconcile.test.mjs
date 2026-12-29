import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {join,resolve,dirname,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {copyFileSync,mkdtempSync,rmSync} from 'node:fs'
import {balanceRows} from '../src/public/stock.js'
import {fresh,change,dateStr} from '../src/public/domain.js'
import {audit} from '../src/ha-copy.mjs'
import {reconcile} from '../src/ha-reconcile.mjs'
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'xlx-merge-'))
  t.after(()=>{if(dirname(dir)===resolve(tmpdir())&&basename(dir).startsWith('xlx-merge-'))rmSync(dir,{recursive:true,force:true,maxRetries:3})})
  const base=join(dir,'base'),former=join(dir,'old'),active=join(dir,'now')
  const sql=new DatabaseSync(base)
  sql.exec(`CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER,body TEXT);
    CREATE TABLE history(id TEXT,rev INTEGER,body TEXT,PRIMARY KEY(id,rev));
    CREATE TABLE wx_jobs(number TEXT PRIMARY KEY,book TEXT,kind TEXT,status TEXT,amount INTEGER,channel TEXT,oid INTEGER);
    CREATE TABLE wx_sim(number TEXT PRIMARY KEY,body TEXT);
    CREATE TABLE wx_notifications(book TEXT,id TEXT,number TEXT,PRIMARY KEY(book,id));`)
  const book=fresh()
  change(book,{op:'save',k:'suppliers',p:{name:'示例农场'}})
  for(const id of ['demo','live'])sql.prepare('INSERT INTO books VALUES(?,0,?)').run(id,JSON.stringify(book))
  sql.close();copyFileSync(base,former);copyFileSync(base,active)
  function update(path,fn){
    const db=new DatabaseSync(path)
    try{
      const b=JSON.parse(db.prepare("SELECT body FROM books WHERE id='demo'").get().body)
      fn(b,db)
      db.prepare("UPDATE books SET body=?,rev=rev+1 WHERE id='demo'").run(JSON.stringify(b))
    }finally{db.close()}
  }
  const merge=(opts={})=>reconcile({active,former,base,epoch:2,baselineHash:audit(base).hash,oldHash:audit(former).hash,...opts})
  return {update,merge,former,base,active}
}
test('缺失数据与事务凭证一起提交，重试不改变任何记录',t=>{
  const {update,merge,former,active}=fixture(t)
  update(former,b=>b.suppliers[0].name='新农场')
  assert.ok(merge().applied)
  const once=audit(active).hash
  assert.ok(merge().repeated)
  assert.equal(audit(active).hash,once)
})
test('双向冲突需要逐项决议，保留现机可审计',t=>{
  const {update,merge,former,active}=fixture(t)
  update(former,b=>b.suppliers[0].name='甲')
  update(active,b=>b.suppliers[0].name='乙')
  const current=audit(active),p=merge()
  assert.ok(!p.applied&&p.conflicts===1)
  assert.equal(audit(active).hash,current.hash)
  const r=merge({token:p.token,choices:{[p.items[0].key]:'current'}})
  assert.ok(r.applied)
  assert.equal(audit(active).tables.books.hash,current.tables.books.hash)
})
test('在途微信退款及未核实的入账不会触发补齐，业务数据完整回滚',t=>{
  const {update,merge,former,active}=fixture(t)
  const before=audit(active).hash
  update(former,(b,sql)=>{
    b.suppliers[0].name='不应写入'
    sql.exec("INSERT INTO wx_jobs VALUES('R1','demo','refund','queued',500,NULL,1)")
  })
  assert.ok(!merge().applied)
  assert.equal(audit(active).hash,before)
  update(former,(_,sql)=>sql.exec("UPDATE wx_jobs SET status='posted',channel='C01'"))
  assert.ok(!merge().applied)
  assert.equal(audit(active).hash,before)
})
test('库存出现孤立流水时拒绝整批写入',t=>{
  const {update,merge,former,active}=fixture(t)
  update(former,b=>b.movements.push({id:++b.seq,lot:99999,qty:-12,type:'sale',order:9,date:'2026-01-01'}))
  const before=audit(active).hash
  assert.equal(merge().applied,false)
  assert.equal(audit(active).hash,before)
})
function splitSales(t,qty){
  const f=fixture(t)
  f.update(f.base,b=>{
    change(b,{op:'save',k:'stores',p:{name:'一店',rate:500,piece:300}})
    change(b,{op:'receive',p:{kind:'egg',supplier:1,cost:110,qty:30,date:dateStr()}})
  })
  for(const db of [f.former,f.active]){
    copyFileSync(f.base,db)
    f.update(db,b=>{
      if(db===f.active)b.seq+=10000
      const l=b.lots[0]
      for(const [customer,n] of (db===f.active?[['丙',qty]]:[['甲',10],['乙',5]])){
        const lines=[{lot:l.id,kind:l.kind,batch:l.batch,supplier:l.supplier,cost:l.cost,qty:n,price:180}]
        change(b,{op:'save',k:'orders',p:{store:2,date:dateStr(),customer,status:'paid',lines}})
      }
    })
  }
  return f
}
test('接管前漏两单，接管后同批鸡蛋再卖一单，补齐后库存与三笔出库一致',t=>{
  const {active,merge}=splitSales(t,8)
  const result=merge()
  assert.ok(result.applied,result.reason)
  const sql=new DatabaseSync(active,{readOnly:true})
  try{
    const book=JSON.parse(sql.prepare("SELECT body FROM books WHERE id='demo'").get().body)
    assert.equal(book.orders.length,3)
    assert.equal(book.movements.filter(r=>r.type==='sale').length,3)
    assert.equal(balanceRows(book)[0].qty,7)
  }finally{sql.close()}
})
test('两边各自可销售，合并后同批库存不足时拦截且现机没有半笔写入',t=>{
  const {active,merge}=splitSales(t,20)
  const before=audit(active).hash,result=merge()
  assert.equal(result.applied,false)
  assert.ok(result.reason)
  assert.equal(audit(active).hash,before)
})
