// 使用本次生成的临时数据库和随机端口，只有测试进程的四个服务都已启动才会提交订单。
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {dirname,basename,resolve,join} from 'node:path'
import {openSync,readSync,closeSync,mkdtempSync,readFileSync,existsSync,unlinkSync,rmdirSync} from 'node:fs'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {storeLedger} from '../src/public/storefees.js'
import {exportFunds} from '../src/public/funds.js'
import {demo,total,stats,dateStr} from '../src/public/domain.js'
const folder=mkdtempSync(join(tmpdir(),'xlx-query-'))
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
const secret=randomUUID()
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,[...flags,'src/server.mjs'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,
    env:{...process.env,XLX_NOTICE_TRIAL:'',XLX_PORT:String(port),XLX_DATA:folder,XLX_PAY_LIVE:'',XLX_PAY_DEMO:'on',XLX_WX_APPID:'',XLX_WX_SECRET:''}
  })
  await new Promise((yes,no)=>{
    const watchdog=setTimeout(()=>no(Error('测试服务启动超时')),75000)
    service.on('error',no)
    service.on('exit',()=>{clearTimeout(watchdog);no(Error('测试端口被占用或服务启动失败'))})
    let response=''
    service.stdout.setEncoding('utf8')
    service.stdout.on('data',s=>{
      response+=s
      if([0,1,2,3].every(i=>response.includes(base(i)))){clearTimeout(watchdog);yes()}
    })
  })
  service.stderr.pipe(process.stderr)
  const action=session?'login':'setup'
  const res=await globalThis.fetch(base(0)+'/session',{method:'POST',headers:{origin:base(0),'content-type':'application/json'},body:JSON.stringify({action,name:'测试店主',login:'owner',password:secret})})
  assert.equal(res.status,200)
  session=(await res.json()).token
}
async function stop(){
  const proc=service
  if(!proc||proc.exitCode!==null||proc.signalCode)return
  const exit=once(proc,'exit')
  const watchdog=setTimeout(()=>proc.kill(),6000)
  try{await fetch(base(0)+'/quit',{method:'POST',headers:{'x-local-key':readFileSync(join(folder,'local.key'),'utf8')}})}
  catch{proc.kill()}
  await exit
  clearTimeout(watchdog)
}
const read=async()=>await (await fetch(base(0)+'/api/demo')).json()
const send=(n,body)=>fetch(base(n)+'/api/demo',{method:'POST',headers:{'content-type':'application/json',origin:base(n)},body:JSON.stringify(body)})
async function post(n,body,status=200){
  const res=await send(n,body)
  const data=await res.json()
  assert.equal(res.status,status,data.error)
  return data
}

