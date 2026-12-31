import assert from 'node:assert/strict'
import {join} from 'node:path'
import {randomBytes} from 'node:crypto'
import {mkdirSync,writeFileSync,appendFileSync} from 'node:fs'
import {production,stamp,save,lab,hash,fixture,sha,reports,expected,zones,url,until,home} from './lab.mjs'
import {campaign} from './campaign.mjs'

const mode=process.argv[2]
assert.ok(['fast','pilot','compare','burst','soak'].includes(mode))
const patch=mode==='compare',small=mode==='fast'||mode==='pilot'||patch,fast=mode==='fast'
const id=small?'xlx-guard75-'+randomBytes(5).toString('hex'):production[Number(mode==='soak')]
if(!small){
  assert.equal(process.env.XLX_TEST_REPORT,reports)
  assert.equal(await hash(fixture),sha)
}
const dir=join(small?home:reports,id)
mkdirSync(dir)
const state=(phase,extra={})=>{
  const item={project:id,at:stamp(),pid:process.pid,mode,phase,...extra}
  save(join(dir,'进程状态.json'),item)
  console.log(JSON.stringify(item))
}
state('准备启动',{small,fast})
const test=lab(id,small,fast,patch)
const plan=campaign(test,dir,small,fast)
let timer,last=new Date().toISOString(),done=false
function trace(){
  try{
    const start=last;last=stamp()
    const lines=test.compose('logs','--no-color','--since',start,'--tail','450')
    const events=[]
    for(const line of lines.split('\n')){
      const m=line.match(/^(xlx[abc]|gate[abc])-\d+\s*\| /)
      if(!m)continue
      const label=line.match(/站点保护|写入保护|核查工作库启动变更|暂停交易|请求未确认|本机正在追平|扫描期间工作库发生变化|apply request took too long|leader failed to send|slow fdatasync|复制中=true|排队超时|调度凭据已过期|TimeoutError|out of memory|SQLITE_BUSY|connection reset by peer|timeout awaiting response headers|no upstreams available|connection refused|i\/o timeout|unexpected EOF/i)?.[0]
      if(!label)continue
      const row=events.find(x=>x.node===m[1]&&x.event===label)
      const at=line.match(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/)?.[0]||last
      if(row){row.count++;row.last=at}
      else events.push({node:m[1],event:label,first:at,last:at,count:1})
      if(!line.includes('"level":'))appendFileSync(join(dir,'节点保护.log'),line.slice(0,200)+'\n')
    }
    appendFileSync(join(dir,'节点事件统计.jsonl'),JSON.stringify({from:start,to:last,events})+'\n')
  }catch{console.warn('日志取样失败')}
}
try{
  test.up()
  save(join(dir,'镜像.json'),{expected,fixture:small?null:sha,small,fast})
  const base=await until(test.complete,small?90000:2000000,1700)
  save(join(dir,'基线.json'),{seq:base.seq,hash:base.feed.digest,orders:base.orders,sites:base.nodes.map(n=>[n.id,n.seq,n.storage.orders])})
  for(const z of zones){
    const r=await fetch(url(z,0)+'/health',{signal:AbortSignal.timeout(5000)})
    assert.equal((await r.json()).version,'7.5.0');assert.equal(r.headers.get('x-xlx-node'),z)
  }
  await until(async()=>{
    const r=await fetch(url('entry',1)+'/health',{signal:AbortSignal.timeout(4000)})
    await r.arrayBuffer()
    return r.ok&&zones.includes(r.headers.get('x-xlx-site'))
  },60000)
  await plan.audit('原始基线')
  state('三地就绪',{orders:base.orders})
  const sampler=setInterval(plan.observe,5000);sampler.unref()
  timer=setInterval(trace,60000);timer.unref()
  try{
    if(mode==='burst')await plan.burst()
    else await plan.soak(patch)
  }finally{clearInterval(sampler)}
  done=true
}catch(e){
  const reason=String(e.message).slice(0,230)
  plan.report('失败',{reason});state('未通过',{reason})
  console.error(String(e.stack).slice(0,620))
  process.exitCode=1
}finally{
  clearInterval(timer)
  trace()
  test.down()
  if(done)state('已清理演练项目，结果已保存')
}
