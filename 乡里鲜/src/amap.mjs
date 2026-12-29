import {existsSync,readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as pause} from 'node:timers/promises'
import {coordinate} from './public/routing.js'

const check=(ok,m)=>{if(!ok)throw Error(m)}
export function mapKey(folder){
  const path=resolve(folder,'amap.json')
  let k=process.env.XLX_AMAP_KEY
  try{if(!k&&existsSync(path))k=JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')).key}
  catch{throw Error('请检查 data/amap.json 格式')}
  if(!k)return ''
  check(typeof k==='string'&&/^[A-Za-z0-9_-]{16,128}$/.test(k),'请核对高德 Web 服务 Key')
  return k
}
// 同步由店主发起。只连接高德固定域名，不把请求 URL、密钥或提供商原始响应写入业务数据。
export function amap(folder,transport=fetch,wait=360){
  const running=new Set()
  async function get(path,params){
    const key=mapKey(folder)
    check(key,'请先在服务端配置高德 Web 服务 Key，或使用离线估算')
    const url=new URL('https://restapi.amap.com/'+path)
    url.search=new URLSearchParams({...params,key,output:'json'})
    let data
    try{
      const response=await transport(url,{signal:AbortSignal.timeout(9000),redirect:'error'})
      if(!response.ok)throw Error()
      data=await response.json()
    }catch{throw Error('高德请求失败，请检查网络或稍后重试，原路网未变更')}
    if(String(data?.status)!=='1'){
      const code=/^\d{5}$/.test(data?.infocode)?data.infocode:'未知'
      throw Error('高德未返回有效结果（'+code+'），请检查 Key、调用额度和位置')
    }
    return data
  }
  async function geocode(address){
    check(typeof address==='string'&&address.trim()&&address.length<=180,'请填写省市区、街道和门牌号')
    const data=await get('v3/geocode/geo',{address:address.trim()})
    const first=data.geocodes?.[0]
    check(typeof first?.location==='string'&&/^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/.test(first.location),'地址未匹配，请补充省市区、街道或手工填坐标')
    const [lng,lat]=first.location.split(',').map(Number)
    check(Math.abs(lng)<=180&&Math.abs(lat)<=90&&(lng||lat),'地址坐标无效')
    return {lng,lat,label:String(first.formatted_address||address).slice(0,180),level:String(first.level||'').slice(0,24)}
  }
  async function driving(p,q){
    const origin=coordinate(p),destination=coordinate(q)
    if(origin===destination)return {a:p.id,b:q.id,source:'amap',meters:0,seconds:0,toll:0,at:Date.now()}
    const result=await get('v5/direction/driving',{origin,destination,show_fields:'cost',strategy:32,cartype:0})
    const path=result.route?.paths?.[0],cost=path?.cost
    const amount=x=>typeof x==='number'||typeof x==='string'&&x.trim()?Number(x):NaN
    const meters=amount(path?.distance),seconds=amount(cost?.duration),toll=amount(cost?.tolls)
    check([meters,seconds,toll].every(n=>Number.isFinite(n)&&n>=0)&&meters>0&&seconds>0,'高德驾车距离、耗时或收费信息缺失，未覆盖旧数据')
    return {a:p.id,b:q.id,meters:Math.round(meters),seconds:Math.round(seconds),toll:Math.round(toll*100),source:'amap',at:Date.now()}
  }
  async function sync(book,db,ids){
    check(!running.has(book),'本公司正在同步道路，请稍候')
    check(Array.isArray(ids)&&ids.length>=2&&ids.length<=10&&new Set(ids).size===ids.length,'每批选 2 至 10 个已定位的站点')
    const points=ids.map(id=>db.routing?.points.find(x=>x.id===id))
    check(points.every(Boolean),'仓库或门店坐标不完整')
    const edges=[]
    running.add(book)
    try{
      for(const p of points)for(const q of points)if(p!==q){
        if(edges.length&&wait)await pause(wait)
        edges.push(await driving(p,q))
      }
      return edges
    }finally{running.delete(book)}
  }
  return {status:()=>({configured:!!mapKey(folder)}),geocode,sync,driving}
}
