import {dateStr,shift,valid} from './public/domain.js'
import {calendar,indexSales,project} from './forecast.mjs'
const check=(ok,msg,status=400)=>{if(!ok)throw Object.assign(Error(msg),{status})}
const guard=book=>check(/^(demo|live)\d*$/.test(book),'账本无效')
function forecasts(sql,view,now=()=>new Date()){
  sql.exec(`CREATE TABLE IF NOT EXISTS forecast_issues(
    book TEXT NOT NULL REFERENCES books(id),origin TEXT NOT NULL,created TEXT NOT NULL,rev INTEGER NOT NULL,
    data TEXT NOT NULL,PRIMARY KEY(book,origin));
    CREATE TABLE IF NOT EXISTS forecast_calendar(
    book TEXT PRIMARY KEY REFERENCES books(id),version INTEGER NOT NULL,rules TEXT NOT NULL);
    INSERT OR IGNORE INTO forecast_calendar SELECT id,0,'[]' FROM books;`)
  const rules=sql.prepare('SELECT version,rules FROM forecast_calendar WHERE book=?')
  const change=sql.prepare('UPDATE forecast_calendar SET rules=?,version=version+1 WHERE book=? AND version=?')
  const issue=sql.prepare('INSERT OR IGNORE INTO forecast_issues(book,origin,created,rev,data) VALUES(?,?,?,?,?)')
  const log=sql.prepare('SELECT origin,data FROM forecast_issues WHERE book=? AND origin>=? AND origin<? ORDER BY origin')
  const getIssue=sql.prepare('SELECT origin,created,rev,data FROM forecast_issues WHERE book=? AND origin=?')
  const recent=sql.prepare('SELECT origin FROM forecast_issues WHERE book=? AND origin<=? ORDER BY origin DESC LIMIT 90')
  const clear=sql.prepare('DELETE FROM forecast_issues WHERE book=?')
  const cache=new Map()
  function reset(book){guard(book);clear.run(book);cache.delete(book)}
  function configure(book,a){
    guard(book)
    check(valid(a.day)&&['holiday','work','weekend','default'].includes(a.type),'日期或类型无效')
    const name=typeof a.name==='string'?a.name.trim():''
    check(name.length<=20&&!/[\r\n\0]/.test(name),'日期说明请填写 20 字以内')
    const current=rules.get(book)
    check(current.version===a.version,'其他窗口已经修改日历，请重新载入',409)
    const list=JSON.parse(current.rules).filter(r=>r.day!==a.day)
    if(a.type!=='default'){
      list.push({day:a.day,type:a.type,name:name||({holiday:'节假日',work:'工作日',weekend:'周末'})[a.type]})
    }
    check(list.length<=1000,'日历自定义日期数量过多')
    list.sort((a,b)=>a.day.localeCompare(b.day))
    check(change.run(JSON.stringify(list),book,a.version).changes===1,'请重新载入日历',409)
    cache.delete(book)
  }
  function update(book){
    guard(book)
    const clock=now(),day=dateStr(clock),{db,rev}=view(book,day),{version,rules:json}=rules.get(book)
    const prior=cache.get(book)
    if(prior&&prior.rev===rev&&prior.day===day&&prior.version===version)return prior
    const custom=JSON.parse(json),series=indexSales(db,day),feedback=new Map()
    const units=new Map(db.products.map(p=>[p.id,p.unit]))
    // 只学习已经结束的目标日。今天的预订和将来的实销量均不能参与误差训练。
    const first=shift(day,-90)
    for(const row of log.all(book,shift(first,-30),day)){
      for(const item of JSON.parse(row.data)){
        if(item.unit!==units.get(item.id))continue
        for(const d of item.days){
          if(d.day<first||d.day>=day||!d.models)continue
          if(!feedback.has(item.id))feedback.set(item.id,[])
          feedback.get(item.id).push({...d,actual:series.get(item.id).byDay.get(d.day)||0})
        }
      }
    }
    const generated=clock.toISOString(),plan=project(db,day,calendar(custom),series,feedback)
    const frozen=plan.items.map(p=>({id:p.id,unit:p.unit,name:p.name,days:p.days.map((d,i)=>({
      day:d.day,lead:i+1,paid:d.paid,predicted:d.models?d.predicted:null,models:d.models
    }))}))
    for(const p of frozen)for(const d of p.days)check(d.predicted===null||Number.isFinite(d.predicted)&&d.models.every(Number.isFinite),'预测数值无效')
    // 每日第一份为实测基线。日内补单、调日历和重启只更新滚动建议。
    issue.run(book,day,generated,rev,JSON.stringify(frozen))
    const state={...plan,book,generated,version,custom,rev,series,units,origins:recent.all(book,day).map(x=>x.origin)}
    cache.set(book,state)
    return state
  }
  function get(book,origin){
    const {series,units,...data}=update(book)
    const when=origin||data.origins.find(d=>d<shift(data.day,-1))||data.day
    check(valid(when)&&when<=data.day,'预测日期无效')
    const saved=getIssue.get(book,when)
    check(saved,'当天没有留存预测，不补造记录',404)
    const rows=JSON.parse(saved.data).map(p=>({
      id:p.id,name:p.name,unit:p.unit,
      days:p.days.map(d=>({
        day:d.day,lead:d.lead,paid:d.paid,predicted:d.predicted,
        actual:d.day<data.day&&units.get(p.id)===p.unit?series.get(p.id).byDay.get(d.day)||0:null
      }))
    }))
    return {...data,review:{origin:when,created:saved.created,rev:saved.rev,rows}}
  }
  function tick(){for(const {id:book} of sql.prepare('SELECT id FROM books').all())update(book)}
  return {get,reset,configure,tick,invalidate:()=>cache.clear(),current:book=>update(book)}
}
export {forecasts}

