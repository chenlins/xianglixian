import {test} from 'node:test'
import assert from 'node:assert/strict'
import {vmConfig,vmLab,complete,ready} from '../tools/vm.mjs'
import {spawnSync} from 'node:child_process'

test('三台虚拟机使用不同的内网 IP 及等长配置盘，测试端口与日常端口隔离',()=>{
  const key='f'.repeat(64),rev='b'.repeat(32)
  const ips=new Set()
  for(const member of ['a','b','c']){
    const bin=vmConfig(member,29186,key,rev)
    assert.equal(bin.length,4096)
    const text=bin.toString('utf8').replaceAll('\0','')
    const opts=Object.fromEntries(text.trim().split('\n').map(row=>row.split('=')))
    assert.equal(opts.ID,member)
    assert.equal(opts.XLX_MESH_KEY,key)
    assert.equal(opts.XLX_MESH_PUBLIC,'29186')
    assert.equal(opts.RELEASE,rev)
    ips.add(opts.HOST_IP)
  }
  assert.deepEqual([...ips],['10.203.65.11','10.203.65.12','10.203.65.13'])
  assert.equal(vmLab().base,29186)
  assert.equal(vmLab('xlx-vm-qaab').base,30186)
})
test('故障工具禁止操作交换机、宿主机、其他 Docker 项目与无效配置',()=>{
  const args=['a',29186,'b'.repeat(64),'c'.repeat(64)]
  for(const [index,bad] of [[0,'lan'],[1,0],[2,'short'],[3,'x\ny']]){
    const params=[...args]
    params[index]=bad
    assert.throws(()=>vmConfig(...params))
  }
  assert.throws(()=>vmLab('xlx-mesh'))
  for(const name of ['lan','host','g1','aa',''])assert.throws(()=>vmLab().ops('kill',name))
})
test('等待物理服务器恢复时同时核对网关、节点同步和引擎标识',async()=>{
  const node={matched:true,machine:{engine:'a'}}
  const s={active:true,nodes:[node,node,node],gateway:{active:'g3',rows:[{up:true},{up:true},{up:true}]}}
  assert.ok(complete(s))
  assert.ok(!complete({...s,nodes:[node,node,{matched:true}]}))
  assert.ok(!complete({...s,gateway:{...s.gateway,active:''}}))
  assert.ok(!complete({...s,gateway:{...s.gateway,rows:[{up:true},{up:false},{up:true}]}}))
  assert.equal(await ready({diagnostics:async()=>s},complete),s)
})
test('跨主机模式支持三网关，进程重启后旧网关凭据不显示为当前持有者',()=>{
  const code=`
    import {gatewaySummary} from './src/mesh-consensus.mjs'
    const item={id:'g3',boot:'boot',at:1000,bound:true,ready:true}
    const info={'shop/gate/g3':item,'shop/gate/live':{id:'g3',boot:'boot',epoch:3}}
    const initial=gatewaySummary(info,1200,'10.203.65.100')
    if(initial.active!=='g3'||initial.rows.length!==3)throw Error('三网关')
    item.boot='restarted'
    if(gatewaySummary(info,1200,'10.203.65.100').active)throw Error('过期')
  `
  const r=spawnSync(process.execPath,['--input-type=module','-e',code],{cwd:new URL('..',import.meta.url),env:{...process.env,XLX_HOST_MODE:'1'},windowsHide:true})
  assert.equal(r.status,0,r.stderr?.toString())
})
