import {createHash,randomBytes} from 'node:crypto'
import {tripNo,tripState,tripOf,docsFor,pack} from './public/delivery.js'
import {plannedEnd,onBoard,passed,pending,occupied,rowKey} from './public/batches.js'
import {alternatives,remaining,verifiedRelay} from './public/relay.js'
import {sharesOf,paidBy,owedBy} from './public/liability.js'
import {lossOptions,lossText,verifiedLoss} from './public/loss.js'
import {charges,modes} from './public/motor.js'
import {total} from './public/domain.js'
import {hour,timeOf,site,sample,advance,estimates,meters,rates} from './telemetry.mjs'

const assert=(ok,msg,status=400)=>{if(!ok)throw Object.assign(Error(msg),{status})}
const hash=s=>createHash('sha256').update(s).digest('hex')
const key=()=>randomBytes(12).toString('hex')
const trip=(b,id)=>b.trips?.find(t=>t.id===id&&!t.cancelled)
const closed=(b,t)=>['已终止','已签收'].includes(tripState(b,t))
const ends=t=>t.sent?timeOf(t.sent)+16*hour:Infinity
const message=s=>{assert(typeof s==='string'&&s.trim()&&s.length<=180,'请填写 1 至 180 字说明');return s.trim()}
const safe=e=>({id:e.id,store:e.store,kind:e.kind,at:e.at,note:e.note,resolution:e.resolution,resolved:e.resolved})
const codeHash=(book,c)=>hash(book+'|'+c)
// Only deliver a bounded JPEG as data:image/jpeg to the owner. Drop EXIF, ICC and comment blocks.
export function photo(value){
  assert(typeof value==='string'&&value.length<=720000&&/^[a-zA-Z0-9+/]+={0,2}$/.test(value),'请上传不超过 512 KB 的 JPEG 照片')
  const buf=Buffer.from(value,'base64'),bad='凭证图片格式错误，请重新拍照'
  assert(buf.length<=524288&&buf.length>30&&buf.readUInt16BE()===0xffd8&&buf.readUInt16BE(buf.length-2)===0xffd9,bad)
  const parts=[buf.subarray(0,2)]
  let size=false
  for(let i=2;i<buf.length-4;){
    const marker=buf[i+1],len=buf.readUInt16BE(i+2)
    assert(buf[i]===255&&len>=2&&i+2+len<=buf.length,bad)
    if([192,193,194].includes(marker)){
      assert(len>=8,bad)
      const pixels=buf.readUInt16BE(i+5)*buf.readUInt16BE(i+7)
      size=pixels>0&&pixels<=24000000
    }
    if(marker===218&&size)return Buffer.concat([...parts,buf.subarray(i)])
    if((marker<224||marker>239)&&marker!==254)parts.push(buf.subarray(i,i+len+2))
    i+=len+2
  }
  throw Error(bad)
}

