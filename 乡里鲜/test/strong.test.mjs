import test from 'node:test'
import assert from 'node:assert/strict'
import {join,dirname,basename,resolve} from 'node:path'
import {mkdtempSync,rmSync,writeFileSync,existsSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {preparePair} from '../src/ha-pair.mjs'
import {mkdirSync} from 'node:fs'
import {audit,verify} from '../src/ha-copy.mjs'
import {StrongFailover as Failover} from '../src/ha-strong.mjs'
import {Monitor} from '../src/monitor.mjs'
import {channels} from '../src/alert-channel.mjs'

function site(t){
  const home=mkdtempSync(join(tmpdir(),'xlx-pair-test-'))
  const file=join(home,'shop.sqlite'),target=join(home,'replica')
  const db=new DatabaseSync(file)
  t.after(()=>{
    if(db.isOpen)db.close()
    if(dirname(home)===resolve(tmpdir())&&basename(home).startsWith('xlx-pair-test-'))rmSync(home,{recursive:true,force:true,maxRetries:4})
  })
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE books(id TEXT,body TEXT,rev INT);
    CREATE TABLE loss_photos(jpeg BLOB);
    CREATE TABLE staff_users(role INTEGER,enabled INTEGER);
    CREATE TABLE driver_events(image BLOB);
    INSERT INTO books VALUES ('demo','{"orders":[],"stores":[],"products":[]}',2);
    INSERT INTO books SELECT 'live',body,rev FROM books;
    INSERT INTO loss_photos VALUES(X'001122');
  `)
  const m=new Monitor(home,{channel:channels({})})
  return {home,db,file,target,copy:join(target,'shop.sqlite'),m,ha:new Failover(home,m)}
}
async function fixture(t){
  const f=site(t),{ha,file}=f
  const node={name:'A',dead:false}
  ha.main=node;ha.work=file;ha.gateway.route=node
  ha.agent={dead:false,call:async(op,args)=>{
    if(op==='pair')return preparePair(args)
    if(op==='audit')return audit(args.file)
    if(op==='verify')return verify(args.file,args.expected)
    throw Error('未期望的调用')
  }}
  ha.d.mode='strict';ha.d.enabled=true;ha.phase='running'
  mkdirSync(join(ha.root,'A'),{recursive:true})
  mkdirSync(join(ha.root,'B'),{recursive:true})
  await ha.publish('初始',{prior:[],fresh:true,force:true})
  return f
}
const persisted=ha=>JSON.parse(readFileSync(ha.file,'utf8'))
const change=db=>db.exec("UPDATE books SET rev=rev+1 WHERE id='demo'")
test('第二个槽写入被拒绝时，首个候选不发布，已确认的两份内容均可用',async t=>{
  const {ha,db}=await fixture(t)
  const before=persisted(ha)
  const next='site-'+before.commit.prefix+'-1'
  const target=join(ha.root,'B',next)
  mkdirSync(target)
  writeFileSync(join(target,'shop.sqlite-journal'),'占用')
  change(db)
  await assert.rejects(ha.publish('模拟入库'),/活动日志/)
  assert.ok(existsSync(join(ha.root,'A',next,'shop.sqlite')))
  assert.deepEqual(persisted(ha).commit,before.commit)
  for(const k of ['A','B'])verify(ha.fileOf(k),before.replica)
})
test('双份已准备但确认指针无法落盘，重启只能看到旧版本',async t=>{
  const {ha,db,home,m}=await fixture(t)
  const before=persisted(ha)
  change(db)
  ha.save=()=>{throw Error('确认盘写入失败')}
  await assert.rejects(ha.publish('模拟支付'),/确认盘/)
  assert.equal(ha.d.commit.seq,before.commit.seq)
  const next=new Failover(home,m)
  assert.equal(next.d.commit.hash,before.commit.hash)
  for(const k of ['A','B'])verify(next.fileOf(k),before.replica)
})
test('第二份确认到达前不返回，排队请求不能跨代提交',async t=>{
  const {ha,db}=await fixture(t)
  const call=ha.agent.call
  let resume,started,returned=false
  const gate=new Promise(resolve=>{resume=resolve})
  const wait=new Promise(resolve=>{started=resolve})
  ha.agent.call=async(op,args)=>{
    const result=await call(op,args)
    if(op==='pair'){started();await gate}
    return result
  }
  const write=ha.request(ha.main,()=>{change(db);return 200},'POST').then(x=>{returned=true;return x})
  await wait
  assert.equal(returned,false)
  assert.equal(persisted(ha).commit.seq,1)
  const rotate=ha.serial(()=>{ha.d.epoch++})
  const stale=ha.request(ha.main,()=>assert.fail('旧入队请求执行了'),'POST')
  resume()
  const reply=await write
  assert.equal(reply.seq,2)
  assert.equal(persisted(ha).commit.seq,2)
  await rotate
  await assert.rejects(stale,/已隔离/)
})
test('主备摘要均不匹配时拒绝从旧版本恢复',async t=>{
  const {ha}=await fixture(t)
  for(const key of ['A','B']){
    const db=new DatabaseSync(ha.fileOf(key))
    try{change(db)}finally{db.close()}
  }
  ha.main.dead=true
  await assert.rejects(ha.restore('测试'),/没有与上次确认一致/)
  assert.equal(ha.gateway.route,null)
  assert.equal(ha.available(),false)
})
