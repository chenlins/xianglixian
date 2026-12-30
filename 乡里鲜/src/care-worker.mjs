import {DatabaseSync} from 'node:sqlite'
import {parentPort,workerData} from 'node:worker_threads'
import {historyView} from './history.mjs'
import {analyzeCare} from './care.mjs'
const {filename,id,day}=workerData,sql=new DatabaseSync(filename,{readOnly:true})
try{
  sql.exec('PRAGMA busy_timeout=3000;BEGIN')
  const row=sql.prepare('SELECT rev,body FROM books WHERE id=?').get(id)
  const {rev,db}=historyView(sql,id,row,day,'care')
  parentPort.postMessage({rev,body:JSON.stringify(analyzeCare(db,day))})
}finally{sql.close()}
