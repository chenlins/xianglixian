import dgram from 'node:dgram'
import net from 'node:net'
import {Resolver} from 'node:dns/promises'

export const domain='shop.xlx.test',ttl=2,port=5354
export const sites=['成都','上海','深圳'].map((name,i)=>({
  id:'abc'[i],gateway:'g'+(i+1),name,ip:(process.env.XLX_COMPARE_TEST==='4'?'10.219.':process.env.XLX_COMPARE_TEST==='3'?'10.208.':process.env.XLX_COMPARE_TEST==='2'?'10.207.':process.env.XLX_COMPARE_TEST==='1'?'10.206.':'10.205.')+(11+i)+'.11'
}))
export function addresses(s){
  if(!s.active)return []
  return sites.filter(site=>s.gateway.rows.some(x=>x.id===site.gateway&&x.up)&&
    s.nodes.some(n=>n.id===site.id&&n.up&&n.serving!==false&&n.machine?.ip===site.ip)).map(x=>x.ip)
}
// Only one IN question for our test zone. No recursion, forwarding, or
// reflection of arbitrary records. Ignore optional EDNS data on the request.
export async function answer(packet,getAddress){
  if(packet.length<17||packet.length>1232||packet.readUInt16BE(2)&0xf800||
    packet.readUInt16BE(4)!==1||packet.readUInt32BE(6)!==0)return
  const labels=[]
  let i=12
  while(i<packet.length&&packet[i]){
    const size=packet[i++]
    if(size>63||i+size>=packet.length||i+size>266)return
    labels.push(packet.subarray(i,i+size).toString('latin1').toLowerCase())
    i+=size
  }
  if(i+5>packet.length)return
  const type=packet.readUInt16BE(i+1),cls=packet.readUInt16BE(i+3)
  const out=Buffer.from(packet.subarray(0,i+5))
  out.fill(0,6,12)
  let code=0,ips=[]
  if(cls!==1||labels.length!==3||labels.join('.')!==domain)code=5
  else if(type===1){
    try{
      const result=await getAddress()
      const list=Array.isArray(result)?result:[result]
      if(list.every(ip=>sites.some(x=>x.ip===ip)))ips=[...new Set(list)]
    }catch{}
    if(!ips.length)code=2
  }
  out.writeUInt16BE(0x8400|(packet.readUInt16BE(2)&0x100)|code,2)
  if(!ips.length)return out
  out.writeUInt16BE(ips.length,6)
  return Buffer.concat([out,...ips.map(ip=>Buffer.from([192,12,0,1,0,1,0,0,0,ttl,0,4,...ip.split('.').map(Number)]))])
}
export function serveDNS(ip,report){
  const resolve=async()=>addresses(await report())
  const udp=dgram.createSocket('udp4')
  udp.on('message',async (q,peer)=>{
    const b=await answer(q,resolve)
    if(b)udp.send(b,peer.port,peer.address,()=>{})
  })
  udp.bind(port,ip)
  const tcp=net.createServer(socket=>{
    socket.setTimeout(3500,()=>socket.destroy())
    socket.on('error',()=>socket.destroy())
    let buf=Buffer.alloc(0)
    async function read(part){
      buf=Buffer.concat([buf,part])
      if(buf.length<2)return
      const size=buf.readUInt16BE()
      if(size>1232||buf.length>size+2)return socket.destroy()
      if(buf.length<size+2)return
      socket.off('data',read)
      const b=await answer(buf.subarray(2),resolve)
      if(!b)return socket.destroy()
      const header=Buffer.alloc(2)
      header.writeUInt16BE(b.length)
      socket.end(Buffer.concat([header,b]))
    }
    socket.on('data',read)
  })
  tcp.listen(port,ip)
  return ()=>{tcp.close();udp.close()}
}
async function traffic(ip){
  const local=sites.find(x=>x.ip===ip)
  if(!local)return null
  try{
    const r=await fetch('http://'+ip.slice(0,-2)+'1:8155/status',{redirect:'error',signal:AbortSignal.timeout(650)})
    return r.ok?await r.json():null
  }catch{return null}
}
export async function observe(s,ip){
  const available=addresses(s),address=available.join(',')
  const stats=traffic(ip)
  const rows=await Promise.all(sites.map(async site=>{
    const r=new Resolver({timeout:450,tries:1})
    r.setServers([site.ip+':'+port])
    const start=performance.now()
    try{
      const records=await r.resolve4(domain,{ttl:true})
      const value=records.map(x=>x.address).sort().join(',')
      return {...site,value,ms:Math.round(performance.now()-start),ok:!!address&&value===address&&records.every(x=>x.ttl===ttl)}
    }catch{return {...site,value:'',ok:false}}
  }))
  return {domain,ttl,address,addresses:available,rows,confirmed:rows.filter(x=>x.ok).length,traffic:await stats}
}
