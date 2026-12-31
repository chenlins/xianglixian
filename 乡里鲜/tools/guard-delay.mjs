// Loaded exclusively inside the disposable A container of compose.guard.yaml.
import {existsSync,renameSync} from 'node:fs'
import {Feed} from './src/mesh-feed.mjs'
if(process.env.XLX_GUARD_DRILL!=='1'||process.env.XLX_COMPARE_TEST!=='4')throw Error('仅限隔离演练')
const original=Feed.prototype.pull
Feed.prototype.pull=async function(h,seed){
  if(this.seq&&h?.seq>this.seq&&existsSync('/state/stall-next')){
    renameSync('/state/stall-next','/state/stalled')
    // Keep IPC, HTTP and etcd responsive while replay makes no progress.
    await new Promise(()=>{})
  }
  return original.call(this,h,seed)
}
