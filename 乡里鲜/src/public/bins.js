// 实物流水保留原编号。调拨同时产生一正一负两个仓内变动，不新增采购或费用。
const check=(ok,m)=>{if(!ok)throw Error(m)}
// A booking holds stock until paid or cancelled. Expiry is applied by the
// transactional clock so different local clocks never free a batch twice.
export const holdsStock=o=>o.status==='unpaid'&&!!(o.campaign||o.holdUntil)
export const warehouseOf=o=>o?.wh??1
export function balances(db,material=false){
  const rows=material?db.supplyMoves:db.movements
  const map=new Map(),orders=new Map(db.orders.map(o=>[o.id,warehouseOf(o)]))
  const add=(wh,lot,qty)=>{
    const key=wh+'/'+lot
    const n=(map.get(key)||0)+Math.round(qty*1000)
    check(n>=0,(material?'耗材':'商品')+'批次 #'+lot+' 在仓库 #'+wh+' 结存不足，请核对发货仓或调拨')
    map.set(key,n)
  }
  const moves=(db.network?.moves||[]).filter(x=>x.material===material)
  for(const x of [...rows,...moves].sort((a,b)=>a.id-b.id)){
    if(x.from!==undefined){
      add(x.from,x.lot,-x.qty)
      add(x.to,x.lot,x.qty)
    }else add(x.order?orders.get(x.order)??warehouseOf(x):warehouseOf(x),x.lot,x.qty)
  }
  return (wh,lot)=>(map.get(wh+'/'+lot)||0)/1000
}
export function goodsFree(db,skip=0){
  const balance=balances(db),held=new Map()
  for(const o of db.orders)if(o.id!==skip&&holdsStock(o))for(const l of o.lines)if(l.lot){
    const key=warehouseOf(o)+'/'+l.lot
    held.set(key,(held.get(key)||0)+Math.round(l.qty*1000))
  }
  return (wh,lot)=>(Math.round(balance(wh,lot)*1000)-(held.get(wh+'/'+lot)||0))/1000
}
