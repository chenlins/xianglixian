import {isMainThread} from 'node:worker_threads'
if(isMainThread&&process.env.XLX_STRICT_PAGING==='1'){
  let peak=0
  function memory(){
    const {heapUsed,rss}=process.memoryUsage()
    peak=Math.max(peak,heapUsed)
    console.error('sample',JSON.stringify({maxRSSKiB:process.resourceUsage().maxRSS,rss,peakHeapBytes:peak}))
  }
  setInterval(memory,5000).unref()
  process.once('exit',memory)
}
