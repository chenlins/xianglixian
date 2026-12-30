// Rebuildable, indexed facts. No credential, identity or balance is trusted
// from the client. Source rows and derived rows commit and roll back together.
import {total,dateStr} from './public/domain.js'
import {serviceRows,caseCosts} from './public/after.js'
import {settlementLine} from './public/storefees.js'

import {feeDDL,feeTables,indexEarnings} from './fee-index.mjs'
import {purchaseDDL,purchaseTables,refreshPurchases} from './purchase-window.mjs'
import {freightDDL} from './dispatch-window.mjs'
const local=['xl_group_po',...purchaseTables,...feeTables,'xl_refs','xl_todo','xl_sales','xl_cases','xl_mat','xl_fee_day']
export const localNames=local.map(n=>"'"+n+"'").join(',')
export const factsDDL=`
 CREATE TABLE IF NOT EXISTS xl_sales(book TEXT,oid INTEGER,store INTEGER,buyer INTEGER,day TEXT,created TEXT,status TEXT,grp INTEGER,
   active INTEGER,promo TEXT,commission INTEGER,pickup INTEGER,due TEXT,estimate INTEGER,net INTEGER,PRIMARY KEY(book,oid)) WITHOUT ROWID;
 CREATE INDEX IF NOT EXISTS xl_first_sale ON xl_sales(book,buyer,day,oid) WHERE status='done';
 CREATE INDEX IF NOT EXISTS xl_visits ON xl_sales(book,store,buyer,day) WHERE status='done';
 CREATE INDEX IF NOT EXISTS xl_repeat ON xl_sales(book,buyer,day) WHERE active=1;
 CREATE INDEX IF NOT EXISTS xl_acquisition ON xl_sales(book,buyer,created);
 CREATE INDEX IF NOT EXISTS xl_campaign_client ON xl_sales(book,promo) WHERE promo IS NOT NULL;
 CREATE INDEX IF NOT EXISTS xl_due_store ON xl_sales(book,store,due,commission,pickup,estimate);
 CREATE TABLE IF NOT EXISTS xl_fee_day AS SELECT book,store,coalesce(due,'') day,
   sum(commission) commission,sum(pickup) pickup,sum(estimate) estimate,count(*) copies
   FROM xl_sales GROUP BY book,store,coalesce(due,'');
 CREATE UNIQUE INDEX IF NOT EXISTS xl_fee_one ON xl_fee_day(book,store,day);
 CREATE TRIGGER IF NOT EXISTS xl_fee_insert AFTER INSERT ON xl_sales
 BEGIN
   INSERT INTO xl_fee_day VALUES(NEW.book,NEW.store,coalesce(NEW.due,''),NEW.commission,NEW.pickup,NEW.estimate,1)
   ON CONFLICT(book,store,day) DO UPDATE SET commission=commission+excluded.commission,
     pickup=pickup+excluded.pickup,estimate=estimate+excluded.estimate,copies=copies+1;
 END;
 CREATE TRIGGER IF NOT EXISTS xl_fee_remove AFTER DELETE ON xl_sales
 BEGIN
   UPDATE xl_fee_day SET commission=commission-OLD.commission,pickup=pickup-OLD.pickup,
     estimate=estimate-OLD.estimate,copies=copies-1 WHERE book=OLD.book AND store=OLD.store AND day=coalesce(OLD.due,'');
   DELETE FROM xl_fee_day WHERE book=OLD.book AND store=OLD.store AND day=coalesce(OLD.due,'') AND copies=0;
 END;
 CREATE TABLE IF NOT EXISTS xl_cases(book TEXT,oid INTEGER,n INTEGER,store INTEGER,buyer INTEGER,state TEXT,day TEXT,due TEXT,closed TEXT,
   waiting INTEGER,priority TEXT,kinds TEXT,cost INTEGER,PRIMARY KEY(book,oid,n)) WITHOUT ROWID;
 CREATE INDEX IF NOT EXISTS xl_case_queue ON xl_cases(book,waiting DESC,priority,day DESC,oid DESC,n);
 CREATE INDEX IF NOT EXISTS xl_case_done ON xl_cases(book,closed);
 CREATE INDEX IF NOT EXISTS xl_case_day ON xl_cases(book,day);
 CREATE INDEX IF NOT EXISTS xl_case_by_buyer ON xl_cases(book,buyer,oid,n);
 CREATE TABLE IF NOT EXISTS xl_mat(book TEXT,oid INTEGER,material INTEGER,PRIMARY KEY(book,oid,material)) WITHOUT ROWID;
 CREATE INDEX IF NOT EXISTS xl_mat_ref ON xl_mat(book,material,oid);
 CREATE TABLE IF NOT EXISTS xl_todo AS SELECT book,entity FROM xl_records WHERE ended IS NULL AND kind='orders';
 CREATE UNIQUE INDEX IF NOT EXISTS xl_todo_one ON xl_todo(book,entity);
 CREATE TRIGGER IF NOT EXISTS xl_order_insert AFTER INSERT ON xl_records WHEN NEW.kind='orders' AND NEW.ended IS NULL
 BEGIN INSERT OR IGNORE INTO xl_todo VALUES(NEW.book,NEW.entity); END;
 CREATE TRIGGER IF NOT EXISTS xl_order_end AFTER UPDATE ON xl_records WHEN OLD.kind='orders' AND OLD.ended IS NULL
 BEGIN INSERT OR IGNORE INTO xl_todo VALUES(OLD.book,OLD.entity); END;
 CREATE TRIGGER IF NOT EXISTS xl_order_remove AFTER DELETE ON xl_records WHEN OLD.kind='orders' AND OLD.ended IS NULL
 BEGIN INSERT OR IGNORE INTO xl_todo VALUES(OLD.book,OLD.entity); END;
${feeDDL}
${purchaseDDL}
${freightDDL}
`
function* uses(o){
  for(const l of o.lines||[]){yield* l.uses||[];yield* l.swapUses||[]}
  yield* o.sharedUses||[]
  for(const g of o.groups||[])yield* uses(g)
}
export function refreshFacts(sql){
  refreshPurchases(sql)
  if(!sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='xl_todo'").get()||!sql.prepare('SELECT 1 FROM xl_todo LIMIT 1').get())return
  const todo=sql.prepare(`SELECT q.book,q.entity,r.payload FROM xl_todo q LEFT JOIN xl_records r INDEXED BY xl_current
    ON r.book=q.book AND r.entity=q.entity AND r.kind='orders' AND r.ended IS NULL LIMIT 512`)
  const remove=['xl_sales','xl_cases','xl_mat'].map(k=>sql.prepare('DELETE FROM '+k+' WHERE book=? AND oid=?'))
  const done=sql.prepare('DELETE FROM xl_todo WHERE book=? AND entity=?')
  const put=sql.prepare('INSERT INTO xl_sales VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
  const index=indexEarnings(sql)
  const putCase=sql.prepare('INSERT INTO xl_cases VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
  const mat=sql.prepare('INSERT OR IGNORE INTO xl_mat VALUES(?,?,?)'),none=new Map()
  const own=!sql.isTransaction
  try{
    for(;;){
      if(own)sql.exec('BEGIN IMMEDIATE')
      const rows=todo.all()
      for(const {book,entity,payload} of rows){
        for(const stmt of remove)stmt.run(book,Number(entity))
        done.run(book,entity)
        if(!payload)continue
        const o=JSON.parse(payload)
        if(!Array.isArray(o.lines)||!o.date||!o.status)continue
        const line=settlementLine(o,total,none)
        const promo=o.web?.promo&&!['cancel','refund'].includes(o.status)?o.web.owner+':'+o.web.promo:null
        const estimate=['paid','packed'].includes(o.status)?total(o).fee:0
        put.run(book,o.id,o.store??0,o.customerId??0,o.date,o.web?.created?dateStr(new Date(o.web.created)):o.date,o.status,o.campaign||0,
          +['paid','packed','done'].includes(o.status),promo,line?.commission||0,line?.pickup||0,line?.due||null,estimate,line?.net??(estimate||['paid','packed'].includes(o.status)?total(o).net:0))
        index(book,o,line)
        for(const u of uses(o))if(u.material)mat.run(book,o.id,u.material)
        if(!o.services?.length&&!o.returns?.length&&!o.returned)continue
        for(const [n,{c}] of serviceRows([o]).entries()){
          const pending=c.state==='pending'
          const tags=[c.kind,...(c.kind==='mixed'?c.sources.map(x=>x.method):[])]
          if((c.target||c.targets)&&tags.includes('exchange'))tags.push('swap')
          if(c.targets&&c.kind!=='mixed')tags.push('multi')
          putCase.run(book,o.id,n,o.store,o.customerId||0,c.state,c.date,c.due||'',c.closed||'',+pending,pending?c.due||'9999':'','|'+tags.join('|')+'|',caseCosts(o,c).net)
        }
      }
      if(own)sql.exec('COMMIT')
      if(rows.length<512)break
    }
  }catch(e){if(own&&sql.isTransaction)sql.exec('ROLLBACK');throw e}
}
