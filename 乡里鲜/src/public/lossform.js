// 浏览器先缩图再上传。只发送重新编码的 JPEG，避免携带相机元数据。
async function photo(file){
  if(!file?.size)return ''
  if(!file.type.startsWith('image/')||file.size>25*1024*1024)throw Error('请使用 25 MB 以内的照片')
  const b=await createImageBitmap(file).catch(()=>{throw Error('无法读取图片，请使用 JPG 或 PNG')})
  try{
    const canvas=document.createElement('canvas')
    for(const limit of [1200,900,600]){
      const scale=Math.min(1,limit/Math.max(b.width,b.height))
      canvas.width=Math.max(1,b.width*scale);canvas.height=Math.max(1,b.height*scale)
      canvas.getContext('2d').drawImage(b,0,0,canvas.width,canvas.height)
      const image=canvas.toDataURL('image/jpeg',.77).split(',')[1]
      if(image?.length<699048)return image
    }
    throw Error('照片过大，请重新选择')
  }finally{b.close()}
}
const reasons={damage:'运输破损',lost:'丢失',short:'少货',wrong:'错货',quality:'质量问题'}
const editors=new WeakMap()
const options=map=>Object.entries(map).map(([v,t])=>`<option value="${v}">${t}</option>`).join('')
export function lossFields(list,h){
  if(!list.length)throw Error('暂无可登记的配送商品')
  editors.set(list,{h})
  return `<div class="lossItems"></div><button type="button" class="outline" data-add-loss>＋ 继续添加商品</button>`
}
export function bindLoss(form,list){
  const {h}=editors.get(list),box=form.querySelector('.lossItems'),add=form.querySelector('[data-add-loss]')
  const rows=()=>Array.from(box.children)
  const input=(el,k)=>el.querySelector('[name='+k+']')
  const selected=el=>list[+input(el,'item').value]
  const refresh=()=>{
    const parts=rows(),id=selected(parts[0]).order
    const used=new Set(parts.map(selected))
    for(const [i,row] of parts.entries()){
      row.querySelector('b').textContent='异常商品 '+(i+1)
      row.querySelector('button').hidden=parts.length===1
      const current=selected(row),total=parts.filter(p=>selected(p)===current).reduce((n,p)=>n+Math.round(+input(p,'qty').value* +input(p,'factor').value*1000),0)/1000
      const split=row.querySelector('[data-same]')
      split.disabled=parts.length>=20||total>=current.max
      row.querySelector('output').textContent='同批已报 '+total+' / '+current.max+current.unit
      const sel=input(row,'item')
      for(const opt of sel.options){
        const p=list[opt.value]
        opt.disabled=parts.length>1&&p.order!==id||used.has(p)&&selected(row)!==p
        opt.hidden=opt.disabled
      }
    }
    add.disabled=parts.length>=20||!list.some(p=>p.order===id&&!used.has(p))
    add.textContent=add.disabled?'已选完可添加的商品':'＋ 继续添加同单商品'
  }
  const insert=source=>{
    const parts=rows(),chosen=parts.map(selected)
    const index=source?list.indexOf(selected(source)):list.findIndex(p=>!parts.length||p.order===chosen[0].order&&!chosen.includes(p))
    if(index<0||parts.length>=20)return
    const row=document.createElement('section')
    row.className='lossItem'
    row.innerHTML=`<div class="line" style="display:flex;justify-content:space-between;align-items:center"><b></b><button type="button" class="link">移除此项</button></div>
      <div class="fields formgrid">
      <label class="field full">订单商品与批次<select required name="item">${list.map((p,i)=>`<option value="${i}">${h(p.label)}</option>`).join('')}</select></label>
      <label class="field">问题类型<select name="reason">${options(reasons)}</select></label>
      <label class="field">期望处理<select name="wish">${options({'':'由商家核实',resend:'补送',refund:'退款',scrap:'退货报损并退款',back:'合格退货退款'})}</select></label>
      <label class="field">异常数量<input type="number" name="qty" required></label>
      <label class="field">计量单位<select name="factor"></select></label>
      <label class="field full">现场照片（选填）<input type="file" name="picture" accept="image/*"></label>
      <label class="field full">情况说明<textarea name="note" rows="2" maxlength="160" required placeholder="请说明现场情况和处理期望"></textarea></label></div><div class="line"><output></output>　<button type="button" data-same class="link">＋ 同一商品分开报</button></div>`
    box.append(row)
    const pick=input(row,'item'),qty=input(row,'qty'),factor=input(row,'factor')
    pick.value=String(index)
    factor.onchange=()=>{
      const p=selected(row),n=Number(factor.value)
      qty.min=qty.step=p.whole||n>1?1:.001
      qty.max=n>1?Math.floor(p.max/n):p.max;qty.value=Math.min(1,+qty.max);refresh()
    }
    pick.onchange=()=>{
      const p=selected(row)
      factor.innerHTML=`<option value="1">${h(p.unit)}</option>`+(p.pack>1&&p.max>=p.pack?`<option value="${p.pack}">${h(p.packName)}（${p.pack}${h(p.unit)}）</option>`:'')
      factor.onchange();refresh()
    }
    row.querySelector('button').onclick=()=>{row.remove();refresh()}
    row.querySelector('[data-same]').onclick=()=>insert(row)
    qty.oninput=refresh
    pick.onchange()
    if(source){
      input(row,'reason').value=input(source,'reason').value
      input(row,'wish').value=input(source,'wish').value==='refund'?'resend':'refund'
      input(row,'note').value=input(source,'note').value
      const remaining=selected(source).max*1000-parts.filter(p=>selected(p)===selected(source)).reduce((n,p)=>n+Math.round(input(p,'qty').value*input(p,'factor').value*1000),0)
      qty.value=Math.min(1,remaining/1000);refresh()
    }
    if(parts.length)row.scrollIntoView({block:'nearest'})
  }
  add.onclick=()=>insert()
  insert()
  editors.set(list,{read:()=>rows().map(el=>{
    const {order,key,trip,line}=selected(el),val=k=>input(el,k).value
    return {order,key,trip,line,qty:Number(val('qty'))*Number(val('factor')),reason:val('reason'),wish:val('wish'),note:val('note'),picture:input(el,'picture').files[0]}
  })})
}
export async function lossArgs(list){
  const rows=editors.get(list).read(),items=[]
  const totals=new Map()
  for(const r of rows){
    const opt=list.find(p=>p.order===r.order&&p.line===r.line&&p.key===r.key&&p.trip===r.trip)
    totals.set(opt,(totals.get(opt)||0)+Math.round(r.qty*1000))
    if(totals.get(opt)>Math.round(opt.max*1000))throw Error('同批次商品合计超过可报数量，请核对单位')
  }
  for(const {picture,...x} of rows)items.push({...x,image:await photo(picture)})
  return {id:items[0].order,items}
}
