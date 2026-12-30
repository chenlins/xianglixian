import {createHash} from 'node:crypto'
import {simulation,wechatGateway,liveConfig,decode,paymentArgs,randomNo,need} from './wxgateway.mjs'
import {dateStr,shift,total,valid,change,lookup,cloneTrade} from './public/domain.js'
import {localStock} from './public/network.js'
import {pendingRefund} from './public/campaigns.js'
import {billFor} from './public/family.js'
import {fundState} from './public/funds.js'
import {ownerFor} from './portal.mjs'

const now=()=>new Date().toISOString()
const digest=x=>createHash('sha256').update(x).digest('hex')
const stamp=o=>digest(JSON.stringify([o.web?.owner,o.web?.nonce,o.web?.created,o.id]))
const target=(db,id)=>billFor(db,id)||lookup(db.orders,id)
const charge=o=>o.sub?o.amount:total(o).sum
const collect=o=>o.sub?{op:'family',action:'collect',id:o.id,amount:o.amount}:{op:'move',ids:[o.id],to:'paid'}
const orderLabel=o=>o.sub?'定期订购 #'+o.sub+' 收款单 #'+o.id:'XL'+o.date.replaceAll('-','').slice(2)+String(o.id).padStart(4,'0')
const settled=x=>x?.status==='posted'
const active=x=>x&&!['posted','closed','reversed'].includes(x.status)
const errorText=e=>e?.wxcode?'微信返回 '+e.wxcode:e?.status&&e.message?String(e.message).slice(0,170):'渠道暂不可用或业务处理冲突，请查单核实'
const cents=n=>Number.isSafeInteger(n)&&n>0&&n<=100000000
const delay=n=>new Date(Date.now()+n*1000).toISOString()
const jobId=(o,kind)=>randomNo(kind==='pay'?'P':'R')
const channelNo=(t,d)=>t.kind==='pay'?d.transaction_id:d.refund_id
const billDate=s=>dateStr(new Date(s))
export function compareBill(records,lines,events){
  const diff=[],seen=new Set(),known=new Map(records.map(t=>[t.number,t]))
  let paid=0,refunded=0
  const add=(number,reason)=>diff.push({number,reason})
  for(const row of lines){
    const t=known.get(row.number)
    if(seen.has(row.number)){add(row.number,'渠道重复行');continue}
    seen.add(row.number)
    // 退款交易账单保留出账时的状态，后续验签成功的退款回调或查单结果更晚。
    const finishedLater=row.kind==='refund'&&row.state==='PROCESSING'&&(settled(t)||t?.status==='reversed')
    if(row.state!=='SUCCESS'&&!finishedLater){add(row.number,'渠道状态待核实 · '+row.state);continue}
    if(row.kind==='pay')paid+=row.amount
    else refunded+=row.amount
    if(!t){add(row.number,'渠道有记录，本地未找到');continue}
    if(!settled(t)&&!['reverse','reversed'].includes(t.status))add(row.number,'本地尚未完成入账')
    if(t.channel!==row.channel||t.kind!==row.kind||t.amount!==row.amount)add(row.number,'金额、类型或渠道单号不符')
  }
  const indexed=new Map()
  for(const e of events)if(e.ref&&['auto','transit'].includes(e.kind)){
    if(!indexed.has(e.ref))indexed.set(e.ref,[])
    indexed.get(e.ref).push(e)
  }
  for(const t of records){
    if(!settled(t)&&!['reverse','reversed'].includes(t.status))continue
    if(!seen.has(t.number))add(t.number,'本地有记录，渠道账单缺失')
    const entries=indexed.get(t.number)||[],pay=t.kind==='pay'
    if(['reverse','reversed'].includes(t.status)){
      if(entries.length!==1||entries[0].kind!=='transit'||entries[0].order!==t.oid||entries[0].amount!==(pay?t.amount:-t.amount))add(t.number,'未履约收退流水不匹配')
      continue
    }
    if(entries.length!==1||entries[0].key!==(pay?'sale:':'refund:')+t.oid||entries[0].amount!==(pay?t.amount:-t.amount))add(t.number,'资金流水未匹配或重复')
  }
  return {count:lines.length,paid,refunded,diff}
}
export function payments({sql,read,write,sweep,audit,port,appId,simulationOn=true,liveFile,transport=fetch}){
  const one=(q,...args)=>sql.prepare(q).get(...args)
  const all=(q,...args)=>sql.prepare(q).all(...args)
  const run=(q,...args)=>sql.prepare(q).run(...args)
  sql.exec(`CREATE TABLE IF NOT EXISTS wx_jobs(
    number TEXT PRIMARY KEY,book TEXT NOT NULL,oid INTEGER NOT NULL,bind TEXT NOT NULL,label TEXT NOT NULL,
    kind TEXT NOT NULL,parent TEXT,amount INTEGER NOT NULL,account INTEGER NOT NULL,payer TEXT,
    created TEXT NOT NULL,expires TEXT,updated TEXT NOT NULL,status TEXT NOT NULL,
    channel TEXT,posted TEXT,prepay TEXT,command TEXT,err TEXT DEFAULT '',tries INTEGER DEFAULT 0,next TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS wx_unique_channel ON wx_jobs(book,kind,channel) WHERE channel IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS wx_trade_stage ON wx_jobs(book,oid,ifnull(parent,'')) WHERE kind='pay' AND status<>'closed';
    DROP INDEX IF EXISTS wx_trade_lock;
    CREATE UNIQUE INDEX IF NOT EXISTS wx_refund_lock ON wx_jobs(book,oid) WHERE kind='refund' AND status NOT IN ('posted','closed','reversed');
    CREATE INDEX IF NOT EXISTS wx_jobs_lookup ON wx_jobs(book,status,next);
    CREATE TABLE IF NOT EXISTS wx_notifications(book TEXT,id TEXT,number TEXT,at TEXT,PRIMARY KEY(book,id));
    CREATE TABLE IF NOT EXISTS wx_bills(book TEXT,day TEXT,at TEXT,body TEXT,PRIMARY KEY(book,day));`)
  const mock=simulationOn?simulation(sql):null
  const live=liveFile?wechatGateway(liveConfig(liveFile),transport):null
  if(live){
    need(appId()===live.config.appid,'小程序登录 AppID 与支付配置不同')
    if(process.env.XLX_CLOUD==='live')need(live.config.origin==='https://'+process.env.XLX_SITE,'回调地址与云端域名不一致')
  }
  const gateway=b=>b.startsWith('demo')?mock:b==='live'?live:null
  const job=n=>one('SELECT * FROM wx_jobs WHERE number=?',n)
  const trade=(b,id)=>one("SELECT * FROM wx_jobs WHERE book=? AND oid=? AND kind='pay' AND parent IS NULL AND status<>'closed'",b,id)
  const supplement=(b,id)=>one("SELECT * FROM wx_jobs WHERE book=? AND oid=? AND kind='pay' AND parent IS NOT NULL AND status<>'closed'",b,id)
  const due=o=>(o.weigh??o.weight)?.state==='due'
  const weightCommand=o=>({op:'settleWeight',id:o.id,delta:o.weigh.delta,at:o.weigh.at})
  const pending=(b,id)=>one("SELECT * FROM wx_jobs WHERE book=? AND oid=? AND kind='refund' AND status NOT IN ('posted','closed','reversed')",b,id)
  const unpaid=(b,id)=>one("SELECT * FROM wx_jobs WHERE book=? AND oid=? AND kind='pay' AND status NOT IN ('posted','closed','reversed')",b,id)
  const countReturned=t=>one("SELECT coalesce(sum(amount),0) n FROM wx_jobs WHERE parent=? AND kind='refund' AND status!='closed'",t.number).n
  const lock=new Map()
  async function single(k,fn){
    if(lock.has(k))return lock.get(k)
    const execution=Promise.resolve().then(fn)
    lock.set(k,execution)
    try{return await execution}finally{lock.delete(k)}
  }
  const tx=fn=>{
    if(sql.isTransaction)return fn()
    sql.exec('BEGIN IMMEDIATE')
    try{const value=fn();sql.exec('COMMIT');return value}catch(e){if(sql.isTransaction)sql.exec('ROLLBACK');throw e}
  }
  function warn(t,e,review=false){
    t=job(t.number)
    if(!active(t)||t.status==='reverse')return
    const err=errorText(e),state=review?'review':t.status
    run("UPDATE wx_jobs SET updated=?,status=?,err=?,tries=tries+1,next=? WHERE number=?",now(),state,err,delay(Math.min(900,10*2**Math.min(7,t.tries))),t.number)
    if(t.err!==err)audit('支付系统',t.book,'支付待复核',t.number,null,{err})
  }
  function makeRefund(t,o,amount,command,actor){
    need(settled(t)||t.status==='reverse','原支付尚未完成')
    need(!pending(t.book,t.oid),'已有退款处理中，请勿重复提交',409)
    need(cents(amount)&&amount+countReturned(t)<=t.amount,'超过该微信交易剩余可退金额')
    const n=jobId(o,'refund')
    run(`INSERT INTO wx_jobs(number,book,oid,bind,label,kind,parent,amount,account,created,updated,status,command,next)
    VALUES(?,?,?,?,?,'refund',?,?,?,?,?,'queued',?,?)`,n,t.book,t.oid,t.bind,t.label,t.number,amount,t.account,now(),now(),JSON.stringify(command),now())
    audit(actor,t.book,'提交微信原路退款',t.label+' · '+n,null,{amount,number:n,op:command.op})
    return job(n)
  }
  // 按原支付单逐笔退款。先退补款，再退预付款，每个原单都单独限制可退金额。
  function returnMoney(t,o,amount,command,actor){
    const extra=supplement(t.book,t.oid)
    const cap=settled(extra)?extra.amount-countReturned(extra):0
    const first=Math.min(cap,amount)
    need(cents(amount)&&amount-first<=t.amount-countReturned(t),'超过该微信订单剩余可退金额')
    const clean={...command}
    delete clean._wx
    if(!first)return makeRefund(t,o,amount,clean,actor)
    if(first<amount)clean._wx={next:t.number,amount:amount-first}
    return makeRefund(extra,o,first,clean,actor)
  }
  function customer(book,a){
    const b=read(book,a.id).db,o=target(b,a.id)
    need(o?.web&&o.web.owner===ownerFor(a.token)&&o.web.phone===digest(o.phone),'仅能支付自己的小程序订单',403)
    return {b,o}
  }
  function saleAccount(b){
    const s=fundState(b.funds)
    return s.defaults['微信']
  }
  function create(b,o,book,identity){
    const extra=due(o),origin=trade(book,o.id)
    need(extra?o.status==='paid'&&settled(origin)&&!pending(book,o.id):o.status==='unpaid','订单已支付、已取消或待商家确认，请刷新',409)
    const amount=extra?o.weigh.delta:charge(o)
    need(cents(amount),'订单金额超出在线收款范围')
    const g=gateway(book)
    need(g,'该账本未启用微信支付',403)
    if(book==='live')need(identity.mode==='wechat'&&identity.openid&&identity.appid===g.config.appid&&appId()===identity.appid,'请用绑定的微信小程序登录',403)
    const shadow=cloneTrade(b)
    change(shadow,extra?weightCommand(o):collect(o),true)
    const existing=extra?supplement(book,o.id):origin
    if(existing){
      need(existing.status==='wait'&&existing.bind===stamp(o)&&existing.amount===amount&&existing.expires>now(),'已有支付待核实，请先查询支付结果',409)
      return existing
    }
    const number=jobId(o,'pay'),expires=new Date(Math.min(Date.now()+900000,!extra&&o.holdUntil?Date.parse(o.holdUntil+':00+08:00'):Infinity)).toISOString()
    need(expires>delay(8),'预占即将结束，请重新下单')
    tx(()=>{
      run(`INSERT INTO wx_jobs(number,book,oid,bind,label,kind,parent,amount,account,payer,created,expires,updated,status,next,command)
        VALUES(?,?,?,?,?,'pay',?,?,?,?,?,?,?,'wait',?,?)`,number,book,o.id,stamp(o),orderLabel(o),extra?origin.number:null,amount,extra?origin.account:saleAccount(b),identity.openid?digest(identity.openid):null,now(),expires,now(),delay(30),extra?JSON.stringify(weightCommand(o)):null)
      audit('小程序顾客',book,extra?'创建称重补款单':'创建微信支付单',orderLabel(o)+' · '+number,null,{amount,number})
    })
    return job(number)
  }
  async function prepare(book,a,identity){
    sweep(book)
    const {b,o}=customer(book,a)
    need(a.amount===(due(o)?o.weigh.delta:charge(o))&&(!due(o)?!a.weightAt:a.weightAt===o.weigh.at),'应付金额已变化，请刷新订单',409)
    const t=create(b,o,book,identity),g=gateway(book)
    return single('pre:'+t.number,async()=>{
      try{
        const id=t.prepay||await g.prepay(t,identity.openid)
        need(job(t.number)?.status==='wait','支付状态已经变更，请刷新',409)
        run("UPDATE wx_jobs SET prepay=?,err='',updated=? WHERE number=?",id,now(),t.number)
        return {number:t.number,amount:t.amount,expires:t.expires,mode:book.startsWith('demo')?'mock':'wechat',...(book==='live'?{params:paymentArgs(g.config,id)}:{})}
      }catch(e){warn(t,e);throw Error('预支付暂不可用，请查询后用原单重试')}
    })
  }
  function validate(t,d){
    const cfg=gateway(t.book).config,refund=t.kind==='refund'
    const parent=refund?job(t.parent):t
    need(d.out_trade_no===parent.number&&(!refund||d.out_refund_no===t.number&&d.transaction_id===parent.channel),'原微信交易不匹配')
    need((refund?!d.mchid||d.mchid===cfg.mchid:d.mchid===cfg.mchid&&d.appid===cfg.appid),'商户或小程序标识不一致')
    need(d.amount?.total===parent.amount&&(!d.amount.currency||d.amount.currency==='CNY')&&(!refund||d.amount.refund===t.amount),'微信金额或币种不一致')
    if(!refund&&t.book==='live')need(d.amount.currency==='CNY'&&d.payer?.openid&&digest(d.payer.openid)===t.payer,'微信付款人或币种不一致')
    const ch=channelNo(t,d)
    need(typeof ch==='string'&&/^[\w-]{1,64}$/.test(ch)&&(!t.channel||t.channel===ch),'微信交易号不一致')
    need(!one('SELECT 1 FROM wx_jobs WHERE book=? AND kind=? AND channel=? AND number<>?',t.book,t.kind,ch,t.number),'渠道单号已使用')
  }
  function finish(t,d,status='posted'){
    const s=job(t.number)
    need(active(s),'此交易已入账',409)
    const when=billDate(d.success_time||now())
    run("UPDATE wx_jobs SET status=?,channel=?,posted=?,updated=?,err='',prepay=NULL,command=NULL WHERE number=?",status,channelNo(t,d),when,now(),t.number)
    audit('支付系统',t.book,status==='reversed'?'微信履约冲退':t.kind==='pay'?'微信收款入账':'微信退款入账',t.label+' · '+t.number,{status:s.status},{status,amount:t.amount,channel:channelNo(t,d)})
  }
  function receive(t,d){
    const state=d.refund_status||d.status||d.trade_state
    need(state==='SUCCESS','渠道状态未成功')
    validate(t,d)
    t=job(t.number)
    if(['posted','reversed','reverse'].includes(t.status))return
    need(active(t),'已关闭的交易出现迟到通知，请复核')
    const b=t.book
    sweep(b)
    const {db,rev}=read(b,t.oid),o=target(db,t.oid)
    need(o?.web&&stamp(o)===t.bind,'原单信息不一致，请人工复核')
    const day=billDate(d.success_time||now())
    need(valid(day)&&day<=dateStr(),'渠道时间不正确')
    const command=t.kind==='pay'&&!t.parent?collect(o):JSON.parse(t.command)
    if(t.kind==='pay'&&t.parent){
      need(due(o)&&command.op==='settleWeight'&&o.weigh.delta===t.amount&&o.weigh.at===command.at&&t.parent===trade(b,t.oid)?.number,'称重补款与原单不一致')
    }
    if(t.kind==='refund'&&command._wx?.next){
      const link=command._wx
      tx(()=>{
        finish(t,d)
        makeRefund(job(link.next),o,link.amount,{...command,_wx:{first:t.number}},'支付系统')
      })
      return
    }
    if(command.op==='reverse'){
      write(b,{op:'wxTransit',id:t.oid,rev},{t,day,transit:true,finish(){
        finish(t,d,'reversed')
        run("UPDATE wx_jobs SET status='reversed',err='',updated=? WHERE number=?",now(),t.parent)
      }})
      return
    }
    if(t.kind==='pay'&&!t.parent){
      need(charge(o)===t.amount,'本地订单金额不一致')
      let returnMoney=o.status==='cancel'
      if(o.status==='unpaid'){
        try{change(cloneTrade(db),command,true)}catch{returnMoney=true}
      }else need(returnMoney,'订单已由其他渠道收款，请复核')
      if(returnMoney){
        write(b,{op:'wxTransit',id:t.oid,rev},{t,day,transit:true,cancel:o.status==='unpaid',finish(){
          run("UPDATE wx_jobs SET status='reverse',posted=?,channel=?,updated=?,prepay=NULL,err='原订单已取消或无法履约，正在冲退' WHERE number=?",day,d.transaction_id,now(),t.number)
          makeRefund(job(t.number),o,t.amount,{op:'reverse'},'支付系统')
        }})
        return
      }
    }
    const first=command._wx?.first?job(command._wx.first):null
    if(first)need(settled(first)&&first.book===b&&first.oid===o.id&&first.kind==='refund'&&first.parent!==t.parent&&first.account===t.account,'拆分原路退款关联错误')
    delete command._wx
    const task={...command,rev,fundAccount:t.account}
    write(b,task,{t,d,day,first,finish:()=>finish(t,d)})
  }
  function notified(kind,headers,raw){
    const channel=headers['wechatpay-serial']==='LOCAL_TEST'?'demo':'live'
    const g=gateway(channel)
    need(g,'未开启该通道',403)
    const {id,data}=decode(g.config,headers,raw,kind)
    const no=kind==='pay'?data.out_trade_no:data.out_refund_no
    const t=job(no)
    const book=t?.book
    need(t&&gateway(book)===g&&t.kind===kind,'支付单不存在',404)
    const previous=one('SELECT number FROM wx_notifications WHERE book=? AND id=?',book,id)
    if(previous){need(previous.number===no,'重复通知标识异常');return}
    try{
      need(data.mchid===g.config.mchid,'回调商户号不匹配')
      if(kind==='pay'||data.refund_status==='SUCCESS')receive(t,data)
      else{
        validate(t,data)
        if(active(t))warn(t,Object.assign(Error('微信退款状态 '+data.refund_status),{status:409}),true)
      }
      run('INSERT OR IGNORE INTO wx_notifications VALUES(?,?,?,?)',book,id,no,now())
    }catch(e){warn(t,e);throw e}
  }
  async function emit(t,data){
    const packet=mock.encode(t.kind,data)
    const r=await transport('http://127.0.0.1:'+port+'/wxpay/notify/'+t.kind,{method:'POST',headers:packet.headers,body:packet.raw,signal:AbortSignal.timeout(5000),redirect:'error'})
    need(r.ok,'模拟回调未确认，将主动查单',503)
  }
  async function update(number,closing=false){
    return single('work:'+number,async()=>{
      const t=job(number)
      if(!active(t)||t.status==='reverse')return
      const g=gateway(t.book)
      need(g,'支付通道未启用',403)
      try{
        if(t.kind==='refund'&&t.status==='queued'){
          // 重启或提交超时后先用原退款单号查单，明确不存在才按同一个单号提交。
          let existing
          if(t.tries||Date.now()-Date.parse(t.created)>10000){
            try{existing=await g.query(t)}catch(e){
              if(!['RESOURCE_NOT_EXISTS','REFUND_NOT_EXIST','RESOURCE_NOT_EXIST'].includes(e.wxcode))throw e
            }
          }
          if(!active(job(number)))return
          const data=existing||await g.refund(t,job(t.parent))
          if(!active(job(number)))return
          if(t.book.startsWith('demo'))return await emit(t,data)
          run("UPDATE wx_jobs SET status='pending',next=?,updated=?,err='' WHERE number=? AND status='queued'",delay(10),now(),number)
          if(data.status==='SUCCESS')receive(t,data)
          return
        }
        let d
        try{d=await g.query(t)}catch(e){
          if(t.kind!=='pay'||e.wxcode!=='ORDER_NOT_EXIST'||t.prepay)throw e
        }
        if(!active(job(number)))return
        const s=d?.trade_state||d?.status||d?.refund_status
        if(s==='SUCCESS')return receive(t,d)
        if(s==='REFUND'){
          warn(t,Object.assign(Error('原交易已转退款，请核对商户平台收退记录'),{status:409}),true)
          return
        }
        if(t.kind==='pay'&&(closing||t.expires<=now()||['CLOSED','REVOKED','PAYERROR'].includes(s))){
          if(s&&!['CLOSED','REVOKED','PAYERROR'].includes(s))await g.close(t)
          if(job(number).status==='wait'){
            run("UPDATE wx_jobs SET status='closed',updated=?,prepay=NULL,err='' WHERE number=?",now(),number)
            audit('支付系统',t.book,'关闭未付支付单',number)
          }
        }else if(t.kind==='refund'&&['ABNORMAL','CLOSED'].includes(s)){
          warn(t,Object.assign(Error('退款'+s+'，请核对商户平台，禁止另开重复退款'),{status:409}),true)
        }else run("UPDATE wx_jobs SET next=?,err='',updated=? WHERE number=?",delay(30),now(),number)
      }catch(e){warn(t,e);throw e}
    })
  }
  async function mini(book,a,identity){
    need(gateway(book),'当前账本未开启支付',403)
    if(a.op==='payPrepare')return prepare(book,a,identity)
    const {o}=customer(book,a)
    const original=trade(book,o.id),topUp=supplement(book,o.id)
    const t=a.number&&a.number===original?.number?original:(topUp||original)
    need(t&&t.bind===stamp(o)&&(!a.number||a.number===t.number),'请刷新后重新检查原支付单')
    if(a.op==='payMock'){
      need(book.startsWith('demo')&&a.number===t.number&&a.amount===t.amount,'只能确认演示账本原单',403)
      if(!settled(t)){
        need(t.status==='wait'&&t.expires>now()&&(t.parent?due(o):o.status==='unpaid'),'模拟支付已失效，请查询')
        const data=mock.collect(t)
        if(a.scenario!=='delay')await emit(t,data)
      }
    }else{
      need(['payCheck','payClose'].includes(a.op),'未知支付操作')
      await update(t.number,a.op==='payClose')
    }
    return {status:job(t.number).status,number:t.number}
  }
  function decorate(book,data){
    const documents=[...(data.orders||[]),...(data.family?.subs||[]).flatMap(s=>s.bills)]
    if(!documents.length)return data
    const g=gateway(book)
    const byOrder=new Map()
    for(const t of all("SELECT oid,number,status,amount,kind,parent FROM wx_jobs WHERE book=? AND oid IN (SELECT value FROM json_each(?)) AND status<>'closed' ORDER BY rowid",book,JSON.stringify(documents.map(x=>x.id)))){
      if(!byOrder.has(t.oid))byOrder.set(t.oid,[])
      byOrder.get(t.oid).push(t)
    }
    for(const o of documents){
      const rows=byOrder.get(o.id)||[],p=rows.find(x=>x.kind==='pay'&&!x.parent),extra=rows.find(x=>x.kind==='pay'&&x.parent),r=rows.find(x=>x.kind==='refund'&&active(x))
      const t=due(o)?extra:extra||p
      if(p||g&&o.status==='unpaid')o.wepay={supplement:due(o)&&!!p,original:p?.number||'',mode:book.startsWith('demo')?'mock':'wechat',status:t?.status||'new',number:t?.number||'',refund:r?.amount||0,available:!!g&&(!t||t.status==='wait')}
    }
    return data
  }
  // 微信回调前不提前出库。保护联合单中承诺补送的具体仓库、批次和耗材。
  function guardStock(book,b){
    const jobs=all("SELECT command FROM wx_jobs WHERE book=? AND kind='refund' AND status NOT IN ('posted','closed','reversed') AND command IS NOT NULL",book)
    const holds=jobs.flatMap(t=>{
      const cmd=JSON.parse(t.command)
      return cmd?.op==='lossBatch'?cmd.held||[]:[]
    })
    if(!holds.length)return
    const key=r=>[r.wh,r.material,r.lot].join('/')
    const free=new Map(localStock(b).map(r=>[key(r),Math.round(r.free*1000)]))
    for(const h of holds){
      const k=key(h),remaining=(free.get(k)||0)-Math.round(h.qty*1000)
      need(remaining>=0,'待确认的微信联合退款已预留补送库存或耗材，请先查单',409)
      free.set(k,remaining)
    }
  }
  function guard(book,a,b,jobContext){
    if(jobContext)return
    if(['restore','reset'].includes(a.op)){
      const rows=all("SELECT * FROM wx_jobs WHERE book=? AND status<>'closed'",book)
      need(!rows.some(active),'有未完成的微信交易，请先查单核实再恢复或重置')
      if(a.op==='reset'&&book.startsWith('demo')){
        run("DELETE FROM wx_jobs WHERE book=?",book)
        run("DELETE FROM wx_bills WHERE book=?",book)
        run("DELETE FROM wx_notifications WHERE book=?",book)
        if(mock)run('DELETE FROM wx_sim')
      }else if(a.op==='restore'){
        const raw=a.data?.db
        const refs=new Set(rows.map(t=>t.number))
        for(const t of rows){
          const o=raw?.family?.bills?.find(x=>x.id===t.oid)||raw?.orders?.find(x=>x.id===t.oid)
          need(o?.web&&stamp(o)===t.bind&&(raw.funds?.events?.some(e=>e.ref===t.number&&e.amount===(t.kind==='pay'?t.amount:-t.amount))),'备份与支付记录不一致，请使用完整数据库备份')
        }
        need(!raw?.funds?.events?.some(e=>/^[PR][0-9a-f]{28}$/.test(e.ref)&&!refs.has(e.ref)),'缺少关联支付记录，请恢复完整数据库')
      }
      return
    }
    if(a.op==='subscription'||a.op==='family'){
      if(['repay','collect'].includes(a.action)){
        const t=trade(book,a.id)
        if(t)need(a.action==='repay'&&settled(t)&&!pending(book,a.id),'微信交易处理中或已收款，请查单核实',409)
      }else for(const bill of b.family?.bills||[])if(bill.sub===a.id)
        need(!active(trade(book,bill.id))&&!pending(book,bill.id),'订购有微信收退款待确认，请先完成查单或关闭支付',409)
    }
    const ids=a.op==='move'?a.ids:a.op==='campaign'&&a.action==='confirm'?[a.order]:[a.id]
    if((['save','delete'].includes(a.op)&&a.k!=='orders')||!['weigh','settleWeight','unweigh','save','delete','move','refund','service','returnItems','lossBatch','pickupManage','campaign','cancel','pickup','arrive'].includes(a.op))return
    for(const id of a.op==='arrive'?a.ids:ids){
      if(!Number.isSafeInteger(id))continue
      if(a.op==='campaign'&&a.action!=='confirm')continue
      const bill=lookup(b.orders,id)?.family?.bill
      if(bill)need(!pending(book,bill),'该订购有微信退款处理中，请稍后重试',409)
      const t=trade(book,id)
      if(!t)continue
      need(a.op!=='settleWeight','微信差价只能由支付结果确认',409)
      need(!active(supplement(book,id)),'有待确认的称重补款，请先查单或关闭未付交易',409)
      need(!pending(book,id),'该单有微信退款处理中，请等待确认，勿重复退款',409)
      need(t.status==='posted','已有微信支付单，请先查询或关闭支付单',409)
      if(a.op==='save'||a.op==='delete')need(false,'微信已收款，请保留原单并通过售后处理',409)
    }
    if(a.op==='campaign'&&['void','close'].includes(a.action)){
      need(!b.orders.some(o=>o.campaign===a.id&&pending(book,o.id)),'本团存在处理中退款，请稍后再试',409)
    }
  }
  // 在旧交易事务里先预演售后。原路退款只保存待执行动作，收到成功结果后才写业务单与资金流水。
  function intercept(book,a,before,after,actor,context){
    const entries=(after.funds?.events||[]).slice(before.funds?.events?.length||0)
    if(context){
      const {t,day}=context,pay=t.kind==='pay'
      const event=entries.find(x=>x.key===(pay?'sale:':'refund:')+t.oid)
      const first=context.first
      need(event&&event.amount===(pay?t.amount:-t.amount-(first?.amount||0))&&event.account===t.account&&entries.length===1,'业务金额已变化，请复核渠道结果',409)
      event.ref=t.number;event.date=day;event.method='微信'
      if(first){
        const tail={...event,id:event.id+1,amount:-t.amount,prior:event.prior-first.amount}
        Object.assign(event,{ref:first.number,amount:-first.amount,date:first.posted})
        after.funds.events.push(tail)
      }
      context.finish()
      return null
    }
    for(const e of entries){
      if(!e.key?.match(/^(sale|refund):/))continue
      const t=trade(book,Number(e.key.split(':')[1]))
      if(!t)continue
      need(settled(t)&&e.key.startsWith('refund:')&&e.amount<0&&entries.length===1,'已在线收款，请分开处理补收或原路退款',409)
      need(actor?.owner,'微信原路退款须由店主确认',403)
      need(['refund','service','returnItems','lossBatch','campaign','pickupManage','family'].includes(a.op),'请使用微信原路退款')
      need(gateway(book),'微信通道未启用，不可重复登记线下退款')
      const o=target(before,t.oid)
      const command={...a}
      if(a.op==='lossBatch'){
        guardStock(book,after)
        const row=lookup(after.orders,a.id),wh=row.wh||1
        command.held=[]
        for(const x of after.losses.filter(x=>x.batchId===a.batchId&&x.service)){
          const {ship,qty}=row.services.find(v=>v.id===x.service)
          if(ship.lot)command.held.push({wh,lot:ship.lot,qty,material:false})
          for(const u of ship.uses)for(const p of u.picks)command.held.push({wh,lot:p.lot,qty:p.qty,material:true})
        }
      }
      delete command.rev;delete command.fundAccount
      return returnMoney(t,o,-e.amount,command,actor)
    }
    if(a.op==='weigh'&&a.delta<0){
      const t=trade(book,a.id),o=lookup(after.orders,a.id)
      if(t){
        need(actor?.owner&&gateway(book),'微信退款需要店主及已启用的支付通道')
        returnMoney(t,o,-a.delta,weightCommand(o),actor)
      }
    }
    if(a.op==='campaign'||a.op==='pickupManage'){
      for(const o of after.orders)if(o.status==='refund'){
        const r=pendingRefund(after,o)
        if(!r)continue
        const oid=o.family?.bill||o.id
        const t=trade(book,oid)
        if(!settled(t)||pending(book,oid))continue
        const group=o.campaign&&lookup(after.campaigns,o.campaign)?.refunds?.some(x=>x.id===o.id&&!x.at)
        const cmd=group?{op:'campaign',action:'confirm',order:o.id,id:o.campaign}:{op:'pickupManage',action:'paid',id:o.id}
        returnMoney(t,o,r.amount,{...cmd,amount:r.amount,note:'微信原路退款'},actor)
      }
    }
  }
  async function reconcile(book,day){
    need(valid(day)&&day<=dateStr(),'请选择有效日期')
    need(book.startsWith('demo')||day<dateStr(),'微信交易账单请在次日 10 点后核对')
    const g=gateway(book)
    need(g,'本账本未开启微信通道')
    return single('bill:'+book+day,async()=>{
      try{
        const lines=(await g.bill(day)).filter(x=>(job(x.number)?.book|| (g===mock?'demo':'live'))===book)
        const list=()=>all("SELECT * FROM wx_jobs WHERE book=? AND status IN ('wait','queued','pending','review')",book)
        const refs=new Set(lines.map(l=>l.number))
        for(const t of list())if(refs.has(t.number))await update(t.number).catch(()=>{})
        const matches=all('SELECT * FROM wx_jobs WHERE book=?',book).filter(t=>refs.has(t.number)||(t.kind==='pay'?t.posted:billDate(t.created))===day)
        const report=compareBill(matches,lines,read(book).db.funds?.events||[])
        run('INSERT OR REPLACE INTO wx_bills VALUES(?,?,?,?)',book,day,now(),JSON.stringify(report))
        return report
      }catch(e){
        const report={count:0,paid:0,refunded:0,error:true,diff:[{number:'账单下载',reason:errorText(e)}]}
        run('INSERT OR REPLACE INTO wx_bills VALUES(?,?,?,?)',book,day,now(),JSON.stringify(report))
        throw e
      }
    })
  }
  function list(book){
    const rows=all('SELECT number,oid,label,kind,parent,amount,status,channel,posted,created,updated,err,tries FROM wx_jobs WHERE book=? ORDER BY rowid DESC',book)
    const data=read(book).db,byId=new Map(data.orders.map(o=>[o.id,o]))
    const subs=new Map((data.family?.bills||[]).map(b=>[b.id,b.sub]))
    const refunds=new Map(),locks=new Set()
    for(const r of rows)if(r.kind==='refund'&&r.status!=='closed'){
      if(active(r))locks.add(r.parent)
      refunds.set(r.parent,(refunds.get(r.parent)||0)+r.amount)
    }
    const extras=new Map(rows.filter(x=>x.kind==='pay'&&x.parent&&settled(x)).map(x=>[x.parent,x]))
    for(const t of rows)if(t.kind==='pay'&&!t.parent&&settled(t)){
      const o=byId.get(t.oid),more=extras.get(t.number)
      const available=t.amount-(refunds.get(t.number)||0)+(more?more.amount-(refunds.get(more.number)||0):0)
      if(subs.has(t.oid))t.subscription=subs.get(t.oid)
      t.remaining=o&&!['due','back'].includes(o.weigh?.state)&&!locks.has(t.number)&&!locks.has(more?.number)?Math.max(0,Math.min(total(o).net,available)):0
    }
    const reports=all('SELECT * FROM wx_bills WHERE book=? ORDER BY day DESC LIMIT 95',book).map(r=>({day:r.day,at:r.at,...JSON.parse(r.body)}))
    return {mode:!gateway(book)?'off':book.startsWith('demo')?'mock':'wechat',rows,reports,rev:read(book).rev}
  }
  async function admin(book,a,u){
    if(a.action==='bill'){
      await reconcile(book,a.day)
      audit(u,book,'核对微信交易账单',a.day)
    }else if(a.action!=='list'){
      const t=job(a.number)
      need(t&&t.book===book,'交易不存在')
      if(a.action==='replay'){
        need(book.startsWith('demo')&&mock&&settled(t),'只可重发已成功的模拟通知')
        await emit(t,mock.query(t))
      }else{
        need(a.action==='query'||a.action==='close'&&t.kind==='pay','不支持的支付操作')
        await update(t.number,a.action==='close')
      }
      audit(u,book,({query:'微信主动查单',close:'微信关单检查',replay:'重放测试通知'})[a.action],t.number)
    }
    return list(book)
  }
  let working=false,lastBill=0
  async function tick(){
    if(working)return
    working=true
    try{
      const rows=all("SELECT number,book FROM wx_jobs WHERE status IN ('wait','queued','pending','review') AND next<=? ORDER BY next LIMIT 12",now())
      for(const t of rows)if(gateway(t.book))await update(t.number).catch(()=>{})
      if(Date.now()-lastBill>60000){
        lastBill=Date.now()
        const today=dateStr(),yesterday=shift(today,-1)
        for(const b of new Set(['demo','live',...all('SELECT DISTINCT book FROM wx_jobs').map(x=>x.book)]))if(gateway(b)){
          if(b.startsWith('demo')&&one("SELECT 1 FROM wx_jobs WHERE book=?",b))await reconcile(b,today).catch(()=>{})
          if(new Date(Date.now()+28800000).getUTCHours()<10)continue
          const days=all("SELECT DISTINCT substr(datetime(created,'+8 hours'),1,10) day FROM wx_jobs WHERE book=? UNION SELECT DISTINCT posted FROM wx_jobs WHERE book=? AND posted IS NOT NULL",b,b)
          // 正式通道也检查本地没有交易的昨日账单，以便发现后台外收退款。
          if(b==='live'&&!days.some(x=>x.day===yesterday))days.push({day:yesterday})
          for(const {day} of days.filter(x=>x.day>=shift(today,-89)&&x.day<=yesterday)){
            const last=one('SELECT * FROM wx_bills WHERE day=? AND book=?',day,b)
            if(last&&billDate(last.at)>day&&(!JSON.parse(last.body).diff.length||Date.now()-Date.parse(last.at)<3600000))continue
            await reconcile(b,day).catch(()=>{})
          }
        }
      }
    }finally{working=false}
  }
  return {mini,decorate,notified,guard,guardStock,intercept,admin,tick,refundPending:(book,o)=>!!pending(book,o.family?.bill||o.id),enabled:b=>!!gateway(b)}
}
