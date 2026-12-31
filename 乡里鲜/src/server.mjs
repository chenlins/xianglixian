const labSecret=process.send&&process.env.XLX_LAB_SECRET
const pairMode=!!labSecret&&process.env.XLX_LAB_STRICT==='1'
const meshMode=pairMode&&process.env.XLX_MESH_NODE==='1'
let labOffline=false,ledgerLocked=!!labSecret&&process.env.XLX_LAB_LEDGER_LOCK==='1'
const lockedMessage='接管后正在核对微信交易，已暂停新的收退款，请勿重复提交'
if(labSecret){
  process.on('disconnect',()=>process.exit(0))
  process.on('message',m=>{if(m.type==='network')labOffline=m.blocked===true;if(m.type==='ledger')ledgerLocked=m.locked===true})
}
const managed=process.env.XLX_SUPERVISED==='1'&&!!process.send
import {Recovery,explanation} from './recovery.mjs'
import {notices} from './notices.mjs'
import {trialSender} from './notice-trial.mjs'
import manifest from '../package.json' with {type:'json'}
import {logPrice} from './public/strategy.js'
import {completion,motorInternal} from './public/motor.js'
import {verifiedRelay} from './public/relay.js'
import {drivers,photo} from './driver.mjs'
import {lossAction} from './public/loss.js'
import {amap} from './amap.mjs'
import {roadSync} from './public/routing.js'
import {advise,adopt} from './advisor.mjs'
import {nextDue,billFor} from './public/family.js'
import {generatePeriods} from './portal.mjs'
import {invitation} from './public/deals.js'
import {saveChannel} from './public/channels.js'
import {newPromo,visitStore,promoImage,nativeCodes} from './promotion.mjs'
import {channelOpen} from './public/channels.js'
import {payments} from './payments.mjs'
import {recordTransit} from './public/funds.js'
import {staff,actionName} from './staff.mjs'
import {staffView,restrict} from './work.mjs'
import {hasDuePickup} from './public/pickup.js'
import {withDemoSupplies} from './public/materials.js'
import {withDemoPacks} from './public/packs.js'
import {companies as registry,scope} from './companies.mjs'
import {miniAPI,readSettings} from './wechat.mjs'
import {portal,ownerFor,previous,reconcile,accessKeys} from './portal.mjs'
import http from 'node:http'
import {historyView,largeBook,planCare,careInbox} from './history.mjs'
import {sendStream,legacy} from './stream.mjs'
import {analytics} from './analytics.mjs'
import {sendBook,receiveBook} from './book-stream.mjs'
import {captureChanges} from './mesh-delta.mjs'
import {seedStock} from './public/stock.js'
import {randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {reports} from './reports.mjs'
import {forecasts} from './forecast-store.mjs'
import {carePlans} from './care.mjs'
import {chats} from './chat.mjs'
import {support} from './support.mjs'
import {due,minute} from './public/campaigns.js'
import {change,demo,fresh,restoreBook,upgradeCustomers,total} from './public/domain.js'

const sourceDir=dirname(fileURLToPath(import.meta.url))
const root=dirname(sourceDir)
const port=Number(process.env.XLX_PORT||5186)
const folder=resolve(process.env.XLX_DATA||resolve(root,'data'))
mkdirSync(folder,{recursive:true})
const maps=amap(folder)
const db=new DatabaseSync(resolve(folder,'shop.sqlite'))
if(pairMode)db.exec('PRAGMA synchronous=FULL')
db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS books (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS history (id TEXT, rev INTEGER, body TEXT, savedAt TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(id,rev))')
const init=db.prepare('INSERT OR IGNORE INTO books VALUES (?,0,?)')
init.run('demo',JSON.stringify(demo()))
init.run('live',JSON.stringify(fresh()))
import {quickQueries} from './quick-query.mjs'
import {dispatchRows,values,counterRead} from './dispatch-window.mjs'
import {tradeWindow,commitWindow,expiredHold,dueSubscriptions} from './trade-window.mjs'
import {cloneTrade} from './public/domain.js'
import {hydrate,storeRows,rowEnabled,migrateRows,rowDDL,lazyBook,indexPayments} from './book-rows.mjs'
const regionalRows=meshMode&&process.env.XLX_REGION==='1'
const rowsActive=regionalRows||!labSecret||rowEnabled(db)
if(rowsActive)db.exec(rowDDL)
const select=db.prepare('SELECT body, rev FROM books WHERE id=?')
function read(id){let {body,rev}=select.get(id);return {rev,db:lazyBook(db,id,rev,body)}}
// 保存旧版快照并在一次事务中迁移两个账本，旧窗口的提交会触发版本冲突。
db.exec('BEGIN IMMEDIATE')
try{
  for(const id of ['demo','live']){
    const {db:book,rev}=read(id)
    if(book.mixedVersion===1&&book.multiVersion===1&&book.swapVersion===1&&book.serviceVersion===1&&book.returnVersion===1&&book.usageVersion===2&&Array.isArray(book.materials)&&(JSON.parse(select.get(id).body).__xlRows||Array.isArray(book.supplyMoves)&&book.customers!==undefined)&&book.products?.every(p=>Array.isArray(p.packs)))continue
    const sample=id==='demo'&&rev===0&&book.orders.length===180&&book.orders.every(o=>!o.phone)
    const upgraded=restoreBook(upgradeCustomers(book,sample))
    if(id==='demo'&&rev===2&&book.orders.length===180)withDemoPacks(upgraded)
    if(id==='demo'&&rev<=1&&!book.products&&book.orders.length===180)seedStock(upgraded)
    if(id==='demo'&&rev<=3&&book.orders.length===180&&!book.materials)withDemoSupplies(upgraded)
    // 仅调整原始演示账本中随 1.4 安装的两个手提袋示例。
    if(id==='demo'&&rev===4&&book.orders.length===180&&book.seq===288&&book.supplyMoves?.length===3){
      const bag=upgraded.materials.find(m=>m.name==='手提袋'&&m.note==='演示耗材')
      const egg=upgraded.products.find(p=>p.id==='egg')
      if(bag&&egg)for(const s of egg.packs)for(const r of s.recipe||[])if(r.material===bag.id)r.mode='order'
    }
    db.prepare('INSERT INTO history(id,rev,body) SELECT id,rev,body FROM books WHERE id=?').run(id)
    db.prepare('UPDATE books SET body=?,rev=rev+1 WHERE id=?').run(JSON.stringify(upgraded),id)
  }
  db.exec('COMMIT')
}catch(e){db.exec('ROLLBACK');throw e}
if(rowsActive&&!regionalRows)migrateRows(db)
const traffic=visitStore(db),nativeImage=nativeCodes()
const keyFor=accessKeys(db)
db.exec('CREATE TABLE IF NOT EXISTS loss_photos(book TEXT NOT NULL,record INTEGER NOT NULL,jpeg BLOB NOT NULL,PRIMARY KEY(book,record))')
const requests=support(db)
const revisions=db.prepare('SELECT rev FROM books WHERE id=?')
const viewCache=new Map(),quick=quickQueries(db,resolve(folder,'shop.sqlite'))
const externalVersion=meshMode&&process.env.XLX_REGION==='1'?db.prepare('PRAGMA data_version'):null
let observed=externalVersion?.get().data_version
function invalidateReplica(){
  if(!externalVersion)return
  const next=externalVersion.get().data_version
  if(observed===next)return
  viewCache.clear()
  quick.clear();analyticsDB.clear()
  requests.invalidate()
  demand.invalidate()
  observed=next
}
function snapshot(id){
  const cached=viewCache.get(id)
  if(cached&&cached.rev===revisions.get(id).rev)return cached
  const data=read(id)
  viewCache.set(id,data)
  return data
}
function adminView(id){
  const {rev,db:book}=snapshot(id),list=requests.rows(id)
  if(!list.length)return {rev,db:book}
  const copy=Object.defineProperties({},Object.getOwnPropertyDescriptors(book))
  copy.requests=list
  return {rev,db:copy}
}
const org=registry(db,snapshot)
const staffDB=staff(db,snapshot,()=>org.all().map(c=>c.id),meshMode)
function visible(id,user){
  const company=org.names(id).find(x=>x.id===id)
  if(user.owner&&rowsActive){
    const {body,rev}=select.get(id)
    if(JSON.parse(body).__xlRows)return {[legacy]:id,rev,company}
  }
  if(!user.owner&&largeBook(select.get(id)))return {rev:revisions.get(id).rev,refresh:true,company}
  return user.owner?{...adminView(id),company}:{...staffView(user,adminView(id)),company}
}
function logged(user,book,event,ref,state,apply){
  db.exec('BEGIN IMMEDIATE')
  try{
    const prev=state(),result=apply()
    staffDB.log(user,book,event,ref,prev,state())
    db.exec('COMMIT')
    return result
  }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e}
}
const filename=resolve(folder,'shop.sqlite')
const analyticsDB=analytics(filename,db,requests)
const projected=(type,fallback)=>(id,day)=>{
  const row=select.get(id)
  return largeBook(row)?historyView(db,id,row,day,type):fallback(id)
}
const demand=forecasts(db,projected('forecast',snapshot))
const daily=reports(db,projected('daily',adminView),undefined,demand.current)
const care=carePlans(db,projected('care',adminView))
const careResults=careInbox(db,care)
const careJob=(id,background=false)=>planCare(filename,db,id,care,careResults,background&&pairMode)
const chat=chats(db,snapshot,requests)
// 服务重启补跑。请求入口也按当前时刻检查，避免定时器间隔内收款或占货。
const tickSymbol=Symbol('clock')
const driverActor=Symbol('driver')
function driverRead(id,action){
  if(!rowsActive||!action||!['list','alternatives','roster','issue','resolve','photo','revoke'].includes(action.op))return snapshot(id)
  const row=select.get(id)
  if(!largeBook(row))return snapshot(id)
  const b=JSON.parse(row.body)
  delete b.__xlRows
  const rows=dispatchRows(db,id,b,{a:action,page:'drivers',get:k=>action[k]||''})
  for(const [k,list] of Object.entries(rows))b[k]=values(list)
  return {db:b,rev:row.rev}
}
const tracking=drivers(db,driverRead,staffDB.log,(id,t,rev)=>write(id,{op:'trip',action:'depart',id:t.id,rev,[driverActor]:'配送司机 · '+t.driver},'admin',true,tickSymbol),
  Date.now,(id,d,a,rev)=>write(id,{op:'motor',action:'receipt',id:a.bill,p:{status:a.status,note:a.note},rev,[motorInternal]:d.id,[driverActor]:'配送司机 · '+d.name},'admin',true,tickSymbol),
  (id,a,label)=>write(id,{...a,[driverActor]:'配送司机 · '+label},'admin',true,tickSymbol))
tracking.purge()
if(!pairMode)setInterval(()=>{try{tracking.purge()}catch{console.error('配送资料定时清理失败')}},3600000).unref()
if(process.env.XLX_CLOUD==='live'){
  const settings=readSettings(folder)
  if(!settings.live||!settings.secret||!process.env.XLX_PAY_FILE||process.env.XLX_PAY_LIVE!=='enabled'||process.env.XLX_PAY_DEMO!=='off')throw Error('正式云端必须启用真实微信登录与支付并禁用模拟通道')
}
const tradeRead=(id,oid)=>rowsActive&&Number.isSafeInteger(oid)&&tradeWindow(db,id,{op:'paymentRead',id:oid},'admin')||snapshot(id)
const pay=payments({sql:db,read:tradeRead,sweep,port:(labSecret?Number(process.env.XLX_LAB_GATE):port)+3,audit:staffDB.log,
  write:(id,action,confirmation)=>write(id,action,'admin',false,tickSymbol,null,confirmation),
  // 本机模拟回调在同一写入批次内走原验证器，避免回调再次进入正在等待的请求队列。
  transport:pairMode?async(url,packet)=>{
    const kind=new URL(url).pathname.split('/').pop()
    pay.notified(kind,packet.headers,packet.body)
    return {ok:true}
  }:fetch,
  simulationOn:process.env.XLX_PAY_DEMO!=='off',
  liveFile:process.env.XLX_PAY_LIVE==='enabled'?process.env.XLX_PAY_FILE:null,
  appId:()=>readSettings(folder).appid})
if(rowsActive)indexPayments(db)
// A notification only needs its order or the arrived pickup queue.
function selectedOrders(id,where,...params){
  const {rev,body}=select.get(id)
  if(!rowsActive||!JSON.parse(body).__xlRows)return snapshot(id)
  const book=lazyBook(db,id,rev,body)
  book.orders=db.prepare("SELECT payload FROM xl_records WHERE book=? AND kind='orders' AND ended IS NULL AND "+where+" ORDER BY pos")
    .all(id,...params).map(x=>JSON.parse(x.payload))
  return {rev,db:book}
}
const arrived="json_extract(payload,'$.status')='packed' AND json_extract(payload,'$.arrived') IS NOT NULL"
function noticeView(id,oid){
  if(!rowsActive)return adminView(id).db
  const data=oid?selectedOrders(id,'entity=?',String(oid)):selectedOrders(id,arrived)
  if(data===viewCache.get(id))return adminView(id).db
  data.db.requests=requests.rows(id,data.db.orders.map(o=>o.id))
  return data.db
}
function pendingPickupView(id,book){
  if(!rowsActive||!book.pickup?.runs?.length)return book
  const {orders}=selectedOrders(id,arrived).db
  const ids=new Set(orders.map(x=>x.id))
  return {orders,pickup:{runs:book.pickup.runs.filter(r=>ids.has(r.order))}}
}
const messages=notices(db,noticeView,{
  trial:process.env.XLX_NOTICE_TRIAL==='enabled'&&process.env.XLX_CLOUD!=='live',
  deliver:trialSender(()=>readSettings(folder)),busy:pay.refundPending
})
const emitNotices=()=>messages.tick().catch(()=>console.error('通知队列暂不可用，稍后重试'))
const noticeTimer=pairMode?null:setInterval(emitNotices,2000)
noticeTimer?.unref()
if(labSecret&&!pairMode){
  // 已提交写入合并成短批。仅发送变更信号，数据库仍由独立进程读取一致快照。
  const readChanges=db.prepare('SELECT total_changes() AS n')
  let seen=readChanges.get().n
  setInterval(()=>{
    if(db.isTransaction||!process.connected)return
    const n=readChanges.get().n
    if(n!==seen){seen=n;process.send({type:'commit',at:Date.now()},()=>{})}
  },80).unref()
}
const settle=()=>!ledgerLocked&&pay.tick().catch(()=>console.error('微信交易核对任务未完成，将自动重试'))
if(!pairMode)setInterval(settle,4000).unref()
if(!pairMode)setImmediate(settle)
function sweep(id){
  const state=snapshot(id)
  const at=minute()
  const closing=rowsActive&&select.get(id).body.includes('"__xlRows":')?
    db.prepare("SELECT 1 FROM xl_records INDEXED BY xl_open_group WHERE book=? AND kind='campaigns' AND ended IS NULL AND coalesce(json_extract(payload,'$.result'),'')='' AND json_extract(payload,'$.end')<=? LIMIT 1").get(id,at)||expiredHold(db,id,at):due(state.db,at)
  if(closing)write(id,{op:'campaign',action:'tick',rev:state.rev},'admin',false,tickSymbol)
  const scheduled=snapshot(id)
  if(rowsActive?(dueSubscriptions(db,id)??nextDue(scheduled.db)):nextDue(scheduled.db))write(id,{op:'issuePeriods',rev:scheduled.rev},'admin',false,tickSymbol)
  const latest=snapshot(id)
  if(hasDuePickup(pendingPickupView(id,latest.db)))write(id,{op:'pickupManage',action:'tick',rev:latest.rev},'admin',false,tickSymbol)
  const final=snapshot(id)
  const completed=completion(final.db,trip=>tracking.mileage(id,trip))
  if(completed.length)write(id,{op:'motor',action:'complete',rev:final.rev,[motorInternal]:completed},'admin',false,tickSymbol)
}
function sweepAll(){
  for(const {id} of org.all())try{sweep(id)}catch(e){console.error('截单或提货提醒失败，将重试',e.message)}
}
// In a multi-writer group only the elected clock may run scheduled
// writes. Starting a follower must leave the verified work copy unchanged.
if(!regionalRows)sweepAll()
if(!pairMode)setInterval(sweepAll,5000).unref()
function runDaily(){
  try{demand.tick()}catch(e){console.error('销量预测失败，下一分钟重试',e.message)}
  try{for(const {id} of db.prepare('SELECT id FROM books').all())careJob(id,true).catch(e=>console.error('客户维护分析暂未完成',e.message))}catch(e){console.error('客户维护清单生成失败，下一分钟重试',e.message)}
  try{daily.tick()}catch(e){console.error('经营日报生成失败，下一分钟重试',e.message)}
}
if(!regionalRows)runDaily()
const dailyTimer=pairMode?null:setInterval(runDaily,60000)
dailyTimer?.unref()
// 强一致演练中的定时写入也通过监督进程队列。避免任务在业务快照之间自行提交。
let lastDaily=regionalRows?0:Date.now(),lastPurge=Date.now()
async function pairClock(){
  careResults.flush()
  await settle()
  sweepAll()
  await emitNotices()
  if(Date.now()-lastDaily>=60000){runDaily();lastDaily=Date.now()}
  if(Date.now()-lastPurge>=3600000){tracking.purge();lastPurge=Date.now()}
}
function write(id,a,role,mini=false,internal,user,confirmation){
  if(!org.known(id))throw Error('公司不存在')
  const companyKey=store=>keyFor(store,id)
  if(role==='admin'&&internal!==tickSymbol)staffDB.allowed(user,id)
  if(internal!==tickSymbol)sweep(id)
  let employee
  if(role==='store'){
    const auth=staffDB.storeSession(id,a,mini)
    if(auth.reply)return auth.reply
    employee=auth.employee
    if(employee&&scope(id)==='live')a={...a,access:companyKey(a.store)}
  }
  if(role==='customer'&&a.op==='chat')return chat.visitor(id,a,mini)
  if(role==='customer'&&['browse','submit','subscribe'].includes(a.op)){
    const b=a.invite&&rowsActive?tradeWindow(db,id,a,role)?.db||snapshot(id).db:snapshot(id).db
    const ref=invitation(b,a.invite,ownerFor(a.token))
    const entry=traffic.touch(id,b,ref?{...a,promo:b.channels.find(x=>x.id===ref.plan.channel).code}:a)
    a={...a,attribution:entry?.id||0}
  }
  // 轮询与查码只使用当前版本的只读快照，不申请写锁。
  if(role!=='admin'&&['browse','list','points','find','promoImage','performance'].includes(a.op)){
    const storeRead=role==='store'&&rowsActive&&['list','find'].includes(a.op)&&Number.isSafeInteger(a.store)
    const meta=storeRead?snapshot(id).db:null
    const counter=storeRead&&largeBook(select.get(id))
    const simple=storeRead&&!counter&&!meta.pickup?.runs.length&&!meta.family&&!meta.transit&&!meta.trips?.length
    const findReady=storeRead&&a.op==='find'
    const {rev,db:book}=counter?counterRead(db,id,select.get(id),a):findReady?selectedOrders(id,"json_extract(payload,'$.store')=? AND "+arrived,a.store):
      simple?selectedOrders(id,"json_extract(payload,'$.store')=?",a.store):
      rowsActive&&role==='customer'&&tradeWindow(db,id,a,role)||snapshot(id)
    const data=portal(book,role,id,a,companyKey,rev,mini,requests).data
    tracking.decorate(id,book,data)
    if(role==='store'&&a.op==='promoImage')return promoImage(id,data.code,publicPorts.customer)
    if(role==='store'&&a.op==='points')data.stores=data.stores.map(s=>({...s,personal:staffDB.isPersonal(id,s.id)}))
    if(employee&&a.op==='list'){data.employee=employee.name;data.canEarn=!!employee.rights.payout;data.canPick=employee.rights.counter.includes('u')}
    if(role==='customer')data.staffLast=chat.notice(id,a.token,mini)
    return data
  }
  db.exec('BEGIN IMMEDIATE')
  try{
    if(role==='admin'&&user?.owner&&a.rev!==revisions.get(id).rev)throw Object.assign(Error('其他窗口已更新账本，请刷新后重试'),{status:409})
    const window=rowsActive?tradeWindow(db,id,a,role):undefined
    const requestRows=()=>requests.rows(id,window?.db.orders.map(o=>o.id))
    const bulk=role==='admin'&&user?.owner&&['reset','restore'].includes(a.op)&&largeBook(select.get(id))
    const originView=bulk?{rev:revisions.get(id).rev,db:JSON.parse(select.get(id).body)}:window?{rev:window.rev,db:{...window.db,requests:requestRows()}}:adminView(id)
    if(user)a=restrict(user,originView.db,a)
    if(role==='admin'&&(a.op==='loss'||a.op==='lossResolve'||a.op==='lossBatch'||a.lossId)&&!a[driverActor]&&!confirmation)staffDB.owner(user)
    if(a.op==='lossResolve'&&role==='admin'){
      const action=lossAction(originView.db,a)
      if((action.amount||0)!==(a.amount||0))throw Error('退款金额已更新，请刷新')
      a={...action,rev:a.rev,fundAccount:a.fundAccount}
    }
    const optimizing=role==='admin'&&a.op==='adopt'
    if(optimizing){
      staffDB.owner(user)
      if(a.rev!==originView.rev)throw Object.assign(Error('账本已更新，请刷新建议'),{status:409})
      a={...adopt(originView.db,demand.current(id),a),rev:a.rev}
    }
    if(a.op==='channel'&&!a.id)a={...a,p:{...a.p,code:newPromo(id)}}
    // 同一条上报在等待整单微信退款时，不能再从旧的单项入口认定或驳回。
    const guardedLoss=a.op==='loss'&&['review','reject'].includes(a.action)&&originView.db.losses?.find(x=>x.id===a.id)
    const report=a.op==='lossReport'||a.op==='loss'&&a.action==='report'
    pay.guard(id,report||guardedLoss?{op:'service',id:guardedLoss?.order||a.id}:a,originView.db,confirmation)
    const actor=confirmation?'微信支付系统':a[driverActor]||user||employee||(internal===tickSymbol?'系统定时任务':(mini?'小程序':'网页')+(role==='store'?'门店 #'+a.store:'顾客'))
    const summarize=book=>({...book,requests:book.requests||[],funds:book.funds?.events||[]})
    function audit(book,revision){
      requests.invalidate(id)
      const from=bulk?{recordCounts:originView.db.__xlRows}:summarize(originView.db)
      const to=bulk?{recordCounts:Object.fromEntries(Object.keys(originView.db.__xlRows).map(k=>[k,k.split('.').reduce((v,p)=>v?.[p],book)?.length||0]))}:summarize({...book,requests:requestRows()})
      const ids=Array.isArray(a.ids)?a.ids.filter(Number.isSafeInteger):[]
      const key=a.id||a.requestId||a.p?.lot||a.store||a.account
      if(!ids.length&&['number','string'].includes(typeof key))ids.push(key)
      if(!ids.length)for(const k of ['orders','customers','channels','expenses','suppliers','stores','purchases','trips','campaigns','products','materials','requests','storeBills','lots']){
        if(to[k]?.length>(from[k]?.length||0)){const idSet=new Set((from[k]||[]).map(x=>x.id));ids.push(...to[k].filter(x=>!idSet.has(x.id)).map(x=>x.id));break}
      }
      const ref=ids.map(x=>{
        const o=to.orders?.find(o=>o.id===x)||from.orders?.find(o=>o.id===x)
        return '#'+x+(o?' · XL'+o.date.replaceAll('-','').slice(2)+String(o.id).padStart(4,'0'):'')
      }).join(' ').slice(0,300)
      const event=a.op==='move'&&a.ids.length===1?('订单 · '+({unpaid:{paid:'确认收款',cancel:'取消预订'},paid:{packed:'分货'},packed:{done:'确认提货',paid:'撤回分货'},done:{packed:'撤销核销'}}[from.orders.find(o=>o.id===a.ids[0])?.status]?.[a.to]||actionName(a))):actionName(a)
      staffDB.log(actor,id,(a.op==='routing'?'地图与路网 · '+a.action+' · ':a.op==='network'?({areas:'配送区域',warehouses:'仓库设置',transfer:'仓间调拨'})[a.action]+' · ':optimizing?'采用优化建议 · ':'')+(employee?(mini?'小程序':'网页')+'门店 #'+a.store+' · ':'')+event,ref,from,to,revision)
      if(role==='admin')tracking.guard(id,a,book,originView.db)
      if(['restore','reset'].includes(a.op))db.prepare('DELETE FROM loss_photos WHERE book=?').run(id)
      if(a.op==='lossReport'||a.op==='loss'&&a.action==='report'){
        const items=a.items||[a]
        for(const [i,p] of items.entries())if(p.image){
          const entry=book.losses[i]
          if(!entry?.photo||entry.id<=originView.db.seq||entry.line!==p.line||entry.order!==a.id)throw Error('照片未关联有效货损明细')
          db.prepare('INSERT INTO loss_photos VALUES(?,?,?)').run(id,entry.id,photo(p.image))
        }
      }
      if(['restore','reset'].includes(a.op))staffDB.revokeScopes(id,actor)
    }
    const noteOnly=role==='admin'?a.op==='requestUpdate':['apply','report','withdraw'].includes(a.op)
    let {rev,db:book}=window?{rev:window.rev,db:cloneTrade(window.db)}:noteOnly?snapshot(id):read(id)
    let reply
    if(role!=='admin'){
      const {data,changed}=portal(book,role,id,a,companyKey,rev,mini,requests,window?.used,window?.statement)
      if(!changed){db.exec('COMMIT');return data}
      if(employee){data.employee=employee.name;data.canEarn=!!employee.rights.payout;data.canPick=employee.rights.counter.includes('u')}
      reply=data
    }else{
      if(rev!==a.rev)throw Object.assign(Error('其他窗口已更新账本，请刷新后重试'),{status:409})
      if(a.op==='issuePeriods'&&internal===tickSymbol)generatePeriods(book,undefined,window?.used)
      else if(confirmation?.transit){
        if(confirmation.cancel&&!billFor(book,confirmation.t.oid))change(book,{op:'move',ids:[a.id],to:'cancel'},true)
        recordTransit(book,total,confirmation.t,confirmation.day)
        confirmation.finish()
      }else if(a.op==='requestUpdate')requests.action(id,a)
      else if(a.op==='restore'){
        if(![1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36].includes(a.data?.version)||a.data.book!==id)throw Error('请选择当前账本导出的备份')
        if(a.data.version>=34&&!Array.isArray(a.data.db?.losses))throw Error('缺少货损记录')
        if(a.data.version>=33&&!a.data.db?.transit)throw Error('备份缺少分批调度')
        if(a.data.version>=32&&!a.data.db?.schedule)throw Error('备份缺少调度方案')
        if(a.data.version>=31&&!a.data.db?.motor)throw Error('备份缺少车辆与司机结算')
        if(a.data.version>=30&&!Object.hasOwn(a.data.db||{},'routing'))throw Error('备份缺少路网配置')
        if(a.data.version>=28&&!a.data.db?.strategy)throw Error('备份缺少智能优化资料')
        if(a.data.version>=27&&!a.data.db?.family)throw Error('备份缺少订购信息')
        if(a.data.version>=26&&!a.data.db?.partners)throw Error('备份缺少门店合作档案')
        if(a.data.version>=25&&!a.data.db?.deals)throw Error('备份缺少营销活动记录')
        if(a.data.version>=24&&!Array.isArray(a.data.db?.channels))throw Error('备份缺少推广渠道')
        if(a.data.version>=22&&!a.data.db?.funds)throw Error('备份缺少资金流水')
        if(a.data.version>=21&&!a.data.db?.pickup)throw Error('备份缺少提货时限和跟进记录')
        if(a.data.version>=20&&!a.data.db?.quality)throw Error('备份缺少质检记录')
        if(a.data.version>=19&&!Array.isArray(a.data.db?.trips))throw Error('备份缺少车次和分摊记录')
        if(a.data.version>=18&&!Array.isArray(a.data.db?.campaigns))throw Error('备份缺少团购记录')
        if(a.data.version>=17&&(a.data.db?.storeVersion!==1||!Array.isArray(a.data.db?.storeBills)))throw Error('备份缺少门店结算记录')
        if(a.data.version>=16&&(a.data.db?.termsVersion!==1||!Array.isArray(a.data.db?.settlements)))throw Error('备份缺少供应商结算记录')
        if(a.data.version>=15&&a.data.db?.settlementVersion!==1)throw Error('采购预付备份版本有误')
        if(a.data.version>=14&&!Array.isArray(a.data.db?.purchases))throw Error('备份缺少采购记录')
        if(a.data.version>=11&&a.data.db?.mixedVersion!==1)throw Error('混合售后版本有误')
        if(a.data.version>=10&&a.data.db?.multiVersion!==1)throw Error('多商品换货版本有误')
        if(a.data.version>=9&&a.data.db?.swapVersion!==1)throw Error('换货记录版本有误')
        if(a.data.version>=8&&a.data.db?.serviceVersion!==1)throw Error('售后记录版本有误')
        if(a.data.version>=7&&a.data.db?.returnVersion!==1)throw Error('退货记录版本有误')
        if(a.data.version>=6&&a.data.db?.usageVersion!==2)throw Error('耗材规则版本错误')
        if(a.data.version>=5&&(!Array.isArray(a.data.db?.materials)||!Array.isArray(a.data.db?.supplyMoves)))throw Error('缺少耗材资料或流水')
        if(a.data.version>=4&&!a.data.db?.products?.every(p=>Array.isArray(p.packs)))throw Error('缺少商品包装配置')
        if(a.data.version>=3&&!Array.isArray(a.data.db?.products))throw Error('缺少商品和库存数据')
        if(a.data.version>=2&&!Array.isArray(a.data.db?.customers))throw Error('备份缺少客户档案')
        if(a.data.version>=29&&!a.data.db?.network)throw Error('缺少仓库与区域资料')
        book=restoreBook(a.data.db)
        traffic.restore(id,book,a.data.version>=24?a.data.hits:[])
        requests.restore(id,book,a.data.db.requests)
        daily.reset(id)
        care.reset(id)
        demand.reset(id)
        chat.reset(id)
        if(id==='live')db.exec('DELETE FROM portal_keys')
        else db.prepare('DELETE FROM company_keys WHERE book=?').run(id)
      }else if(a.op==='reset'&&scope(id)==='demo'){
        book=a.blank?fresh():demo()
        traffic.restore(id,book,[])
        requests.restore(id,book,[])
        daily.reset(id)
        care.reset(id)
        demand.reset(id)
        chat.reset(id)
      }
      else {
        if(a.op==='purchase'&&a.action==='create'&&a.range){
          const plan=demand.current(id)
          if(a.day!==plan.day||a.version!==plan.version)throw Object.assign(Error('预测或日历已更新，请刷新采购清单'),{status:409})
        }
        requests.guard(id,a)
        if(a.op==='relay'){
          if(!a[driverActor]&&!['offer','cancel'].includes(a.action))throw Error('请由司机本人确认')
          a[verifiedRelay]={...tracking.facts(id,book),...a[verifiedRelay]}
        }
        if(a.op==='schedule'&&a.action==='publish'&&a.expected?.plans?.some(t=>t.start<minute()))throw Error('出发时间已过，请重新试算')
        if(a.op==='pickupManage'&&a.action==='schedule'&&requests.blocked(id).has(a.id))throw Error('请先处理门店异常')
        const effect=a.op==='pickupManage'&&a.action==='resolve'?{op:'refund',id:a.id}:a
        const origin=['service','refund','returnItems','lossBatch'].includes(effect.op)&&book.orders.find(o=>o.id===a.id)
        const old=origin?{id:a.id,net:total(origin).net}:null
        const before=previous(book)
        if(a.op==='deal'&&!a.id&&a.p?.kind==='invite'&&!a.p.channel){
          const existing=book.channels?.find(c=>c.kind==='老客户介绍'&&!c.store&&channelOpen(book,c))
          if(!existing)saveChannel(book,{p:{name:'好友邀请 '+(book.seq+1),kind:'老客户介绍',store:0,active:true,code:newPromo(id)}})
          a={...a,p:{...a.p,channel:existing?.id||book.channels[0].id}}
        }
        change(book,a,true)
        if(optimizing&&a.op==='product')logPrice(book,a.mark)
        if(ledgerLocked&&['refund','service','returnItems','settleWeight','cancel','cancelFamily'].includes(a.op))throw Error(lockedMessage)
        const queued=pay.intercept(id,a,originView.db,book,actor,confirmation)
        if(ledgerLocked&&queued)throw Error(lockedMessage)
        if(queued){
          db.exec('COMMIT')
          if(!pairMode)setImmediate(settle)
          return a.compact===true&&user?.owner?{rev,paymentPending:true}:{...visible(id,user),paymentPending:true}
        }
        if(!pairMode&&a.op==='weigh'&&a.delta<0)setImmediate(settle)
        const arrival=(a.lossId||a.op==='lossBatch')&&originView.db.orders.find(o=>o.id===a.id)?.arrived
        reconcile(book,before,window?.used)
        if(arrival&&book.orders.find(o=>o.id===a.id)?.status==='packed')book.orders.find(o=>o.id===a.id).arrived=arrival
        requests.onChange(id,book,effect,old)
      }
    }
    if(noteOnly){
      audit(book,rev+1)
      messages.observe(id,originView.db,{...book,requests:requestRows()},rev+1,a.op)
      db.prepare('UPDATE books SET rev=rev+1 WHERE id=?').run(id)
      db.exec('COMMIT')
      if(window)viewCache.delete(id)
      else viewCache.set(id,{db:book,rev:rev+1})
      if(a.compact===true&&user?.owner)return {ok:true,rev:rev+1}
      return confirmation||a[driverActor]?{ok:true}:reply||visible(id,user)
    }
    const accountingOnly=window&&(a.op==='funds'&&window.manual||a.op==='partner'&&a.action==='review')
    if(!accountingOnly&&book.motor&&!['restore','reset'].includes(a.op)){
      const completed=completion(book,trip=>tracking.mileage(id,trip))
      if(completed.length)change(book,{op:'motor',action:'complete',[motorInternal]:completed},true)
    }
    if(!accountingOnly)pay.guardStock(id,book)
    const body=window?commitWindow(db,window,book):rowsActive?storeRows(db,id,rev+1,book):JSON.stringify(book)
    db.prepare('INSERT INTO history(id,rev,body) SELECT id,rev,body FROM books WHERE id=?').run(id)
    db.prepare('DELETE FROM history WHERE id=? AND rev<?').run(id,rev-9)
    audit(book,rev+1)
    messages.observe(id,originView.db,{...book,requests:requestRows()},rev+1,a.op)
    db.prepare('UPDATE books SET rev=rev+1,body=? WHERE id=?').run(body,id)
    db.exec('COMMIT')
    quick.clear()
    if(!window)analyticsDB.clear()
    if(window)viewCache.delete(id)
    else viewCache.set(id,{db:book,rev:rev+1})
    if(a.compact===true&&user?.owner)return {ok:true,rev:rev+1}
    return confirmation||a[driverActor]?{ok:true}:reply||visible(id,user)
  }catch(e){if(db.isTransaction)db.exec('ROLLBACK');requests.invalidate(id);viewCache.delete(id);throw e}
}
const files={'/quick.js':'quick.js','/quick.css':'quick.css','/':'index.html','/style.css':'style.css','/domain.js':'domain.js','/icons.js':'icons.js','/app.js':'app.js','/farm.svg':'farm.svg','/logo.svg':'logo.svg'}
files['/daily.js']='daily.js'
files['/purchases.js']='purchases.js'
files['/storefees.js']='storefees.js'
for(const file of ['mesh.js','mesh.css','cluster.js','cluster.css','failover.js','failover.css','monitor.js','monitor.css','recovery.js','recovery.css','notices.js','notices.css','liability.js','lossdesk.js','loss.js','relay.js','batches.js','scheduler.js','scheduledesk.js','schedule.css','motor.js','motordesk.js','motor.css','driverdesk.js','driver.css','routing.js','mapdesk.js','map.css','bins.js','network.js','networkdesk.js','network.css','advisor.js','advisor.css','strategy.js','family.js','familydesk.js','family.css','familyshop.js','partnership.js','storestats.js','partnerdesk.js','partners.css','deals.js','dealsdesk.js','deals.css','channels.js','channelstats.js','channeldesk.js','channel.css','weight.js','weighdesk.js','weigh.css','wxpay.js','wxpay.css','session.js','team.js','team.css','work.js','campaigns.js','groupdesk.js','groupdesk.css','delivery.js','fleet.js','fleet.css','quality.js','trace.js','trace.css','pickup.js','late.js','late.css','profit.js','profitdesk.js','profit.css','funds.js','cashdesk.js','cash.css'])files['/'+file]=file
files['/payout.js']='payout.js'
files['/buy.js']='buy.js'
files['/buy.css']='buy.css'
files['/forecast.js']='forecast.js'
files['/forecast.css']='forecast.css'
files['/care.js']='care.js'
files['/desk.js']='desk.js'
files['/desk.css']='desk.css'
files['/care.css']='care.css'
files['/daily.css']='daily.css'
files['/after.js']='after.js'
files['/after.css']='after.css'
files['/returns.js']='returns.js'
files['/returns.css']='returns.css'
files['/materials.js']='materials.js'
files['/materials.css']='materials.css'
files['/packs.js']='packs.js'
files['/packs.css']='packs.css'
files['/stock.js']='stock.js'
files['/stock.css']='stock.css'
files['/customers.js']='customers.js'
files['/customers.css']='customers.css'
const wechat=miniAPI(()=>readSettings(folder),write,fetch,{...pay,mini(...args){if(ledgerLocked)throw Object.assign(Error(lockedMessage),{status:409});return pay.mini(...args)}},org.known,(book,a,who)=>{sweep(book);const data=tracking.mini(book,a,who);if(a.op==='finish')sweep(book);return data},messages.customer,meshMode?db:null)
const ports={admin:port,customer:port+1,store:port+2,wechat:port+3}
const entryPort=meshMode?Number(process.env.XLX_MESH_PUBLIC||27186):port
const publicPorts={admin:entryPort,customer:entryPort+1,store:entryPort+2,wechat:entryPort+3}
const runKey=randomUUID()
const types={html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',png:'image/png'}
const servers=[]
let recovery=managed?new Recovery():null
let rpc=0
const waiting=new Map()
function tell(message,done=()=>{}){
  if(managed&&process.connected)process.send(message,done)
  else done()
}
if(managed){
  process.on('disconnect',()=>process.exit(0))
  process.on('message',m=>{
    if(m.type!=='result')return
    const entry=waiting.get(m.id)
    if(!entry)return
    clearTimeout(entry.timer)
    waiting.delete(m.id)
    if(m.error)entry.reject(Error(m.error))
    else entry.resolve(m.value)
  })
}
function monitorAction(a,actor,type='monitor'){
  return new Promise((resolve,reject)=>{
    const id=++rpc
    const timer=setTimeout(()=>{waiting.delete(id);reject(Error('监控进程响应超时，请查看记录确认结果'))},['failover','cluster'].includes(type)?45000:6000)
    waiting.set(id,{timer,resolve,reject})
    tell({type,id,a,who:actor.name+' · '+actor.login})
  })
}
const endpoints=new Set(['query','api','export','panel','session','team','access','companies','notices','wxpay','recovery','amap','care','driver','revision','forecast','daily','advisor','channels','lossPhoto'])
function observe(req,res,role){
  if(!managed||maintenance||req.url==='/health'||req.url==='/monitor'||req.url==='/cluster'||req.url==='/quit')return
  const route=req.url.split('?')[0]
  if(req.method==='GET'&&Object.hasOwn(files,route))return
  const callback=role==='wechat'&&/^\/wxpay\/notify\/(pay|refund)$/.exec(route)?.[1]
  const part=route.split('/')[1]
  const path=callback?'微信回调':/^\/wx\/(login|logout|store|customer|driver)$/.test(route)?route:endpoints.has(part)?'/'+part:'其他请求'
  const start=performance.now()
  res.once('close',()=>{
    const ms=Math.round(performance.now()-start)
    tell({type:'request',role,path,callback,code:res.writableFinished?res.statusCode:499,ms,fault:!!res.monitorFault})
  })
}
let maintenance=!!recovery,backupTimer,listening=0
function stopServices(request){
  maintenance=true
  tell({type:'drain',reason:request?'restore':'quit'})
  clearInterval(backupTimer)
  clearInterval(noticeTimer)
  clearInterval(dailyTimer)
  // 代理复用 HTTP 连接。关闭监听后，持续释放刚结束请求的空闲连接，保留正在写入的请求。
  const drain=setInterval(()=>servers.forEach(s=>s.closeIdleConnections()),200)
  Promise.all(servers.map(s=>new Promise(done=>s.close(done)))).then(()=>{
    clearInterval(drain)
    db.close()
    if(request)return tell({type:'restore',request},()=>process.exit(0))
    if(recovery)process.exit(0)
  })
}
files['/lossform.js']='lossform.js'
const common={'/lossform.js':'lossform.js','/familyshop.js':'familyshop.js','/logo.svg':'logo.svg','/icons.js':'icons.js','/portal.css':'portal.css','/portal.js':'portal.js','/farm.svg':'farm.svg'}
Object.assign(files,common,{'/ports':'ports.html','/ports.js':'ports.js'})
// This private work file is disposable. The durable replica, cursor and
// Raft acknowledgement still use their full durability settings.
if(externalVersion)db.exec('PRAGMA synchronous=NORMAL')
// In regional simulation this is a disposable candidate on WAL. Only
// the majority log and the FULL-synchronous confirmed replica authorize ACKs.
if(externalVersion)db.exec('PRAGMA synchronous=NORMAL')
const changes=externalVersion?captureChanges(db):null
function serve(role){
  const host='127.0.0.1:'+ports[role]
  const pages=role==='admin'?files:{...common,'/':role+'.html','/live':role+'.html',['/'+role+'.js']:role+'.js'}
  if(role==='customer')Object.assign(pages,{'/market.png':'market.png','/chat.js':'chat.js','/chat.css':'chat.css'})
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    observe(req,res,role)
    const json=(x,code=200)=>{
      if(x?.[legacy])return sendStream(filename,res,x[legacy],null,x).catch(e=>{
        if(res.headersSent)res.destroy()
        else json({error:e.message},e.status||500)
      })
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(x))}
    try{
      if(labSecret&&(req.headers['x-xlx-lab']!==labSecret||labOffline))return json({error:'演练节点仅通过统一入口访问'},labOffline?503:403)
      if(req.headers.host!==host)return json({error:'仅限本机访问'},403)
      if(maintenance){
        res.setHeader('Connection','close')
        return json({error:'站点切换中，请稍后再试'},503)
      }
      if(externalVersion&&(req.method==='POST'||req.url.startsWith('/api/')||req.url.startsWith('/query/')||!req.url.includes('.')))invalidateReplica()
      if(changes&&role==='admin'&&req.url==='/_ha-rows'&&req.method==='POST'){
        const count=migrateRows(db)
        viewCache.clear()
        return json({ok:true,count})
      }
      if(changes&&role==='admin'&&req.url==='/_ha-changes'&&req.method==='POST')return json(changes())
      if(pairMode&&role==='admin'&&req.url==='/_ha-clock'&&req.method==='POST'){await pairClock();return json({ok:true})}
      const catalog=/^\/companies\/(demo|live)$/.exec(req.url)
      if(role!=='admin'&&catalog&&req.method==='GET'){
        if(process.env.XLX_CLOUD==='live'&&catalog[1]!=='live')return json({error:'仅提供正式公司'},403)
        return json({rows:org.list(catalog[1])})
      }
      if(role==='wechat'){
        if(req.url==='/health'&&req.method==='GET')return json({app:'xianglixian',version:manifest.version,ok:true,role})
        const callback=/^\/wxpay\/notify\/(pay|refund)$/.exec(req.url)
        if(callback){
          if(req.method!=='POST')return json({code:'FAIL'},405)
          const chunks=[];let size=0
          for await(const part of req){
            if((size+=part.length)>65536)return json({code:'FAIL'},413)
            chunks.push(part)
          }
          if(ledgerLocked)return json({code:'FAIL',message:lockedMessage},503)
          try{
            pay.notified(callback[1],req.headers,Buffer.concat(chunks).toString('utf8'))
            res.writeHead(204);return res.end()
          }catch(e){return json({code:'FAIL',message:'通知待核实'},e.status||400)}
        }
        if(!['/wx/login','/wx/logout','/wx/store','/wx/customer','/wx/driver'].includes(req.url))return json({error:'接口不存在'},404)
        if(req.method!=='POST'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')||req.headers['x-xlx-client']!=='miniprogram')return json({error:'请从乡里鲜小程序访问'},403)
        const parts=[]
        let n=0
        for await(const part of req){
          if((n+=part.length)>(['/wx/customer','/wx/store','/wx/driver'].includes(req.url)?14*1024*1024:730000))return json({error:'请求过大'},413)
          parts.push(part)
        }
        const payload=JSON.parse(Buffer.concat(parts).toString('utf8'))
        if(n>730000&&payload.op!=='lossReport')return json({error:'请求过大'},413)
        return json(await wechat(req.url,payload,req.headers.authorization))
      }
      if(req.headers.origin&&req.headers.origin!=='http://'+host)return json({error:'仅限本机访问'},403)
      const companyPath=role!=='admin'&&/^\/((?:demo|live)\d+)(?:\?(?:promo=[DL][0-9a-f]{12}|invite=I[0-9a-f]{16}))?$/.exec(req.url)
      const pagePath=companyPath&&org.known(companyPath[1])?'/':role==='customer'&&/^\/(?:live)?\?(?:promo=[DL][0-9a-f]{12}|invite=I[0-9a-f]{16})$/.test(req.url)?req.url.split('?')[0]:req.url
      if(req.method==='GET'&&Object.hasOwn(pages,pagePath)){
        const file=pages[pagePath],src=readFileSync(resolve(sourceDir,'public',file))
        res.writeHead(200,{'Content-Type':types[file.split('.').pop()]+(file.endsWith('.png')?'':'; charset=utf-8')})
        return res.end(src)
      }
      if(req.url==='/health')return json({app:'xianglixian',ok:true,version:manifest.version,role})
      if(role==='admin'){
        if(req.url==='/quit'&&req.method==='POST'&&req.headers['x-local-key']===runKey){
          if(recovery?.busy)return json({error:'请等待备份或恢复完成'},409)
          res.setHeader('Connection','close')
          stopServices()
          return json({ok:true})
        }
        async function body(){
          if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json')throw Object.assign(Error('请从本机后台操作'),{status:403})
          const chunks=[]
          let size=0
          for await(const p of req){
            if((size+=p.length)>32768)throw Error('请求过大')
            chunks.push(p)
          }
          return JSON.parse(Buffer.concat(chunks).toString('utf8'))
        }
        if(req.url==='/session'){
          const a=await body(),result=staffDB.login(req,a)
          if(labSecret&&a.action==='state'){result.lab=true;result.mesh=meshMode;result.regions=meshMode&&process.env.XLX_REGION==='1';result.hosts=meshMode&&process.env.XLX_HOST_MODE==='1';result.trio=process.env.XLX_LAB_TRIO==='1'}
          return json(result)
        }
        const current=()=>{
          const user=staffDB.identify(req)
          if(user.renew)throw Object.assign(Error('请先修改临时密码'),{status:403})
          return user
        }
        if(req.url==='/team'){
          const x=await body()
          const result=staffDB.team(current(),x)
          return json(result?.shops?{...result,names:Object.fromEntries(org.all().map(c=>[c.id,c.name]))}:result)
        }
        if(/^\/companies(?:\?|$)/.test(req.url)){
          const actor=current()
          staffDB.owner(actor)
          if(req.method==='GET'){
            const q=new URL(req.url,'http://'+host).searchParams
            const id=q.get('book'),from=q.get('from'),to=q.get('to')
            if(org.known(id)&&org.names(id).some(c=>largeBook(select.get(c.id)))){
              const data=await analyticsDB.special({type:'companies',id,from,to})
              staffDB.owner(current());return json(data)
            }
            return json(org.report(id,from,to))
          }
          const a=await body()
          return json(logged(actor,a.book,a.action==='create'?'新增公司':'修改公司','公司资料',org.all,()=>org.edit(a)))
        }
        const target=/^\/\w+\/((?:demo|live)\d*)(?:[/?]|$)/.exec(req.url)
        if(target&&!org.known(target[1]))return json({error:'公司不存在'},404)
        const proof=/^\/lossPhoto\/((?:live|demo)\d*)$/.exec(req.url)
        if(proof){
          const actor=current()
          staffDB.owner(actor)
          const a=await body()
          const found=db.prepare('SELECT jpeg FROM loss_photos WHERE book=? AND record=?').get(proof[1],a.id)
          if(!found)throw Error('照片不存在，请核对是否已恢复过账本')
          staffDB.log(actor,proof[1],'查看货损照片','HD'+a.id)
          return json({image:'data:image/jpeg;base64,'+Buffer.from(found.jpeg).toString('base64')})
        }
        const driverPath=/^\/driver\/((?:demo|live)\d*)$/.exec(req.url)
        if(driverPath){
          const a=await body(),actor=current()
          staffDB.owner(actor)
          return json(tracking.admin(driverPath[1],actor,a))
        }
        const mapPath=/^\/amap\/((?:demo|live)\d*)$/.exec(req.url)
        if(mapPath){
          const actor=current(),id=mapPath[1]
          staffDB.owner(actor)
          if(req.method==='GET')return json(maps.status())
          const a=await body()
          if(a.action==='geocode')return json(await maps.geocode(a.address))
          if(a.action!=='sync')throw Error('无效的地图操作')
          const view=snapshot(id)
          if(view.rev!==a.rev)return json({error:'请先刷新站点资料'},409)
          const edges=await maps.sync(id,view.db,a.ids)
          const caller=current()
          staffDB.owner(caller)
          if(actor.id!==caller.id)throw Error('账号已变更')
          const updated=write(id,{op:'routing',action:'sync',edges,[roadSync]:true,rev:a.rev},'admin',false,undefined,caller)
          return json({count:edges.length,rev:updated.rev})
        }
        const advisor=/^\/advisor\/((?:demo|live)\d*)(?:\?(.*))?$/.exec(req.url)
        if(advisor){
          const book=advisor[1],q=new URLSearchParams(advisor[2])
          staffDB.owner(current())
          if(req.method!=='GET')return json({error:'请使用查询接口'},405)
          sweep(book)
          const days=Number(q.get('days')||90),depth=Number(q.get('depth')||7)
          if(largeBook(select.get(book))){
            const {series,units,...plan}=demand.current(book)
            const data=await analyticsDB.special({type:'advisor',id:book,plan,days,depth})
            staffDB.owner(current());return json(data)
          }
          return json(advise(snapshot(book).db,demand.current(book),days,depth))
        }
        const promoPath=/^\/channels\/((?:demo|live)\d*)$/.exec(req.url)
        if(promoPath){
          const book=promoPath[1],actor=current()
          staffDB.owner(actor)
          if(req.method==='GET')return json({hits:traffic.list(book),rev:snapshot(book).rev,limit:traffic.limit})
          const a=await body(),b=snapshot(book).db,x=b.channels?.find(c=>c.id===a.id)
          if(!channelOpen(b,x))throw Error('渠道或门店已停用')
          if(a.native){
            if(book!=='live')throw Error('演示账本请使用本机推广码')
            return json(await nativeImage(readSettings(folder),x.code))
          }
          return json(promoImage(book,x.code,publicPorts.customer))
        }
        if(req.url==='/mesh'||req.url==='/vm'||req.url==='/regions'){
          const regional=req.url==='/regions'||meshMode&&process.env.XLX_REGION==='1'
          const vm=req.url==='/vm'||meshMode&&process.env.XLX_HOST_MODE==='1'
          await body()
          staffDB.owner(current())
          if(labSecret&&(!meshMode||regional&&process.env.XLX_REGION!=='1'||vm&&process.env.XLX_HOST_MODE!=='1'))return json({error:'请从本机管理后台打开分布式监控'},403)
          let key
          try{key=meshMode?process.env.XLX_MESH_KEY:readFileSync(resolve(folder,regional?'.regions':vm?'.vm':'.mesh','observer.key'),'utf8').trim()}catch{}
          if(!key)return json({offline:true,reason:regional?'跨机房演练尚未启动，请执行 npm run regions -- up':vm?'虚拟机演练尚未启动，请执行 npm run vm -- up':'尚未配置演练站，请在项目目录执行 npm run mesh -- up'})
          try{
            const status=port=>fetch('http://127.0.0.1:'+port+'/status',{headers:{'x-xlx-observer':key},redirect:'error',signal:AbortSignal.timeout(3200)})
            // The desktop dashboard stays available during a VIP handoff, even if both gateways are down.
            const result=meshMode?await status(8104):await Promise.any((regional?[31191,31192,31193]:vm?[29191,29192,29193]:[27191,27192,27193]).map(async port=>{
              const r=await status(port)
              if(!r.ok)throw Error()
              return r
            })).catch(()=>status(regional?31190:vm?29190:27190))
            if(result.status===503)return json({offline:true,reason:'未取得多数确认，交易受保护。请检查节点和网络，恢复后核对原订单。'})
            if(!result.ok)throw Error()
            return json(await result.json())
          }catch{return json({offline:true,reason:regional?'无法取得跨机房多数确认，请检查三条链路和虚拟机。恢复后请核对原订单。':vm?'未能读取三台服务器的多数状态，请检查虚拟机、网卡和 Docker 引擎。':'无法连接演练站，请检查 Docker、统一入口和三个容器。'})}
        }
        if(req.url==='/failover'||req.url==='/cluster'){
          const a=await body(),actor=current()
          staffDB.owner(actor)
          if(!managed||labSecret)return json({error:'请从独立管理后台使用异地监控'},403)
          return json(await monitorAction(a,actor,req.url==='/cluster'?'cluster':'failover'))
        }
        if(req.url==='/monitor'){
          const a=await body(),actor=current()
          staffDB.owner(actor)
          if(!managed)return json({error:'请使用 npm start 启动监控进程'},503)
          return json(await monitorAction(a,actor))
        }
        if(req.url==='/recovery'){
          const a=await body(),actor=current()
          staffDB.owner(actor)
          if(!recovery)return json({error:'请通过 npm start 启动备份服务'},503)
          if(a.action==='badge')return json({count:recovery.data.alerts.length})
          if(a.action==='restore'){
            if(a.confirm!=='恢复全站')throw Error('请输入恢复全站')
            staffDB.confirmRestore(actor,a.password)
          }
          let result
          try{result=await recovery.action(a,actor.name+' · '+actor.login)}
          catch(e){return json({error:explanation(e)},400)}
          if(a.action==='restore'){
            maintenance=true
            res.setHeader('Connection','close')
            stopServices(result)
            return json({restarting:true})
          }
          return json(result)
        }
        const noticePath=/^\/notices\/((?:demo|live)\d*)$/.exec(req.url)
        if(noticePath){
          const actor=current(),book=noticePath[1]
          staffDB.owner(actor)
          if(!org.known(book))throw Error('公司不存在')
          const a=await body()
          if(a.action==='list')return json(messages.admin(book,a))
          return json(logged(actor,book,'微信通知 · '+({save:'修改模板与时间',retry:'重试',fault:'模拟故障'})[a.action],a.id||a.kind||'',()=>messages.config(book),()=>messages.admin(book,a)))
        }
        const paymentPath=/^\/wxpay\/((?:demo|live)\d*)$/.exec(req.url)
        if(paymentPath){
          const a=await body(),actor=current()
          staffDB.owner(actor)
          if(ledgerLocked&&a.action!=='list')return json({error:lockedMessage},409)
          return json(await pay.admin(paymentPath[1],a,actor))
        }
        const actor=current()
        const streamPath=/^\/book-stream\/((?:demo|live)\d*)\?rev=(\d+)$/.exec(req.url)
        if(streamPath){
          const id=streamPath[1],rev=Number(streamPath[2])
          staffDB.owner(actor)
          staffDB.allowed(actor,id)
          if(labSecret||!rowsActive)return json({error:'演练环境请使用整站快照'},409)
          if(!org.known(id))return json({error:'公司不存在'},404)
          const guard=()=>{
            const user=current()
            staffDB.owner(user);staffDB.allowed(user,id)
            if(maintenance||ledgerLocked||rev!==revisions.get(id)?.rev)
              throw Object.assign(Error('账本已更新或正在维护，请刷新后重试'),{status:409})
          }
          guard()
          if(req.method==='GET'){
            staffDB.log(actor,id,'导出加密账本','版本 '+rev)
            return await sendBook(folder,id,rev,res)
          }
          if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/octet-stream')
            return json({error:'请求来源不正确'},403)
          staffDB.confirmRestore(actor,decodeURIComponent(req.headers['x-xlx-confirm']||''))
          const outcome=await receiveBook(folder,id,req,apply=>{
            db.exec('BEGIN IMMEDIATE')
            try{
              guard()
              const x=apply(db,rev)
              tracking.guard(id,{op:'restore'},{},{})
              db.prepare('DELETE FROM loss_photos WHERE book=?').run(id)
              daily.reset(id);care.reset(id);demand.reset(id);chat.reset(id)
              if(id==='live')db.exec('DELETE FROM portal_keys')
              else db.prepare('DELETE FROM company_keys WHERE book=?').run(id)
              staffDB.revokeScopes(id,actor)
              messages.observe(id,{},{},rev+1,'restore')
              staffDB.log(actor,id,'恢复加密账本','来自版本 '+x.source+' · '+x.orders+' 笔订单',null,null,rev+1)
              db.exec('COMMIT')
              return {...x,rev:rev+1}
            }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e}
            finally{viewCache.delete(id);requests.invalidate(id);quick.clear();analyticsDB.clear()}
          })
          return json(outcome)
        }
        const work=/^\/api\/((?:demo|live)\d*)(?:\?part=(\d+))?$/.exec(req.url)
        if(work&&req.method==='GET'&&!actor.owner){
          const id=work[1]
          staffDB.allowed(actor,id);sweep(id)
          if(!largeBook(select.get(id)))return json(visible(id,actor))
          const user={rights:actor.rights,stores:actor.stores},part=Math.min(1e7,Math.max(1,+work[2]||1))
          const data=await analyticsDB.special({type:'staff',id,part,user})
          const now=current();staffDB.allowed(now,id)
          if(actor.id!==now.id||JSON.stringify(user)!==JSON.stringify({rights:now.rights,stores:now.stores}))throw Error('权限已更新，请重新登录')
          return json({...data,company:org.names(id).find(x=>x.id===id)})
        }
        const download=/^\/export\/((?:demo|live)\d*)(?:\?.*)?$/.exec(req.url)
        if(download&&req.method==='GET'){
          const id=download[1]
          staffDB.owner(actor);staffDB.allowed(actor,id)
          if(!org.known(id))return json({error:'公司不存在'},404)
          sweep(id)
          const params=new URL(req.url,'http://'+host).searchParams
          const meta=labSecret&&params.get('kind')==='backup'?{version:36,book:id,hits:traffic.list(id),rev:Number(params.get('rev'))}:undefined
          if(!meta&&params.get('kind')==='backup')throw Error('请使用加密备份')
          staffDB.log(actor,id,'流式导出',meta?'演练账本':String(params.get('kind')||'orders').slice(0,32))
          return await sendStream(filename,res,id,params,meta)
        }
        const viewPage=/^\/panel\/((?:demo|live)\d*)(?:\?.*)?$/.exec(req.url)
        if(viewPage&&req.method==='GET'){
          const id=viewPage[1]
          staffDB.owner(actor)
          staffDB.allowed(actor,id)
          if(!org.known(id))return json({error:'公司不存在'},404)
          sweep(id)
          const data=await analyticsDB.view(id,new URL(req.url,'http://'+host).searchParams)
          staffDB.owner(current())
          return json({...data,company:org.names(id).find(x=>x.id===id)})
        }
        const fast=/^\/(?:query|api(?=\/[^?]+\?))\/((?:demo|live)\d*)(?:\?.*)?$/.exec(req.url)
        if(fast&&req.method==='GET'){
          const id=fast[1]
          staffDB.owner(actor)
          staffDB.allowed(actor,id)
          if(!org.known(id))return json({error:'公司不存在'},404)
          sweep(id)
          const data=await quick.query(id,new URL(req.url,'http://'+host).searchParams)
          staffDB.owner(current())
          return json(data)
        }
        const access=/^\/access(?:\/(live\d*))?$/.exec(req.url)
        if(req.method==='GET'&&access){
          const b=access[1]||'live'
          staffDB.owner(actor)
          staffDB.log(actor,b,'查看门店访问码')
          const stores=read(b).db.stores.filter(s=>s.enabled&&!staffDB.isPersonal(b,s.id)).map(({id,name})=>({id,name,access:keyFor(id,b)}))
          let account='请核对 data/wechat.json 的格式'
          try{
            const config=readSettings(folder)
            const project=JSON.parse(readFileSync(resolve(root,'wechat','project.config.json'),'utf8').replace(/^\uFEFF/,''))
            account=!config.appid?'服务端尚未配置 AppID':project.appid!==config.appid?'小程序和服务端 AppID 不一致':
              !config.secret?'AppID 已匹配，等待测试号 AppSecret':'AppID 已匹配，密钥已配置，登录结果以微信验证为准'
          }catch{}
          return json({ports:publicPorts,stores,account:meshMode?'分布式演练仅支持 mock 模拟登录与支付':account})
        }
        const desk=/^\/desk\/((?:demo|live)\d*)$/.exec(req.url)
        if(desk){
          if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json')return json({error:'仅限管理后台操作'},403)
          let size=0
          const parts=[]
          for await(const part of req){
            if((size+=part.length)>16384)return json({error:'消息过长'},413)
            parts.push(part)
          }
          const op=JSON.parse(Buffer.concat(parts).toString('utf8')),user=current(),id=desk[1]
          staffDB.allowed(user,id,'desk')
          if(['badge','list','read'].includes(op.action))return json(chat.admin(id,op))
          const faq=['faq','remove'].includes(op.action)
          if(faq||!user.rights.desk?.includes('u'))staffDB.owner(user)
          const state=()=>faq?chat.admin(id,{action:'list'}).faqs:chat.admin(id,{action:'read',id:op.id})
          return json(logged(user,id,faq?'维护常见问题':'客服接待 '+op.action,op.id||'',state,()=>chat.admin(id,op)))
        }
        const forecastPath=/^\/forecast\/((?:demo|live)\d*)(?:\/(calendar|\d{4}-\d{2}-\d{2}))?$/.exec(req.url)
        if(forecastPath){
          const [,book,part]=forecastPath
          staffDB.allowed(actor,book,'forecast')
          if(part==='calendar'){
            if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json')return json({error:'请从管理后台设置日历'},403)
            let size=0
            const parts=[]
            for await(const part of req){
              if((size+=part.length)>2048)return json({error:'信息过长'},413)
              parts.push(part)
            }
            const user=current()
            staffDB.owner(user)
            logged(user,book,'修改预测日历','',()=>db.prepare('SELECT * FROM forecast_calendar WHERE book=?').get(book),()=>demand.configure(book,JSON.parse(Buffer.concat(parts).toString('utf8'))))
            daily.get(book,undefined,'rebuild')
            return json(demand.get(book))
          }
          if(req.method!=='GET')return json({error:'不支持的操作'},405)
          return json(demand.get(book,part))
        }
        const carePath=/^\/care\/((?:demo|live)\d*)$/.exec(req.url)
        if(carePath&&req.method==='GET'){staffDB.allowed(actor,carePath[1],'care');await careJob(carePath[1]);staffDB.allowed(current(),carePath[1],'care');return json(care.get(carePath[1],true))}
        const dailyPath=/^\/daily\/((?:demo|live)\d*)(?:\/(\d{4}-\d{2}-\d{2}))?(?:\/(rebuild|time)(?:\/(\d{2}:\d{2}))?)?$/.exec(req.url)
        if(dailyPath){
          const [,book,day,action,at]=dailyPath
          staffDB.allowed(actor,book,'daily')
          if(action)staffDB.owner(actor)
          if(!action&&req.method!=='GET'||action&&(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['x-xlx-report']!=='1'))return json({error:'请从管理后台访问日报'},403)
          if(at&&action!=='time')return json({error:'时间参数无效'},400)
          if(action)return json(logged(actor,book,action==='time'?'修改日报时间':'重算经营日报',day||'',()=>db.prepare('SELECT * FROM daily_schedule WHERE book=?').get(book),()=>daily.get(book,day,action,at)))
          return json(daily.get(book,day,action,at))
        }
        const check=/^\/revision\/((?:demo|live)\d*)$/.exec(req.url)
        if(check&&req.method==='GET'){staffDB.allowed(actor,check[1]);return json(db.prepare('SELECT rev FROM books WHERE id=?').get(check[1]))}
      }
      const key=/^\/api\/((?:demo|live)\d*)$/.exec(req.url)?.[1]
      if(!key)return json({error:'找不到页面'},404)
      if(req.method==='GET'&&role==='admin'){const user=staffDB.identify(req);staffDB.allowed(user,key);sweep(key);return json(visible(key,user))}
      if(req.method!=='POST'||req.headers['content-type']!=='application/json'||req.headers.origin!=='http://'+host)return json({error:'请求来源不正确'},403)
      let chunks=[],size=0
      for await(const buf of req){
        size+=buf.length
        if(size>14*1024*1024)return json({error:'文件太大'},413)
        chunks.push(buf)
      }
      const user=role==='admin'?staffDB.identify(req):null
      if(user?.renew)return json({error:'请先修改临时密码'},403)
      const payload=JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if(size>730000&&role!=='admin'&&payload.op!=='lossReport')return json({error:'请求过大'},413)
      try{json(write(key,payload,role,false,undefined,user))}
      catch(e){
        if(user&&e.status===403)staffDB.log(user,key,'拦截越权提交')
        throw e
      }
    }catch(e){
      if(res.headersSent){res.destroy();return}
      res.monitorFault=!!(e.code||e instanceof TypeError||e instanceof ReferenceError)
      json({error:e.code||e instanceof TypeError||e instanceof SyntaxError?'输入格式有误或数据库暂不可用':e.message},e.status||400)
    }
  })
  servers.push(server)
  server.on('error',e=>{
    console.error(e.code==='EADDRINUSE'?'端口 '+ports[role]+' 被占用，请检查是否已启动。':e.message)
    process.exit(1)
  })
  server.listen(ports[role],'127.0.0.1',()=>{
    if(role==='admin')writeFileSync(resolve(folder,'local.key'),runKey)
    const announce=()=>console.log('乡里鲜 '+role+'  http://'+host)
    if(!recovery)return announce()
    if(++listening===4){
      process.once('message',()=>{
        recovery=new Recovery() // 主进程此时已持久化本次切换结果
        maintenance=false
        const schedule=()=>recovery.schedule().catch(e=>console.error('定时备份失败',explanation(e)))
        backupTimer=setInterval(schedule,30000)
        backupTimer.unref()
        setImmediate(schedule)
        for(const name of Object.keys(ports))console.log('乡里鲜 '+name+'  http://127.0.0.1:'+ports[name])
        tell({type:'running'})
      })
      tell({type:'ready'})
    }
  })
}
for(const role of ['wechat','customer','store','admin'])serve(role)
