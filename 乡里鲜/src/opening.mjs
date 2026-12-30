// Only automated entries consult the historical opening amount for a source.
export function cashOpening(sql,id,events){
  const keys=new Set(events.filter(e=>e.key).map(e=>JSON.stringify(e.key)))
  if(!keys.size)return []
  const find=sql.prepare("SELECT payload FROM xl_records INDEXED BY xl_current WHERE book=? AND kind='funds.base' AND entity=? AND ended IS NULL")
  const rows=[]
  for(const key of keys){
    const row=find.get(id,key)
    if(row)rows.push(JSON.parse(row.payload))
  }
  return rows
}
