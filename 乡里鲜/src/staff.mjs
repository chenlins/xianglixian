import {scryptSync,randomBytes,timingSafeEqual} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {catalog,grants} from './work.mjs'

const deny=(message,status=400)=>{throw Object.assign(Error(message),{status})}
const ensure=(ok,msg,status)=>{if(!ok)deny(msg,status)}
const name=(x,max=32)=>{
  ensure(typeof x==='string'&&x.trim()&&x.trim().length<=max,'请检查名称和长度')
  return x.trim()
}
const loginName=x=>{
  ensure(typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,31}$/.test(x.trim()),'账号用 3 至 32 位字母、数字、点、短横线或下划线，以字母或数字开头')
  return x.trim().toLowerCase()
}
function password(x,user){
  ensure(typeof x==='string'&&x.length>=10&&x.length<=128&&x.trim().length>=10&&x.toLowerCase()!==user,'请使用 10 至 128 位密码，不能与账号相同')
  const salt=randomBytes(16).toString('hex')
  return salt+':'+scryptSync(x,salt,64).toString('hex')
}
function matches(x,encoded){
  const [salt,hash]=encoded.split(':')
  return typeof x==='string'&&x.length<=128&&timingSafeEqual(scryptSync(x,salt,64),Buffer.from(hash,'hex'))
}
function clean(v){
  if(Array.isArray(v))return v.map(clean)
  if(!v||typeof v!=='object')return v
  return Object.fromEntries(Object.entries(v).filter(([k])=>!/^(?:web|password|hash|salt|secret|token|ticket|code|nonce|access|owner|credential|openid|session|fundAccountToken)$/i.test(k)).map(([k,x])=>[k,clean(x)]))
}
// 按稳定主键找变化，避免插入第一行把后面每一行都算成修改。
function diff(a,b,path='',result=[]){
  if(equal(a,b))return result
  const obj=x=>x&&typeof x==='object'&&!Array.isArray(x)
  if(Array.isArray(a)&&Array.isArray(b)){
    const keyed=xs=>xs.every(x=>obj(x)&&x.id!=null)&&new Set(xs.map(x=>x.id)).size===xs.length
    if(keyed(a)&&keyed(b)){
      const old=new Map(a.map(x=>[x.id,x])),now=new Map(b.map(x=>[x.id,x]))
      for(const id of new Set([...old.keys(),...now.keys()]))diff(old.get(id),now.get(id),path+' #'+id,result)
      return result
    }
    if(Math.max(a.length,b.length)>0){
      for(let i=0;i<Math.max(a.length,b.length);i++)diff(a[i],b[i],path+' ['+(i+1)+']',result)
      return result
    }
  }
  if(obj(a)&&obj(b)){
    for(const k of new Set([...Object.keys(a),...Object.keys(b)]))if(k!=='seq'&&k!=='web')diff(a[k],b[k],path?path+'.'+k:k,result)
  }else result.push({field:path,before:clean(a)??null,after:clean(b)??null})
  return result
}
const ops={strategy:'维护行情、报价和选址资料',adopt:'采用智能优化建议',issuePeriods:'自动生成订购订单',subscribe:'新增定期订购',subscription:'顾客调整订购',family:'订购、收退款与家庭套餐',partner:'门店合作与考核',deal:'维护营销活动',claimTicket:'领取优惠券',createInvite:'生成邀请',channel:'维护推广渠道',weigh:'登记实重',unweigh:'撤销称重',settleWeight:'称重差价结算',wxTransit:'未履约微信收退',save:'保存',delete:'删除',relink:'改绑客户',merge:'合并客户',visit:'记录回访',move:'订单流转',refund:'订单退款',returnItems:'部分退货',service:'售后补换',requestUpdate:'处理售后申请',storePay:'支付门店佣金',product:'商品档案',material:'耗材档案',supply:'耗材出入库',adjust:'调整库存',receive:'采购入库',quality:'质检溯源',restore:'恢复账本',reset:'重置演示',submit:'顾客下单',arrive:'门店签收',pickup:'核销提货',cancel:'取消预订',apply:'提交售后',report:'上报异常',withdraw:'撤回申请',askTime:'申请改约',lateWork:'门店跟进',pickupManage:'提货管理',campaign:'团购',trip:'配送',purchase:'采购',funds:'资金'}
const kinds={orders:'订单',stores:'门店',customers:'客户',expenses:'日常支出',suppliers:'供应商'}
const labels={paid:'确认收款或撤回分货',packed:'分货或撤销核销',done:'完成',cancel:'取消',account:'账户设置',check:'对账',capital:'投入取出',transfer:'转账',assign:'更正归属',routes:'默认账户',plan:'排车',cost:'费用',depart:'发车',routeBook:'线路',tick:'定时检查',close:'关闭',buy:'生成采购',void:'作废',confirm:'确认退款',contact:'联系',schedule:'改约',resolve:'退仓处理',create:'新建',receive:'验收',pay:'付款',batch:'批量结算',deposit:'定金',advance:'预付',hold:'留款',use:'抵扣',withdraw:'退回',allocate:'匹配库存',rules:'规则',edit:'修改',returning:'发起退仓',resume:'取消退仓',delivery:'配送'}
export function actionName(a){
  if(a.op==='lossBatch')return '联合货损 · HD'+a.batchId+' · '+a.lines.length+' 项'
  if(a.op==='loss'||a.lossId||a.op==='lossReport')return '配送货损 · '+({report:'登记异常',review:'确认责任',reject:'未认定',write:'报损',reply:'司机反馈',amend:'调整赔偿',deliver:'补送交货',collect:'赔偿入账',accept:'协商办结'}[a.action]||({lossSign:'门店补送签收',lossReport:'异常上报',returnItems:'退货回库退款',service:a.kind==='damage'?'货损退款':'补送出库'}[a.op]||'处理'))
  if(a.op==='relay')return '途中调度 · '+({offer:'派发任务',cancel:'取消任务',release:'确认交出',receive:'确认接收',retract:'撤回确认'}[a.action]||'操作')
  if(a.op==='schedule')return '智能排车 · '+({vehicles:'车辆运力',drivers:'司机班次',products:'商品装载',publish:a.p?.id?'加单或改派':'发布调度'}[a.action]||'计划')
  if(a.op==='motor')return '车队 · '+({vehicle:'车辆档案',driver:'司机档案',outlay:'车辆支出',distance:'核定里程',salary:'计提月薪',pay:'司机批量结算',batch:'多人批量结清',complete:'结算里程同步',receipt:'司机回复',resolve:'处理对账异议'}[a.action]||'结算')
  const main=a.op==='save'?(a.id?'修改':'新增'):Object.hasOwn(ops,a.op)?ops[a.op]:'业务操作'
  const suffix=['save','delete'].includes(a.op)?kinds[a.k]:['move','campaign','trip','funds','purchase','lateWork','pickupManage'].includes(a.op)?labels[a.op==='move'?a.to:a.action]:''
  return main+(typeof suffix==='string'?' '+suffix:'')
}
const date=()=>new Date().toISOString()
import {sharedSessions,expire} from './mesh-session.mjs'
export function staff(sql,read,books=()=>['demo','live'],persist=false){
  sql.exec(`CREATE TABLE IF NOT EXISTS staff_points(book TEXT,store INTEGER,PRIMARY KEY(book,store));
    CREATE TABLE IF NOT EXISTS staff_roles(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT UNIQUE NOT NULL,rights TEXT NOT NULL,ver INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS staff_users(id INTEGER PRIMARY KEY AUTOINCREMENT,login TEXT UNIQUE NOT NULL,name TEXT NOT NULL,credential TEXT NOT NULL,role INTEGER,book TEXT NOT NULL,stores TEXT NOT NULL,enabled INTEGER NOT NULL,renew INTEGER NOT NULL,last_login TEXT,ver INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS staff_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,at TEXT NOT NULL,actor INTEGER,who TEXT NOT NULL,book TEXT NOT NULL,event TEXT NOT NULL,ref TEXT NOT NULL,rev INTEGER,detail TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS staff_audit_filter ON staff_audit(book,at);
    CREATE INDEX IF NOT EXISTS staff_audit_actor ON staff_audit(actor,id);
    CREATE TRIGGER IF NOT EXISTS staff_lock_update BEFORE UPDATE ON staff_audit BEGIN SELECT RAISE(ABORT,'只读日志'); END;
    CREATE TRIGGER IF NOT EXISTS staff_lock_delete BEFORE DELETE ON staff_audit BEGIN SELECT RAISE(ABORT,'只读日志'); END;`)
  const run=(q,...args)=>sql.prepare(q).run(...args)
  const one=(q,...args)=>sql.prepare(q).get(...args)
  const all=(q,...args)=>sql.prepare(q).all(...args)
  const sessions=sharedSessions(persist&&sql,'staff'),attempts=sharedSessions(persist&&sql,'attempts')
  function tx(fn){
    sql.exec('BEGIN IMMEDIATE')
    try{const result=fn();sql.exec('COMMIT');return result}catch(e){if(sql.isTransaction)sql.exec('ROLLBACK');throw e}
  }
  const init=()=>!one('SELECT id FROM staff_users LIMIT 1')
  if(!one('SELECT id FROM staff_roles LIMIT 1')&&init())tx(()=>{
    for(const [role,rights] of [
      ['门店店员',{counter:'ru',orders:'r',dispatch:'ru',late:'ru',requests:'ru',products:'r'}],
      ['订单专员',{orders:'rcu',dispatch:'ru',customers:'ru',after:'ru',late:'ru',requests:'ru',products:'r'}],
      ['仓库管理',{products:'r',inventory:'rcu',materials:'ru',dispatch:'ru',trace:'r'}],
      ['财务对账',{profit:'r',cash:'ru',expenses:'rcu',payout:'r',purchase:'r'}]
    ])run('INSERT INTO staff_roles(name,rights) VALUES (?,?)',role,JSON.stringify(rights))
  })
  function log(user,book,event,ref='',before=null,after=null,rev=null){
    const who=typeof user==='string'?user:user.name+' · '+user.login
    const list=diff(before,after)
    run('INSERT INTO staff_audit(at,actor,who,book,event,ref,rev,detail) VALUES(?,?,?,?,?,?,?,?)',date(),user.id??null,who,book,event,String(ref),rev,JSON.stringify(list))
  }
  const userBy=id=>one('SELECT * FROM staff_users WHERE id=?',id)
  const roleBy=id=>one('SELECT * FROM staff_roles WHERE id=?',id)
  const publicUser=x=>({id:x.id,login:x.login,name:x.name,role:x.role,book:x.book,stores:JSON.parse(x.stores),enabled:!!x.enabled,renew:!!x.renew,last:x.last_login,ver:x.ver})
  const publicRole=r=>({id:r.id,name:r.name,rights:JSON.parse(r.rights),ver:r.ver})
  const token=req=>/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization||'')?.[1]
  const clear=id=>expire(sessions,s=>s.uid===id)
  function identify(req,optional=false,surface='admin'){
    const key=token(req),s=sessions.get(key)
    if(s&&s.surface===surface&&s.until>Date.now()){
      const u=userBy(s.uid),r=u?.role&&roleBy(u.role)
      if(u?.enabled&&u.ver===s.version&&(u.role===null||r&&r.ver===s.roleVer)){
        const user={...publicUser(u),owner:u.role===null,roleName:r?.name||'店主'}
        user.rights=user.owner?{}:grants(JSON.parse(r.rights),user.stores)
        return user
      }
    }
    if(key&&s?.surface===surface)sessions.delete(key)
    if(!optional)deny('请重新登录，账号或权限可能已变更',401)
    return null
  }
  function confirmRestore(user,password){
    owner(user)
    const now=Date.now(),key='restore:'+user.id
    let stat=attempts.get(key)
    if(!stat||stat.end<=now)stat={count:0,end:now+300000}
    ensure(stat.count<5,'验证次数较多，请五分钟后再试',429)
    if(typeof password!=='string'||!matches(password,userBy(user.id).credential)){
      stat.count++;attempts.set(key,stat)
      log(user,'','全站恢复身份验证失败')
      throw Error('店主密码不正确')
    }
    attempts.delete(key)
    log(user,'','申请全站恢复')
  }
  function owner(user){ensure(user.owner,'仅店主可操作',403)}
  function allowed(user,book,key=''){
    if(user.owner)return
    ensure(user.book===book&&(!key||user.rights[key]?.includes('r')),'无此账本或功能权限',403)
  }
  function login(req,x,surface='admin'){
    if(x.action==='state')return {setup:init(),user:identify(req,true),catalog}
    if(x.action==='logout'){
      const u=identify(req,true)
      sessions.delete(token(req))
      if(u)log(u,'','退出登录')
      return {ok:true}
    }
    if(x.action==='password'){
      const u=identify(req)
      const item=userBy(u.id)
      ensure(matches(x.old,item.credential),'原密码不正确')
      ensure(x.old!==x.password,'请更换为不同的新密码')
      const hash=password(x.password,u.login)
      tx(()=>{run('UPDATE staff_users SET credential=?,renew=0,ver=ver+1 WHERE id=?',hash,u.id);log(u,'','修改本人密码')})
      clear(u.id)
      return {ok:true}
    }
    ensure(['setup','login'].includes(x.action),'登录操作不支持')
    const login=loginName(x.login)
    if(x.action==='setup'){
      ensure(init(),'已完成初始化，请登录',409)
      const hash=password(x.password,login)
      tx(()=>{
        ensure(init(),'已初始化',409)
        const id=run("INSERT INTO staff_users(login,name,credential,role,book,stores,enabled,renew) VALUES(?,?,?,NULL,'*','null',1,0)",login,name(x.name),hash).lastInsertRowid
        log(publicUser(userBy(id)),'','创建店主',login,null,publicUser(userBy(id)))
      })
    }
    const now=Date.now()
    expire(attempts,a=>a.end<now)
    const tryKey=login,stat=attempts.get(tryKey)||{count:0,end:now+300000}
    ensure(stat.count<8&&attempts.size<500,'尝试次数较多，请稍后再试',429)
    const u=one('SELECT * FROM staff_users WHERE login=?',login)
    if(!u?.enabled||!matches(x.password,u.credential)){
      stat.count++;attempts.set(tryKey,stat)
      log('未登录','','登录失败',login)
      deny('账号或密码错误，或账号已停用',401)
    }
    attempts.delete(tryKey)
    const key=randomBytes(32).toString('hex'),until=now+8*3600000
    expire(sessions,s=>s.until<=now)
    tx(()=>{run('UPDATE staff_users SET last_login=? WHERE id=?',date(),u.id);log(u,'','登录')})
    sessions.set(key,{surface,uid:u.id,version:u.ver,roleVer:u.role&&roleBy(u.role).ver,until})
    return {token:key,renew:!!u.renew}
  }
  function team(u,x){
    owner(u)
    const action=x.action
    if(action==='points')return tx(()=>{
      const {book,changes}=x
      ensure(Array.isArray(changes)&&changes.length,'请先调整门店登录方式')
      for(const {store,personal} of changes){
      ensure(books().includes(book)&&typeof personal==='boolean'&&read(book).db.stores.some(s=>s.id===store),'请选择有效的门店')
      const old=isPersonal(book,store)
      ensure(old!==personal,'门店规则已变化，请刷新',409)
      if(personal){
        const usable=all('SELECT * FROM staff_users WHERE enabled=1 AND book=?',book).some(row=>{
          const s=JSON.parse(row.stores)
          return (!s||s.includes(store))&&grants(JSON.parse(roleBy(row.role).rights),s).counter?.includes('u')
        })
        ensure(usable,'请先给该店至少一位在职员工授权门店签收与核销的修改权限')
        run('INSERT INTO staff_points VALUES(?,?)',book,store)
      }else run('DELETE FROM staff_points WHERE book=? AND store=?',book,store)
      if(book==='live')run('DELETE FROM portal_keys WHERE store=?',store)
      else if(book.startsWith('live'))run('DELETE FROM company_keys WHERE book=? AND store=?',book,store)
      log(u,book,'修改门店登录方式','#'+store,{personal:old},{personal})
      }
      return {ok:true}
    })
    if(action==='list')return {
      roles:all('SELECT * FROM staff_roles ORDER BY id').map(publicRole),
      users:all('SELECT * FROM staff_users ORDER BY id').map(publicUser),
      shops:Object.fromEntries(books().map(b=>[b,read(b).db.stores.map(({id,name})=>({id,name,personal:isPersonal(b,id)}))]))
    }
    if(action==='logs'){
      const query=[],values=[]
      const add=(expr,v)=>{query.push(expr);values.push(v)}
      if(x.actor)add('actor=?',x.actor)
      if(x.book)add('book=?',x.book==='system'?'':x.book)
      if(x.from)add('at>=?',new Date(x.from+'T00:00:00+08:00').toISOString())
      if(x.to)add('at<=?',new Date(x.to+'T23:59:59.999+08:00').toISOString())
      if(x.search)add("instr(who||' '||event||' '||ref,?)>0",name(x.search,80))
      if(x.before)add('id<?',x.before)
      const rows=all('SELECT id,at,actor,who,book,event,ref,rev FROM staff_audit '+(query.length?'WHERE '+query.join(' AND '):'')+' ORDER BY id DESC LIMIT 41',...values)
      return {more:rows.length>40,rows:rows.slice(0,40)}
    }
    if(action==='detail'){
      const row=one('SELECT * FROM staff_audit WHERE id=?',x.id)
      ensure(row,'记录不存在')
      return {...row,detail:JSON.parse(row.detail)}
    }
    if(action==='export'){
      ensure(books().includes(x.book),'请选择账本')
      const rev=read(x.book).rev
      ensure(x.rev===rev,'请刷新账本',409)
      log(u,x.book,'导出账本','版本 '+rev)
      return {ok:true}
    }
    return tx(()=>{
      if(action==='role'||action==='remove'){
        const old=x.id?roleBy(x.id):null
        ensure(!x.id||old&&old.ver===x.ver,'角色已变化，请刷新',409)
        if(action==='remove'){
          ensure(old&&!one('SELECT id FROM staff_users WHERE role=?',old.id),'请先为该角色的员工重新分配角色')
          run('DELETE FROM staff_roles WHERE id=?',old.id)
          log(u,'','删除角色',old.name,publicRole(old))
        }else{
          const title=name(x.name)
          ensure(title!=='店主'&&!one('SELECT id FROM staff_roles WHERE name=? AND id<>?',title,old?.id||0),'角色名已经存在')
          const rights=grants(x.rights,null,true)
          ensure(Object.keys(rights).length,'至少选择一个可查看的功能')
          const text=JSON.stringify(rights)
          if(old)run('UPDATE staff_roles SET name=?,rights=?,ver=ver+1 WHERE id=?',title,text,old.id)
          const id=old?.id||run('INSERT INTO staff_roles(name,rights) VALUES(?,?)',title,text).lastInsertRowid
          log(u,'',old?'修改角色权限':'新增角色',title,old&&publicRole(old),publicRole(roleBy(id)))
        }
        return {ok:true}
      }
      ensure(['user','reset','toggle'].includes(action),'不支持此操作')
      const old=x.id&&userBy(x.id)
      ensure(!x.id||old&&old.role!==null&&old.ver===x.ver,'不能修改店主，或该员工资料已发生变化',409)
      if(action==='user'){
        const login=old?.login||loginName(x.login),title=name(x.name)
        ensure(!one('SELECT id FROM staff_users WHERE login=? AND id<>?',login,old?.id||0),'该登录账号已存在')
        const role=roleBy(x.role)
        ensure(role&&books().includes(x.book),'请选择账本和有效角色')
        const stores=x.stores
        if(stores!==null){
          const ids=new Set(read(x.book).db.stores.map(s=>s.id))
          ensure(Array.isArray(stores)&&stores.length&&new Set(stores).size===stores.length&&stores.every(i=>ids.has(i)),'请至少选择一家有效门店')
        }
        ensure(Object.keys(grants(JSON.parse(role.rights),stores)).length,'此角色没有适用于该范围的权限')
        if(old)run('UPDATE staff_users SET name=?,role=?,book=?,stores=?,ver=ver+1 WHERE id=?',title,x.role,x.book,JSON.stringify(stores),old.id)
        const id=old?.id||run('INSERT INTO staff_users(login,name,credential,role,book,stores,enabled,renew) VALUES(?,?,?,?,?,?,1,1)',login,title,password(x.password,login),x.role,x.book,JSON.stringify(stores)).lastInsertRowid
        log(u,'',old?'修改员工权限':'新增员工',login,old?publicUser(old):null,publicUser(userBy(id)))
        clear(id)
      }else{
        ensure(old,'员工不存在')
        if(action==='toggle'&&!old.enabled)ensure(old.stores!=='[]','请先重新指定有效的门店授权')
        if(action==='toggle')run('UPDATE staff_users SET enabled=1-enabled,ver=ver+1 WHERE id=?',old.id)
        else run('UPDATE staff_users SET credential=?,renew=1,ver=ver+1 WHERE id=?',password(x.password,old.login),old.id)
        clear(old.id)
        log(u,'',action==='reset'?'重置员工密码':old.enabled?'停用员工':'启用员工',old.login,publicUser(old),publicUser(userBy(old.id)))
      }
      return {ok:true}
    })
  }
  // 恢复或清空账本后，数字门店编号可能被另一个门店复用。先收回旧范围，待店主重新确认。
  function revokeScopes(book,u){
    for(const x of all("SELECT * FROM staff_users WHERE book=? AND stores<>'null'",book)){
      run("UPDATE staff_users SET enabled=0,stores='[]',ver=ver+1 WHERE id=?",x.id)
      log(u,book,'恢复后收回门店授权',x.login,publicUser(x),publicUser(userBy(x.id)))
    }
  }
  const isPersonal=(book,id)=>!!one('SELECT 1 FROM staff_points WHERE book=? AND store=?',book,id)
  function storeSession(book,a,mini){
    if(a.op==='points')return {}
    const point=read(book).db.stores.find(s=>s.id===a.store&&s.enabled)
    ensure(point,'门店已停用或不存在',403)
    const needed=isPersonal(book,point.id)
    if(!needed&&!a.staffToken&&a.op!=='staffLogin')return {}
    const surface=(mini?'wx':'web')+':'+book+':'+point.id
    if(a.op==='staffLogin'){
      const x=login(null,{action:'login',login:a.login,password:a.password},surface)
      const u=identify({headers:{authorization:'Bearer '+x.token}},false,surface)
      if(u.owner||u.book!==book||!u.rights.counter||u.stores&&!u.stores.includes(point.id)||u.renew){
        sessions.delete(x.token)
        deny(u.renew?'请先在管理后台登录并更换临时密码':'请核对本店员工权限',403)
      }
      log(u,book,'进入门店工作台','#'+point.id)
      return {reply:{staffToken:x.token,name:u.name}}
    }
    ensure(typeof a.staffToken==='string','本店已要求员工账号，请刷新后登录',403)
    const u=identify({headers:{authorization:'Bearer '+a.staffToken}},true,surface)
    ensure(u&&!u.owner&&!u.renew&&u.book===book&&u.rights.counter&&(!u.stores||u.stores.includes(point.id)),'员工凭证失效，请重新验证',403)
    if(a.op==='staffLogout'){sessions.delete(a.staffToken);log(u,book,'退出门店工作台','#'+point.id);return {reply:{ok:true}}}
    const rights=u.rights
    if(['earnings','performance'].includes(a.op))ensure(rights.payout,'没有门店结算查看权限',400)
    else if(a.op==='latePhone'||a.op==='lateWork')ensure(rights.late?.includes(a.op==='latePhone'?'r':'u'),'没有提货跟进权限',400)
    else if(['report','withdraw','lossReport'].includes(a.op))ensure(rights.requests?.includes('u'),'没有上报异常权限',400)
    else if(!['list','find','promoImage'].includes(a.op))ensure(rights.counter.includes('u'),'此账号仅可查看提货记录',400)
    return {employee:u}
  }
  return {identify,login,owner,confirmRestore,allowed,team,log,revokeScopes,isPersonal,storeSession}
}
