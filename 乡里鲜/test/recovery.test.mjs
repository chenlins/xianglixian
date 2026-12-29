import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {tmpdir} from 'node:os'
import {join,dirname,basename,resolve} from 'node:path'
import {mkdtempSync,mkdirSync,rmSync,existsSync,writeFileSync,readFileSync,renameSync} from 'node:fs'
import {Recovery} from '../src/recovery.mjs'
import {paths,inspect,keyFor,unpack,manifest} from '../src/archive.mjs'

function site(t){
  const home=mkdtempSync(join(tmpdir(),'xlx-site-'))
  const data=join(home,'data'),cfg=join(home,'secrets')
  let now=Date.parse('2026-11-30T01:59:59+08:00')
  const p=paths(data,{XLX_BACKUP_CONFIG_DIR:cfg})
  const r=new Recovery(p,()=>now)
  mkdirSync(cfg)
  writeFileSync(join(cfg,'wechat.json'),'{"external":true}')
  const file=join(data,'shop.sqlite')
  const db=new DatabaseSync(file)
  t.after(()=>{
    if(db.isOpen)db.close()
    if(dirname(home)===resolve(tmpdir())&&basename(home).startsWith('xlx-site-'))rmSync(home,{recursive:true,force:true,maxRetries:3})
  })
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE books (id TEXT,body TEXT,rev INT);
    CREATE TABLE staff_users (role INT,enabled INT);
    CREATE TABLE driver_events (image BLOB);
    CREATE TABLE loss_photos (jpeg BLOB);
    INSERT INTO staff_users VALUES(null,1);
    INSERT INTO driver_events VALUES (X'010203');
    INSERT INTO loss_photos VALUES (X'010203');
    INSERT INTO books VALUES('demo','{"stores":[],"products":[],"orders":[]}',1);
    INSERT INTO books SELECT 'live',body,rev FROM books;
  `)
  return {home,r,p,file,db,add:n=>now+=n}
}
test('北京时间触发，同日重启不重复，过期清理只作用于本应用记录',async t=>{
  const {r,p,add,db}=site(t)
  r.update({...r.data.settings,days:1},'店主')
  await r.schedule()
  assert.equal(r.data.records.length,0)
  add(1000)
  db.exec("UPDATE books SET rev=3 WHERE id='demo'")
  await Promise.all([r.schedule(),r.schedule()])
  const item=r.data.records[0]
  assert.equal(item.stats.books[0].rev,3)
  assert.equal(item.photos,2)
  assert.equal(item.copy,'ok')
  const restarted=new Recovery(p,r.clock)
  await restarted.schedule()
  assert.equal(restarted.data.records.length,1)
  const other=join(p.local,'保留其他文件')
  writeFileSync(other,'xx')
  add(86400000+3600000)
  await restarted.schedule()
  assert.equal(restarted.data.records.length,1)
  for(const root of [p.local,p.mirror])assert.ok(!existsSync(join(root,item.id)))
  assert.ok(existsSync(other))
})
test('失败提醒持久化，自动重试间隔十分钟，恢复成功后当日不重复',async t=>{
  const {p,r,add}=site(t)
  add(1000)
  const f=join(p.folder,'wechat.json')
  writeFileSync(f,'{')
  await assert.rejects(r.schedule())
  await r.schedule()
  assert.equal(new Recovery(p).data.alerts.length,1)
  writeFileSync(f,'{}')
  add(600000)
  await r.schedule()
  assert.equal(r.data.records.length,1)
  await r.schedule()
  assert.equal(r.data.tries,2)
  r.acknowledge(r.data.alerts[0].key,'店主')
  assert.equal(new Recovery(p).data.alerts.length,0)
  assert.throws(()=>r.update({...r.data.settings,time:'24:00'},'店主'))
  assert.throws(()=>r.update({...r.data.settings,days:0},'店主'))
})
test('离线演练校验所有图片与挂载配置，坏密钥、目录越界、缺失密钥拦截',async t=>{
  const {r,p,home}=site(t)
  const {id}=await r.take()
  const dest=join(home,'test'),archive=join(p.local,id)
  const m=await unpack(archive,keyFor(p),id,dest)
  assert.equal(readFileSync(join(dest,'mounted','wechat.json'),'utf8'),'{"external":true}')
  assert.equal(inspect(join(dest,'shop.sqlite')).photos,2)
  assert.equal(m.files.length,2)
  assert.throws(()=>manifest(archive,Buffer.alloc(32),id))
  assert.throws(()=>paths(p.folder,{XLX_BACKUP_DIR:join(p.folder,'test')}))
  renameSync(p.key,p.key+'.bak')
  await assert.rejects(r.take(),/历史恢复密钥/)
  assert.equal(existsSync(p.key),false)
  await assert.rejects(r.action({action:'drill',id:'../',source:'local'},'测试'))
})
test('模拟切换后掉电，回滚到保护备份时刻，保留未归档的文件',async t=>{
  const {r,p,file,db}=site(t)
  const {id}=await r.take()
  db.exec("UPDATE books SET rev=99 WHERE id='demo'")
  db.close()
  const config=join(p.folder,'config')
  mkdirSync(config)
  writeFileSync(join(config,'sample.txt'),'新增配置')
  writeFileSync(join(p.folder,'keep.txt'),'保留')
  const request=await r.action({action:'restore',id,source:'local'},'测试')
  const supervisor=new Recovery(p)
  await supervisor.install(request)
  assert.ok(!existsSync(config))
  assert.equal(inspect(file).books[0].rev,1)
  const restart=new Recovery(p)
  restart.finish(false)
  restart.finish(false)
  assert.equal(inspect(file).books[0].rev,99)
  assert.equal(readFileSync(join(config,'sample.txt'),'utf8'),'新增配置')
  assert.equal(readFileSync(join(p.folder,'keep.txt'),'utf8'),'保留')
  assert.equal(restart.data.records[0].kind,'safety')
  assert.equal(restart.data.alerts[0].type,'restore')
})