import {createWriteStream,createReadStream,statSync} from 'node:fs'
import {pipeline} from 'node:stream/promises'
const size=process.argv.includes('--large')?30000:500
const file=join(folder,'copy.xlbook'),flags=[]
const stream=rev=>base(0)+'/book-stream/demo?rev='+rev
const panel=async q=>{
  const r=await fetch(base(0)+'/panel/demo?page='+q)
  if(!r.ok)throw Error(q+' '+await r.text())
  return r.json()
}
const upload=(rev,body,password=secret)=>fetch(stream(rev),{method:'POST',headers:{origin:base(0),'content-type':'application/octet-stream','x-xlx-confirm':encodeURIComponent(password)},body,duplex:'half'})
try{
  const sql=new DatabaseSync(join(folder,'shop.sqlite'))
  const b=demo(),t=b.orders.find(o=>o.status==='done'&&!o.returned)
  while(b.orders.length<size)b.orders.push({...t,id:++b.seq,note:randomUUID()})
  b.funds=exportFunds(b,total)
  sql.exec('CREATE TABLE books (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, body TEXT NOT NULL)')
  sql.prepare("INSERT INTO books VALUES('demo',10,?)").run(JSON.stringify(b))
  sql.close()
  await boot()
  await stop()
  flags.push('--max-old-space-size=96')
  await boot()
  const rev=(await panel('books')).rev
  assert.equal((await globalThis.fetch(stream(rev))).status,401)
  const orders=await panel('orders')
  assert.equal(orders.db.orders.length,12)
  assert.equal(orders.selection.sum.net,stats(b.orders).net)
  assert.equal(orders.selection.count,b.orders.length)
  assert.ok((await panel('orders&pn=2')).db.orders.every(x=>!orders.db.orders.some(o=>o.id===x.id)))
  assert.equal((await panel('orders&keyword=不存在的货号')).selection.count,0)
  for(const name of ['family','deals','books','motor','team']){
    const result=await panel(name)
    assert.equal(result.db.orders.length,0)
    assert.equal(result.orderCount,size)
  }
  const expected=storeLedger(b,total),summary=await panel('payout')
  assert.equal(summary.db.orders.length,0)
  assert.deepEqual(summary.payout,expected.map(x=>({...x,rows:[],bills:[]})))
  const store=expected[0].id
  const detail=await panel('payout&detail=1&store='+store)
  const original=expected.find(x=>x.id===store)
  if(detail.feeWindow){
    assert.equal(detail.feeWindow.count,original.rows.length)
    const {rows,...account}=detail.payout[0],{rows:full,...prior}=original
    assert.deepEqual(account,prior)
    assert.equal(rows.length,Math.min(100,full.length))
    const lookup=new Map(full.map(r=>[r.id,r]))
    for(const row of rows)assert.deepEqual(row,lookup.get(row.id))
    if(full.length>100){
      const next=await panel('payout&detail=1&store='+store+'&offset=100')
      const seen=new Set(rows.map(r=>r.id))
      assert.equal(next.payout[0].rows.length,Math.min(100,full.length-100))
      for(const row of next.payout[0].rows){
        assert.ok(!seen.has(row.id));assert.deepEqual(row,lookup.get(row.id))
      }
    }
    const csv=await fetch(base(0)+'/export/demo?kind=payout&store='+store+'&rev='+rev)
    assert.equal(csv.status,200)
    let count=0
    for await(const chunk of csv.body)for(const byte of chunk)if(byte===10)count++
    assert.equal(count,2+full.length+original.bills.length)
  }else assert.deepEqual(detail.payout,[original])
  const order=orders.db.orders[2]
  assert.deepEqual((await panel('orders&one='+order.id)).db.orders,[order])
  const account=await panel('cash')
  assert.equal(account.db.orders.length,0)
  assert.equal(account.db.cashProfit,stats(b.orders,b.expenses).profit)
  const start=performance.now()
  const res=await fetch(stream(rev))
  if(!res.ok)throw Error(await res.text())
  await pipeline(res.body,createWriteStream(file))
  const wrote=performance.now(),bytes=statSync(file).size
  const tiny=Buffer.alloc(1400),fd=openSync(file,'r')
  try{assert.equal(readSync(fd,tiny),tiny.length)}finally{closeSync(fd)}
  assert.equal((await upload(rev,tiny,'bad')).status,400)
  assert.equal((await upload(rev,tiny)).status,400)
  tiny[110]^=1
  assert.equal((await upload(rev,tiny)).status,400)
  assert.equal((await panel('books')).rev,rev)
  const changed=await post(0,{op:'reset',blank:true,compact:true,rev})
  assert.equal((await panel('books')).orderCount,0)
  assert.equal((await upload(rev,tiny)).status,409)
  const restore=performance.now(),reply=await upload(changed.rev,createReadStream(file))
  const out=await reply.json()
  assert.equal(reply.status,200,out.error)
  const end=performance.now()
  assert.equal(out.orders,size)
  assert.equal((await panel('books')).orderCount,size)
  const after=await panel('orders')
  assert.deepEqual(after.selection,orders.selection)
  assert.deepEqual(after.db.orders,orders.db.orders)
  console.log(JSON.stringify({size,bytes,heapMB:96,exportMs:Math.round(wrote-start),restoreMs:Math.round(end-restore),...out}))
}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-query-')){
    for(const name of ['config/ledger-v1.key','copy.xlbook','local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,name)
      if(existsSync(path))unlinkSync(path)
    }
    if(existsSync(join(folder,'config')))rmdirSync(join(folder,'config'))
    rmdirSync(folder)
  }
}
