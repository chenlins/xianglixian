import test from 'node:test'
import assert from 'node:assert/strict'
import {join,dirname,basename,resolve} from 'node:path'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {voter} from '../src/ha-voter.mjs'
import {halt} from '../src/ha-lab.mjs'
import {audit,verify} from '../src/ha-copy.mjs'
import {Trio,majority} from '../src/ha-trio.mjs'
import {Monitor} from '../src/monitor.mjs'
import {channels} from '../src/alert-channel.mjs'

function site(t){
  const home=mkdtempSync(join(tmpdir(),'xlx-trio-test-'))
  const file=join(home,'shop.sqlite'),target=join(home,'replica')
  const db=new DatabaseSync(file)
  t.after(()=>{
    if(db.isOpen)db.close()
    if(dirname(home)===resolve(tmpdir())&&basename(home).startsWith('xlx-trio-test-'))rmSync(home,{recursive:true,force:true,maxRetries:4})
  })
  db.exec(`PRAGMA journal_mode=DELETE;
    CREATE TABLE books(id TEXT,body TEXT,rev INT);
    CREATE TABLE loss_photos(jpeg BLOB);
    CREATE TABLE staff_users(role INTEGER,enabled INTEGER);
    CREATE TABLE driver_events(image BLOB);
    INSERT INTO books VALUES ('demo','{"orders":[],"stores":[],"products":[]}',2);
    INSERT INTO books SELECT 'live',body,rev FROM books;
    INSERT INTO loss_photos VALUES(X'001122');
  `)
  const m=new Monitor(home,{channel:channels({})})
  return {home,db,file,target,copy:join(target,'shop.sqlite'),m,ha:new Trio(home,m,44000+Math.floor(Math.random()*3000))}
}
test('先收到两台独立节点确认即可返回，重复票、只有一票和双失败都不能提交',async()=>{
  const slow=new Promise(()=>{})
  const res=await majority([slow,{id:'B'},{id:'C'}])
  assert.deepEqual(res.map(x=>x.id),['B','C'])
  await assert.rejects(majority([{id:'A'},{id:'A'},Promise.reject(Error())]),/独立节点/)
  await assert.rejects(majority([{id:'A'}]),/不足/)
  await assert.rejects(majority([{id:'B'},Promise.reject(Error()),Promise.reject(Error())]),/独立节点/)
})
test('同一任期持久投票，进程重启后拒绝第二位主机和旧任期写入',t=>{
  const {target}=site(t)
  const open=()=>voter(target,'A','test')
  const req={kind:'vote',term:1,leader:'A',group:'test'}
  assert.equal(open()(req).vote,'A')
  assert.throws(()=>open()({...req,leader:'B'}),/重复投票/)
  assert.equal(open()({...req,term:2,leader:'B'}).term,2)
  assert.throws(()=>open()({...req,kind:'prepare'}),/当前任期/)
  assert.throws(()=>open()({...req,term:3,commit:{seq:1,hash:'xxx'}}),/缺少/)
})
test('候选文件不会替代旧确认版本，落后节点不能自选，内容被改后可从另一节点修复',t=>{
  const {target,file,db}=site(t)
  db.close()
  const receive=voter(target,'A','test')
  const common={group:'test',leader:'A',term:1}
  receive({...common,kind:'vote'})
  const first={seq:1,hash:audit(file).hash}
  const p=receive({...common,kind:'prepare',next:first,source:file})
  const firstFile=join(target,'copy-'+p.slot+'.sqlite')
  const tx=new DatabaseSync(file)
  tx.exec('UPDATE books SET rev=5');tx.close()
  const second={seq:2,hash:audit(file).hash}
  assert.throws(()=>receive({...common,kind:'vote',term:2,commit:second,proof:second}),/缺少已确认/)
  const q=receive({...common,kind:'prepare',next:second,commit:first,source:file})
  verify(firstFile,first)
  assert.equal(receive({...common,kind:'read',commit:first}).seq,1)
  const bad=join(target,'copy-'+q.slot+'.sqlite')
  writeFileSync(bad,'故障数据')
  assert.throws(()=>receive({...common,kind:'read',commit:second}),/尚未同步/)
  const r=receive({...common,kind:'catchup',commit:second,next:second,source:file})
  assert.notEqual(r.slot,q.slot)
  assert.equal(receive({...common,kind:'read',commit:second}).slot,r.slot)
})
test('不走面板主动结束业务进程时自动选主，旧请求拒绝，投票进程退出自动重连',async t=>{
  const {ha}=site(t)
  const wait=async fn=>{
    for(let i=0;i<180;i++){
      if(fn())return
      await new Promise(done=>setTimeout(done,100))
    }
    throw Error(ha.problem||'选举等待超时')
  }
  try{
    const first=await ha.action({action:'start',term:0,revision:0},'测试')
    assert.ok(first.writable,first.problem)
    const old=ha.main
    await halt(old)
    await wait(()=>ha.writable()&&ha.d.term>first.term)
    assert.notEqual(ha.d.leader,old.name)
    await assert.rejects(ha.request(old,()=>assert.fail('旧任期执行了写入'),'POST'),/旧任期/)
    const peer=ha.agents.C
    await halt(peer)
    await wait(()=>ha.agents.C!==peer&&ha.writable()&&ha.nodes.C.at>first.checked)
    assert.ok(ha.d.events.some(x=>x.kind==='进程重启'))
    assert.equal(ha.d.leader,'B')
  }finally{await ha.close()}
})
test('控制文件损坏时禁止初始化空集群覆盖原节点',async t=>{
  const {home,m,ha}=site(t)
  ha.save()
  const broken=new Trio(home,m)
  assert.ok(!broken.invalid)
  writeFileSync(ha.file,'{')
  const cluster=new Trio(home,m)
  assert.ok(cluster.invalid)
  await assert.rejects(cluster.action({action:'start',term:0,revision:0},'测试'),/当前无法操作集群/)
})
