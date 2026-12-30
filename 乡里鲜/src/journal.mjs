import {fundState,applyEvent,financeDay,fundLabels} from './public/funds.js'

const active="book=? AND kind='funds.events' AND ended IS NULL"
const field=k=>"json_extract(payload,'$."+k+"')"
const tag=field('kind'),day=field('date'),acct=field('account'),other=field('other'),amount=field('amount')
const decode=r=>r&&JSON.parse(r.payload)
// Resolve just the reassigned receipts. Linked reversals follow the original
// expense only if they already existed at the time of reassignment.
export function journal(sql,id,target){
  const s=fundState(),moves=[]
  const one=sql.prepare(`SELECT payload FROM xl_records INDEXED BY xl_current WHERE ${active} AND entity=?`)
  const read=n=>decode(one.get(id,String(n)))
  const linked=sql.prepare(`SELECT payload FROM xl_records INDEXED BY xl_cash WHERE ${active} AND ${field('key')}=? AND pos<? ORDER BY pos`)
  const select=where=>sql.prepare(`SELECT pos,payload FROM xl_records INDEXED BY ${where}`).iterate(id)
  for(const r of select(`xl_routes WHERE ${active} AND ${tag} IN ('account','routes') ORDER BY pos`)){
    const e=decode(r);s.last=e.id-1;applyEvent(s,e)
  }
  sql.exec('DROP TABLE IF EXISTS temp.x_adjust; CREATE TEMP TABLE x_adjust(entity TEXT PRIMARY KEY,account INTEGER,stamp INTEGER) WITHOUT ROWID')
  const assign=sql.prepare('INSERT OR REPLACE INTO x_adjust VALUES(?,?,?)')
  const adjusted=sql.prepare('SELECT account,stamp FROM x_adjust WHERE entity=?')
  const row=x=>Object.assign(x,adjusted.get(String(x.id)))
  for(const r of select(`xl_assignments WHERE ${active} AND ${tag}='assign' ORDER BY pos`)){
    const e=decode(r),original=read(e.row)
    if(!original?.key)throw Error('更正凭证来源不存在')
    const group=/^(expense|trip):/.test(original.key)?linked.iterate(id,original.key,r.pos):[{payload:JSON.stringify(original)}]
    for(const item of group){
      const x=row(decode(item))
      if(!target)moves.push({from:x.account,to:e.account,stamp:e.id,date:x.date,row:x.id,note:e.note,at:e.at})
      else if(target.action==='check'&&x.account===target.account&&x.date<=target.date)moves[0]={from:x.account,date:x.date,stamp:e.id}
      assign.run(String(x.id),e.account,e.id)
    }
  }
  const last=sql.prepare(`SELECT entity FROM xl_records INDEXED BY xl_list WHERE ${active} ORDER BY pos DESC LIMIT 1`).get(id)
  s.last=Number(last?.entity||0)
  s.moved=moves
  return {s,read,row}
}
export function manualPosting(sql,id,a,count){
  const {s,read,row}=journal(sql,id,a)
  if(s.last!==count)throw Error('资金流水尾号不一致')
  if(a.action==='assign'&&Number.isSafeInteger(a.row)){
    const target=read(a.row)
    if(target?.key)s.rows.push(row(target))
  }
  if(typeof a.nonce==='string'){
    const key=a.nonce.trim()
    const used=sql.prepare(`SELECT 1 FROM xl_records INDEXED BY xl_cash_nonce WHERE ${active} AND ${field('nonce')} IS NOT NULL AND ${field('nonce')}=? LIMIT 1`).get(id,key)
    if(used||sql.prepare(`SELECT 1 FROM xl_records INDEXED BY xl_funds_reference WHERE ${active} AND ${tag}='transit' AND ${field('ref')} IS NOT NULL AND ${field('ref')}=? LIMIT 1`).get(id,key))s.nonces.add(key)
  }
  s.balance=(account,date)=>{
    const a=s.accounts.find(x=>x.id===account)
    const leg=(f,idx)=>sql.prepare(`SELECT coalesce(sum(${amount}),0) n,coalesce(max(CAST(entity AS INTEGER)),0) stamp
      FROM xl_records INDEXED BY ${idx} WHERE ${active} AND ${f} IS NOT NULL AND ${f}=? AND ${day}<=? AND ${amount} IS NOT NULL
      AND entity NOT IN (SELECT entity FROM x_adjust)`).get(id,account,date)
    const inout=leg(acct,'xl_journal_acct'),transfer=leg(other,'xl_journal_other')
    const changed=sql.prepare(`SELECT coalesce(sum(${amount}),0) n,coalesce(max(t.stamp),0) stamp FROM x_adjust t
      CROSS JOIN xl_records r INDEXED BY xl_current ON r.entity=t.entity WHERE r.book=? AND r.kind='funds.events' AND r.ended IS NULL
      AND t.account=? AND ${day}<=?`).get(id,account,date)
    let stamp=Math.max(a.stamp,inout.stamp,transfer.stamp,changed.stamp)
    for(const m of s.moved)if(m.from===account&&m.date<=date)stamp=Math.max(stamp,m.stamp)
    const balance=a.opening+inout.n-transfer.n+changed.n
    if(!Number.isSafeInteger(balance))throw Error('账户金额超出范围')
    return {balance,stamp}
  }
  return applyEvent(s,{...a,kind:a.action,id:count+1,at:financeDay()})
}

