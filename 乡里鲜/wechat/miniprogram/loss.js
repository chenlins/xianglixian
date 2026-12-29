const {confirm}=require('./ui.js')
const invoke=(api,args={})=>new Promise((resolve,reject)=>{
  if(typeof wx[api]!=='function')return reject(Error('当前微信环境暂不支持此操作'))
  wx[api]({...args,success:resolve,fail:()=>reject(Error(api.includes('Location')?'定位未开启，请检查微信定位权限或使用前台模式':'操作未完成，请重试'))})
})

async function jpeg(show){
  const picked=await invoke('chooseMedia',{count:1,mediaType:['image'],sourceType:['camera','album'],sizeType:['compressed']})
  const file=picked.tempFiles[0].tempFilePath
  for(const quality of [74,45,22]){
    const {tempFilePath}=await invoke('compressImage',{src:file,quality,compressedWidth:1280})
    const data=await new Promise((resolve,reject)=>wx.getFileSystemManager().readFile({filePath:tempFilePath,encoding:'base64',
      success:r=>resolve(r.data),fail:()=>reject(Error('照片读取失败'))}))
    if(!data.startsWith('/9j/'))throw Error('请用相机拍摄 JPEG 格式照片')
    if(data.length<=699048){if(show)show(tempFilePath);return data}
  }
  throw Error('照片超过 512 KB，请缩小后重试')
}

const choice=async list=>(await invoke('showActionSheet',{itemList:list})).tapIndex
const text=async(title,placeholderText)=>{
  const r=await invoke('showModal',{title,editable:true,placeholderText})
  if(!r.confirm)return ''
  const s=(r.content||'').trim()
  if(!s||s.length>160)throw Error('请填写 1 至 160 个字')
  return s
}
async function report(items){
  if(!items?.length)throw Error('商品状态已变化，请刷新')
  let p=items[0]
  if(items.length>1){
    for(let i=0;;){
      const rows=items.slice(i,i+5),opts=rows.map(x=>x.label)
      if(items.length>5)opts.push(i+5<items.length?'下一页':'回到第一页')
      const j=await choice(opts)
      if(j<rows.length){p=rows[j];break}
      i=i+5<items.length?i+5:0
    }
  }
  const names=['运输破损','丢失','少货','错货','质量问题']
  const k=await choice(names)
  const input=await text('异常数量（'+p.unit+'）','最多 '+p.max+p.unit+(p.whole?'，填整数':'，最多三位小数'))
  if(!input)return
  const qty=Number(input)
  if(!(qty>0&&qty<=p.max&&Math.round(qty*1000)/1000===qty&&(!p.whole||Number.isInteger(qty))))throw Error('请核对异常数量')
  const note=await text('情况说明','请描述发现位置和货物情况')
  if(!note)return
  const image=await confirm('添加现场照片？','确定后可以拍照或从相册选择，取消则跳过照片。')?await jpeg():''
  if(!await confirm('提交配送货损',p.label+'\n'+names[k]+' × '+qty+p.unit+'\n'+note+'\n核实期间将暂停提货。'))return
  return {order:p.order,line:p.line,key:p.key,trip:p.trip,qty,note,image,reason:['damage','lost','short','wrong','quality'][k]}
}
// 同单明细和照片只在当前录入期间驻留内存，退出后丢弃。
let draft
function edit(items,send){
  if(draft)throw Error('已有货损单正在填写')
  return new Promise((resolve,reject)=>{
    draft={items,send,finish:ok=>{draft=null;resolve(ok)}}
    wx.navigateTo({url:'/pages/loss/index',fail:()=>{draft=null;reject(Error('无法打开货损单，请返回后重试'))}})
  })
}
async function submitReport(items,send){
  if(items?.length>1||items?.[0]?.max>(items?.[0]?.whole?1:.001)&&typeof wx.navigateTo==='function')return edit(items,send)
  const p=await report(items)
  if(!p)return false
  await send(p)
  return true
}
module.exports={report,text,jpeg,submitReport,draft:()=>draft}
