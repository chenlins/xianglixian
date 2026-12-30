// Build and check a private copy. Never open the live business file.
import {workerData,parentPort} from 'node:worker_threads'
import {DatabaseSync} from 'node:sqlite'
import {deserialize} from 'node:v8'
import {openSync,closeSync,fsyncSync} from 'node:fs'
import {replayCheckpoint,verifyDisk,hash} from './mesh-delta.mjs'
import {unpack} from './mesh-feed.mjs'
const {path,digest,replay}=workerData
if(replay){
  const db=new DatabaseSync(replay.log,{readOnly:true,timeout:4000})
  try{
    const stmt=db.prepare('SELECT digest,packed FROM logs WHERE seq=?')
    replayCheckpoint(path,n=>{
      const r=stmt.get(n)
      if(!r||hash(r.packed)!==r.digest)throw Error('快照增量缺失或损坏')
      const {entry,blocks}=deserialize(r.packed)
      return {entry,...unpack(entry,new Map(blocks))}
    },replay.base,replay.seq,digest)
    const f=openSync(path,process.platform==='win32'?'r+':'r')
    try{fsyncSync(f)}finally{closeSync(f)}
  }finally{db.close()}
}
verifyDisk(path,digest)
parentPort.postMessage(true)
