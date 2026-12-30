import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {insist,regular} from './archive.mjs'
import {audit} from './ha-copy.mjs'
import {restoreBook,total} from './public/domain.js'
import {exportFunds} from './public/funds.js'
import {billFor} from './public/family.js'

const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const entity={orders:'订单',customers:'客户',movements:'库存流水',supplyMoves:'耗材流水',lots:'库存批次',materials:'耗材',products:'商品',suppliers:'供应商',stores:'门店',expenses:'支出'}
const tableKeys={wx_jobs:['number'],wx_notifications:['book','id'],wx_sim:['number']}
const index=(list,id)=>new Map(list.map(x=>[id(x),x]))
function load(db){
  const books=db.prepare('SELECT id,rev,body FROM books ORDER BY id').all().map(r=>({id:r.id,rev:r.rev,body:hydrate(db,r.id,r.rev,r.body)}))
  const rows={}
  for(const k of Object.keys(tableKeys))rows[k]=db.prepare('SELECT * FROM '+k+' ORDER BY '+tableKeys[k].join(',')).all()
  return {books,rows}
}
const money=n=>'¥'+(n/100).toFixed(2)
function desc(k,x){
  if(!x)return '无'
  if(k==='orders')return ({unpaid:'未付款',paid:'已付',packed:'待提',done:'已提',cancel:'取消',refund:'退款'}[x.status]||x.status)+' · '+money(total(x).net)+' · 已退 '+money(x.returned||0)+(x.note?' · '+x.note.slice(0,50):'')
  if(x.name)return String(x.name).slice(0,40)+' · '+digest(x).slice(0,6)
  if(k==='movements'||k==='supplyMoves')return ({sale:'销售出库',return:'退货回库',loss:'报损',in:'入库'}[x.type]||x.type)+' · 批次 '+x.lot+' · '+(x.qty>0?'+':'')+x.qty
  if(k==='funds')return x.key?(x.title||x.key)+' · '+money(x.amount):'账户操作'
  if(k==='wx_jobs')return ({posted:'已入账',pending:'等待确认',closed:'已关闭',reversed:'冲正'}[x.status]||x.status)+' · '+money(x.amount)
  if(k==='wx_notifications')return '回调已记录'
  if(k==='wx_sim')return '渠道记录已存在'
  return '记录版本 '+digest(x).slice(0,8)
}
function entry(ctx,k,id,b,o,n,mode,extra={}){
  const row=o||n||b
  const kind=entity[k]||({funds:'资金流水',wx_jobs:row?.kind==='refund'?'微信退款':'微信支付',wx_sim:'模拟渠道凭证',wx_notifications:'回调记录'})[k]||'其他数据'
  const key=ctx.book+'/'+k+'/'+id
  ctx.items.push({key,book:ctx.book,kind,id:String(id),order:k==='orders'?id:row?.oid||row?.order||0,
    base:desc(k,b),former:desc(k,o),current:desc(k,n),mode,...extra})
  return key
}
// 同一编号三方比较。仅旧机改过的记录可直接补齐，两个分支更改同一行需要人工决议。
function collection(ctx,k,b,o,n){
  const before=index(b,x=>x.id),former=index(o,x=>x.id),current=index(n,x=>x.id)
  insist(before.size===b.length&&former.size===o.length&&current.size===n.length,'记录编号重复')
  const additions=[]
  for(const id of new Set([...former.keys(),...before.keys()])){
    const base=before.get(id),old=former.get(id),now=current.get(id)
    if(eq(old,base))continue
    if(eq(now,old)){entry(ctx,k,id,base,old,now,'same');continue}
    const clash=!old||!eq(now,base)
    const key=entry(ctx,k,id,base,old,now,clash?'conflict':'fill',{onlyCurrent:!old||!now||!base})
    if(clash){
      const choice=ctx.choices[key]
      if(choice==='current')continue
      if(choice!=='former'||!old||!now||!base){ctx.pending=true;continue}
    }
    if(!now)additions.push(old)
    else current.set(id,old)
  }
  return [...additions,...n.map(x=>current.get(x.id))]
}
function funds(ctx,b,o,n){
  if(eq(o.funds,b.funds))return n.funds
  const base=exportFunds(b,total),old=exportFunds(o,total),now=exportFunds(n,total)
  const result=structuredClone(now)
  insist(eq(old.base,base.base)&&eq(now.base,base.base)&&eq(old.events.slice(0,base.events.length),base.events)&&eq(now.events.slice(0,base.events.length),base.events),'资金期初或历史流水已改变')
  for(const e of old.events.slice(base.events.length)){
    const id=e.ref||e.key+'-'+e.id
    const seen=result.events.find(x=>e.ref&&e.method==='微信'&&x.ref===e.ref&&x.key===e.key||e.key&&x.key===e.key&&x.prior===e.prior)
    if(seen&&eq({...seen,id:0},{...e,id:0})){
      entry(ctx,'funds',id,null,e,seen,'same')
      continue
    }
    const clash=!!seen||e.kind!=='auto'
    entry(ctx,'funds',id,null,e,seen,clash?'conflict':'fill',{locked:clash})
    if(clash){ctx.pending=true;continue}
    result.events.push({...e,id:result.events.length+1})
  }
  return result
}
function mergeBook(ctx,b,o,n){
  if(!eq(o,b)&&eq(n,o))return n
  const result=structuredClone(n)
  for(const k of new Set([...Object.keys(o),...Object.keys(b)])){
    if(k==='seq'||k==='funds'||eq(o[k],b[k]))continue
    if(Object.hasOwn(entity,k))result[k]=collection(ctx,k,b[k]||[],o[k]||[],n[k]||[])
    else if(!eq(o[k],n[k])){
      entry(ctx,k,k,b[k],o[k],n[k],'conflict',{locked:true})
      ctx.pending=true
    }
  }
  result.seq=Math.max(n.seq,o.seq)
  const merged=funds(ctx,b,o,n)
  if(merged)result.funds=merged
  return result
}
function mergePayments(ctx,base,old,now){
  const result={}
  for(const [k,keys] of Object.entries(tableKeys)){
    const id=x=>keys.map(col=>x[col]).join('/')
    const before=index(base[k],id),prior=index(old[k],id),active=index(now[k],id)
    const edits=[]
    for(const key of new Set([...prior.keys(),...before.keys()])){
      const b=before.get(key),o=prior.get(key),n=active.get(key)
      if(eq(o,b))continue
      const job=k==='wx_jobs'?o||b:old.wx_jobs.find(t=>t.number===(o||b).number)
      ctx.book=job?.book||'demo'
      const duplicate=eq(o,n)
      let unsafe=!o||!eq(b,n)||!job
      if(k==='wx_jobs'&&o){
        // 仅取回已确认的终态，不能恢复会被定时器重新提交的在途命令。
        if(!['posted','reversed','closed'].includes(o.status)||o.command||o.prepay)unsafe=true
        if(b&&['number','book','oid','kind','bind','amount','parent'].some(c=>b[c]!==o[c]))unsafe=true
        if(b?.status==='posted'&&o.status!=='reversed')unsafe=true
        if([...active.values()].some(v=>v.number!==o.number&&v.book===o.book&&v.kind===o.kind&&
          (o.channel&&v.channel===o.channel||v.oid===o.oid&&v.status!=='closed'&&o.status!=='closed'&&
          (o.kind==='pay'&&v.parent===o.parent||o.kind==='refund'&&!before.has(v.number)&&now[k].some(x=>x.number===v.number)))))unsafe=true
      }
      entry(ctx,k,key,b,o,n,duplicate?'same':unsafe?'conflict':'fill',{order:job?.oid||0,locked:unsafe})
      if(duplicate)continue
      if(unsafe){ctx.pending=true;continue}
      edits.push({row:o,exists:!!n})
      active.set(key,o)
    }
    result[k]=edits
  }
  return result
}
function checkPayments(snapshot,books){
  for(const t of snapshot){
    if(!['posted','reversed'].includes(t.status))continue
    const b=books.get(t.book)
    const order=b&&(billFor(b,t.oid)||b.orders.find(v=>v.id===t.oid))
    insist(order?.web&&digest([order.web.owner,order.web.nonce,order.web.created,order.id])===t.bind,'微信凭证与订单身份不匹配')
    const rows=b?.funds?.events.filter(e=>e.ref===t.number&&e.method==='微信')||[]
    insist(!!t.channel&&rows.length>0&&rows.reduce((sum,x)=>sum+x.amount,0)===(t.kind==='pay'?t.amount:-t.amount),'微信凭证与资金流水金额不符')
    if(t.kind==='refund'){
      const pay=snapshot.find(v=>v.number===t.parent&&v.book===t.book&&v.kind==='pay'&&v.oid===t.oid)
      insist(pay&&['posted','reversed'].includes(pay.status)&&snapshot.filter(v=>v.parent===t.parent&&v.kind==='refund'&&v.status==='posted').reduce((s,v)=>s+v.amount,0)<=pay.amount,'退款超出原收款金额或缺少原支付')
    }
  }
}
import {hydrate,storeRows,rowEnabled} from './book-rows.mjs'
function writeBusiness(db,changes,edits){
  for(const [id,book] of changes){
    db.prepare('INSERT INTO history(id,rev,body) SELECT id,rev,body FROM books WHERE id=?').run(id)
    const text=rowEnabled(db)?storeRows(db,id,db.prepare('SELECT rev FROM books WHERE id=?').get(id).rev+1,book):JSON.stringify(book)
    db.prepare('UPDATE books SET body=?,rev=rev+1 WHERE id=?').run(text,id)
  }
  for(const [k,items] of Object.entries(edits))for(const {exists,row} of items){
    const columns=Object.keys(row),keys=tableKeys[k]
    for(const col of columns)insist(/^[a-z_]+$/.test(col),'不支持的列名')
    if(exists){
      const names=columns.filter(c=>!keys.includes(c))
      db.prepare('UPDATE '+k+' SET '+names.map(c=>c+'=?').join(',')+' WHERE '+keys.map(c=>c+'=?').join(' AND ')).run(...names.concat(keys).map(c=>row[c]))
    }else db.prepare('INSERT INTO '+k+' ('+columns.join(',')+') VALUES ('+columns.map(()=>'?').join(',')+')').run(...columns.map(c=>row[c]))
  }
}
function readFile(path){
  regular(path)
  const sql=new DatabaseSync(path,{readOnly:true,timeout:1500})
  try{sql.exec('BEGIN');return load(sql)}finally{sql.close()}
}
export function reconcile({base,former,active,baselineHash,oldHash,epoch,choices={},token,who='系统',at=Date.now()}){
  insist(audit(base).hash===baselineHash&&audit(former).hash===oldHash,'接管基线或原库已被修改，请重新核对')
  const b=readFile(base),o=readFile(former)
  regular(active)
  const sql=new DatabaseSync(active,{timeout:2500})
  try{
    sql.exec('BEGIN IMMEDIATE')
    const receipt=epoch+'-'+oldHash
    if(sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ha_receipts'").get()){
      const prior=sql.prepare('SELECT result FROM ha_receipts WHERE receipt=?').get(receipt)
      if(prior){sql.exec('ROLLBACK');return {...JSON.parse(prior.result),repeated:true}}
    }
    const n=load(sql)
    const proof=digest([receipt,baselineHash,n])
    if(token)insist(token===proof,'当前业务数据有变化，请重新核对后再处理')
    const ctx={items:[],choices:token?choices:{},pending:false}
    const changes=new Map(),byId=new Map(n.books.map(x=>[x.id,x.body]))
    let reason='',edits
    try{
      for(const old of o.books){
        const id=ctx.book=old.id,initial=b.books.find(x=>x.id===id),now=byId.get(id)
        insist(initial&&now,'公司账本增删需人工复核')
        if(eq(old.body,initial.body))continue
        const result=mergeBook(ctx,initial.body,old.body,now)
        if(!eq(result,now)){changes.set(id,result);byId.set(id,result)}
      }
      edits=mergePayments(ctx,b.rows,o.rows,n.rows)
      if(!ctx.items.length){
        reason='变化不属于可自动补齐的业务记录，需保留原库核对'
        ctx.pending=true
      }
      if(!ctx.pending){
        for(const book of changes.values())restoreBook(book)
        writeBusiness(sql,changes,edits)
        checkPayments(sql.prepare('SELECT * FROM wx_jobs').all(),byId)
        insist(!sql.prepare('PRAGMA foreign_key_check').get(),'关联数据校验未通过')
      }
    }catch(e){
      ctx.pending=true
      reason=/^[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,120):'数据唯一性或关联校验未通过，原库已保留'
    }
    const conflicts=ctx.items.filter(x=>x.mode==='conflict')
    for(const item of conflicts)if(!item.locked&&token)item.decision=choices[item.key]
    const result={token:proof,items:ctx.items,conflicts:conflicts.length,filled:ctx.items.filter(x=>x.mode==='fill').length,
      skipped:ctx.items.filter(x=>x.mode==='same').length,reason:reason||(ctx.pending?'存在双向修改，等待人工选择':''),
      applied:!ctx.pending,who,at,epoch}
    if(ctx.pending){sql.exec('ROLLBACK');return result}
    sql.exec('CREATE TABLE IF NOT EXISTS ha_receipts(receipt TEXT PRIMARY KEY,result TEXT NOT NULL)')
    sql.prepare('INSERT INTO ha_receipts VALUES(?,?)').run(receipt,JSON.stringify(result))
    sql.exec('COMMIT')
    return result
  }catch(e){
    if(sql.isTransaction)sql.exec('ROLLBACK')
    throw e
  }finally{sql.close()}
}
// 接管时为新业务留出不同的编号段，原订单的引用仍保持不变。
export function reserveRange(file){
  regular(file)
  const db=new DatabaseSync(file)
  try{
    db.exec("UPDATE books SET body=json_set(body,'$.seq',json_extract(body,'$.seq')+10000),rev=rev+1 WHERE json_extract(body,'$.seq')<99980000")
  }finally{db.close()}
}
