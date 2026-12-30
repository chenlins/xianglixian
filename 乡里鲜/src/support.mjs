import {total} from './public/domain.js'
import {countable} from './public/packs.js'
import {returnState} from './public/returns.js'
import {kinds} from './public/after.js'
const states={open:'待受理',working:'处理中',done:'已办结',rejected:'未受理',withdrawn:'已撤回',handled:'已登记售后'}
const reasons={customer:{refund:'退货退款',replace:'补发',exchange:'换货',other:'其他售后'},store:{missing:'数量不足',damage:'商品破损',wrong:'货品不符',delay:'配送延误'}}
const check=(ok,text)=>{if(!ok)throw Error(text)}
const active=r=>r.state==='open'||r.state==='working'
const now=()=>new Date().toISOString()
const clean=(x,max=200)=>{check(typeof x==='string'&&x.trim()&&x.trim().length<=max,'请填写 1 至 '+max+' 字的说明');return x.trim()}
const date=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x
function options(o,role){
  if(role==='store'?o.status!=='packed':!['paid','packed','done'].includes(o.status))return []
  if(role==='customer'&&!o.web)return []
  const rows=o.returns||o.services?.length?returnState(o).rows:null
  return o.lines.map((l,index)=>{
    const max=rows?(role==='store'?rows[index].base:rows[index].eligible):l.qty
    const title=l.name+(l.pack?' · '+l.pack.size+l.unit+'/'+l.pack.label:'')+' · 可选 '+max+l.unit
    return {index,title,unit:l.unit,max,whole:countable(l.unit)}
  }).filter(l=>l.max>0)
}
export function support(sql){
  sql.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS xl_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book TEXT NOT NULL REFERENCES books(id), order_id INTEGER NOT NULL, store_id INTEGER NOT NULL,
      source TEXT NOT NULL CHECK(source IN ('customer','store')), reason TEXT NOT NULL,
      line INTEGER NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0), product TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('open','working','done','rejected','withdrawn')),
      created TEXT NOT NULL, updated TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS xl_open ON xl_requests(book,order_id,source) WHERE state IN ('open','working');
    CREATE INDEX IF NOT EXISTS xl_history ON xl_requests(book,order_id,source,created);
    CREATE INDEX IF NOT EXISTS xl_recent_requests ON xl_requests(book,updated DESC,id DESC);
    CREATE INDEX IF NOT EXISTS xl_queue ON xl_requests(book,state,updated);
    CREATE TABLE IF NOT EXISTS xl_request_events (
      id INTEGER PRIMARY KEY, request INTEGER NOT NULL REFERENCES xl_requests(id) ON DELETE CASCADE,
      state TEXT NOT NULL, note TEXT NOT NULL, created TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS xl_events ON xl_request_events(request,id);
  `)
  if(!sql.prepare('PRAGMA table_info(xl_request_events)').all().some(c=>c.name==='fulfilled')){
    sql.exec('ALTER TABLE xl_request_events ADD COLUMN fulfilled INTEGER NOT NULL DEFAULT 0 CHECK(fulfilled>=0)')
  }
  const list=sql.prepare('SELECT id,order_id AS orderId,store_id AS store,source,reason,line,quantity,product,state,created,updated FROM xl_requests WHERE book=? ORDER BY updated DESC,id DESC')
  const history=sql.prepare('SELECT e.request,e.state,e.note,e.created,e.fulfilled FROM xl_request_events e JOIN xl_requests r ON r.id=e.request WHERE r.book=? ORDER BY e.id')
  const picked=sql.prepare(list.sourceSQL.replace(' ORDER BY',' AND order_id IN (SELECT value FROM json_each(?)) ORDER BY'))
  const eventsFor=sql.prepare(history.sourceSQL.replace(' ORDER BY',' AND r.order_id IN (SELECT value FROM json_each(?)) ORDER BY'))
  const insert=sql.prepare('INSERT INTO xl_requests(id,book,order_id,store_id,source,reason,line,quantity,product,state,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
  const update=sql.prepare('UPDATE xl_requests SET state=?,updated=? WHERE id=? AND book=?')
  const event=sql.prepare('INSERT INTO xl_request_events(request,state,note,created,fulfilled) VALUES(?,?,?,?,?)')
  const held=sql.prepare("SELECT order_id FROM xl_requests WHERE book=? AND source='store' AND state IN ('open','working')")
  const busy=sql.prepare("SELECT id FROM xl_requests WHERE book=? AND order_id=? AND source=? AND state IN ('open','working')")
  const clear=sql.prepare('DELETE FROM xl_requests WHERE book=?')
  const cache=new Map()
  const revision=sql.prepare('SELECT rev FROM books WHERE id=?')
  const cacheKey=book=>revision.get(book).rev
  function rows(book,ids){
    if(ids&&!ids.length)return []
    const subset=ids&&JSON.stringify([...new Set(ids)])

    const rev=cacheKey(book)
    const hit=cache.get(book)
    if(!ids&&hit&&hit.rev===rev)return hit.rows
    const events=new Map()
    for(const {request,...e} of (ids?eventsFor.all(book,subset):history.all(book))){
      if(!events.has(request))events.set(request,[])
      events.get(request).push({...e,label:states[e.state]})
    }
    const rows=(ids?picked.all(book,subset):list.all(book)).map(x=>{
      const log=events.get(x.id)||[]
      const handled=log.reduce((n,e)=>n+e.fulfilled,0)
      const tracked=x.source==='customer'&&x.reason!=='other'
      return {...x,qty:x.quantity/1000,kind:reasons[x.source][x.reason],label:states[x.state],active:active(x),
        events:log,handled:handled/1000,remaining:tracked?(x.quantity-handled)/1000:0}
    })
    if(!ids)cache.set(book,{rev,rows})
    return rows
  }
  function log(book,id,state,note,at=now(),fulfilled=0){
    cache.delete(book)
    event.run(id,state,note,at,fulfilled)
  }
  function create(book,o,source,a){
    check(!busy.get(book,o.id,source),'该订单已有待处理申请，请刷新查看')
    check(typeof a.reason==='string'&&Object.hasOwn(reasons[source],a.reason),'请选择申请类型')
    const opt=options(o,source).find(x=>x.index===a.line)
    check(opt,'订单状态或商品已变化，请刷新核对')
    check(Number.isFinite(a.qty)&&a.qty>0&&a.qty<=opt.max&&Math.round(a.qty*1000)/1000===a.qty&&(!opt.whole||Number.isInteger(a.qty)),'申请数量超过可处理数量或精度有误')
    const note=clean(a.note),at=now(),l=o.lines[a.line]
    const product=l.name+' × '+a.qty+l.unit+(l.pack?'（'+l.pack.size+l.unit+'/'+l.pack.label+'）':'')
    const id=insert.run(null,book,o.id,o.store,source,a.reason,a.line,Math.round(a.qty*1000),product,'open',at,at).lastInsertRowid
    log(book,id,'open',note,at)
  }
  function action(book,a,who='admin',o){
    const target=sql.prepare('SELECT order_id FROM xl_requests WHERE book=? AND id=?').get(book,a.requestId)
    const r=target&&rows(book,[target.order_id]).find(x=>x.id===a.requestId)
    check(r&&r.active,'申请已处理或不存在，请刷新')
    const next=a.state
    if(who==='admin'){
      check(next==='working'||next==='done'&&r.state==='working'||next==='rejected','请先受理再办结')
      if(next==='done')check(!r.remaining,'请先从原单登记足量的对应售后，还差 '+r.remaining+' 个基本单位')
    }else{
      check(r.orderId===o.id&&r.source===who&&r.state==='open'&&next==='withdrawn','只能撤回自己尚未受理的申请')
    }
    const note=who==='admin'?clean(a.note):'提交人撤回申请',at=now()
    update.run(next,at,r.id,book)
    log(book,r.id,next,note,at)
  }
  function decorate(book,role,data){
    if(!data.orders)return
    const records=rows(book,data.orders.map(o=>o.id))
    const groups=new Map()
    for(const r of records){
      const group=groups.get(r.orderId)||[]
      group.push(r);groups.set(r.orderId,group)
    }
    for(const o of data.orders){
      const all=groups.get(o.id)||[]
      o.requests=all.filter(x=>x.source===role)
      o.blocked=all.some(x=>x.source==='store'&&x.active)
    }
  }
  function blocked(book){return new Set(held.all(book).map(x=>x.order_id))}
  function guard(book,a){
    if(a.op==='move'&&['done','paid'].includes(a.to)){
      const paused=blocked(book)
      check(!a.ids.some(id=>paused.has(id)),'该单存在未解决的门店异常，请先处理')
    }
    if(a.op==='delete'&&['orders','stores'].includes(a.k))check(!sql.prepare('SELECT 1 FROM xl_requests WHERE book=? AND '+(a.k==='orders'?'order_id':'store_id')+'=? LIMIT 1').get(book,a.id),'存在关联的售后或异常记录，不能删除')
    if(a.op==='save'&&a.k==='orders'&&a.id)check(!busy.get(book,a.id,'customer')&&!busy.get(book,a.id,'store'),'请先处理原订单上的申请')
  }
  function onChange(book,db,a,old){
    if(!old||!['service','returnItems','refund','lossBatch'].includes(a.op))return
    const o=db.orders.find(x=>x.id===old.id)
    const full=o.status==='refund'
    // 只按已经落账的商品行累计。单独的金额调整不代表已退回任何一件商品。
    const damage=a.op==='service'&&a.kind==='damage'&&!a.caseId
    if(!full&&(a.op==='refund'||a.op==='service'&&!damage&&a.action!=='send'))return
    const svc=a.op==='service'&&!damage?o.services.find(s=>s.id===(a.caseId||o.services.length)):null
    const event=damage||a.op==='returnItems'?o.returns.at(-1):null
    const lines=a.op==='lossBatch'?db.losses.filter(x=>x.batchId===a.batchId&&(x.refund||x.service)).map(x=>({index:x.line,qty:x.qty,method:x.refund?'return':'resend'})):event?.items||svc?.sources||[event||svc]
    const net=total(o).net-old.net
    const type=full?'全单退款':a.op==='lossBatch'?'联合货损处理':kinds[svc?.kind||event?.kind]
    const summary=type+(net?' · '+(net<0?'退回':'补收')+' ¥'+(Math.abs(net)/100).toFixed(2):' · 无补退')
    for(const r of rows(book,[o.id]).filter(x=>x.orderId===o.id&&x.active)){
      const at=now()
      if(r.source==='customer'){
        const need=Math.round(r.remaining*1000)
        const fulfilled=full?need:Math.min(need,lines.reduce((n,l)=>{
          if(!l||l.index!==r.line)return n
          const method=l.method||svc?.kind||event?.kind
          const reason=({damage:'refund',return:'refund',resend:'replace',exchange:'exchange'})[method]
          return reason===r.reason?n+Math.round((l.base??l.qty)*1000):n
        },0))
        if(!full&&!fulfilled)continue
        const unit=o.lines[r.line].unit
        const progress=!full&&fulfilled?' · 已处理 '+(r.quantity-need+fulfilled)/1000+'/'+r.qty+unit:''
        log(book,r.id,'handled','原单已登记'+summary+progress,at,fulfilled)
        update.run('working',at,r.id,book)
      }
      if(full){
        update.run('done',at,r.id,book)
        log(book,r.id,'done','原单已全额退款，终止交付',at)
      }
    }
  }
  function restore(book,db,records=[]){
    check(Array.isArray(records),'申请列表格式错误')
    clear.run(book);cache.delete(book)
    const orders=new Map(db.orders.map(o=>[o.id,o]))
    for(const r of records){
      const o=orders.get(r.orderId)
      check(o&&db.stores.some(s=>s.id===r.store)&&Number.isSafeInteger(r.id)&&r.id>0,'申请关联的订单或门店不存在')
      check(typeof r.reason==='string'&&typeof r.source==='string'&&Object.hasOwn(reasons,r.source)&&Object.hasOwn(reasons[r.source],r.reason)&&Number.isInteger(r.line)&&r.line>=0,'申请类型或商品不合法')
      check(Number.isSafeInteger(r.quantity)&&r.quantity>0&&date(r.updated)&&date(r.created)&&r.updated>=r.created&&Array.isArray(r.events)&&r.events.length,'申请时间或数量不合法')
      if(active(r))check(o.store===r.store&&o.lines[r.line]&&r.quantity<=Math.round(o.lines[r.line].qty*1000)&&(!countable(o.lines[r.line].unit)||r.quantity%1000===0)&&(r.source==='store'?o.status==='packed':total(o).active&&o.web),'待处理申请与原单不符')
      let state='',time=r.created,fulfilled=0
      for(const e of r.events){
        const legal={'':['open'],open:['working','handled','withdrawn','rejected','done'],working:['working','handled','done','rejected']}
        check(legal[state]?.includes(e.state)&&date(e.created)&&e.created>=time,'申请状态变更记录有误')
        const n=e.fulfilled??0
        check(Number.isSafeInteger(n)&&n>=0&&(!n||e.state==='handled'&&r.source==='customer'&&r.reason!=='other'),'处理数量不合法')
        fulfilled+=n
        check(fulfilled<=r.quantity&&(!n||!countable(o.lines[r.line]?.unit)||n%1000===0),'处理数量超过申请或精度有误')
        state=e.state==='handled'?'working':e.state
        time=e.created
      }
      if(state==='done'&&r.source==='customer'&&r.reason!=='other'&&r.events.some(e=>e.fulfilled!==undefined))check(fulfilled===r.quantity,'售后数量未处理完')
      check(state===r.state&&time===r.updated&&r.events[0].created===r.created,'申请状态与明细不一致')
      insert.run(r.id,book,o.id,r.store,r.source,r.reason,r.line,r.quantity,clean(r.product,160),r.state,r.created,r.updated)
      for(const e of r.events){
        // 早期测试备份没有逐次计数，仅对已办结的旧记录补齐总量。
        const legacy=e.state==='handled'&&r.state==='done'&&r.source==='customer'&&r.reason!=='other'&&
          r.events.every(x=>x.fulfilled===undefined)&&r.events.findLast(x=>x.state==='handled')===e
        log(book,r.id,e.state,clean(e.note),e.created,legacy?r.quantity:e.fulfilled??0)
      }
    }
  }
  return {rows,create,action,decorate,blocked,guard,onChange,restore,options,invalidate:book=>book===undefined?cache.clear():cache.delete(book)}
}

// Bounded request/event join in exactly the same order as rows().
export function* requestStream(sql,book,ids,only,since){
  if(only&&!only.length)return
  const events=sql.prepare('SELECT state,note,created,fulfilled FROM xl_request_events WHERE request=? ORDER BY id')
  for(const x of sql.prepare('SELECT id,order_id AS orderId,store_id AS store,source,reason,line,quantity,product,state,created,updated FROM xl_requests WHERE book=?'+(since?" AND (state IN ('open','working') OR updated>=?)":only?' AND id IN (SELECT value FROM json_each(?))':ids?' AND order_id IN (SELECT value FROM json_each(?))':'')+' ORDER BY updated DESC,id DESC').iterate(book,...(since?[since]:only||ids?[JSON.stringify(only||ids)]:[]))){
    const log=events.all(x.id).map(e=>({...e,label:states[e.state]}))
      const handled=log.reduce((n,e)=>n+e.fulfilled,0)
      const tracked=x.source==='customer'&&x.reason!=='other'
      yield {...x,qty:x.quantity/1000,kind:reasons[x.source][x.reason],label:states[x.state],active:active(x),
        events:log,handled:handled/1000,remaining:tracked?(x.quantity-handled)/1000:0}
  }
}
