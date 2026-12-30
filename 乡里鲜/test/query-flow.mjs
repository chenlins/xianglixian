// 使用本次生成的临时数据库和随机端口，只有测试进程的四个服务都已启动才会提交订单。
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {dirname,basename,resolve,join} from 'node:path'
import {mkdtempSync,readFileSync,existsSync,unlinkSync,rmdirSync} from 'node:fs'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {exportFunds} from '../src/public/funds.js'
import {demo,total,dateStr} from '../src/public/domain.js'
const folder=mkdtempSync(join(tmpdir(),'xlx-query-'))
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
const secret=randomUUID()
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,['src/server.mjs'],{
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
async function ui(){
  if(!process.env.XLX_QUERY_BROWSER)return
  const {createRequire}=await import('node:module')
  const {chromium}=createRequire(import.meta.url)(process.env.XLX_QUERY_BROWSER)
  const browser=await chromium.launch({headless:true,executablePath:process.env.XLX_QUERY_CHROME})
  try{
    const page=await browser.newPage({viewport:{width:1366,height:850}}),errors=[],bulk=[]
    page.setDefaultTimeout(14000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(r.url().includes('/api/'))bulk.push(r.url())})
    await page.goto(base(0)+'/#query/demo')
    await page.fill('.xlSign input[name=login]','owner')
    await page.fill('.xlSign input[name=password]',secret)
    await page.click('.xlSign button.primary')
    await page.waitForSelector('.fastTable tbody tr')
    assert.equal(await page.locator('.fastTable tbody tr').count(),20)
    await page.click('.fast .next')
    await page.getByText('第 2 页',{exact:true}).waitFor()
    await page.click('.fast .prev')
    await page.click('.fast .sum')
    await page.waitForSelector('.numbers strong')
    assert.deepEqual(bulk,[])
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
    if(process.env.XLX_QUERY_PNG)await page.screenshot({path:process.env.XLX_QUERY_PNG})
    await page.click('[data-tab=stock]')
    await page.getByText('账面库存',{exact:true}).waitFor()
    await page.click('[data-tab=cash]')
    await page.waitForSelector('.emptyFast')
    await page.click('.fastBack')
    await page.waitForSelector('[data-fast-query]')
    await page.evaluate(()=>{
      window.showSaveFilePicker=async()=>({createWritable:async()=>new WritableStream({
        start(){window.exported={chunks:0,bytes:0,rows:0}},
        write(bytes){const x=window.exported;x.bytes+=bytes.length;x.chunks++;for(const n of bytes)if(n===10)x.rows++},
        close(){window.exported.done=true}
      })})
    })
    for(const name of ['orders','finance','profit','partners','channels','customers','after','deals','family','payout','groups','fleet','schedule','drivers','purchase','cash','motor','books','home']){
      const done=page.waitForResponse(r=>r.url().includes('/panel/demo?page='+name+'&'),{timeout:25000})
      await page.locator('.nav[data-page='+name+']').first().click({timeout:25000})
      const view=await done
      assert.equal(view.status(),200,'后台读取失败 '+name)
      await page.waitForSelector('.nav.selected[data-page='+name+']',{timeout:25000})
      if(name==='orders'||name==='finance'){
        await page.evaluate(()=>window.exported=null)
        await page.locator('[data-act=export]').first().click()
        await page.waitForFunction(()=>window.exported?.done)
        const info=await page.evaluate(()=>window.exported)
        assert.ok(info.bytes>50&&info.chunks>=2);console.log('CSV',name,info)
      }
      if(name==='purchase'){
        await page.locator('[data-buy="mode:orders"]').click()
        await page.waitForSelector('#buyQuery')
        await page.locator('[data-buy="mode:accounts"]').click()
      }
      if(name==='payout'){
        const rows=page.locator('[data-fee^="rows:"]').first()
        await rows.click()
        const first=page.locator('#feeRows [data-act=detail]').first()
        try{await first.click({timeout:3500})}catch(e){
          console.log('结算明细检查',errors,(await page.locator('#view').innerText()).slice(-210),await page.locator('#toast').textContent());throw e
        }
        await page.waitForSelector('#drawer[open]')
        await page.keyboard.press('Escape')
      }
      if(errors.length)throw Error(errors.join(' / '))
    }
    assert.deepEqual(bulk,[])
    await page.click('[data-fast-query]')
    await page.waitForSelector('.fastTable tbody tr')
    assert.deepEqual(errors,[])
    console.log('浏览器登录、查询、翻页、汇总、库存、收退款、后台入口通过，直达页没有全账请求')
  }finally{await browser.close()}
}
const initial=process.argv.includes('--large')?30000:180
try{
  if(initial>180){
    const sql=new DatabaseSync(join(folder,'shop.sqlite'))
    try{
      sql.exec('CREATE TABLE books (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, body TEXT NOT NULL)')
      const b=demo(),t=b.orders.find(o=>o.status==='done'&&!o.returned)
      while(b.orders.length<initial)b.orders.push({...t,id:++b.seq,note:randomUUID()})
      b.funds=exportFunds(b,total)
      sql.prepare("INSERT INTO books VALUES('demo',10,?)").run(JSON.stringify(b))
    }finally{sql.close()}
  }
  await boot()
  assert.equal((await globalThis.fetch(base(0)+'/query/demo')).status,401)
  await ui()
  const p=await (await fetch(base(0)+'/query/demo')).json()
  assert.equal(p.rows.length,20)
  if(initial>180){const r=await fetch(base(0)+"/companies?book=demo&from=2020-01-01&to=2099-12-31");const result=await r.json();assert.equal(r.status,200,result.error);console.log("companies",result.combined.orders)}
  const actions=Array.from({length:240},(_,i)=>({op:'submit',token:randomUUID(),nonce:randomUUID(),store:1,date:dateStr(),name:'压力测试'+i,phone:String(18001200000+i),community:'并发测试区',sum:13800,items:[{kind:'chicken',count:1,label:'只',size:0,price:13800}]}))
  const queue=actions.flatMap((a,i)=>i%4?[a]:[a,a]),times=[],ids=new Map()
  const begin=performance.now()
  await Promise.all(Array.from({length:16},async()=>{
    while(queue.length){
      const a=queue.shift(),start=performance.now()
      const result=await post(1,a)
      times.push(performance.now()-start)
      assert.ok(result.submitted)
      if(ids.has(a.nonce))assert.equal(result.submitted,ids.get(a.nonce))
      else ids.set(a.nonce,result.submitted)
    }
  }))
  const elapsed=performance.now()-begin
  assert.equal(ids.size,actions.length)
  assert.equal(new Set(ids.values()).size,actions.length)
  assert.equal((await fetch(base(0)+'/query/demo?rev='+p.rev+'&after='+p.next)).status,409)
  const a=await read()
  assert.equal(a.db.orders.length,initial+actions.length)
  assert.equal(a.rev,p.rev+actions.length)
  assert.deepEqual(new Set(a.db.orders.filter(o=>o.web).map(o=>o.web.nonce)),new Set(ids.keys()))
  const order=[...ids.values()][0]
  const cmd={op:'move',to:'paid',ids:[order],compact:true,rev:a.rev}
  const mixed=await Promise.all([send(0,cmd),send(0,cmd)])
  assert.deepEqual(mixed.map(x=>x.status).sort(),[200,409])
  const result=await mixed.find(x=>x.ok).json()
  assert.deepEqual(result,{ok:true,rev:a.rev+1})
  await post(0,{op:'refund',amount:13800,id:order,compact:true,rev:result.rev})
  await stop()
  await boot()
  const after=await read()
  assert.equal(after.db.orders.length,initial+actions.length)
  assert.equal(after.db.orders.find(o=>o.id===order).status,'refund')
  assert.equal(after.db.funds.events.length,2)
  const summary=await (await fetch(base(0)+'/query/demo?kind=summary')).json()
  assert.equal(summary.summary.orders,after.db.orders.length)
  times.sort((a,b)=>a-b)
  console.log(JSON.stringify({initial,concurrency:16,requests:times.length,orders:ids.size,replays:times.length-ids.size,elapsedMs:Math.round(elapsed),rps:+(1000*times.length/elapsed).toFixed(1),p95Ms:Math.round(times[Math.ceil(times.length*.95)-1]),afterRestart:after.db.orders.length,postings:after.db.funds.events.length}))
}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-query-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}
