import test from 'node:test'
import assert from 'node:assert/strict'
import {join,dirname,basename,resolve} from 'node:path'
import {mkdtempSync,rmSync,writeFileSync,existsSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {audit,replicate,verify,changed} from '../src/ha-copy.mjs'
import {Failover} from '../src/failover.mjs'
import {Monitor} from '../src/monitor.mjs'
import {channels} from '../src/alert-channel.mjs'

function site(t){
  const home=mkdtempSync(join(tmpdir(),'xlx-ha-test-'))
  const file=join(home,'shop.sqlite'),target=join(home,'replica')
  const db=new DatabaseSync(file)
  t.after(()=>{
    if(db.isOpen)db.close()
    if(dirname(home)===resolve(tmpdir())&&basename(home).startsWith('xlx-ha-test-'))rmSync(home,{recursive:true,force:true,maxRetries:4})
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
test('WAL 提交可见，相同行数的图片改动可以识别，空闲时不重写副本',async t=>{
  const {db,file,target,copy}=site(t)
  const first=await replicate(file,target)
  assert.equal(first.hash,verify(copy,first).hash)
  assert.ok(!(await replicate(file,target,first)).written)
  db.exec("UPDATE loss_photos SET jpeg=X'001123'")
  const next=await replicate(file,target,first)
  assert.ok(next.written)
  assert.deepEqual(changed(first,next),['loss_photos'])
  db.exec("BEGIN;UPDATE books SET rev=22 WHERE id='demo'")
  assert.equal(audit(file).hash,next.hash)
  db.exec('ROLLBACK')
})
test('已经损坏或含 WAL 的副本不会覆盖、不会提升为主机',async t=>{
  const {file,target,copy}=site(t)
  const first=await replicate(file,target)
  writeFileSync(copy+'-wal','旧数据')
  await assert.rejects(replicate(file,target,first),/活动日志/)
  writeFileSync(copy,'损坏副本')
  assert.throws(()=>verify(copy,first))
  assert.equal(readFileSync(copy,'utf8'),'损坏副本')
})
test('主机未隔离、旧代操作、过期副本与孤立节点无法切换',async t=>{
  const {ha}=site(t)
  await assert.rejects(ha.action({action:'start',epoch:0},'测试'),/主备状态/)
  ha.d.replica={at:Date.now()-20000}
  await assert.rejects(ha.promote(false,'测试'),/超过/)
  ha.d.isolated='B'
  await assert.rejects(ha.promote(false,'测试'),/备机/)
  assert.equal(ha.d.active,'A')
  assert.equal(ha.gateway.route,null)
})
test('探测端自身故障时禁止接管，自动开关关闭也不切换',async t=>{
  const {ha,m}=site(t)
  ha.d.enabled=true;ha.d.auto=false
  ha.main={dead:true}
  ha.agent={call:async()=>[{ok:false}]}
  for(let i=0;i<4;i++)await ha.probe()
  assert.ok(m.active('ha:down'))
  assert.equal(ha.d.epoch,1)
  ha.agent={call:async()=>{throw Error('模拟超时')},child:{kill:()=>{ha.agent.dead=true}},exit:Promise.resolve()}
  await ha.probe()
  assert.ok(m.active('ha:observer'))
  assert.equal(ha.d.epoch,1)
})
test('演练未启动不生成副本，不向主站目录写入演练账本',async t=>{
  const {home,ha}=site(t)
  ha.resume()
  assert.ok(!ha.status().enabled)
  assert.ok(!existsSync(join(home,'.ha-lab')))
  await assert.rejects(ha.action({action:'fail',fault:'power',epoch:1},'测试'))
  await ha.action({action:'auto',epoch:1,auto:false},'测试')
  assert.equal(ha.status().auto,false)
  await ha.close()
})
test('独立探测故障后重新连接，业务子进程意外退出自动接管，无需页面发起',async t=>{
  const {home,m}=site(t)
  const ha=new Failover(home,m,43000+Math.floor(Math.random()*2300))
  try{
    await ha.action({action:'start',epoch:1},'测试')
    assert.ok(ha.d.replica)
    const first=ha.main,agent=ha.agent
    agent.child.kill('SIGKILL')
    await agent.exit
    const waitFor=async fn=>{
      for(let i=0;i<180;i++){
        if(fn())return
        await new Promise(r=>setTimeout(r,100))
      }
      throw Error(ha.problem||'探测未及时完成')
    }
    await waitFor(()=>ha.agent!==agent&&!ha.probing)
    assert.equal(ha.d.epoch,1)
    first.child.kill('SIGKILL')
    await first.exit
    await waitFor(()=>ha.d.epoch===2&&ha.gateway.route?.name==='B'&&!ha.probing)
    assert.equal(ha.d.isolated,'A')
    assert.ok(ha.d.events.some(e=>e.kind==='故障接管'))
    assert.ok(m.d.outbox.some(j=>j.text.includes('已接管')))
    assert.ok(first.dead)
  }finally{await ha.close()}
})
