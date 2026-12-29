import {panel,book,$,h,btn,time,show,warn} from './portal.js'
const modes={auto:'AI 接待中',waiting:'等待人工回复',staff:'商家接待中'}
const who={customer:'我',bot:'AI 客服',staff:'商家',system:'服务提示'}
const quick=['商品价格','包装规格','查库存','自提时间和地点','订单进度','退换货售后']
function openChat({request,store,data,orderId=0,product=''}){
  const choices=[{value:'',label:'综合咨询 · '+(data.stores.find(s=>s.id===store)?.name||'全部门店')},
    ...data.orders.map(o=>({value:'o'+o.id,label:o.no+' · '+o.store})),
    ...data.products.map(p=>({value:'p'+p.id,label:p.name+' · 商品咨询'}))]
  const initial=orderId?'o'+orderId:product?'p'+product:''
  show('乡里鲜客服',`<div class="chatThread" role="log" aria-live="polite"></div>`,
    `<div class="chatHead"><span id="chatMode">连接中…</span>${btn('human','转人工','text')}</div>
    <select aria-label="选择咨询商品或订单" id="chatScope">${choices.map(c=>`<option value="${h(c.value)}" ${initial===c.value?'selected':''}>${h(c.label)}</option>`).join('')}</select>
    <div class="chatQuick">${quick.map((q,i)=>btn('suggest:'+i,q)).join('')}</div>
    <div class="chatLine"><input autocomplete="off" name="question" id="chatInput" aria-label="咨询内容" maxlength="500" placeholder="例如，鸡蛋一盒多少钱？"><button class="solid">发送</button></div>`,'chat')
  const box=$('.chatThread'),scroll=box.parentElement,field=$('#chatInput'),scope=$('#chatScope')
  let seq=0,last=0,rows=[],more=false,pending=null
  const alive=()=>panel.open&&box.isConnected
  const timer=setInterval(()=>{
    if(!alive())return clearInterval(timer)
    if(!document.hidden&&(!pending||pending.failed))call('read').catch(e=>{if(alive())warn(e)})
  },3000)
  panel.addEventListener('close',()=>clearInterval(timer),{once:true})
  function display(data,earlier){
    const old=scroll.scrollHeight,top=scroll.scrollTop
    if(earlier){rows=data.messages.concat(rows);more=data.more}
    else{
      const keep=data.messages.length&&rows.some(m=>m.id===data.messages[0].id)
      rows=(keep?rows.filter(m=>m.id<data.messages[0].id):[]).concat(data.messages)
      if(!keep)more=data.more
      last=data.last
    }
    if(!earlier){
      localStorage['xlx-'+book+'-chatRead']=last
      $('.chatEntry')?.classList.remove('newReply')
    }
    $('#chatMode').textContent=modes[data.mode]
    $('[data-do="human"]').disabled=data.mode!=='auto'
    $('.chatQuick').hidden=data.mode!=='auto'
    box.innerHTML=(more?btn('earlier','查看更早消息','text'):`<div class="chatWelcome"><b>您好，有什么想问的？</b><p>我可以查商品、提货和您的订单。可随时转人工，请勿发送密码或提货码。</p></div>`)+rows.map(m=>`<div class="msg ${m.sender}"><small>${who[m.sender]}　${time(m.created)}${m.sender==='customer'&&m.orderNo?' · '+h(m.orderNo):''}</small><div>${h(m.text)}</div></div>`).join('')
    scroll.scrollTop=earlier?top+scroll.scrollHeight-old:scroll.scrollHeight
  }
  async function call(action,value=''){
    const text=value.trim(),n=++seq
    const sending=action==='send'||action==='human'
    if(action==='send'&&!text)throw Error('请先输入问题')
    const ref=scope.value,earlier=action==='earlier'
    const args={action:earlier?'read':action,text,store,orderId:ref[0]==='o'?+ref.slice(1):0,product:ref[0]==='p'?ref.slice(1):''}
    if(earlier)args.before=rows[0]?.id
    if(sending){
      const key=JSON.stringify(args)
      if(pending?.key!==key)pending={key,nonce:crypto.randomUUID()}
      pending.failed=false;args.nonce=pending.nonce
    }else args.last=last
    let result
    try{result=await request('chat',args)}catch(e){if(pending)pending.failed=true;throw e}
    if(!alive()||n!==seq)return
    if(sending){pending=null;if(action==='send'&&field.value.trim()===text)field.value=''}
    if(!result.unchanged)display(result,earlier)
    if(!pending?.failed)$('#error').textContent=''
  }
  return {load:()=>call('read'),send:text=>call('send',text),human:()=>call('human'),suggest:i=>call('send',quick[i]),earlier:()=>call('earlier')}
}
export {openChat}