const activeRows=` FROM xl_records e LEFT JOIN x_adjust t ON t.entity=e.entity
 WHERE e.book=? AND e.kind='funds.events' AND e.ended IS NULL AND ${amount} IS NOT NULL`
const assigned=`coalesce(t.account,${acct})`
const category=`CASE WHEN ${tag}='auto' THEN substr(${field('key')},1,instr(${field('key')},':')-1) ELSE ${tag} END`
export function journalSummary(sql,id){
  const {s,read}=journal(sql,id)
  // Same sign, source type, date and accounts have identical financial
  // treatment. Count and final change stamps survive daily aggregation.
  const rows=sql.prepare(`SELECT ${assigned} account,${other} other,${day} date,
    ${category} category,sum(${amount}) amount,max(CAST(e.entity AS INTEGER)) id,max(t.stamp) stamp,count(*) copies
    ${activeRows} GROUP BY 1,2,3,4,sign(${amount}) ORDER BY 3,6`)
  s.rows=[]
  for(const {category:k,...r} of rows.iterate(id))s.rows.push(['capital','transit','transfer'].includes(k)?{...r,kind:k}:{...r,kind:'auto',key:k+':'})
  s.checks=sql.prepare(`SELECT payload FROM xl_records INDEXED BY xl_current WHERE ${active} AND entity IN (
    SELECT CAST(max(CAST(entity AS INTEGER)) AS TEXT) FROM xl_records
    WHERE ${active} AND ${tag}='check' GROUP BY ${acct},${day}) ORDER BY pos`).all(id,id).map(decode)
  s.base=basePage(sql,id,1).rows
  return {accounts:s.accounts,defaults:s.defaults,rows:s.rows,moved:s.moved,checks:s.checks,base:s.base,first:read(1)?.at}
}
export function basePage(sql,id,pn){
  const pred="book=? AND kind='funds.base' AND ended IS NULL"
  const count=sql.prepare("SELECT coalesce(json_extract(body,'$.__xlRows.\"funds.base\"'),0) n FROM books WHERE id=?").get(id).n
  const rows=sql.prepare(`SELECT payload FROM xl_records WHERE ${pred} ORDER BY ${day} DESC,pos LIMIT 100 OFFSET ?`).all(id,(pn-1)*100).map(decode)
  return {rows,count}
}
export function journalPage(sql,id,get){
  const page=Math.max(1,Math.floor(+get('part')||1))
  if(get('journal')==='base')return basePage(sql,id,page)
  const account=+get('account')||0,type=get('type'),term=get('term').trim().toLowerCase()
  const {s}=journal(sql,id,{action:'page'})
  const args=[id,get('from'),get('to')]
  let where=activeRows+` AND ${day} BETWEEN ? AND ?`
  if(account){where+=` AND (${assigned}=? OR ${other}=?)`;args.push(account,account)}
  if(type){where+=' AND '+category+'=?';args.push(type)}
  if(term){
    const ids=s.accounts.filter(a=>a.name.toLowerCase().includes(term)).map(a=>a.id)
    const labels=Object.keys(fundLabels).filter(k=>fundLabels[k].includes(term))
    where+=` AND (instr(lower(e.payload),?)>0 OR ${assigned} IN (SELECT value FROM json_each(?)) OR ${category} IN (SELECT value FROM json_each(?)))`
    args.push(term,JSON.stringify(ids),JSON.stringify(labels))
  }
  const count=sql.prepare('SELECT count(*) n'+where).get(...args).n
  const size=get('batch')==='1'?200:20
  const number=Math.min(page,Math.max(1,Math.ceil(count/size)))
  const rows=sql.prepare(`SELECT payload,${assigned} account,t.stamp ${where} ORDER BY ${day} DESC,e.pos DESC LIMIT ? OFFSET ?`).all(...args,size,(number-1)*size).map(r=>{
    const x=decode(r)
    return {...x,account:r.account,stamp:r.stamp,value:account&&x.other===account?-x.amount:x.amount}
  })
  return {count,number,rows}
}
export function pendingTransit(sql,id){
  return sql.prepare(`SELECT payload FROM xl_records e WHERE ${active} AND ${tag}='transit' AND ${amount}>0
    AND NOT EXISTS (SELECT 1 FROM xl_records p WHERE p.book=e.book AND p.kind='funds.events' AND p.ended IS NULL
       AND json_extract(p.payload,'$.parent') IS NOT NULL AND json_extract(p.payload,'$.parent')=json_extract(e.payload,'$.ref')) ORDER BY pos`).all(id).map(decode)
}
