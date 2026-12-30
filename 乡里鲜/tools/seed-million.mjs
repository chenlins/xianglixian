// Reproducible synthetic ledger. Never accepts an existing data directory.
import {DatabaseSync} from 'node:sqlite'
import {mkdirSync,writeFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {demo,total,dateStr,shift} from '../src/public/domain.js'
import {exportFunds} from '../src/public/funds.js'
import {rowDDL,storeRows} from '../src/book-rows.mjs'
const dir=resolve('data/million-72'),size=1000000,start=Date.now()
mkdirSync(resolve('data'),{recursive:true});mkdirSync(dir)
const sql=new DatabaseSync(join(dir,'shop.sqlite'))
try{
 sql.exec("PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;PRAGMA temp_store=FILE;PRAGMA cache_size=-24576;CREATE TABLE books(id TEXT PRIMARY KEY,rev INTEGER NOT NULL,body TEXT NOT NULL);"+rowDDL)
 const b=demo(),choices=b.orders.filter(o=>o.status==='done'&&!o.returned&&!o.lines.some(l=>l.lot)&&!o.supplies)
 if(!choices.length)throw Error('missing seed')
 b.funds=exportFunds(b,total)
 sql.exec('BEGIN IMMEDIATE')
 const head=JSON.parse(storeRows(sql,'demo',1,b)),counts=head.__xlRows
 sql.exec('COMMIT')
 const add=sql.prepare("INSERT INTO xl_records(book,kind,entity,pos,born,payload) VALUES('demo',?,?,?,1,?)")
 const dates=Array.from({length:1250},(_,i)=>shift(dateStr(),-21-i))
 const expected={orders:0,net:0,fee:0,profit:0,purchase:0}
 const count=o=>{const x=total(o);expected.orders++;for(const k of ['net','fee','profit','purchase'])expected[k]+=x[k]}
 b.orders.forEach(count)
 while(counts.orders<size){
   sql.exec('BEGIN IMMEDIATE')
   const stop=Math.min(size,counts.orders+4000)
   for(;counts.orders<stop;counts.orders++){
     const n=counts.orders-b.orders.length,date=dates[Math.floor(n/800)]
     const o={...choices[n%choices.length],id:++head.seq,date,note:'合成订单 '+n}
     add.run('orders',String(o.id),counts.orders,JSON.stringify(o))
     const key='sale:'+o.id
     add.run('funds.base',JSON.stringify(key),counts['funds.base']++,JSON.stringify({key,date,amount:total(o).gross,title:'XL'+date.replaceAll('-','').slice(2)+String(o.id).padStart(4,'0')}))
     count(o)
   }
   sql.exec('COMMIT')
   if(counts.orders%100000<200)console.log(counts.orders,Date.now()-start)
 }
 sql.prepare("INSERT INTO books VALUES('demo',1,?)").run(JSON.stringify(head))
 sql.exec('PRAGMA wal_checkpoint(TRUNCATE)')
 const proof={size,expected,counts,seconds:(Date.now()-start)/1000,maxRSS:process.resourceUsage().maxRSS}
 writeFileSync(join(dir,'synthetic.json'),JSON.stringify(proof,null,2))
 console.log(JSON.stringify(proof))
}finally{sql.close()}
