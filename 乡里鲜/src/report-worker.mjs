import {DatabaseSync} from 'node:sqlite'
import {workerData,parentPort} from 'node:worker_threads'
import {projectTask} from './projection.mjs'
import {aggregate} from './aggregate.mjs'
import {panel} from './panel.mjs'
import {requestStream} from './support.mjs'
const {filename,id,query,paging}=workerData
const sql=new DatabaseSync(filename,{readOnly:true})
try{
  sql.exec('PRAGMA busy_timeout=5000;PRAGMA cache_size=-6144;PRAGMA temp_store=FILE;PRAGMA temp.cache_size=-4096;BEGIN')
  const p=new URLSearchParams(query)
  const {rev}=sql.prepare('SELECT rev FROM books WHERE id=?').get(id)
  const requests={rows(book,ids){return ids&&!ids.length?[]:[...requestStream(sql,book,ids)]}}
  const data=workerData.type?projectTask(sql,workerData):panel(sql,id,p,requests,paging?aggregate(sql,id,p):undefined)
  parentPort.postMessage({data})
}catch(e){parentPort.postMessage({error:e.message,status:e.status||400})}
finally{sql.close()}