export function drivers(sql,snapshot,audit,dispatch,now=Date.now,ack,respond){
  sql.exec(`
    CREATE TABLE IF NOT EXISTS driver_roster(
      book TEXT,driver INTEGER,owner TEXT,code TEXT UNIQUE,expires INTEGER,PRIMARY KEY(book,driver),UNIQUE(book,owner));
    CREATE TABLE IF NOT EXISTS driver_ack(
      book TEXT,trip INTEGER,generation TEXT,at INTEGER,PRIMARY KEY(book,trip));
    CREATE TABLE IF NOT EXISTS driver_pay_access(
      book TEXT,driver INTEGER,owner TEXT,code TEXT UNIQUE,expires INTEGER,
      PRIMARY KEY(book,driver),UNIQUE(book,owner));
    CREATE TABLE IF NOT EXISTS driver_runs(
      book TEXT, trip INTEGER, generation TEXT, code TEXT UNIQUE, expires INTEGER, driver TEXT, bound INTEGER, finished INTEGER,
      PRIMARY KEY(book,trip));
    CREATE INDEX IF NOT EXISTS driver_tasks ON driver_runs(book,driver);
    CREATE TABLE IF NOT EXISTS driver_gps(
      book TEXT, trip INTEGER, at INTEGER, lat REAL, lng REAL, accuracy INTEGER, x REAL, y REAL,
      cut INTEGER, distance INTEGER, breaks INTEGER, PRIMARY KEY(book,trip,at));
    CREATE INDEX IF NOT EXISTS driver_time ON driver_gps(at);
    CREATE TABLE IF NOT EXISTS driver_events(
      id INTEGER PRIMARY KEY,book TEXT,trip INTEGER,store INTEGER,kind TEXT,at INTEGER,note TEXT,
      nonce TEXT,image BLOB,resolution TEXT,resolved INTEGER,UNIQUE(book,trip,nonce));
    CREATE INDEX IF NOT EXISTS driver_timeline ON driver_events(book,trip,at);
    CREATE INDEX IF NOT EXISTS driver_retention ON driver_events(at);
  `)
  const one=(s,...args)=>sql.prepare(s).get(...args)
  const all=(s,...args)=>sql.prepare(s).all(...args)
  const run=(s,...args)=>sql.prepare(s).run(...args)
  const row=(b,t)=>one('SELECT * FROM driver_runs WHERE book=? AND trip=?',b,t)
  const last=(b,t)=>one('SELECT * FROM driver_gps WHERE book=? AND trip=? ORDER BY at DESC LIMIT 1',b,t)
  const timeline=(b,t)=>all('SELECT id,store,kind,at,note,resolution,resolved FROM driver_events WHERE book=? AND trip=? ORDER BY at,id',b,t)
  const tx=fn=>{
    sql.exec('BEGIN IMMEDIATE')
    try{const result=fn();sql.exec('COMMIT');return result}
    catch(e){if(sql.isTransaction)sql.exec('ROLLBACK');throw e}
  }
  function purge(){
    run('DELETE FROM driver_ack WHERE at<?',now()-2160*hour)
    run('DELETE FROM driver_gps WHERE at<?',now()-720*hour)
    run('DELETE FROM driver_events WHERE at<?',now()-2160*hour)
    run('DELETE FROM driver_runs WHERE expires<?',now()-2160*hour)
  }
  // Called inside the book transaction. Never let an old binding follow a reused trip number.
  const roster=(book,id)=>one('SELECT * FROM driver_roster WHERE book=? AND driver=?',book,id)
  const waiting=(b,id)=>(b.schedule?.jobs||[]).filter(j=>j.driver===id&&!trip(b,j.id)?.sent&&trip(b,j.id))
  const accepted=(book,id,generation)=>one('SELECT at FROM driver_ack WHERE book=? AND trip=? AND generation=?',book,id,generation)?.at||0
  function sendJob(book,id,owner){
    run('DELETE FROM driver_ack WHERE book=? AND trip=?',book,id)
    run('DELETE FROM driver_runs WHERE book=? AND trip=?',book,id)
    if(owner)run('INSERT INTO driver_runs(book,trip,generation,driver,bound,expires) VALUES(?,?,?,?,?,?)',book,id,key(),owner,now(),now()+24*hour)
  }
  function revokeRoster(book,b,id){
    const owner=roster(book,id)?.owner
    if(owner)for(const j of waiting(b,id))if(row(book,j.id)?.driver===owner)sendJob(book,j.id,null)
    run('DELETE FROM driver_roster WHERE book=? AND driver=?',book,id)
  }
  function faults(book,b){
    const alerts=all("SELECT trip,note FROM driver_events WHERE book=? AND kind='issue' AND resolution IS NULL AND note LIKE '车辆故障%' ORDER BY id DESC",book)
    return alerts.map(x=>({...x,vehicle:trip(b,x.trip)?.vehicle})).filter(x=>x.vehicle)
  }
  function planStatus(book,b){
    const reports=faults(book,b)
    const bindings=all('SELECT driver,owner IS NOT NULL AS active,expires FROM driver_roster WHERE book=?',book)
    const tasks=(b.schedule?.jobs||[]).map(j=>{
      const r=row(book,j.id)
      return {id:j.id,linked:!!r?.driver,fault:reports.find(x=>x.trip===j.id)?.note,atGPS:last(book,j.id)?.at||0,at:r?accepted(book,j.id,r.generation):0}
    })
    return {bindings,tasks}
  }
  function guard(book,a,b,prev){
    if(a.op==='motor'&&a.id&&a.p?.active===false){
      const attr=a.action==='driver'?'driver':'vehicle'
      assert(!pending(b).some(m=>m[attr]===a.id||b.schedule?.jobs.some(j=>j.id===m.from&&j[attr]===a.id)),'请先完成或撤销交接')
    }
    if(a.op==='trip'&&a.action==='depart'||a.op==='schedule'&&a.action==='publish'||a.op==='trip'&&a.action==='plan'){
      const unavailable=faults(book,b)
      for(const t of b.trips){
        if(!unavailable.some(f=>f.vehicle===t.vehicle))continue
        const prior=trip(prev,t.id)
        assert(prior?.vehicle===t.vehicle&&!!prior.sent===!!t.sent,'该车的故障尚未处理，请换车或在司机与轨迹中登记处理结果')
      }
    }
    if(a.op==='relay'&&a.action==='receive'){
      const m=b.transit.moves.find(m=>m.id===a.id)
      if(m.idle)sendJob(book,m.to,roster(book,m.driver).owner)
      for(const id of [m.to,m.from].filter(Boolean)){
        run('UPDATE driver_runs SET generation=? WHERE book=? AND trip=?',key(),book,id)
        run('DELETE FROM driver_ack WHERE book=? AND trip=?',book,id)
      }
    }
    if(a.op==='schedule'&&a.action==='publish'){
      const prior=new Map((prev.schedule?.jobs||[]).map(j=>[j.id,j]))
      for(const j of b.schedule.jobs)if(!prior.has(j.id)||a.p.id===j.id){
        const same=prior.get(j.id)?.driver===j.driver
        const owner=roster(book,j.driver)?.owner||(same&&row(book,j.id)?.driver)
        sendJob(book,j.id,owner)
      }
    }
    if(a.op==='motor'&&a.action==='driver'&&a.id&&!a.p.active)revokeRoster(book,b,a.id)
    if(['restore','reset'].includes(a.op)){
      for(const table of ['driver_runs','driver_events','driver_gps','driver_pay_access','driver_roster','driver_ack'])run('DELETE FROM '+table+' WHERE book=?',book)
    }
    if(a.op==='motor'&&a.action==='driver'&&a.id&&!a.p.active)run('DELETE FROM driver_pay_access WHERE book=? AND driver=?',book,a.id)
    if(a.op==='trip'&&['plan','cancel'].includes(a.action)&&a.id)
      run('DELETE FROM driver_runs WHERE book=? AND trip=?',book,a.id)
  }
  function details(book,b,t,r,owner=false,full=false){
    const fix=last(book,t.id),events=timeline(book,t.id),state=tripState(b,t)
    const done=closed(b,t),finished=!!r?.finished||done||ends(t)<now()
    const eta=estimates(b,t,fix,events,now(),finished||!r?.driver)
    const rows=t.load||pack(docsFor(b).filter(d=>t.docs.includes(d.key)),total)
    const lookup=new Map(b.orders.map(o=>[o.id,o]))
    const stops=t.stops.map((id,i)=>{
      const s=b.stores.find(x=>x.id===id)||{name:'门店 #'+id,address:''}
      const lines=rows.filter(l=>l.store===id&&lookup.get(l.id)?.status!=='refund'&&!passed(b,t,rowKey(l)))
      const received=!!t.sent&&lines.every(l=>!onBoard(b,t,l))
      return {id,index:i+1,name:s.name,address:s.address,location:site(b,t,id),eta:eta[id],received,
        checked:events.some(e=>e.store===id&&e.kind==='check'),proof:events.some(e=>e.store===id&&e.kind==='proof'),
        handed:!lines.length&&rows.some(l=>l.store===id&&passed(b,t,rowKey(l))),goods:lines.map(l=>(l.batch?l.batch+' · ':'')+'#'+l.id+' · '+l.goods)}
    })
    const depots=(t.journey?.warehouses||[0]).map(id=>{
      const w=b.network?.warehouses.find(x=>x.id===-id)
      return {id,name:w?.name||t.depot,address:w?.address||'',location:site(b,t,id)}
    })
    const task={id:t.id,no:tripNo(t),driver:t.driver,vehicle:t.vehicle,state,start:t.start,end:plannedEnd(b,t),sent:t.sent,
      stops,depots,back:t.back,finished,canTrack:!!t.sent&&!finished,until:t.sent?ends(t):0,
      events:events.map(safe),km:t.km,distance:fix?.distance??0,gaps:fix?.breaks??0}
    const j=b.schedule?.jobs.find(j=>j.id===t.id)
    if(j)task.dispatch={at:j.at,label:j.label,grams:j.grams,ml:j.ml,capacity:j.capacity,volume:j.volume,
      from:j.from,to:j.to,accepted:r?accepted(book,t.id,r.generation):0}
    if(j&&t.sent)Object.assign(task.dispatch,remaining(b,t))
    if(!owner&&t.sent&&!finished)task.reportItems=rows.flatMap(l=>{
      const o=lookup.get(l.id)
      return lossOptions(b,o,t.id).map(x=>({...x,order:l.id,label:'#'+l.id+' · '+x.label}))
    })
    if(!owner)return {...task,generation:r.generation}
    const rate=rates(b,t)
    const fuel=fix?Math.round(fix.distance*rate.fuel100*rate.price/1000):0
    const path=full?all('SELECT at,lng,lat,cut,accuracy,distance FROM driver_gps WHERE book=? AND trip=? ORDER BY at',book,t.id):[]
    return {...task,costs:t.costs,fix:fix&&{at:fix.at,lng:fix.lng,lat:fix.lat,accuracy:fix.accuracy},path,rate,fuel,
      binding:r?.driver?'已绑定':r?.code&&r.expires>now()?'待领取':r?.code?'口令过期':'未绑定',
      ended:!!r?.finished,open:events.filter(e=>e.kind==='issue'&&!e.resolution).length}
  }
  function mileage(book,id){
    const r=row(book,id),fix=last(book,id)
    return {finished:!!r?.finished,distance:fix?.distance||0,gaps:fix?.breaks||0,partial:!!fix&&!r?.driver}
  }
  function facts(book,b){
    const owners=Object.fromEntries(all('SELECT driver,owner FROM driver_roster WHERE book=? AND owner IS NOT NULL',book).map(r=>[r.driver,r.owner]))
    const out={owners,faults:faults(book,b).map(x=>x.vehicle),bound:Object.keys(owners).map(Number)}
    for(const t of b.trips||[])if(t.sent&&!closed(b,t)){
      const r=row(book,t.id),fix=last(book,t.id)
      out[t.id]={owner:r?.driver,open:!!r?.driver&&!r.finished&&ends(t)>now(),
        visited:timeline(book,t.id).filter(e=>['proof','check'].includes(e.kind)).map(e=>e.store),
        fix:fix&&now()-fix.at<120000?{lng:fix.lng,lat:fix.lat}:null}
    }
    return out
  }
  function inbox(book,b,who){
    return pending(b).flatMap(m=>{
      const giver=m.from&&row(book,m.from)?.driver
      const receiver=m.to?row(book,m.to)?.driver:roster(book,m.driver)?.owner
      const role=giver===who?'send':receiver===who?'take':''
      if(!role)return []
      const source=trip(b,m.from)
      const goods=docsFor(b).filter(d=>m.keys.includes(d.key)).map(d=>d.key+' · '+b.stores.find(s=>s.id===d.store)?.name+' · '+d.goods)
      return [{id:m.id,role,from:m.from,take:m.to,ready:!!m.released,site:m.site,point:m.point,
        label:m.from?(role==='send'?'交给 '+m.driverName+' · '+m.carName:'接收 '+source.driver+' · '+source.vehicle):'途中加单 · 回仓取货',
        goods,route:m.route.arrivals.map(v=>b.stores.find(s=>s.id===v.id)?.name+' '+v.at.slice(11)).join(' → '),note:m.note}]
    })
  }
  function admin(book,user,a){
    const {db:b,rev}=snapshot(book,a)
    if(a.op==='alternatives'){
      assert(rev===a.rev,'订单已变化，请刷新',409)
      const f=facts(book,b),result=alternatives(b,a.p,f)
      if(a.p.from)result.options=result.options.filter(x=>f[a.p.from].owner!==(x.to?f[x.to].owner:f.owners[x.driver]))
      return result
    }
    if(a.op==='roster')return planStatus(book,b)
    if(a.op==='rosterCode'||a.op==='rosterForget')return tx(()=>{
      assert(!pending(b).some(m=>m.idle&&m.driver===a.id),'请先撤销或完成空闲车调度')
      const d=b.motor?.drivers.find(d=>d.id===a.id)
      assert(rev===a.rev&&d,'请先刷新司机档案',409)
      revokeRoster(book,b,d.id)
      const invite=a.op==='rosterCode'
      audit(user,book,invite?'发放自动派车口令':'撤回自动派车授权',d.name)
      if(!invite)return {ok:true}
      assert(d.active,'该司机已停用')
      const code='S'+randomBytes(7).toString('hex').toUpperCase(),expires=now()+24*hour
      run('INSERT INTO driver_roster(book,driver,code,expires) VALUES(?,?,?,?)',book,d.id,codeHash(book,code),expires)
      return {code,expires}
    })
    if(a.op==='payBindings'){
      return {bindings:all('SELECT driver,owner IS NOT NULL AS linked,expires FROM driver_pay_access WHERE book=?',book)}
    }
    if(a.op==='payInvite'||a.op==='payRevoke')return tx(()=>{
      assert(rev===a.rev,'请刷新司机档案',409)
      const d=b.motor?.drivers.find(x=>x.id===a.id)
      assert(d,'司机档案不存在')
      run('DELETE FROM driver_pay_access WHERE book=? AND driver=?',book,d.id)
      const invite=a.op==='payInvite'
      audit(user,book,invite?'发放司机对账口令':'撤回司机对账权限',d.name)
      if(!invite)return {ok:true}
      assert(d.active,'该司机已停用')
      const code='W'+randomBytes(7).toString('hex').toUpperCase(),expires=now()+24*hour
      run('INSERT INTO driver_pay_access(book,driver,code,expires) VALUES(?,?,?,?)',book,d.id,codeHash(book,code),expires)
      return {code,expires}
    })
    const t=trip(b,a.id)
    if(a.op==='list'){
      const tasks=(b.trips||[]).filter(t=>!t.cancelled).map(t=>details(book,b,t,row(book,t.id),true,t.id===a.id))
      return {tasks,rev,at:now(),page:b.driverPage}
    }
    assert(t,'车次不存在或已取消')
    const log=(event,ref='')=>audit(user,book,'司机 · '+event,tripNo(t)+' '+ref)
    if(a.op==='photo'){
      const e=one('SELECT image FROM driver_events WHERE book=? AND trip=? AND id=? AND kind=?',book,t.id,a.event,'proof')
      assert(e?.image,'凭证不存在或已过保留期')
      log('查看交货凭证','#'+a.event)
      return {image:'data:image/jpeg;base64,'+Buffer.from(e.image).toString('base64')}
    }
    assert(rev===a.rev,'请刷新车次后重试',409)
    return tx(()=>{
      if(a.op==='resolve'){
        const note=message(a.note)
        assert(run("UPDATE driver_events SET resolution=?,resolved=? WHERE id=? AND book=? AND trip=? AND kind='issue' AND resolution IS NULL",note,now(),a.event,book,t.id).changes,'异常已处理或不存在')
        log('处理异常','#'+a.event+' '+note)
        return {ok:true}
      }
      assert(!occupied(b,t.id),'请先撤销或完成调度')
      if(a.op==='revoke'){
        run('UPDATE driver_runs SET driver=NULL,code=NULL,bound=NULL WHERE book=? AND trip=?',book,t.id)
        log('撤回任务权限')
        return {ok:true}
      }
      assert(a.op==='issue'&&!closed(b,t)&&!row(book,t.id)?.finished&&ends(t)>now(),'该车次不能生成口令')
      const code=randomBytes(7).toString('hex').toUpperCase(),expires=now()+24*hour
      run('INSERT OR REPLACE INTO driver_runs(book,trip,generation,code,expires) VALUES(?,?,?,?,?)',book,t.id,key(),codeHash(book,code),expires)
      log('生成一次性口令')
      return {code,expires}
    })
  }
  function cases(book,b,who){
    const mine=id=>id&&roster(book,id)?.owner===who
    const records=(b.losses||[]).flatMap(x=>{
      const original=x.trip&&row(book,x.trip)?.driver===who
      const liable=mine(x.driver)&&sharesOf(x).some(s=>s.party==='driver')
      const courier=mine(x.courier)
      if(!original&&!liable&&!courier)return []
      const store=b.stores.find(s=>s.id===x.store)
      return [{id:x.id,batchId:x.batchId||0,text:lossText({...x,refund:0}),shop:store.name,address:store.address,send:courier&&x.state==='sent',
        fee:courier?x.fee:0,due:liable?owedBy(x,'driver'):0,paid:liable?paidBy(x,'driver'):0,
        canReply:!!(liable&&x.due&&!x.replyDriver),answer:liable?x.replyDriver:'',finding:liable&&!x.shares?x.finding:''}]
    })
    const summaries=new Map()
    for(const x of records)if(x.batchId){
      const v=summaries.get(x.batchId)||{head:x,total:0,due:0,send:0}
      v.total++;v.due+=x.due;v.send+=Number(!!x.send)
      summaries.set(x.batchId,v)
    }
    for(const {head,total,due,send} of summaries.values())head.summary='本人关联 '+total+' 项 · 待补送 '+send+' 项 · 待赔 ¥'+(due/100).toFixed(2)
    return records
  }
  function mini(book,input,identity){
    const {op,id,store}=input,b=snapshot(book).db,who=hash(book+'|'+identity.owner)
    if(op==='lossReport'){
      const t=trip(b,id),r=row(book,id)
      assert(t?.sent&&r?.driver===who&&r.generation===input.generation&&!r.finished&&ends(t)>now()&&!closed(b,t),'派车已更新或不属于本人',403)
      return respond(book,{op:'loss',action:'report',trip:t.id,id:input.order,rev:input.rev,key:input.key,line:input.line,qty:input.qty,
        note:input.note,reason:input.reason,image:input.image,items:input.items,wish:input.wish,[verifiedLoss]:{role:'driver'}},t.driver)
    }
    if(op==='lossReply'||op==='lossDeliver'){
      const item=cases(book,b,who).find(x=>x.id===id),reply=op==='lossReply'
      assert(reply?item?.canReply:item?.send,'当前任务未授权或已处理',403)
      const x=b.losses.find(x=>x.id===id)
      return respond(book,{op:'loss',action:reply?'reply':'deliver',id,rev:input.rev,note:input.note,answer:input.answer,
        [verifiedLoss]:{role:'driver'}},b.motor.drivers.find(d=>d.id===(reply?x.driver:x.courier)).name)
    }
    if(op==='relayAck'){
      const msg=inbox(book,b,who).find(x=>x.id===id)
      assert(msg&&['receive','release','retract'].includes(input.action),'调度已变更或不属于本人',403)
      const position=input.action==='retract'?null:sample(input.position,now()-90000,now())
      const m=pending(b).find(x=>x.id===id)
      return respond(book,{op:'relay',action:input.action,id,rev:input.rev,
        [verifiedRelay]:{position,role:msg.role,move:id}},msg.role==='send'?trip(b,m.from).driver:m.driverName)
    }
    if(op==='payClaim')return tx(()=>{
      const c=String(input.code).trim().toUpperCase()
      const r=one('SELECT * FROM driver_pay_access WHERE book=? AND code=?',book,codeHash(book,c))
      const d=b.motor?.drivers.find(x=>x.id===r?.driver)
      assert(r&&r.expires>now()&&d?.active,'对账口令过期、已使用或不属于当前公司',403)
      assert(!one('SELECT 1 FROM driver_pay_access WHERE book=? AND owner=?',book,who),'当前账号已绑定其他司机，请先由店主撤回原绑定')
      run('UPDATE driver_pay_access SET owner=?,code=NULL WHERE book=? AND driver=?',who,book,d.id)
      audit('配送司机 · '+d.name,book,'绑定司机对账',d.name)
      return {ok:true}
    })
    if(op==='payList'||op==='payReply'){
      const d=one('SELECT driver FROM driver_pay_access WHERE book=? AND owner=?',book,who)
      const profile=b.motor?.drivers.find(x=>x.id===d?.driver&&x.active)
      if(op==='payList'&&!profile)return {linked:false}
      assert(profile,'请先绑定本人对账口令',403)
      if(op==='payReply'){
        assert(ack&&b.motor.bills.some(x=>x.id===input.bill&&x.driver===profile.id),'未找到本人结算单',403)
        return ack(book,profile,input,snapshot(book).rev)
      }
      const lines=charges(b).filter(x=>x.driver===profile.id).map(({driver,...x})=>({...x,modeText:modes[x.mode]}))
      const bills=b.motor.bills.filter(x=>x.driver===profile.id).map(({id,amount,date,lines,receipt,resolution})=>({id,amount,date,lines,receipt,resolution}))
      return {linked:true,name:profile.name,lines,bills}
    }
    if(op==='list'){
      const ids=all('SELECT trip FROM driver_runs WHERE book=? AND driver=?',book,who)
      const tasks=ids.map(x=>trip(b,x.trip)).filter(t=>t&&(!t.sent||timeOf(t.sent)>now()-48*hour))
        .sort((a,b)=>a.start.localeCompare(b.start)).map(t=>details(book,b,t,row(book,t.id)))
      const binding=one('SELECT driver FROM driver_roster WHERE book=? AND owner=?',book,who)
      const assigned=b.motor?.drivers.find(d=>d.id===binding?.driver&&d.active)?.name||''
      return {tasks,assigned,losses:cases(book,b,who),inbox:inbox(book,b,who),rev:snapshot(book).rev}
    }
    if(op==='claim')return tx(()=>{
      const c=String(input.code).trim().toUpperCase()
      if(c.startsWith('S')){
        const x=one('SELECT * FROM driver_roster WHERE book=? AND code=?',book,codeHash(book,c))
        const d=b.motor?.drivers.find(d=>d.id===x?.driver)
        assert(x&&x.expires>now()&&d?.active,'派车口令已过期、已领取或不属于当前公司',403)
        assert(!one('SELECT 1 FROM driver_roster WHERE book=? AND owner=?',book,who),'请先让店主解除原派车授权')
        run('UPDATE driver_roster SET code=NULL,owner=? WHERE book=? AND driver=?',who,book,d.id)
        for(const j of waiting(b,d.id))sendJob(book,j.id,who)
        audit('配送司机 · '+d.name,book,'绑定自动派车',d.name)
        return {assigned:d.name}
      }
      const r=one('SELECT * FROM driver_runs WHERE book=? AND code=?',book,codeHash(book,c))
      const t=r&&trip(b,r.trip)
      assert(t&&r.expires>now()&&!closed(b,t)&&ends(t)>now(),'口令已失效、已领取或不属于当前公司',403)
      run('UPDATE driver_runs SET driver=?,code=NULL,bound=? WHERE book=? AND trip=?',who,now(),book,t.id)
      audit('配送司机 · '+t.driver,book,'领取配送任务',tripNo(t))
      return {id:t.id}
    })
    const r=row(book,id),t=trip(b,id)
    assert(r?.driver===who&&t&&r.generation===input.generation,'任务已变更，请刷新任务清单',403)
    if(op==='accept')return tx(()=>{
      assert(!t.sent&&b.schedule?.jobs.some(x=>x.id===t.id),'没有可确认的调度任务')
      if(!accepted(book,t.id,r.generation)){
        run('INSERT OR REPLACE INTO driver_ack(book,trip,generation,at) VALUES(?,?,?,?)',book,t.id,r.generation,now())
        audit('配送司机 · '+t.driver,book,'已确认调度任务',tripNo(t))
      }
      return {ok:true}
    })
    if(op==='depart'){
      if(t.sent)return {ok:true}
      assert(input.rev===snapshot(book).rev,'装车清单可能有更新，请刷新核对',409)
      assert(t.start.slice(0,10)===new Date(now()+28800000).toISOString().slice(0,10),'仅可在配送日发车，请与调度确认')
      dispatch(book,t,input.rev)
      return {ok:true}
    }
    if(occupied(b,t.id)&&op!=='gps'&&op!=='issue')throw Error('请先完成或取消途中调度')
    if(op==='finish'&&r.finished)return {ok:true}
    assert(t.sent&&ends(t)>now()&&!r.finished,'任务未开始或已结束',409)
    const start=Math.max(r.bound,timeOf(t.sent))
    const log=(name,note='')=>audit('配送司机 · '+t.driver,book,name,tripNo(t)+' '+note)
    const done=closed(b,t)
    if(op==='gps')return tx(()=>{
      assert(!done,'车次已结束',409)
      assert(Array.isArray(input.points)&&input.points.length>=1&&input.points.length<=60,'每批限 1 至 60 个定位点')
      let fix=last(book,id),accepted=0
      for(const v of input.points.map(x=>sample(x,start,now())).filter(Boolean).sort((a,b)=>a.at-b.at)){
        const p=advance(fix,v)
        if(!p)continue
        run('INSERT INTO driver_gps VALUES(?,?,?,?,?,?,?,?,?,?,?)',book,id,p.at,p.lat,p.lng,p.accuracy,p.x,p.y,p.cut,p.distance,p.breaks)
        accepted++;fix=p
      }
      return {accepted,distance:fix?.distance||0,at:fix?.at}
    })
    return tx(()=>{
      const events=timeline(book,id)
      if(op==='finish'){
        assert(done||details(book,b,t,r).stops.every(s=>s.received||s.proof),'请先完成交货凭证或等待门店签收')
        run('UPDATE driver_runs SET finished=? WHERE book=? AND trip=?',now(),book,id)
        log('司机结束配送')
        return {ok:true}
      }
      assert(t.stops.includes(store)&&['check','proof','issue'].includes(op),'请核对当前车次与门店')
      const nonce=op==='issue'?'issue-'+String(input.nonce):op+'-'+store
      assert((op!=='issue'||typeof input.nonce==='string')&&/^[a-zA-Z0-9_-]{6,80}$/.test(nonce),'操作编号无效')
      const existing=one('SELECT store,kind FROM driver_events WHERE book=? AND trip=? AND nonce=?',book,id,nonce)
      if(existing){
        assert(existing.store===store&&existing.kind===op,'重复操作编号')
        return {ok:true}
      }
      const active=t.load.some(l=>l.store===store&&onBoard(b,t,l))
      let note='',image=null
      if(op==='check'){
        assert(active,'该站已签收或全部退款')
        const p=sample(input.point,Math.max(start,now()-60000),now()),dest=site(b,t,store)
        assert(dest,'请先让调度配置门店坐标，或上报异常')
        assert(p&&p.accuracy<=80,'请开启精确定位并在室外重新打卡')
        const d=Math.round(meters(dest,p))
        assert(d<=300,'距门店 '+d+' 米，须在 300 米范围内打卡')
        note='距门店 '+d+' 米'
        const fix=advance(last(book,id),p)
        if(fix)run('INSERT INTO driver_gps VALUES(?,?,?,?,?,?,?,?,?,?,?)',book,id,fix.at,fix.lat,fix.lng,fix.accuracy,fix.x,fix.y,fix.cut,fix.distance,fix.breaks)
      }else if(op==='proof'){
        assert(events.some(e=>e.kind==='check'&&e.store===store),'请先到店打卡')
        image=photo(input.image)
        note='已上传交货凭证'
      }else{
        note=message(input.note)
        if(input.fault){
          assert(active&&!events.some(e=>!e.resolution&&e.kind==='issue'&&e.note.startsWith('车辆故障')),'已报告故障或已交货，请核对任务')
          note=message('车辆故障 · '+note)
          const p=sample(input.point,Math.max(start,now()-90000),now())
          if(p){
            const fix=advance(last(book,id),p)
            if(fix)run('INSERT INTO driver_gps VALUES(?,?,?,?,?,?,?,?,?,?,?)',book,id,fix.at,fix.lat,fix.lng,fix.accuracy,fix.x,fix.y,fix.cut,fix.distance,fix.breaks)
          }
        }
        assert(events.filter(e=>e.kind==='issue').length<100,'异常记录已满，请联系调度')
      }
      run('INSERT INTO driver_events(book,trip,store,kind,at,note,nonce,image) VALUES(?,?,?,?,?,?,?,?)',book,id,store,op,now(),note,nonce,image)
      log(({issue:'司机上报异常',check:'司机到店打卡',proof:'上传交货凭证'})[op],'门店 #'+store+' '+note)
      return {ok:true}
    })
  }
  function decorate(book,b,data){
    if(!data?.orders)return
    const cache=new Map(),orders=new Map(b.orders.map(o=>[o.id,o]))
    const eta=(o,batch)=>{
      if(!o||o.status!=='packed'||o.arrived)return
      const t=batch?b.trips.find(t=>t.docs.includes(batch)&&!t.cancelled&&!passed(b,t,batch)):tripOf(b,o)
      if(!t?.sent)return
      if(!cache.has(t.id)){
        const fix=last(book,t.id),events=timeline(book,t.id),r=row(book,t.id)
        cache.set(t.id,fix||events.length?estimates(b,t,fix,events,now(),!!r?.finished||ends(t)<now()||!r?.driver):{})
      }
      return cache.get(t.id)[o.store]
    }
    for(const o of data.orders){
      const x=eta(orders.get(o.id))
      if(x)o.eta=x
    }
    for(const d of data.deliveries||[]){
      const x=d.ids.map(id=>eta(orders.get(id),d.key)).find(Boolean)
      if(x)d.eta=x
      if(d.state==='已签收')d.eta=''
    }
    data.arrivalVersion=hash(JSON.stringify([data.orders.map(o=>o.eta),data.deliveries?.map(d=>d.eta)])).slice(0,16)
  }
  return {mini,admin,decorate,guard,purge,mileage,facts}
}
