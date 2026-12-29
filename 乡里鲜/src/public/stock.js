import {rule,snapshotScale,goodsValue,weightBack} from './weight.js'
import {onReceipt,stopped} from './quality.js'
import {outbound,returnState,hasShipments,rowPurchase} from './returns.js'
import {recipe,orderPackaging,linePackagingCosts,supplyLosses} from './materials.js'
import {saleQty,validatePacks,checkedPack,withDemoPacks} from './packs.js'
// 数量以千分之一单位运算，金额为分，每条明细四舍五入。
const fail=(ok,message)=>{if(!ok)throw Error(message)}
const int=(x,min=0,max=1e6)=>{fail(Number.isSafeInteger(x)&&x>=min&&x<=max,'数值超出允许范围');return x}
const word=(v,max=36,required=false)=>{
  fail(typeof v==='string'&&v.trim().length<=max&&(!required||v.trim()),'请检查商品、单位和备注的长度')
  return v.trim()
}
const checkDate=v=>{
  fail(typeof v==='string'&&/^20\d\d-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v,'日期无效')
  return v
}
const now=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
const milli=v=>Math.round(v*1000)
const plus=(x,y)=>(milli(x)+milli(y))/1000
const lineValue=(cost,qty)=>Math.round(cost*milli(qty)/1000)
const amountQty=(n,zero=false)=>{
  fail(typeof n==='number'&&n<=99999&&n>=(zero?0:.001)&&milli(n)/1000===n,'数量须在 0.001 至 99999 之间，最多三位小数')
  return n
}
function initialStock(){
  return {products:[
    ['chicken','土鸡','禽肉','只',9600,13800,false],
    ['duck','土鸭','禽肉','只',7600,10800,false],
    ['egg','鸡蛋','蛋品','枚',120,180,true],
    ['duckegg','鸭蛋','蛋品','枚',150,230,true]
  ].map(([id,name,category,unit,cost,price,tracked])=>({id,name,category,unit,cost,price,tracked,threshold:tracked?20:0,preferred:0,enabled:true,service:!tracked,note:'',packs:[]})),lots:[],movements:[]}
}
const product=(db,id)=>db.products.find(x=>x.id===id)
const quote=(item,supplier)=>supplier?.quotes?.[item.id]??item.cost
function parseQuotes(raw,products){
  fail(raw&&typeof raw==='object'&&!Array.isArray(raw),'供应商报价格式错误')
  const values={}
  for(const [k,v] of Object.entries(raw)){
    fail(products.some(p=>p.id===k),'报价包含不存在的商品')
    values[k]=int(v)
  }
  return values
}
function cleanProduct(db,p,id){
  fail(['chicken','duck','egg','duckegg'].includes(id)||typeof id==='string'&&/^p[1-9]\d{0,7}$/.test(id),'商品编号无效')
  fail(!p.preferred||db.suppliers.some(x=>x.id===p.preferred),'默认供应商不存在')
  fail(typeof p.tracked==='boolean'&&typeof p.service==='boolean','请选择库存和计费方式')
  return {id,name:word(p.name,40,true),category:word(p.category,20,true),unit:word(p.unit,10,true),
    ...rule(p.unit.trim(),p.scale),cost:int(p.cost),price:int(p.price,1),tracked:p.tracked,threshold:amountQty(p.threshold??0,true),
    ...recipe(db,p.recipe),packs:validatePacks(p.packs===undefined?[]:p.packs,p.unit.trim()).map((s,i)=>({...s,...recipe(db,p.packs[i].recipe)})),preferred:p.preferred||0,enabled:p.enabled!==false,service:p.service,note:word(p.note??'',200)}
}
function checkProductName(db,p){
  fail(!db.products.some(x=>x.id!==p.id&&x.name===p.name&&x.unit===p.unit),'商品名称和单位已存在，可用规格区分')
}
function saveProduct(db,id,p){
  const prev=product(db,id)
  if(id)fail(prev,'商品不存在')
  const packs=p.packs===undefined?prev?.packs:p.packs
  const item=cleanProduct(db,{...p,scale:p.scale===undefined?prev?.scale:p.scale,recipe:p.recipe===undefined?prev?.recipe:p.recipe,packs},id||'p'+(db.seq+1))
  checkProductName(db,item)
  if(prev){
    const hasLots=db.lots.some(l=>l.kind===id)
    const used=db.orders.some(o=>o.lines.some(l=>l.kind===id)||o.services?.some(c=>c.target?.kind===id||c.targets?.some(t=>t.kind===id)))
    if(hasLots||used)fail(prev.unit===item.unit,'已有订单或批次的商品不能换单位，请另建一个规格')
    if(hasLots&&prev.tracked&&!item.tracked)fail(!balanceRows(db).some(l=>l.kind===id&&l.qty>0),'请先处理剩余库存，再改为按单采购')
    if(prev.tracked!==item.tracked)fail(!db.orders.some(o=>o.status==='unpaid'&&o.lines.some(l=>l.kind===id)),'请先处理待收款订单，再切换库存方式')
  }
  const quotes=p.quotes
  if(quotes!==undefined){
    fail(quotes&&typeof quotes==='object'&&!Array.isArray(quotes),'供应商报价格式错误')
    for(const [key,value] of Object.entries(quotes)){
      fail(db.suppliers.some(x=>String(x.id)===key),'供应商不存在');int(value)
    }
    for(const s of db.suppliers){
      if(Object.hasOwn(quotes,s.id))s.quotes[item.id]=quotes[s.id]
      else delete s.quotes[item.id]
    }
  }
  if(prev){delete prev.scale;delete prev.recipe;Object.assign(prev,item)}
  else{db.products.push(item);db.seq++}
}
// 仅供服务端核价后的团购缺口行使用，不接受 JSON 中伪造的豁免字段。
export const bookedSupply=Symbol('bookedSupply')
function stockLine(db,l,previous,restore=false){
  const p=product(db,l.kind)
  fail(p,'找不到商品，请重新选择')
  const prior=previous?.lines.find(x=>x.kind===p.id&&(x.lot||0)===(l.lot||0))
  fail(restore||p.enabled||prior,'该商品已停用')
  const qty=amountQty(l.qty),lot=l.lot||0
  const line={kind:p.id,supplier:l.supplier,qty,price:int(l.price,1),cost:int(l.cost),
    batch:word(l.batch??'',40),lot,name:restore&&l.name!=null?word(l.name,40,true):prior?.name??p.name,
    unit:p.unit,service:restore?l.service??p.service:prior?.service??p.service}
  if(l.pack!==undefined&&l.pack!==null)line.pack=checkedPack(p,l,previous,restore)
  snapshotScale(line,restore?l.scale:prior?prior.scale:p.scale,restore)
  fail(lineValue(line.price,saleQty(line))>0,'单行商品金额不足一分钱')
  fail(typeof line.service==='boolean'&&(!restore||!l.unit||l.unit===p.unit),'订单计量单位或提货费无效')
  if(!restore&&!prior)fail(Boolean(lot)===p.tracked||!lot&&l[bookedSupply]===true||lot&&db.purchases?.some(po=>po.receipts.some(r=>r.items.some(x=>x.lot===lot))),p.tracked?'请选择有库存的批次':'按单采购不使用库存批次')
  if(lot){
    fail(restore||!stopped(db,lot),'质检暂停该批次出库，请选择其他批次')
    const row=db.lots.find(x=>x.id===lot)
    fail(row&&row.kind===p.id&&row.supplier===l.supplier,'库存批次与商品或供应商不匹配')
    fail(row.cost===line.cost&&row.batch===line.batch,'库存商品请使用原批次的进价与批次号')
  }
  return line
}
const moveLabels={receive:'采购入库',gain:'盘盈入库',loss:'报损出库',sendback:'退回供应商',sale:'销售出库',refund:'退款回库',amend:'改单调整',resend:'售后补发',exchange:'换货出库',exchangeIn:'换货回库'}
function balanceRows(db){
  const totals=new Map()
  for(const m of db.movements)totals.set(m.lot,plus(totals.get(m.lot)||0,m.qty))
  return db.lots.map(l=>({...l,qty:totals.get(l.id)||0,...(stopped(db,l.id)?{stopped:true}:{})}))
}
const stockValues=(db,day=now())=>{
  const rows=balanceRows(db)
  return db.products.map(p=>{
    const lots=rows.filter(l=>l.kind===p.id)
    let qty=0,available=0,value=0
    for(const l of lots){
      qty=plus(qty,l.qty)
      if(!l.stopped&&(!l.expiry||l.expiry>=day))available=plus(available,l.qty)
      value+=lineValue(l.cost,l.qty)
    }
    return {...p,lots,qty,available,value,low:p.enabled&&p.tracked&&available<=p.threshold}
  })
}
function lossExpenses(db){
  const lots=new Map(db.lots.map(l=>[l.id,l]))
  return db.movements.filter(m=>m.type==='loss').map(m=>{
    const l=lots.get(m.lot),item=product(db,l.kind)
    return {id:m.id,date:m.date,category:'库存报损',amount:lineValue(l.cost,-m.qty),automatic:true,
      note:[item.name,l.batch,-m.qty+item.unit,m.note].filter(Boolean).join(' · ')}
  }).concat(supplyLosses(db))
}
function event(db,type,lot,qty,order=0,date=now(),note='',wh=1){
  db.movements.unshift({id:++db.seq,type,lot,qty,order,date,note,...(db.network&&!order?{wh}:{})})
}
function receive(db,p,fromPurchase=false){
  const item=product(db,p.kind),supplier=db.suppliers.find(x=>x.id===p.supplier)
  fail(item?.enabled&&(item.tracked||fromPurchase),'请先选择启用的库存商品')
  fail(supplier?.enabled,'请选择启用的供应商')
  const qty=amountQty(p.qty),date=checkDate(p.date),expiry=p.expiry?checkDate(p.expiry):'',cost=int(p.cost)
  fail(date<=now()&&(!expiry||expiry>=date),'入库日不能在未来，到期日不能早于入库日')
  const id=db.seq+1,batch=word(p.batch??'',40)||'RK'+date.replaceAll('-','')+'-'+id
  fail(!db.lots.some(l=>l.kind===p.kind&&l.supplier===p.supplier&&l.batch===batch),'该商品、供应商和批次已经入库，请使用不同入库批号')
  const note=word(p.note??'',200)
  db.lots.unshift({id,kind:p.kind,supplier:supplier.id,batch,date,expiry,cost})
  db.seq=id
  event(db,'receive',id,qty,0,date,note,p.wh)
  onReceipt(db,id)
  if(p.updateQuote===true)supplier.quotes[item.id]=cost
}
function adjust(db,p){
  fail(['loss','gain','sendback'].includes(p.type),'请选择调整类型')
  const lot=balanceRows(db).find(l=>l.id===p.lot)
  fail(lot,'库存批次不存在')
  const qty=amountQty(p.qty),note=word(p.note,200,true)
  if(p.type!=='gain')fail(qty<=lot.qty,'出库数量大于当前结存')
  else fail(product(db,lot.kind).tracked,'请先启用该商品的库存管理')
  event(db,p.type,lot.id,p.type==='gain'?qty:-qty,0,now(),note,p.wh)
}
const consumed=o=>o&&(['paid','packed','done'].includes(o.status)||o.status==='refund'&&o.lost)
function quantities(o){
  const m=new Map()
  if(o?.returns||hasShipments(o)){
    for(const r of returnState(o).rows)for(const b of r.buckets)if(b.lot&&b.charged)m.set(b.lot,plus(m.get(b.lot)||0,b.charged))
  }else if(consumed(o))for(const l of o.lines)if(l.lot)m.set(l.lot,plus(m.get(l.lot)||0,l.qty))
  return m
}
function syncSales(db,pairs){
  const rows=new Map(balanceRows(db).map(l=>[l.id,l]))
  const changes=[]
  for(const [before,after] of pairs){
    const sent=after.services?.find(x=>x.ship&&!before?.services?.[x.id-1]?.ship)
    if(sent){
      const note='售后 #'+sent.id
      if(sent.targets){
        const shipped=outbound(after,sent)
        sent.ship.lines.forEach((l,i)=>{
          if(l.lot)changes.push([i<sent.targets.length?'exchange':'resend',l.lot,-shipped[i].qty,after.id,now(),note])
        })
        sent.sources.forEach(({index,qty,method},i)=>{
          const src=after.lines[index]
          if(sent.ship.restock[i]&&src.lot)changes.push([method==='return'?'refund':'exchangeIn',src.lot,qty,after.id,now(),note])
        })
        continue
      }
      const src=after.lines[sent.index]
      if(sent.ship.lot)changes.push([sent.kind,sent.ship.lot,-(sent.target?.qty??sent.qty),after.id,now(),note])
      if(sent.ship.restock&&src.lot)changes.push(['exchangeIn',src.lot,sent.qty,after.id,now(),note])
      continue
    }
    const a=quantities(before),b=quantities(after)
    for(const lot of new Set([...a.keys(),...b.keys()])){
      const row=rows.get(lot),qty=plus(a.get(lot)||0,-(b.get(lot)||0))
      const item=product(db,row.kind)
      if((b.get(lot)||0)>0&&(qty<0||after.date!==before?.date)){
        fail(row.date<=after.date,'交付日早于批次入库日')
        fail(!row.expiry||row.expiry>=after.date&&row.expiry>=now(),'该批次今天或交付时已过期，请更换批次')
        fail(item.enabled&&(item.tracked||db.purchases?.some(po=>po.receipts.some(r=>r.items.some(x=>x.lot===lot)))), '请启用该库存商品后再收款')
      }
      if(!qty)continue
      fail(plus(row.qty,qty)>=0,item.name+' · '+row.batch+' 库存不足，当前余量 '+row.qty+item.unit)
      row.qty=plus(row.qty,qty)
      changes.push([after.returns?'refund':before?.status==='paid'?(after.status==='refund'?'refund':'amend'):qty>0?'refund':'sale',lot,qty,after.id])
    }
  }
  for(const [,id,qty] of changes)fail(qty>=0||!stopped(db,id),'批次暂停出库，请核对质检状态')
  for(const args of changes)event(db,...args)
}
function readInventory(input,db,ids){
  if(input.products===undefined){
    fail(!input.lots&&!input.movements&&!input.orders?.some(o=>o.lines?.some(l=>l.lot)),'缺少商品资料')
    return
  }
  fail(Array.isArray(input.products)&&Array.isArray(input.lots)&&Array.isArray(input.movements),'商品或库存资料不完整')
  const unique=id=>{int(id,1,db.seq);fail(!ids.has(id),'编号重复');ids.add(id);return id}
  db.products=[]
  for(const raw of input.products){
    const p=cleanProduct(db,raw,raw.id)
    fail(!product(db,p.id),'商品编号重复')
    if(p.id.startsWith('p'))unique(+p.id.slice(1))
    checkProductName(db,p)
    db.products.push(p)
  }
  for(const s of db.suppliers)s.quotes=parseQuotes(s.quotes,db.products)
  const seen=new Set(),lots=new Map()
  for(const raw of input.lots){
    const {kind,supplier}=raw
    const p=product(db,kind)
    fail(p&&db.suppliers.some(x=>x.id===supplier),'批次商品或供应商无效')
    const l={id:unique(raw.id),kind,supplier,batch:word(raw.batch,40,true),date:checkDate(raw.date),
      expiry:raw.expiry?checkDate(raw.expiry):'',cost:int(raw.cost)}
    const key=JSON.stringify([kind,supplier,l.batch])
    fail(!seen.has(key)&&(!l.expiry||l.expiry>=l.date),'批次名称重复或日期无效')
    seen.add(key);lots.set(l.id,l);db.lots.push(l)
  }
  const received=new Set(),balances=new Map()
  for(const raw of [...input.movements].reverse()){
    const {type,lot,order,qty}=raw
    fail(Object.hasOwn(moveLabels,type)&&lots.has(lot)&&Number.isFinite(qty)&&qty!==0&&milli(qty)/1000===qty&&Math.abs(qty)<=2e6,'库存流水无效')
    const sale=['sale','refund','amend','resend','exchange','exchangeIn'].includes(type)
    fail(sale?Number.isSafeInteger(order)&&order>0:order===0,'库存流水订单关联有误')
    fail(type==='amend'||(qty>0)===['gain','receive','refund','exchangeIn'].includes(type),'库存流水数量方向有误')
    if(type==='receive'){
      fail(!received.has(lot)&&raw.date===lots.get(lot).date,'重复入库或入库时间错误')
      received.add(lot)
    }
    const remain=plus(balances.get(lot)||0,qty)
    fail(received.has(lot)&&remain>=0,'库存记录缺失或结存为负')
    balances.set(lot,remain)
    db.movements.push({id:unique(raw.id),type,lot,qty,order,date:checkDate(raw.date),note:word(raw.note??'',200)})
  }
  fail(received.size===db.lots.length,'缺少入库流水')
  db.movements.reverse()
}
function auditStock(db){
  const consumedByLot=new Map()
  const add=(id,lot,qty)=>{
    const key=id+'/'+lot
    consumedByLot.set(key,(consumedByLot.get(key)||0)+milli(qty))
  }
  const orders=new Set()
  for(const o of db.orders){
    orders.add(o.id)
    for(const [lot,qty] of quantities(o))add(o.id,lot,qty)
  }
  for(const m of db.movements)if(m.order){
    fail(orders.has(m.order),'库存流水引用的订单不存在')
    add(m.order,m.lot,m.qty)
  }
  fail([...consumedByLot.values()].every(x=>x===0),'订单与出入库流水不一致')
}
function seedStock(db){
  withDemoPacks(db)
  if(!db.suppliers.length||db.lots.length)return db
  for(const [i,kind,qty,batch,cost] of [[0,'egg',120,'JD-01',115],[1,'egg',60,'JD-02',125],[1,'duckegg',18,'YD-01',150]]){
    const s=db.suppliers[i%db.suppliers.length]
    receive(db,{kind,supplier:s.id,qty,cost,batch,date:now(),note:'虚构库存示例',updateQuote:true})
  }
  return db
}
// 按各行金额分摊整单退款。使用累计差额法，确保分到分后仍能与整单对账。
function productSales(orders,byPack=false){
  const map=new Map()
  for(const o of orders){
    if(!o.returns&&!consumed(o)&&!orderPackaging(o))continue
    const returned=o.returns||hasShipments(o)?returnState(o).rows:null
    const gross=o.lines.reduce((n,l)=>n+goodsValue(o,l),0),credit=o.returned-weightBack(o)
    let part=0,refunded=0
    const packagingCosts=linePackagingCosts(o)
    for(const [i,l] of o.lines.entries()){
      const k=byPack?JSON.stringify([l.kind,l.pack?.label,l.pack?.size]):l.kind
      if(!map.has(k)){
        const entry={kind:l.kind,name:l.name,unit:l.unit,qty:0,net:0,cost:0,packaging:0}
        if(byPack)Object.assign(entry,{label:l.pack?.label||l.unit,size:l.pack?.size??1,packed:!!l.pack,salesQty:0})
        map.set(k,entry)
      }
      const r=map.get(k),sales=goodsValue(o,l)
      part+=sales
      const acc=part===gross?credit:Math.round(credit*(part/gross))
      const row=returned?.[i]
      r.net+=row?row.net:sales-(acc-refunded)
      if(o.status!=='refund'){
        r.qty=plus(r.qty,row?row.base:l.qty)
        if(byPack)r.salesQty=plus(r.salesQty,row?row.remaining:saleQty(l))
      }
      const packaging=!row&&o.status==='refund'&&!o.materialsLost?0:packagingCosts[i]
      r.packaging+=packaging
      r.cost+=(row?rowPurchase(row):consumed(o)?lineValue(l.cost,l.qty):0)+packaging
      refunded=acc
    }
  }
  return [...map.values()].sort((a,b)=>b.net-a.net)
}

export {plus,lineValue,initialStock,product,quote,parseQuotes,saveProduct,stockLine,moveLabels,balanceRows,stockValues,lossExpenses,receive,adjust,syncSales,readInventory,auditStock,seedStock,productSales}
