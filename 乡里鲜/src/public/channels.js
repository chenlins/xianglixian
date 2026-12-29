// code 只标识推广入口，不是门店凭据。渠道停用后保留历史引用。
export const channelKinds=['抖音','微信群','小区地推','门店推荐','老客户介绍','视频号','其他']
export const sourceName=(db,id)=>db.channels?.find(x=>x.id===id)?.name||'未归因'
export const channelOpen=(db,x)=>!!x?.active&&(!x.store||db.stores.some(s=>s.id===x.store&&s.enabled))
export const codeOK=s=>typeof s==='string'&&/^[DL][a-f0-9]{12}$/.test(s)
const ensure=(v,msg)=>{if(!v)throw Error(msg)}
function fields(db,p,id,code){
  const {name,kind,store,active,note=''}=p
  ensure(typeof name==='string'&&name.trim()&&name.trim().length<=40,'请填写 1 至 40 字的渠道名称')
  ensure(!db.channels?.some(x=>x.id!==id&&x.name===name.trim()),'该渠道名称已存在')
  ensure(channelKinds.includes(kind)&&typeof active==='boolean'&&codeOK(code),'渠道类型、状态或推广码无效')
  ensure(store===0||db.stores.some(s=>s.id===store),'请选择有效门店')
  ensure(kind!=='门店推荐'||store,'门店推荐需指定门店')
  ensure(typeof note==='string'&&note.length<=160,'渠道备注最多 160 字')
  return {id,code,name:name.trim(),kind,store,active,note:note.trim()}
}
export function saveChannel(db,{id,p}){
  const old=id?db.channels?.find(c=>c.id===id):null
  ensure(!id||old,'该渠道不存在')
  ensure(old||!db.channels?.some(c=>c.code===p.code),'推广码重复，请重新保存')
  const row=fields(db,p,id||db.seq+1,old?.code||p.code)
  if(old){
    ensure(old.store===row.store,'已发放的推广码不能更换门店，请另建渠道')
    Object.assign(old,row)
  }else{
    ensure(!row.store||db.stores.find(s=>s.id===row.store).enabled,'请选择营业中的门店')
    db.seq=row.id
    ;(db.channels??=[]).unshift(row)
  }
}
export function readChannels(input,db,ids){
  if(input.channels===undefined)return
  ensure(Array.isArray(input.channels),'渠道记录格式错误')
  db.channels=[]
  const codes=new Set()
  for(const p of input.channels){
    ensure(Number.isSafeInteger(p.id)&&p.id>0&&p.id<=db.seq&&!ids.has(p.id)&&!codes.has(p.code),'渠道编号或推广码重复')
    ids.add(p.id);codes.add(p.code)
    db.channels.push(fields(db,p,p.id,p.code))
  }
}
export function origin(db,id,old=0,restore=false){
  if(id===0||id===undefined)return 0
  const entry=db.channels?.find(x=>x.id===id)
  ensure(entry&&(restore||old===id||channelOpen(db,entry)),'推广渠道不存在或已停用')
  return entry.id
}
export function checkChannelLinks(db){
  for(const e of db.expenses)if(e.channel){
    ensure(e.category==='营销推广'&&origin(db,e.channel,0,true),'该费用不属于营销推广')
    ensure(!(db.campaigns||[]).some(g=>g.expenses.includes(e.id)),'团购费用不能重复指定推广渠道')
  }
  for(const o of db.orders)if(o.web?.promo)origin(db,o.web.promo,0,true)
}
