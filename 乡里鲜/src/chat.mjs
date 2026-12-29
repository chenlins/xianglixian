import {answer} from './bot.mjs'
import {portal,ownerFor} from './portal.mjs'
const check=(ok,msg,status=400)=>{if(!ok)throw Object.assign(Error(msg),{status})}
const clean=(s,n=500,min=1)=>{
  check(typeof s==='string'&&s.trim().length>=min&&s.trim().length<=n&&!s.includes('\0'),'请填写 '+min+' 至 '+n+' 字')
  return s.trim()
}
function chats(sql,snapshot,requests){
  sql.exec(`CREATE TABLE IF NOT EXISTS chat_threads(
    id INTEGER PRIMARY KEY AUTOINCREMENT,book TEXT NOT NULL REFERENCES books(id),channel TEXT NOT NULL,
    owner TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'auto', context TEXT NOT NULL DEFAULT '{}',
    last INTEGER NOT NULL DEFAULT 0, UNIQUE(book,channel,owner));
    CREATE TABLE IF NOT EXISTS chat_messages(
    id INTEGER PRIMARY KEY AUTOINCREMENT,thread INTEGER NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    sender TEXT NOT NULL, text TEXT NOT NULL, created TEXT NOT NULL, orderNo TEXT NOT NULL, nonce TEXT, UNIQUE(thread,nonce));
    CREATE INDEX IF NOT EXISTS chat_recent ON chat_messages(thread,id);
    CREATE TABLE IF NOT EXISTS chat_faq(
    id INTEGER PRIMARY KEY AUTOINCREMENT,book TEXT NOT NULL REFERENCES books(id),question TEXT NOT NULL,
    answer TEXT NOT NULL, keywords TEXT NOT NULL, enabled INTEGER NOT NULL,version INTEGER NOT NULL DEFAULT 1,
    UNIQUE(book,question));`)
  const q=s=>sql.prepare(s)
  const staffLast=q("SELECT max(m.id) AS id FROM chat_threads t JOIN chat_messages m ON t.id=m.thread WHERE t.book=? AND t.channel=? AND t.owner=? AND m.sender='staff'")
  const notice=(book,token,mini)=>staffLast.get(book,mini?'wechat':'web',ownerFor(token)).id||0
  const byOwner=q('SELECT * FROM chat_threads WHERE book=? AND channel=? AND owner=?')
  const byId=q('SELECT * FROM chat_threads WHERE book=? AND id=?')
  const create=q('INSERT INTO chat_threads(book,channel,owner) VALUES(?,?,?)')
  const update=q('UPDATE chat_threads SET mode=?,context=?,last=? WHERE id=?')
  const post=q('INSERT INTO chat_messages(thread,sender,text,created,orderNo,nonce) VALUES(?,?,?,?,?,?)')
  const duplicate=q('SELECT id FROM chat_messages WHERE thread=? AND nonce=?')
  const messages=q('SELECT id,sender,text,created,orderNo FROM chat_messages WHERE thread=? AND id<? ORDER BY id DESC LIMIT 51')
  const inbox=q(`SELECT t.id,t.channel,t.mode,t.last,m.sender,m.created,m.text FROM chat_threads t
    JOIN chat_messages m ON m.id=t.last WHERE t.book=?
    ORDER BY CASE WHEN t.mode='waiting' THEN 0 WHEN t.mode='staff' AND m.sender='customer' THEN 1
    WHEN t.mode='staff' THEN 2 ELSE 3 END, t.last DESC`)
  const badge=q(`SELECT count(*) AS count FROM chat_threads t JOIN chat_messages m ON m.id=t.last
    WHERE t.book=? AND (t.mode='waiting' OR (t.mode='staff' AND m.sender='customer'))`)
  const faqList=q('SELECT id,question,answer,keywords,enabled,version FROM chat_faq WHERE book=? ORDER BY id DESC')
  const add=q('INSERT INTO chat_faq(book,question,answer,keywords,enabled) VALUES(?,?,?,?,?)')
  const edit=q('UPDATE chat_faq SET question=?,answer=?,keywords=?,enabled=?,version=version+1 WHERE book=? AND id=? AND version=?')
  const del=q('DELETE FROM chat_faq WHERE book=? AND id=? AND version=?')
  const clear=q('DELETE FROM chat_threads WHERE book=?')
  function atomic(fn){
    if(sql.isTransaction)return fn()
    sql.exec('BEGIN IMMEDIATE')
    try{const result=fn();sql.exec('COMMIT');return result}
    catch(e){if(sql.isTransaction)sql.exec('ROLLBACK');throw e}
  }
  function history(t,before){
    if(!t)return {mode:'auto',last:0,messages:[],more:false}
    check(before==null||Number.isSafeInteger(before)&&before>0,'历史位置无效')
    const rows=messages.all(t.id,before??Number.MAX_SAFE_INTEGER)
    return {mode:t.mode,last:t.last,messages:rows.slice(0,50).reverse(),more:rows.length>50}
  }
  function push(t,sender,text,ref='',nonce=null){
    t.last=Number(post.run(t.id,sender,text,new Date().toISOString(),ref,nonce).lastInsertRowid)
    update.run(t.mode,t.context,t.last,t.id)
  }
  function visitor(book,a,mini){
    const channel=mini?'wechat':'web',owner=ownerFor(a.token)
    const key=[book,channel,owner]
    let t=byOwner.get(...key)
    if(a.action==='read'){
      if(a.last&&a.last===t?.last&&!a.before)return {unchanged:true}
      return history(t,a.before)
    }
    check(a.action==='send'||a.action==='human','聊天操作无效')
    const text=a.action==='human'?'转人工':clean(a.text)
    check(typeof a.nonce==='string'&&/^[\w-]{12,80}$/.test(a.nonce),'消息标识无效')
    if(t&&duplicate.get(t.id,a.nonce))return history(t)
    return atomic(()=>{
      if(!t){create.run(...key);t=byOwner.get(...key)}
      const {db,rev}=snapshot(book)
      // 客服只读取顾客端已经鉴权的商品、门店和订单字段。
      const browse=date=>portal(db,'customer',book,{op:'browse',token:a.token,date},null,rev,mini,requests).data
      const info=browse(a.date)
      const order=info.orders.find(o=>o.id===a.orderId)
      const ref=order?.no||''
      push(t,'customer',text,ref,a.nonce)
      if(t.mode==='auto'){
        const result=a.action==='human'?{handoff:true,text:'已转交商家，回复会显示在这里。请留下问题，不要发送密码或提货码。'}:
          answer({text,info,faqs:faqList.all(book),context:JSON.parse(t.context),store:a.store,selected:a.orderId,product:a.product,browse})
        t.context=JSON.stringify(result.context||{})
        if(result.handoff)t.mode='waiting'
        push(t,result.handoff?'system':'bot',result.text,result.order||'')
      }
      return history(t)
    })
  }
  function admin(book,a){
    if(a.action==='badge')return badge.get(book)
    if(a.action==='list')return {threads:inbox.all(book),faqs:faqList.all(book)}
    if(a.action==='faq'||a.action==='remove'){
      const id=a.id,prev=faqList.all(book)
      if(id!=null)check(prev.some(f=>f.id===id&&f.version===a.version),'常见问题已变更，请刷新',409)
      if(a.action==='remove'){
        check(Number.isSafeInteger(id),'请选择常见问题')
        del.run(book,id,a.version)
      }else{
        const question=clean(a.question,80),reply=clean(a.answer,800),keywords=clean(a.keywords??'',200,0)
        check(typeof a.enabled==='boolean','请确认启用状态')
        check(!prev.some(f=>f.question===question&&f.id!==id),'已存在同名问题')
        if(id==null)add.run(book,question,reply,keywords,+a.enabled)
        else edit.run(question,reply,keywords,+a.enabled,book,id,a.version)
      }
      return {faqs:faqList.all(book)}
    }
    check(Number.isSafeInteger(a.id),'请选择会话')
    const t=byId.get(book,a.id)
    check(t,'会话已不存在',404)
    if(a.action==='read')return history(t,a.before)
    check(t.last===a.last,'会话已有新消息，请核对后再操作',409)
    return atomic(()=>{
      if(a.action==='take'){
        check(t.mode!=='staff','已由人工接管')
        t.mode='staff';t.context='{}'
        push(t,'system','商家已接管本次咨询。')
      }else if(a.action==='reply'){
        check(t.mode==='staff','请先接管会话')
        push(t,'staff',clean(a.text,1000))
      }else if(a.action==='resume'){
        check(t.mode!=='auto','当前由 AI 接待')
        t.mode='auto';t.context='{}'
        push(t,'system','本次人工服务已结束，接下来由 AI 客服为您解答。')
      }else throw Error('不支持该操作')
      return history(t)
    })
  }
  return {visitor,admin,notice,reset:book=>clear.run(book)}
}
export {chats}

