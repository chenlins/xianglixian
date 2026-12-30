// Local secondary indexes for references inside arrays. The table is a pure
// projection of active rows. CREATE AS also populates it on a 7.2 upgrade.
// The same triggers run on replica replay and on rollback in the SQL transaction.
const refs=[
 ['trips','leg','load','id'],['trips','posted','expenses','id'],
 ['campaigns','fee','expenses',''],['storeBills','bill','lines','id','amount'],
 ['orders','line','lines','kind','supplier','lot'],
 ['orders','ships','services','ship.kind','ship.supplier','ship.lot'],
 ['orders','shipment','services','kind','supplier','lot','ship.lines'],
 ['orders','target','services','target.kind'],
 ['orders','target','services','kind',null,null,'targets']
]
function project(insert){
  const p=insert?'NEW':'r'
  return refs.map(([kind,tag,path,key,a,b,sub])=>{
    const x=sub?'y':'x'
    const val=k=>k?`json_extract(${x}.value,'$.${k}')`:k===''?x+'.value':'NULL'
    return `SELECT ${p}.book AS book,${p}.kind AS kind,${p}.entity AS entity,'${tag}' AS tag,
      ${val(key)} AS ref,${val(a)} AS party,${val(b)} AS lot
      FROM ${insert?'':'xl_records r CROSS JOIN '}json_each(${p}.payload,'$.${path}') x
      ${sub?"CROSS JOIN json_each(x.value,'$."+sub+"') y":''}
      WHERE ${p}.ended IS NULL AND ${p}.kind='${kind}' ${path==='services'?"AND json_array_length("+p+".payload,'$.services')>0":''}`
  }).join(' UNION ALL ')
}
const kinds="('orders','trips','campaigns','storeBills')"
const remove='DELETE FROM xl_refs WHERE book=OLD.book AND kind=OLD.kind AND entity=OLD.entity;'
export const referencesDDL=`
 CREATE TABLE IF NOT EXISTS xl_refs AS ${project(false)};
 CREATE INDEX IF NOT EXISTS xl_ref_source ON xl_refs(book,kind,entity);
 CREATE INDEX IF NOT EXISTS xl_ref_target ON xl_refs(book,tag,ref,entity);
 CREATE INDEX IF NOT EXISTS xl_ref_supplier ON xl_refs(book,party,entity) WHERE party IS NOT NULL;
 CREATE INDEX IF NOT EXISTS xl_ref_lot ON xl_refs(book,lot,entity) WHERE lot IS NOT NULL;
 CREATE TRIGGER IF NOT EXISTS xl_ref_insert AFTER INSERT ON xl_records WHEN NEW.ended IS NULL AND NEW.kind IN ${kinds}
 BEGIN INSERT INTO xl_refs ${project(true)}; END;
 CREATE TRIGGER IF NOT EXISTS xl_ref_delete AFTER DELETE ON xl_records WHEN OLD.ended IS NULL AND OLD.kind IN ${kinds}
 BEGIN ${remove} END;
 CREATE TRIGGER IF NOT EXISTS xl_ref_update AFTER UPDATE ON xl_records WHEN OLD.kind IN ${kinds} OR NEW.kind IN ${kinds}
 BEGIN DELETE FROM xl_refs WHERE OLD.ended IS NULL AND book=OLD.book AND kind=OLD.kind AND entity=OLD.entity;
 INSERT INTO xl_refs ${project(true)}; END;
 CREATE INDEX IF NOT EXISTS xl_biz_day ON xl_records(book,kind,json_extract(payload,'$.date'),pos)
 WHERE ended IS NULL AND kind IN ('expenses','movements','supplyMoves','storeBills');
 CREATE INDEX IF NOT EXISTS xl_referral ON xl_records(book,kind,json_extract(payload,'$.order')) WHERE kind IN ('deals.links','deals.tickets') AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_campaign_result ON xl_records(book,json_extract(payload,'$.result')) WHERE kind='campaigns' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_loss_link ON xl_records(book,json_extract(payload,'$.order')) WHERE kind='losses' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_care_case ON xl_records(book,json_extract(payload,'$.customerId'),pos)
 WHERE kind='orders' AND ended IS NULL AND (json_array_length(payload,'$.services')>0 OR json_array_length(payload,'$.returns')>0 OR json_extract(payload,'$.returned')>0);
 CREATE INDEX IF NOT EXISTS xl_base_day ON xl_records(book,json_extract(payload,'$.date') DESC,pos) WHERE kind='funds.base' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_fund_check ON xl_records(book,json_extract(payload,'$.account'),json_extract(payload,'$.date'),pos) WHERE kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.kind')='check';
 CREATE INDEX IF NOT EXISTS xl_fund_transit ON xl_records(book,pos) WHERE kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.kind')='transit';
 CREATE INDEX IF NOT EXISTS xl_cash_nonce ON xl_records(book,json_extract(payload,'$.nonce')) WHERE kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.nonce') IS NOT NULL;
 CREATE INDEX IF NOT EXISTS xl_cash_parent ON xl_records(book,json_extract(payload,'$.parent')) WHERE kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.parent') IS NOT NULL;
 CREATE INDEX IF NOT EXISTS xl_journal_day ON xl_records(book,json_extract(payload,'$.date') DESC,pos DESC) WHERE kind='funds.events' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_journal_acct ON xl_records(book,json_extract(payload,'$.account'),json_extract(payload,'$.date'),pos) WHERE kind='funds.events' AND ended IS NULL;
 CREATE INDEX IF NOT EXISTS xl_journal_other ON xl_records(book,json_extract(payload,'$.other'),json_extract(payload,'$.date'),pos) WHERE kind='funds.events' AND ended IS NULL AND json_extract(payload,'$.other') IS NOT NULL;
 CREATE INDEX IF NOT EXISTS xl_history_pending ON xl_records(book,pos) WHERE kind='orders' AND ended IS NULL AND (json_extract(payload,'$.status')='unpaid' OR json_extract(payload,'$.weigh.state') IN ('due','back'));
`
