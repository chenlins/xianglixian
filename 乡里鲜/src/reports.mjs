import {dateStr,valid,shift} from './public/domain.js'
import {analyze} from './daily.mjs'
const clock=now=>new Date(+now+8*3600000).toISOString().slice(11,16)
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
const format=/^(?:[01]\d|2[0-3]):[0-5]\d$/
function reports(sql,view,now=()=>new Date(),prediction){
  sql.exec(`CREATE TABLE IF NOT EXISTS daily_reports(
    book TEXT NOT NULL REFERENCES books(id), day TEXT NOT NULL, rev INTEGER NOT NULL,
    generated TEXT NOT NULL, origin TEXT NOT NULL, body TEXT NOT NULL,
    PRIMARY KEY(book,day)
  );
  CREATE TABLE IF NOT EXISTS daily_schedule(
    book TEXT PRIMARY KEY REFERENCES books(id), at TEXT NOT NULL, next_day TEXT
  );
  INSERT OR IGNORE INTO daily_schedule(book,at) SELECT id,'21:00' FROM books;`)
  const schedule=sql.prepare('SELECT at,next_day FROM daily_schedule WHERE book=?')
  const advance=sql.prepare('UPDATE daily_schedule SET next_day=? WHERE book=?')
  const change=sql.prepare('UPDATE daily_schedule SET at=? WHERE book=?')
  const list=sql.prepare('SELECT day,origin FROM daily_reports WHERE book=? ORDER BY day DESC LIMIT 60')
  const read=sql.prepare('SELECT generated,rev,origin,body FROM daily_reports WHERE book=? AND day=?')
  const status=sql.prepare('SELECT rev,origin FROM daily_reports WHERE book=? AND day=?')
  const clear=sql.prepare('DELETE FROM daily_reports WHERE book=?')
  const save=sql.prepare(`INSERT INTO daily_reports(book,day,rev,generated,origin,body) VALUES(?,?,?,?,?,?)
    ON CONFLICT(book,day) DO UPDATE SET rev=excluded.rev,generated=excluded.generated,origin=excluded.origin,body=excluded.body`)
  const validBook=b=>check(/^(demo|live)\d*$/.test(b),'账本无效')
  function generate(book,day,origin,time){
    const {rev,db}=view(book,day)
    const latest=day===dateStr(time)?prediction?.(book):null
    const body=JSON.stringify(analyze(db,day,latest))
    save.run(book,day,rev,time.toISOString(),origin,body)
  }
  function refresh(book,time){
    const today=dateStr(time),at=schedule.get(book).at
    const current=status.get(book,today)
    const due=clock(time)>=at
    if(!current||current.rev!==view(book).rev||due!==(current.origin==='scheduled')){
      generate(book,today,due?'scheduled':'preview',time)
    }
  }
  function tick(){
    const time=now(),today=dateStr(time)
    for(const {id:book} of sql.prepare('SELECT id FROM books').all()){
      refresh(book,time)
      // 单独记录补算进度，停机多日且补算期间再次跨日也不会跳过旧日期。
      const start=schedule.get(book).next_day||shift(today,-7)
      let day=start,done=0
      for(;day<today&&done<7;day=shift(day,1)){
        const saved=status.get(book,day)
        if(!saved||saved.origin==='preview'){
          generate(book,day,'catchup',time)
          done++
        }
      }
      if(day!==start)advance.run(day,book)
    }
  }
  function get(book,day,action,at){
    validBook(book)
    const time=now(),today=dateStr(time)
    const selected=day??today
    check(valid(selected)&&selected<=today,'请选择今天或更早的有效日期')
    if(action==='time'){
      check(typeof at==='string'&&format.test(at),'请使用 24 小时制设置时间')
      change.run(at,book)
    }else if(action==='rebuild'){
      generate(book,selected,selected===today?(clock(time)>=schedule.get(book).at?'scheduled':'preview'):'manual',time)
    }else check(!action,'不支持的日报操作')
    refresh(book,time)
    const row=read.get(book,selected)
    return {book,today,day:selected,at:schedule.get(book).at,history:list.all(book),
      report:row?{...row,body:JSON.parse(row.body)}:null}
  }
  return {get,tick,reset:book=>{clear.run(book);advance.run(null,book)}}
}
export {reports}

