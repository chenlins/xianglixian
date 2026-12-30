import {fresh,dateStr,valid,total} from './public/domain.js'
import {buildLedger,summarize} from './public/profit.js'
import {fundState,cashSummary,openItems} from './public/funds.js'
import {balanceRows} from './public/stock.js'
import {supplyValues} from './public/materials.js'
const check=(ok,msg)=>{if(!ok)throw Error(msg)}
export const scope=book=>book.startsWith('demo')?'demo':'live'
export function companies(sql,read,readOnly=false){
  if(!readOnly)sql.exec('CREATE TABLE IF NOT EXISTS company_names(book TEXT PRIMARY KEY REFERENCES books(id),name TEXT NOT NULL,ver INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS company_keys(book TEXT,store INTEGER,access TEXT NOT NULL,PRIMARY KEY(book,store))')
  const all=()=>sql.prepare('SELECT b.id,c.name,c.ver FROM books b LEFT JOIN company_names c ON c.book=b.id ORDER BY b.rowid').all()
    .map(r=>({id:r.id,name:r.name||'乡里鲜',ver:r.ver||0}))
  const names=book=>all().filter(r=>scope(r.id)===scope(book))
  const known=id=>typeof id==='string'&&/^(demo|live)\d*$/.test(id)&&!!sql.prepare('SELECT 1 FROM books WHERE id=?').get(id)
  const list=book=>names(book).map(({id,name})=>({id,name}))
  function edit(a){
    const {book,action}=a
    check(known(book)&&['create','rename'].includes(action),'无效的公司操作')
    const items=names(book),profile=items.find(c=>c.id===book)
    const name=typeof a.name==='string'?a.name.trim():''
    check(name&&name.length<=32&&!/[<>\r\n\0]/.test(name),'请填写 1 至 32 字公司简称')
    check(!items.some(c=>c.name===name),'当前环境已有该公司名称')
    let id=book
    if(action==='create'){
      id=scope(book)+(items.length+1)
      const data=fresh()
      // 新公司从空商品目录、空账户流水和空业务档案开始。
      data.products=[]
      sql.prepare('INSERT INTO books(id,rev,body) VALUES(?,0,?)').run(id,JSON.stringify(data))
      sql.prepare("INSERT INTO forecast_calendar VALUES(?,0,'[]')").run(id)
      sql.prepare("INSERT INTO daily_schedule(book,at) VALUES(?,'21:00')").run(id)
    }else check(a.ver===profile.ver,'名称已更新，请刷新')
    sql.prepare('INSERT INTO company_names VALUES(?,?,1) ON CONFLICT(book) DO UPDATE SET name=excluded.name,ver=ver+1').run(id,name)
    return {id,name}
  }
  function report(book,from,to){
    check(known(book)&&valid(from)&&valid(to)&&from<=to,'请核对公司和统计日期')
    const rows=names(book).map(c=>{
      const {db:b,rev,period}=read(c.id)
      const s=period?.now||summarize(buildLedger(b).filter(x=>x.date>=from&&x.date<=to))
      const cash=cashSummary(b.cashState||fundState(b.funds),from,to)
      const outstanding=openItems(b,total)
      const stock=balanceRows(b).reduce((n,l)=>n+Math.round(l.cost*l.qty),0)+supplyValues(b).reduce((n,x)=>n+x.value,0)
      return {...c,rev,orders:s.orders,sales:s.net,purchase:s.purchase,packaging:s.packaging,delivery:s.delivery,fees:s.commission+s.pickup,profit:s.profit,
        closing:cash.closing,cashflow:cash.net,stock,due:outstanding.due,expected:outstanding.expected,
        stores:b.stores.length,people:b.peopleCount??b.customers.length,warehouses:b.network?.warehouses.length||1}
    })
    const combined={}
    for(const key of ['orders','sales','purchase','packaging','delivery','fees','profit','closing','cashflow','stock','due','expected','stores','people','warehouses'])
      combined[key]=rows.reduce((n,r)=>n+r[key],0)
    return {rows,combined,from,to,at:dateStr()}
  }
  return {all,known,names,list,edit,report}
}
