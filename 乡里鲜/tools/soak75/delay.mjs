// Single-use, isolated replay-stall fixture. Never installed in an image.
import {existsSync,renameSync} from 'node:fs'
import {Feed} from './src/mesh-feed.mjs'
if(process.env.XLX_75_ISOLATED!=='1'||process.env.XLX_COMPARE_TEST!=='4'||process.env.XLX_MEMBER!=='b')throw Error('非演练节点')
if(process.send&&process.argv[1]?.endsWith('mesh-node.mjs')){
  const pull=Feed.prototype.pull
  Feed.prototype.pull=async function(h,seed){
    if(this.seq&&h?.seq>this.seq&&existsSync('/state/inject-once')){
      renameSync('/state/inject-once','/state/stalled')
      await new Promise(()=>{})
    }
    return pull.call(this,h,seed)
  }
}
