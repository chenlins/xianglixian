// Local transactionally rebuilt index. Only source rows participate in the cluster digest.
export const feeTables=['xl_earned','xl_cleared','xl_paid_store']
export const feeDDL=`
 CREATE TABLE IF NOT EXISTS xl_earned AS
 WITH paid AS MATERIALIZED (SELECT book,ref,sum(party) paid FROM xl_refs WHERE tag='bill' GROUP BY book,ref)
 SELECT s.book,s.oid,s.store,s.due,
 coalesce(json_extract(r.payload,'$.earning[0].day'),date(json_extract(r.payload,'$.picked'),'+8 hours'),s.day) day,
 coalesce(json_extract(r.payload,'$.earning[#-1].day'),s.day) changed,
 'XL'||substr(replace(s.day,'-',''),3)||printf('%04d',s.oid) no,
 coalesce(p.paid,0) paid,s.commission+s.pickup-coalesce(p.paid,0) remain
 FROM xl_sales s CROSS JOIN xl_records r INDEXED BY xl_current
 ON r.book=s.book AND r.kind='orders' AND r.ended IS NULL AND r.entity=CAST(s.oid AS TEXT)
 LEFT JOIN paid p ON p.book=s.book AND p.ref=s.oid WHERE s.due IS NOT NULL;
 CREATE UNIQUE INDEX IF NOT EXISTS xl_earned_pk ON xl_earned(book,oid);
 CREATE INDEX IF NOT EXISTS xl_earned_pages ON xl_earned(book,store,(remain<>0) DESC,day DESC,oid DESC);
 CREATE INDEX IF NOT EXISTS xl_earned_all ON xl_earned(book,(remain<>0) DESC,day DESC,oid DESC);
 CREATE INDEX IF NOT EXISTS xl_earned_open ON xl_earned(book,store,due,oid) WHERE remain>0;
 CREATE INDEX IF NOT EXISTS xl_earned_credit ON xl_earned(book,store,changed,oid) WHERE remain<0;
 CREATE TABLE IF NOT EXISTS xl_cleared AS SELECT book,store,due,sum(paid) paid,sum(max(0,-remain)) credit,count(*) n
 FROM xl_earned WHERE paid<>0 GROUP BY book,store,due;
 CREATE UNIQUE INDEX IF NOT EXISTS xl_cleared_pk ON xl_cleared(book,store,due);
 CREATE TRIGGER IF NOT EXISTS xl_earned_in AFTER INSERT ON xl_earned WHEN NEW.paid<>0 BEGIN
   INSERT INTO xl_cleared VALUES(NEW.book,NEW.store,NEW.due,NEW.paid,max(0,-NEW.remain),1)
   ON CONFLICT(book,store,due) DO UPDATE SET paid=paid+excluded.paid,credit=credit+excluded.credit,n=n+1;
 END;
 CREATE TRIGGER IF NOT EXISTS xl_earned_out AFTER DELETE ON xl_earned WHEN OLD.paid<>0 BEGIN
   UPDATE xl_cleared SET paid=paid-OLD.paid,credit=credit-max(0,-OLD.remain),n=n-1
     WHERE book=OLD.book AND store=OLD.store AND due=OLD.due;
   DELETE FROM xl_cleared WHERE book=OLD.book AND store=OLD.store AND due=OLD.due AND n=0;
 END;
 CREATE TRIGGER IF NOT EXISTS xl_fee_drop AFTER DELETE ON xl_sales BEGIN
   DELETE FROM xl_earned WHERE book=OLD.book AND oid=OLD.oid;
 END;
 ${['NEW','OLD'].map(p=>`CREATE TRIGGER IF NOT EXISTS xl_rebill_${p} AFTER ${p==='NEW'?'INSERT':'DELETE'} ON xl_refs
   WHEN ${p}.tag='bill' BEGIN
     INSERT OR IGNORE INTO xl_todo VALUES(${p}.book,CAST(${p}.ref AS TEXT));
   END;`).join('\n')}
 CREATE TABLE IF NOT EXISTS xl_paid_store AS SELECT book,json_extract(payload,'$.store') store,sum(json_extract(payload,'$.cash')) cash,sum(json_extract(payload,'$.credit')) credit FROM xl_records WHERE kind='storeBills' AND ended IS NULL GROUP BY 1,2;
 CREATE UNIQUE INDEX IF NOT EXISTS xl_paid_shop ON xl_paid_store(book,store);
 ${['INSERT','UPDATE OF ended','DELETE'].map((evt,i)=>{
   const v=i?'OLD':'NEW',sign=i?'-':''
   return `CREATE TRIGGER IF NOT EXISTS xl_paid_shop_${i} AFTER ${evt} ON xl_records WHEN ${v}.kind='storeBills' AND ${v}.ended IS NULL BEGIN
   INSERT INTO xl_paid_store VALUES(${v}.book,json_extract(${v}.payload,'$.store'),${sign}json_extract(${v}.payload,'$.cash'),${sign}json_extract(${v}.payload,'$.credit'))
   ON CONFLICT(book,store) DO UPDATE SET cash=cash+excluded.cash,credit=credit+excluded.credit;
 END;`
 }).join('\n')}
 CREATE INDEX IF NOT EXISTS xl_bill_ref ON xl_records(book,json_extract(payload,'$.method'),json_extract(payload,'$.ref')) WHERE kind='storeBills' AND ended IS NULL;
`
export function indexEarnings(sql){
  const paid=sql.prepare("SELECT coalesce(sum(party),0) n FROM xl_refs INDEXED BY xl_ref_target WHERE book=? AND tag='bill' AND ref=?")
  const put=sql.prepare("INSERT INTO xl_earned VALUES(?,?,?,?,?,?,?,?,?)")
  return (book,o,line)=>{
    if(!line)return
    const p=paid.get(book,o.id).n
    put.run(book,o.id,o.store,line.due,line.day,line.history.at(-1).day,line.no,p,line.fee-p)
  }
}
