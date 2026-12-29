// 使用本次生成的临时数据库和随机端口，只有测试进程的四个服务都已启动才会提交订单。
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {dirname,basename,resolve,join} from 'node:path'
import {mkdtempSync,readFileSync,existsSync,unlinkSync,rmdirSync} from 'node:fs'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {dateStr} from '../src/public/domain.js'
const folder=mkdtempSync(join(tmpdir(),'xlx-advisor-'))
const port=30000+Math.floor(Math.random()*12000)
const base=n=>'http://127.0.0.1:'+(port+n)
let service,session
const secret=randomUUID()
const fetch=(url,init={})=>globalThis.fetch(url,url.startsWith(base(0)+'/')&&session?{...init,headers:{...init.headers,authorization:'Bearer '+session}}:init)
async function boot(){
  service=spawn(process.execPath,['src/server.mjs'],{
    cwd:fileURLToPath(new URL('..',import.meta.url)),windowsHide:true,
    env:{...process.env,XLX_PORT:String(port),XLX_DATA:folder,XLX_PAY_LIVE:'',XLX_PAY_DEMO:'on',XLX_WX_APPID:'',XLX_WX_SECRET:''}
  })
  await new Promise((yes,no)=>{
    const watchdog=setTimeout(()=>no(Error('测试服务启动超时')),8000)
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
const admin=async a=>post(0,{...a,rev:(await read()).rev})
import {shift,restoreBook} from '../src/public/domain.js'
const day=dateStr()
const get=async (book='demo',query='')=>{
  const result=await fetch(base(0)+'/advisor/'+book+query)
  assert.equal(result.status,200)
  return result.json()
}
const cmd=(d,action,kind,p)=>({op:'adopt',rev:d.rev,day:d.day,version:d.version,days:d.days,depth:d.depth,action,kind,...p})
const customer=()=>post(1,{op:'browse',token:randomUUID()})
try{
 await boot()
 assert.equal((await globalThis.fetch(base(0)+'/advisor/demo')).status,401)
 assert.equal((await globalThis.fetch(base(1)+'/advisor/demo')).status,404)
 const manifest=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'))
 for(let i=0;i<4;i++){
   const health=await (await fetch(base(i)+'/health')).json()
   assert.ok(health.ok)
   assert.equal(health.version,manifest.version)
 }
 const original=await read()
 const live=await get('live')
 assert.equal(live.sites.length,0)
 assert.ok(!live.buys.some(b=>b.canBuy))
 assert.equal((await fetch(base(0)+'/advisor/demo?depth=3')).status,400)
 const first=await get('demo','?days=30&depth=30')
 assert.equal(first.depth,30)
 assert.ok(first.sites.some(s=>s.profit>0))
 assert.equal(first.rev,original.rev)
 const p={kind:'chicken',unit:'只',date:day,source:'测试来源',price:16000}
 await admin({op:'strategy',action:'markets',p:[p]})
 assert.equal((await get('live')).config.markets.length,0)
 assert.ok(!JSON.stringify(await customer()).includes('测试来源'))
 const report=await get()
 const r=report.prices.find(r=>r.kind===p.kind)
 assert.equal(r.market,p.price)
 const a=cmd(report,'price',p.kind,{index:0,old:r.price,price:r.recommended})
 await post(0,{...a,price:2},400)
 await post(0,{...a,version:-1},400)
 const statuses=await Promise.all([send(0,a),send(0,a)])
 assert.deepEqual(statuses.map(x=>x.status).sort(),[200,409])
 const after=await read()
 assert.deepEqual(after.db.orders,original.db.orders)
 assert.equal((await get()).prices.find(x=>x.kind===p.kind).recommended,r.recommended)
 assert.equal(after.db.strategy.applied[0].price,r.recommended)
 assert.equal((await customer()).products.find(x=>x.id==='chicken').specs[0].price,r.recommended)
 console.log('通过 · 仅店主查询、正式与演示隔离、版本与价格复核、并发只改一次、顾客新售价和历史订单锁价')
 const t={kind:'chicken',supplier:6,unit:'只',cost:9200,date:day,until:shift(day,5),life:2,lead:0,minimum:1}
 await admin({op:'strategy',action:'terms',p:t})
 const stats=await get(),row=stats.buys.find(x=>x.kind==='chicken')
 const v=row.candidates[0]
 assert.equal(v.id,6)
 assert.ok(row.canBuy)
 const buy=cmd(stats,'buy',row.kind,{supplier:v.id,group:0,qty:v.qty,cost:v.cost,eta:v.eta})
 await post(0,{...buy,qty:v.qty+1},400)
 await post(0,{...buy,cost:2},400)
 const posted=await post(0,buy)
 await post(0,buy,409)
 const po=posted.db.purchases[0]
 assert.equal(po.lines[0].cost,t.cost)
 assert.equal(po.lines[0].qty,v.qty)
 const next=(await get()).buys.find(x=>x.kind==='chicken')
 assert.equal(next.total,row.total-v.qty)
 await admin({op:'purchase',action:'receive',id:po.id,date:day,note:'验收拒收一只',items:[{kind:'chicken',qty:v.qty-1,rejected:1,cost:t.cost,batch:'行情联调'}]})
 const known=(await get()).buys.find(x=>x.kind==='chicken').candidates.find(x=>x.id===6)
 assert.equal(known.timely,1)
 assert.equal(known.rejected,1)
 assert.ok(known.quality<1)
 console.log('通过 · 报价档案、数量上限、在途防重、采购单与验收拒收、供应质量更新')
 await admin({op:'receive',p:{kind:'egg',supplier:7,date:day,qty:40,cost:100,batch:'测试临期',expiry:shift(day,2)}})
 const promo=await get(),egg=promo.prices.find(x=>x.kind==='egg'&&x.index===1)
 assert.ok(egg.promo)
 const create=cmd(promo,'promo','egg',{index:1,old:egg.price,price:egg.promo.price,cap:2,store:1,end:shift(day,1)+'T08:00',pickup:shift(day,2)+'T14:00'})
 await post(0,{...create,pickup:shift(day,3)+'T13:00'},400)
 const group=await post(0,create)
 assert.equal(group.db.campaigns[0].items[0].price,egg.promo.price)
 assert.ok((await customer()).campaigns.find(g=>g.id===group.db.campaigns[0].id))
 assert.equal((await get()).prices.find(x=>x.kind==='egg').promo,null)
 const final=restoreBook((await read()).db)
 assert.equal(final.strategy.terms[0].cost,9200)
 await stop();await boot()
 assert.equal((await get()).config.markets.length,1)
 assert.equal((await read()).db.purchases.length,1)
 console.log('通过 · 限量促销截单/到期保护、顾客端可见、活动防叠加、v28 资料和采购重启持久化')

}finally{
  await stop()
  if(dirname(folder)===resolve(tmpdir())&&basename(folder).startsWith('xlx-advisor-')){
    for(const file of ['local.key','shop.sqlite','shop.sqlite-wal','shop.sqlite-shm']){
      const path=join(folder,file)
      if(existsSync(path))unlinkSync(path)
    }
    rmdirSync(folder)
  }
}

