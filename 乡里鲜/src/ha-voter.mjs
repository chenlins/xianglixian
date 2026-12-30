import {copyFileSync,openSync,closeSync,fsyncSync,existsSync,readFileSync,renameSync,unlinkSync,constants} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {atomic,insist,regular,safeDir} from './archive.mjs'
import {verify} from './ha-copy.mjs'

const equal=(a,b)=>!!a&&!!b&&a.seq===b.seq&&a.hash===b.hash
// 一个投票进程只写自己目录。任期和投票在应答前落盘，重启后同一任期不能改投。
export function voter(folder,id,group){
  insist(['A','B','C'].includes(id)&&group,'节点初始化参数错误')
  safeDir(folder)
  const file=join(folder,'member.json')
  const db=i=>join(folder,'copy-'+i+'.sqlite')
  function load(){
    safeDir(folder,false)
    if(!existsSync(file)){
      insist(!existsSync(db(0))&&!existsSync(db(1)),'节点状态丢失，需要更换模拟磁盘')
      return {group,id,term:0,vote:'',copies:[null,null]}
    }
    regular(file)
    const s=JSON.parse(readFileSync(file,'utf8'))
    insist(s.group===group&&s.id===id&&Number.isSafeInteger(s.term)&&s.term>=0&&s.copies?.length===2,'节点身份或投票记录异常')
    return s
  }
  const save=s=>atomic(file,JSON.stringify(s))
  function inspect(s,c){
    const slot=s.copies.findIndex(x=>equal(x,c))
    let valid=false
    if(slot>=0)try{verify(db(slot),c);valid=true}catch{}
    const last=s.copies.filter(x=>x&&(x.seq<(c?.seq||0))).sort((a,b)=>b.seq-a.seq)[0]
    return {id,term:s.term,vote:s.vote,slot:valid?slot:-1,current:valid||!c,seq:valid?c.seq:last?.seq||0}
  }
  return function receive(m){
    const s=load()
    insist(m.group===group,'集群身份不匹配')
    const {term,leader,commit}=m
    if(m.kind==='status')return inspect(s,commit)
    insist(Number.isSafeInteger(term)&&term>0&&['A','B','C'].includes(leader),'任期或主机无效')
    if(m.kind==='vote'){
      insist(term>s.term||(s.term===term&&s.vote===leader),'拒绝旧任期或重复投票')
      insist(!commit||equal(m.proof,commit),'候选人缺少当前确认版本')
      // 候选者在自己的节点上再次核查已确认内容。落后的备机可以给最新节点投票。
      if(id===leader)insist(inspect(s,commit).current,'候选主机缺少已确认数据')
      s.term=term;s.vote=leader;save(s)
      return inspect(s,commit)
    }
    insist(s.term===term&&s.vote===leader,'未获得本节点当前任期授权')
    if(m.kind==='read'){
      const r=inspect(s,commit)
      insist(r.current,'本节点尚未同步')
      return r
    }
    insist(m.kind==='prepare'||m.kind==='catchup','节点操作不存在')
    const next=m.next
    insist(next?.hash&&Number.isSafeInteger(next.seq)&&(m.kind==='catchup'?equal(next,commit):next.seq===(commit?.seq||0)+1),'写入序号不符合预期')
    const present=inspect(s,next)
    if(present.current)return present
    const keep=s.copies.findIndex(x=>equal(x,commit))
    const slot=keep>=0?1-keep:((s.copies[0]?.seq||0)>(s.copies[1]?.seq||0)?1:0)
    const target=db(slot),tmp=join(folder,'copy-'+randomUUID()+'.tmp')
    regular(m.source)
    try{
      copyFileSync(m.source,tmp,constants.COPYFILE_EXCL)
      const fd=openSync(tmp,'r+')
      try{fsyncSync(fd)}finally{closeSync(fd)}
      verify(tmp,next)
      for(const suffix of ['-journal','-shm','-wal'])insist(!existsSync(target+suffix),'候选文件有活动日志')
      renameSync(tmp,target)
      verify(target,next)
      if(keep>=0&&equal(next,commit))s.copies[keep]=null // 原确认文件损坏，改用已核实的新槽
      s.copies[slot]={seq:next.seq,hash:next.hash,term}
      save(s)
      return {id,term,vote:leader,seq:next.seq,slot,current:true}
    }finally{if(existsSync(tmp))try{unlinkSync(tmp)}catch{}}
  }
}
