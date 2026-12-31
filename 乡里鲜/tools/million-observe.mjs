import {appendFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {ready,complete} from './vm.mjs'
import assert from 'node:assert/strict'
const check=`const sql=new (require('node:sqlite').DatabaseSync)('/state/replica.sqlite',{readOnly:true,timeout:5000})
sql.exec('BEGIN')
const base="FROM xl_records INDEXED BY xl_list WHERE book='demo' AND kind='orders' AND ended IS NULL"
const total=sql.prepare("SELECT count(*) n "+base).get().n
const orders=sql.prepare("SELECT payload "+base+" AND pos<0 ORDER BY pos").all().map(({payload})=>{const {id,web,note}=JSON.parse(payload);return {id,note,web:{nonce:web?.nonce}}})
const mem=require('node:fs').readFileSync('/sys/fs/cgroup/memory.current','utf8').trim()
console.log(JSON.stringify({total,orders,mem}));sql.close()`
export async function observe(lab,compose,out,initial){
  const write=(f,o)=>appendFileSync(join(out,f+'.jsonl'),JSON.stringify({at:new Date().toISOString(),...o})+'\n')
  lab.waitReady=()=>ready(lab,complete,900000)
  lab.failure=detail=>write('请求异常',detail)
  lab.results=row=>write('分档',row)
  lab.lookup=async()=>{await lab.waitReady();return JSON.parse(compose('exec','-T','xlxa','node','-e',check))}
  lab.verify=async()=>{
    const state=await lab.waitReady()
    const rows=[]
    for(const z of 'abc'){
      const {total,orders,mem}=JSON.parse(compose('exec','-T','xlx'+z,'node','-e',check))
      assert.equal(total,state.nodes.find(n=>n.id===z).storage.orders)
      assert.equal(total,1000000+orders.length)
      if(rows.length)assert.deepEqual(orders,rows[0].orders)
      rows.push({z,total,mem:+mem,orders})
    }
    write('三地核账',{seq:state.seq,hash:state.hash,sites:rows.map(({orders,...r})=>r)})
    return {orders:rows[0].orders,total:rows[0].total}
  }
  assert.equal((await lab.verify()).total,1000000)
  writeFileSync(join(out,'基线.json'),JSON.stringify(initial,null,2))
  let pending=false
  setInterval(async()=>{
    if(pending)return
    pending=true
    try{
      const s=await lab.diagnostics()
      write('采样',{seq:s.seq,cut:s.feed?.cut,arch:s.archive?.floor,n:s.nodes.map(n=>[n.id,n.up,n.lag,n.performance?.pending,n.cold?.latest,n.cold?.error,n.matched,n.performance?.peak,n.error,n.serving,n.guard?.checks])})
    }catch{write('采样',{error:'status timeout'})}finally{pending=false}
  },5000).unref()
}
