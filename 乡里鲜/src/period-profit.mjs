import {buildLedger,fields,previousRange,charge,baseLine,finalize,dimensions} from './public/profit.js'

// The amount and eligibility rules are shared with the detailed ledger. Keep only
// summary counters in JS. Candidate weights and largest remainders spill to TEMP.
function counter(){
  const s=Object.fromEntries(Object.keys(fields).map(k=>[k,0]))
  let last,open,orders=0,pending=0,qty=0
  const trips=new Set(),stores=new Set()
  return {
    add(x){
      for(const k in fields)s[k]+=x[k]
      qty+=Math.round(x.qty*1000)
      if(x.included&&last!==x.order.id){orders++;last=x.order.id}
      if(x.pending&&open!==x.order.id){pending++;open=x.order.id}
      if(x.store)stores.add(x.store)
      if(x.trip)trips.add(x.trip)
    },
    result(){return {...s,qty:qty/1000,orders,pending,trips:trips.size,stores:stores.size,
      margin:s.net?s.profit/s.net:null,perOrder:orders?Math.round(s.profit/orders):null,perTrip:trips.size?Math.round(s.profit/trips.size):null}}
  }
}
export function periodProfit(sql,db,from,to,dim='store',includeOpen=false){
  if(!Object.hasOwn(dimensions,dim)&&!['channel','date','company','staff'].includes(dim))throw Error('分析维度无效')
  const prior=previousRange(from,to)
  const groups=new Map(),sums=[counter(),counter()],assigned=new Map(),index=new Map()
  const post=x=>{
    for(const a of x.entries)assigned.set(a.e.id,(assigned.get(a.e.id)||0)+a.amount)
    const i=x.date>=from&&x.date<=to?0:prior&&x.date>=prior[0]&&x.date<=prior[1]?1:-1
    if(i<0)return
    sums[i].add(finalize(x))
    if(dim==='company')return
    const key=dim==='staff'?x.date+'/'+x.store:x[dim]
    if(!groups.has(key))groups.set(key,[counter(),counter()])
    groups.get(key)[i].add(x)
  }
  sql.exec(`DROP TABLE IF EXISTS temp.candidates;DROP TABLE IF EXISTS temp.parts;
    CREATE TEMP TABLE candidates(pool TEXT,ordinal INTEGER PRIMARY KEY,oid INTEGER,weight INTEGER,detail TEXT);
    CREATE INDEX temp.pool ON candidates(pool);
    CREATE TEMP TABLE parts(id INTEGER PRIMARY KEY,amount INTEGER,remainder INTEGER,oid INTEGER);`)
  const put=sql.prepare('INSERT INTO candidates(pool,oid,weight,detail) VALUES (?,?,?,?)')
  const list=sql.prepare('SELECT ordinal,oid,weight FROM candidates WHERE pool=?')
  const insert=sql.prepare('INSERT INTO parts VALUES(?,?,?,?)')
  const scale=sql.prepare('SELECT count(*) n,sum(weight) w FROM candidates WHERE pool=?')
  const bonus=sql.prepare('UPDATE parts SET amount=amount+1 WHERE id IN (SELECT id FROM parts ORDER BY remainder DESC,oid,id LIMIT ?)')
  const distribute=sql.prepare('SELECT c.detail,p.amount FROM parts p CROSS JOIN candidates c ON c.ordinal=p.id WHERE p.amount>0')
  function key(g,day){return g?'g'+g:'d'+day}
  function settle(pool,{e,g,kind,promotion}){
    const {n,w}=scale.get(pool)
    if(!n){
      const x=baseLine(e.date,null,null,kind||'',g)
      x.channel=e.channel||0
      charge(x,e,e.amount,'无可分摊订单',!g);post(x)
      return
    }
    sql.exec('DELETE FROM parts')
    const base=BigInt(w||n)
    let rest=e.amount
    for(const r of list.iterate(pool)){
      const raw=BigInt(e.amount)*BigInt(w?r.weight:1),amount=Number(raw/base)
      rest-=amount
      insert.run(r.ordinal,amount,Number(raw%base),r.oid)
    }
    if(rest)bonus.run(rest)
    for(const row of distribute.iterate()){
      const x=Object.assign(baseLine(e.date,null,null,'',g),JSON.parse(row.detail))
      charge(x,e,row.amount,promotion?'渠道推广费':'按权重分摊',!g);post(x)
    }
  }
  const relevant=e=>!db.periodStart||e.date>=db.periodStart&&e.date<=to
  const sink={
    start(costs){
      for(const v of costs){
        if(!relevant(v.e))continue
        const k=key(v.g,v.e.date)
        if(!index.has(k))index.set(k,new Map())
        v.promotion=!v.g&&v.e.category==='营销推广'
        const pool=JSON.stringify([k,v.kind,v.promotion?v.e.channel||0:null])
        if(!index.get(k).has(pool))index.get(k).set(pool,[])
        index.get(k).get(pool).push(v)
      }
    },
    add(x){
      post(x)
      for(const k of [key(0,x.date),...(x.campaign?[key(x.campaign)]:[])]){
        for(const [pool,[v]] of index.get(k)||[]){
          if(v.kind&&v.kind!==x.product||v.promotion&&x.channel!==(v.e.channel||0))continue
          const {product,store,trip,route,channel}=x
          put.run(pool,x.order.id,x.weight,JSON.stringify({product,store,trip,route,channel,campaign:x.date===v.e.date?x.campaign:v.g||0}))
        }
      }
    },
    finish(costs){
      for(const map of index.values())for(const [pool,list] of map)for(const v of list)settle(pool,v)
      for(const e of costs)if(relevant(e)&&(assigned.get(e.id)||0)!==e.amount)throw Error('支出 #'+e.id+' 未完整分摊')
      const rows=Array.from(groups,([key,[a,b]])=>({key,now:a.result(),before:b.result()}))
      return {dim,includeOpen,from,to,prior,now:sums[0].result(),before:sums[1].result(),rows:rows.sort((a,b)=>b.now.profit-a.now.profit)}
    }
  }
  try{return buildLedger(db,includeOpen,sink)}
  finally{sql.exec('DROP TABLE temp.candidates;DROP TABLE temp.parts')}
}
