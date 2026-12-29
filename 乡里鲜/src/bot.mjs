import {shift,valid} from './public/domain.js'
const normal=s=>s.normalize('NFKC').toLowerCase().replace(/[\s，。,.?!！？、：:~～]/g,'')
const price=n=>(n/100).toFixed(2)+' 元'
const status={unpaid:'待确认收款。小程序订单请先查看订单详情，已付款请查询结果，勿重复支付。没有支付入口请联系商家。',paid:'已确认收款，等待分货。',packed:'已分货，门店尚未确认到货，请暂缓出发。',ready:'门店已确认到货。请按自提日期到店，在订单详情出示提货凭证。',done:'已完成提货。',refund:'已全额退款。',cancel:'预订已取消。'}
const guide='如需申请退货退款、换货或补发，请打开「我的订单」中的订单详情，选择申请售后，填写商品、数量和原因。具体方案以商家核实为准。聊天不会直接退款或改动订单。'
const dateFor=(q,today,selected)=>{
  const explicit=q.match(/(20\d\d)[年/-](\d{1,2})[月/-](\d{1,2})/)
  if(explicit)return explicit[1]+'-'+explicit[2].padStart(2,'0')+'-'+explicit[3].padStart(2,'0')
  const partial=q.match(/(\d{1,2})月(\d{1,2})/)
  if(partial)return today.slice(0,5)+partial[1].padStart(2,'0')+'-'+partial[2].padStart(2,'0')
  if(q.includes('大后天'))return shift(today,3)
  if(q.includes('后天'))return shift(today,2)
  if(/明天|明日|明早|明晚/.test(q))return shift(today,1)
  if(/今天|今日|现在|今晚/.test(q))return today
  if(/下周|周[一二三四五六日末]|星期|下个?月|礼拜|昨天/.test(q))return ''
  return selected
}
// 使用本账本启用的问答作为检索库。相近分数冲突时不猜答案。
function retrieve(text,faqs){
  const q=normal(text)
  const grams=s=>new Set(Array.from({length:s.length-1},(_,i)=>s.slice(i,i+2)))
  const x=grams(q)
  const rank=faqs.filter(f=>f.enabled).map(f=>{
    let score=0
    for(const term of [f.question,...f.keywords.split(/[,，、\n]/)]){
      const word=normal(term)
      if(!word)continue
      if(q===word)score=1
      else if(word.length>=2&&q.includes(word))score=Math.max(score,.84+.12*word.length/q.length)
      else if(word.length>=4&&q.length>=4){
        const y=grams(word)
        const overlap=[...x].filter(v=>y.has(v)).length
        score=Math.max(score,2*overlap/(x.size+y.size))
      }
    }
    return {score,f}
  }).sort((a,b)=>b.score-a.score)
  if(rank[0]?.score>=.73&&rank[0].score-(rank[1]?.score||0)>.045)return rank[0].f.answer
}
const pointText=p=>`${p.name} · ${p.address||'地址待确认'}\n提货时段：${p.hours||'门店暂未填写，请转人工确认后再出发'}`
function orderText(o,stores,after){
  const where=stores.find(s=>s.id===o.storeId)
  const intro=`${o.no} · ${o.lines.map(l=>l.name+' '+l.count+l.label).join('、')}\n`
  if(o.pending)return intro+(o.pickup?.cash?'待退 '+price(o.pending):o.groupText)+'。这笔退款仍待商家确认，请核对原收款渠道。'
  if(after){
    const req=(o.requests||[]).slice(0,3).map(r=>`${r.product||'商品'} · ${r.label}`).join('；')
    const records=o.history.slice(0,3).map(r=>`${r.date} ${r.type} · ${r.status}`).join('\n')
    return intro+[req&&'售后申请：'+req,records,o.returned&&'累计退款 '+price(o.returned),
      !req&&!records&&!o.returned&&'暂未查到这笔订单的售后记录。',
      o.options?.length?guide:o.status==='unpaid'?'尚未确认收款，可在订单详情取消预订。已线下付款请先联系商家。':'如需进一步处理，请点「转人工」。'].filter(Boolean).join('\n')
  }
  return intro+(o.pickupText?o.pickupText+'。':'')+(o.qualityNotice?o.qualityNotice:o.pickup?.late||o.pickup?.transfer||o.pickup?.cash?'请联系门店或商家处理。':o.blocked?'门店上报异常，暂缓交付，请等待商家通知。':o.groupText?(o.groupState||({unpaid:'待确认收款',paid:'待分货',ready:'待提货',cancel:'已取消',done:'已完成提货'})[o.status]||'')+' · '+o.groupText:status[o.status])+
    `\n${['unpaid','cancel'].includes(o.status)?'订单金额':'实付'} ${price(['unpaid','cancel'].includes(o.status)?o.sum:o.paid)} · 自提日期 ${o.pickupDay||o.date}\n`+
    (where?pointText(where):o.store+' · '+(o.address||'地址待确认')+'，门店状态有变化，请转人工核实。')
}
function productText(p,hasStore){
  const info=p.specs.map(s=>{
    const label=s.size?`每${s.label} ${s.size}${p.unit}`:`每${s.label}`
    return label+'，'+price(s.price)+(p.tracked&&hasStore?'，最多可订 '+s.max+s.label:'')
  }).join('\n')
  const stock=!hasStore?'暂未开放自提门店':!p.specs[0].max?'暂不可订':p.tracked?'可用 '+p.available+p.unit:'按单采购，可预订，数量需向商家确认'
  return p.name+' · '+stock+'\n'+info
}
function productsFor(q,products){
  const hits=products.filter(p=>q.includes(normal(p.name)))
  if(/鸡蛋/.test(q)&&!hits.some(p=>p.id==='egg'))hits.push(...products.filter(p=>p.id==='egg'))
  if(/鸭蛋/.test(q)&&!hits.some(p=>p.id==='duckegg'))hits.push(...products.filter(p=>p.id==='duckegg'))
  if(!hits.length)for(const [re,key] of [[/鸡肉|只鸡|鸡多|鸡咋|公鸡|母鸡/,'chicken'],[/鸭肉|只鸭|鸭多|鸭咋/,'duck']]){
    if(re.test(q))hits.push(...products.filter(p=>p.id===key))
  }
  return hits.filter(p=>!hits.some(other=>p!==other&&normal(other.name).includes(normal(p.name))))
}
// 对没有命中业务词的口语问法，用本机字符二元组 TF-IDF 近邻检索。
// 区分度低的问法交给常见问题或人工，模型只选查询类型，事实仍取商城数据。
const examples={
  stock:['还剩几板','还有得卖吗','还能买到不','有现货吗','可不可以订','能预定吗','现在卖啥价','啥价钱','有啥包装','盒里装几个','一共装多少','有几个装的','现在啥价','还有没有货'],
  pickup:['去哪领','在哪里领东西','在哪儿领','我上哪去拿','去什么地方拿','啥时候可以去拿','什么时候能去拿','几点钟关门','几点钟开门','哪个地方领','店铺在哪儿','几点下班'],
  progress:['我的东西到哪了','我的货到没','我的东西送到了没','可以去拿了吗','现在到哪一步了','到店没','收到款了吗','我的预定怎么样了','配送到哪了','准备好了吗','我的东西备好没'],
  after:['碎了两个怎么办','收到是坏的怎么办','想把东西退掉','能不能换一下','给我补几个','少了两枚','包装烂了怎么办','我想退掉','收到的东西不对','收到的货不对','申请赔付','退回的钱到账了吗']
}
const chars=x=>new Set(Array.from({length:x.length-1},(_,i)=>x.slice(i,i+2)))
const corpus=Object.entries(examples).flatMap(([intent,phrases])=>phrases.map(p=>({intent,x:chars(p)})))
const tf=new Map()
for(const d of corpus)for(const pair of d.x)tf.set(pair,(tf.get(pair)||0)+1)
const weight=p=>Math.log((1+corpus.length)/(1+(tf.get(p)||0)))**2
const size=x=>[...x].reduce((s,p)=>s+weight(p),0)
function classify(q){
  const x=chars(q.replace(/请问|你好|您好|麻烦问下|想问一下/g,''))
  if(x.size<2||x.size>45)return ''
  const scores={}
  for(const d of corpus){
    const common=[...x].filter(p=>d.x.has(p))
    if(common.length<2)continue
    const sim=size(common)/Math.sqrt(size(x)*size(d.x))
    scores[d.intent]=Math.max(scores[d.intent]||0,sim)
  }
  const [first,second]=Object.entries(scores).sort((a,b)=>b[1]-a[1])
  return first&&first[1]>=.58&&first[1]-(second?.[1]||0)>.12?first[0]:''
}
function quoteLine(p,q){
  const match=q.match(/([一二两三四五六七八九十]|\d{1,4})(盒|盘|袋|箱|枚|只|包|斤|个|板)/)
  if(!match||!/价|多少|钱|合计|总共/.test(q))return ''
  const n=Number(match[1])||'零一二三四五六七八九十'.indexOf(match[1].replace('两','二'))
  const specs=p.specs.filter(s=>s.label===match[2])
  if(n<2||specs.length!==1||q.match(/([一二两三四五六七八九十]|\d+)(盒|盘|袋|箱|枚|只|包|斤|个|板)/g)?.length!==1)return ''
  const s=specs[0]
  return `\n按标价算，${n}${s.label}共 ${price(n*s.price)}。`+(s.max<n?'当前数量不足。':'')
}
function answer({text,info,faqs,context={},selected=0,store=0,product='',browse}){
  const q=normal(text),{orders,stores,today,end}=info
  const out=(reply,more={})=>({text:reply,context:{},...more})
  if(/转人工|找人工|人工客服|人工服务|联系商家|真人客服|找老板|^人工$/.test(q))return out('已转交商家，回复会显示在这里。请留下问题，不要发送付款密码或提货码。',{handoff:true})
  if(/密码|验证码|提货凭证/.test(q))return out('请勿在聊天中发送密码或验证码。提货凭证仅在自己的订单详情里查看。')
  const number=q.match(/xl\d+/i)?.[0].toUpperCase()
  const requested=number?orders.find(o=>o.no===number):orders.find(o=>o.id===selected)
  if((number||selected)&&!requested)return out('当前身份下未找到这笔订单。请在下单的浏览器或微信账号中打开「我的订单」，从订单详情咨询。')
  const hint=classify(q)
  const after=hint==='after'||/能不能退|可以退|可以换|能换吗|退了没|蛋碎|售后|退货|退款|退钱|换货|补发|损坏|破了|破损|打碎|坏了|漏发|少发|退换|退差价|能退|怎么退/.test(q)
  const pickup=hint==='pickup'||/谁家拿|在哪儿取|哪里取|什么时候拿|什么时候取|啥时候拿|时间地点|提取地点|自提|提货|取货|在哪里拿|在哪取|地址|门店|营业|几点|取餐|在哪里提|到哪拿|哪儿拿|哪里拿|在哪拿/.test(q)
  const progress=number||hint==='progress'||/订单|我的单|这单|这笔|取货码|提货码|二维码|到货了吗|到店了吗|分货|我的货|发货|核销|拿了吗|到了吗|取消预订|进度|到没到|发了吗|我的预订/.test(q)
  if(/团购|开团|参团|成团|截单|团价|拼团/.test(q)&&!after&&!number){
    if(requested?.groupId)return out(orderText(requested,stores,false),{context:{order:requested.id},order:requested.no})
    const deals=info.campaigns||[]
    if(!deals.length)return out('目前没有可参加的团购。已有订单请在「我的订单」查看进度和退款记录。')
    return out(deals.slice(0,3).map(g=>g.title+' · '+(g.open?'已收款 '+g.paid+'/'+g.min+' 份':g.start.replace('T',' ')+' 开团')+'，每人限 '+g.limit+' 份，'+g.end.replace('T',' ')+' 截单，'+g.pickup.replace('T',' ')+' 起提货。\n'+g.items.map(x=>x.name+' '+price(x.price)+'/'+x.label+'（余 '+x.max+' 份）').join('、')).join('\n')+'\n请在选购页参加，逾期未收款会释放预占。')
  }
  const specific=productsFor(q,info.products)
  const named=stores.filter(p=>q.includes(normal(p.name)))
  if(progress||after||pickup&&(requested||context.order||/我的|我在|我去/.test(q))&&!named.length){
    const o=requested||orders.find(o=>o.id===context.order)||(orders.length===1?orders[0]:null)
    if(o){
      let text=orderText(o,stores,after)
      if(/取消/.test(q))text+=o.status==='unpaid'?'\n未付款时可在订单详情取消预订。':'\n如需取消，请联系商家核实。'
      return out(text,{context:{order:o.id},order:o.no})
    }
    if(!orders.length&&progress)return out('当前身份下没有可查询的订单。请使用原下单的浏览器或微信账号查看，不能凭手机号或提货码代查。')
    if(after&&!orders.length)return out(guide)
    if(orders.length>1)return out((after?guide+'\n':'')+'您有多笔订单，请在上方选择要查询的订单，再问我进度或售后。')
  }
  if(pickup||named.length){
    const chosen=named.length?named:/哪些|全部|所有|有几|哪几/.test(q)?stores:stores.filter(s=>s.id===store)
    if(!stores.length)return out('暂无开放的自提门店，请联系商家。')
    const points=chosen.length?chosen:stores
    const date=dateFor(q,today,info.date)
    if(!valid(date)||date<today||date>end)return out(`请指定 ${today} 至 ${end} 的自提日期，特殊营业安排请转人工确认。`)
    return out(`${date} 可选自提点\n`+points.slice(0,10).map(pointText).join('\n\n')+
      '\n请等门店确认到货再出发，已下单的顾客可选择订单查询进度。')
  }
  const stock=hint==='stock'||/一箱|一包|一袋|几斤|几只|几盒|几盘|几件|有现货|卖啥价|还有没|几种装|还有几|有多少|几块钱|几袋|多少盒|多少斤|多少一|价钱|价位|有多少|卖多少|怎么定价|几元|价格|多少钱|好多钱|咋卖|怎么卖|单价|库存|有货|还有吗|有无|卖完|规格|包装|一盒|一盘|散装|多少枚|多少个|一斤|一只|能买|几枚|能订|可订|还有多少|商品|价目|卖什么|几块|多钱|有啥|卖啥|有哪些|几钱|有卖/.test(q)
  const follow=hint==='stock'||/^那|^还有|呢$|多少|^几|能买|能订|怎么卖|规格|库存|价格|一盒|包装|一盘|散装|明天|后天/.test(q)
  const target=product||context.product
  const listAll=/全部商品|所有商品|商品价格|价格表|商品库存|包装规格|价目|有哪些商品|卖什么/.test(q)
  const namedOnly=specific.some(p=>normal(p.name)===q)
  const typedProduct=q.replace(/请问|一下|你们|有没有|还有|有卖|有|吗$|呢$|多少钱|价格|库存|多少一斤|怎么卖|多钱|今天|明天|后天|那|么|了/g,'')
  const another=!specific.length&&/^[\u4e00-\u9fff]{2,8}$/.test(typedProduct)&&!/(几|多少|商品|包装|规格|盘|箱|盒|袋|散装|价格表|可订|一斤|来点|现货|价位|库存|还有|还有没|哪些|卖啥|卖什么|查|单价|整件|一只|一枚|一件|一份|一个|几只|怎么买|能买|能订|块钱|货吗|肉类|家禽|蛋类)/.test(typedProduct)
  const unknownName=another&&/^(?:请问)?(?:你们)?(?:还有|有卖|有没有|有).+吗$|^那.+呢$|多少钱|怎么卖/.test(q)&&!listAll
  if(unknownName&&!info.products.some(p=>p.category&&q.includes(normal(p.category)))&&!retrieve(q,faqs))return out('没有匹配到在售商品，请核对商品全名，也可以点「转人工」确认。')
  if(stock||namedOnly||follow&&(specific.length||target)||specific.length&&/有没有|有吗|能不能买|能不能订|可以买吗|^有.+吗$|卖不卖|有卖/.test(q)){
    const priorDate=context.product&&follow&&!specific.length&&(!product||product===context.product)&&context.date>=today?context.date:info.date
    const date=dateFor(q,today,priorDate)
    if(!valid(date)||date<today||date>end)return out(`请指定 ${today} 至 ${end} 的自提日期，也可以说“明天”或“后天”。`)
    const {products}=date===info.date?info:browse(date)
    const selectedItems=productsFor(q,products)
    let chosen=selectedItems.length?selectedItems:(product||!listAll&&follow)?products.filter(p=>p.id===target):[]
    const category=products.filter(p=>p.category&&q.includes(normal(p.category)))
    if(!chosen.length&&category.length)chosen=category

    if(!products.length)return out('暂时没有上架商品，请稍后再来或转人工咨询。')
    if(!chosen.length&&!listAll&&q.length>5&&!/查价格|查库存|包装|怎么卖/.test(q))return out('还不能确认您想问哪件商品。请告诉我商品全名，或点「转人工」。在售商品有 '+products.slice(0,10).map(p=>p.name).join('、')+'。')
    if(!chosen.length)chosen=products
    const rows=chosen.slice(0,8).map(p=>productText(p,stores.length)+(chosen.length===1&&stores.length?quoteLine(p,q):''))
    const extra=chosen.length>8?'\n以上为前 8 款，更多请按商品名咨询。':''
    return out(`${date} 自提 · 当前报价\n`+rows.join('\n\n')+extra+'\n\n各规格共用库存，不能叠加。普通预订不锁库存，团购以活动规则为准，请以提交时核验的商品和包装余量为准。',{context:chosen.length===1?{product:chosen[0].id,date}: {}})
  }
  const faq=retrieve(q,faqs)
  if(faq)return out(faq)
  if(/^(你好|您好|在吗|在不在|嗨|哈喽|在不|你好呀|hello|hi)$/.test(q))return out('您好，我是乡里鲜 AI 客服。可以问我商品、价格、库存、自提点、订单进度和售后，也可随时转人工。')
  if(/^(谢谢|感谢|好的|谢谢你|好)$/.test(q))return out('不客气，有需要随时问我。')
  return out('这个问题目前没有可靠的答复。请点「转人工」，商家会在这里继续回复。',{unknown:true})
}
export {answer,retrieve,classify}

