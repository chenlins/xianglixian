import {km,minutes,sourceNames,etaFor} from './routing.js'
import {dateStr,shift,stages} from './domain.js'
import {buildLedger,summarize} from './profit.js'
import {tripOf,tripNo} from './delivery.js'
import {network,warehouseName,areaName,localStock} from './network.js'
const find=(rows,id)=>rows.find(r=>r.id===id)
const options=(rows,id,h)=>rows.map(w=>`<option value="${w.id}" ${w.id===id?'selected':''}>${h(w.name)}</option>`).join('')
export const whField=(db,h,id=1)=>db.network?`<label class="field">操作仓库<select name="wh">${options(db.network.warehouses,id,h)}</select></label>`:''
const button=(code,label,style='link')=>`<button type="button" class="${style}" data-nw="${code}">${label}</button>`
const tabs={companies:'公司汇总',setup:'仓库与区域',stock:'分仓库存',moves:'调拨记录',orders:'发货清单',profit:'仓配利润'}
let ui
export async function mountNetwork({db,book,esc:h,money,table,csv,panel,drawer,icon,commit,warn,go,msg,no}){
  const view=document.querySelector('#view'),bar=document.querySelector('#nwActions')
  const today=dateStr(),demo=book.startsWith('demo')
  if(ui?.book!==book)ui={book,tab:'companies',from:shift(today,-29),to:today,wh:0,q:'',kind:'',status:''}
  const {warehouses,areas,moves}=network(db)
  const wh=id=>h(warehouseName(db,id)),area=id=>h(areaName(db,id)),m=n=>money(n,true)
  const amount=x=>m(Math.round(x.qty*x.cost))
  const stocks=localStock(db)
  const totals=items=>'<div class="ptTotal">'+items.map(([name,value,more])=>`<div>${name}<strong>${value}</strong>${more||''}</div>`).join('')+'</div>'
  const row=cells=>'<tr>'+cells.map(x=>'<td>'+x+'</td>').join('')+'</tr>'
  const note=t=>'<small class="ptNote">'+t+'</small>'
  const foot=t=>'<div class="nwFoot">'+t+'</div>'
  const filter=()=>`<select aria-label="按仓库筛选" name="warehouse"><option value="0">全部仓库</option>${options(warehouses,ui.wh,h)}</select>`
  const range=()=>`<form class="nwFilter" data-nw-form="range"><input aria-label="开始日期" type="date" name="from" value="${ui.from}" required> 至 <input aria-label="结束日期" type="date" name="to" value="${ui.to}" required><button>查询</button>${button('week','7 天')+button('month','30 天')}</form>`
  const inRange=x=>x.date>=ui.from&&x.date<=ui.to
  const home=book==='demo'?'/':'/'+book
  const link=(i,label)=>`<a target="_blank" rel="noopener" href="http://127.0.0.1:${+location.port+i}${home}">${label} ↗</a>`
  const main=async()=>{
    view.innerHTML='<div class="blank">正在核对各公司经营数据…</div>'
    const r=await fetch('/companies?'+new URLSearchParams({book,from:ui.from,to:ui.to}),{cache:'no-store'})
    const report=await r.json()
    if(!r.ok)throw Error(report.error)
    if(!view.isConnected)return
    const {rows,combined:all}=report,current=find(rows,book)
    const head=['公司 / 账本','订单','净销售额','采购成本','包装','配送','门店费用','净利润','经营净流入','期末资金','当前应收','当前应付','当前库存成本']
    const values=x=>[x.orders,...['sales','purchase','packaging','delivery','fees','profit','cashflow','closing','expected','due','stock'].map(k=>x[k]/100)]
    function companies(){
      const body=[...rows,{...all,name:'合计'}].map(c=>row([
        (c.id&&c.id!==book?button('open:'+c.id,h(c.name)):`<b>${h(c.name)}</b>`)+note(c.id?(c.id===book?'当前 · ':'')+c.id+' · '+c.stores+' 店':'共 '+rows.length+' 家'),
        c.orders,...values(c).slice(1).map((v,i)=>i===5?'<b class="'+(v<0?'neg':'nwGain')+'">'+m(Math.round(v*100))+'</b>':m(Math.round(v*100)))]))
      return range()+table(head,body,'nwCompanies')+
        foot('按交付日汇总已完成订单和退款，独立支出按登记日计入。未核销收入暂不计入利润。资金按流水日期统计，库存与往来为当前值。'+
        ' 仅合计同一环境，各公司之间未抵销内部交易。')+
        '<div class="nwFilter">'+button('companyCSV','导出汇总表','')+button('rename','修改当前公司名称','')+button('team','员工权限','')+button('books','账本与备份','')+'</div>'
    }
    function setup(){
      return '<div class="nwFilter"><b>发货仓库</b>'+button('warehouse','新增仓库')+'</div>'+
        table(['仓库','地址','在库批次','库存成本','操作'],warehouses.map(w=>{
          const s=stocks.filter(x=>x.wh===w.id)
          return row([h(w.name)+(w.id===1?note('历史库存归属仓'):''),h(w.address)||'—',s.length,m(s.reduce((n,x)=>n+Math.round(x.qty*x.cost),0)),button('warehouse:'+w.id,'编辑')+'　'+button('stock:'+w.id,'查库存')])
        }))+'<div class="nwFilter"><b>配送区域</b>'+button('area','新增区域')+'</div>'+
        table(['区域','门店','地址关键词','发货优先顺序','操作'],areas.map(a=>row([h(a.name),a.stores.map(i=>h(find(db.stores,i)?.name)).join('、')||'按地址匹配',h(a.keywords)||'—',a.priority.map(wh).join(' → '),button('area:'+a.id,'编辑')])) )+
        foot('先按绑定门店，再按门店地址、顾客小区的最长关键词匹配。未匹配时按仓库列表顺序尝试。整单商品和包装须在同一仓备齐，已授权预售的缺口按采购单补货。')
    }
    function stock(){
      const lines=stocks.filter(x=>(!ui.wh||ui.wh===x.wh)&&(!ui.kind||ui.kind===(x.material?'material':'goods'))&&(x.name+x.batch).includes(ui.q))
      return `<form class="nwFilter" data-nw-form="filter">${filter()}<select name="kind" aria-label="库存类型"><option value="">商品与耗材</option><option value="goods" ${ui.kind==='goods'?'selected':''}>商品</option><option value="material" ${ui.kind==='material'?'selected':''}>包装耗材</option></select><input name="q" value="${h(ui.q)}" placeholder="商品、耗材或批次"><button>搜索</button>${button('inventory','商品入库')+button('materials','耗材入库')}</form>`+
        table(['仓库','名称 / 批次','结存','预占','可调拨','有效期','进价','库存成本','操作'],lines.map(x=>row([wh(x.wh),h(x.name)+note(h(x.batch)),x.qty+' '+h(x.unit),+(x.qty-x.free).toFixed(3),x.stopped?0:x.free,x.expiry||'—',m(x.cost),amount(x),x.stopped||(!x.free?'已预占':button('transfer:'+stocks.indexOf(x),'调拨'))])))+
        foot('当前筛选共 '+lines.length+' 个仓内批次，库存成本 '+m(lines.reduce((n,x)=>n+Math.round(x.cost*x.qty),0))+'。耗材预占按先进先出展示。')
    }
    function history(){
      return '<div class="nwFilter">'+filter()+'<span>显示全部日期的已完成调拨</span></div>'+
        table(['调拨单 / 日期','调出仓','调入仓','商品 / 批次','数量','调拨成本','备注'],moves.filter(x=>!ui.wh||[x.from,x.to].includes(ui.wh)).map(x=>{
          const l=x.material?find(db.supplyMoves,x.lot):find(db.lots,x.lot),p=x.material?find(db.materials,l.material):find(db.products,l.kind)
          return row(['DB'+x.id+note(x.date),wh(x.from),wh(x.to),h(p.name)+note(h(l.batch||'耗材 #'+l.id)),x.qty+' '+h(p.unit),m(Math.round(x.qty*l.cost)),h(x.note)])
        }))+foot('调拨在同一公司内即时出入库，按原批次成本转移，不产生采购应付和资金流水。更正时可执行反向调拨。')
    }
    const filtered=()=>db.orders.filter(o=>inRange(o)&&(!ui.wh||ui.wh===(o.wh??1))&&(!ui.status||ui.status===o.status))
    function orders(){
      const list=filtered()
      return range()+`<div class="nwFilter">${filter()}<select name="status" aria-label="订单状态"><option value="">全部状态</option>${Object.entries(stages).map(([v,k])=>`<option value="${v}" ${ui.status===v?'selected':''}>${k}</option>`).join('')}</select>${button('next','未来 7 天')+button('packing','导出发货明细')+button('maps','地图与路线')+button('fleet','配送管理')+button('orders','订单管理')}</div>`+
        table(['订单 / 交付日','区域','发货仓 / 选仓单程参考','自提门店','商品','车次 / 到店','状态'],list.map(o=>{
          const t=tripOf(db,o)
          return row([no(o)+note(o.date),area(o.area),wh(o.wh)+(o.routeQuote?note(sourceNames[o.routeQuote.source]+' · '+km(o.routeQuote.meters)+' km · '+minutes(o.routeQuote.seconds)+' 分钟 · '+m(o.routeQuote.cost)):''),h(find(db.stores,o.store)?.name),h(o.lines.map(l=>l.name+' '+l.qty+l.unit).join('、')),t?tripNo(t)+note(etaFor(t,o.store)):'—',stages[o.status]])
        }))
    }
    function profit(){
      const ledger=buildLedger(db).filter(inRange)
      function group(key,items){
        return table([key==='area'?'配送区域':'发货仓','订单','净销售额','采购成本','包装','配送','门店费用','报损及其他','净利润'],items.map(x=>{
          const a=summarize(ledger.filter(l=>(l.order?(key==='area'?l.order.area||0:l.order.wh||1):-1)===x.id))
          return row([h(x.name),a.orders,...[a.net,a.purchase,a.packaging,a.delivery,a.commission+a.pickup,a.writeOff+a.other,a.profit].map(m)])
        }))
      }
      const extra={id:-1,name:'未归属订单费用'}
      return range()+group('wh',[...warehouses,extra])+group('area',[...areas,{id:0,name:'未分区'},extra])+foot('两张表分别按仓库、区域拆解当前公司利润，不能相加。调拨不计费用，退款和各项分摊沿用成本利润口径。')
    }
    function draw(){
      const active=ui.tab
      const total=active==='companies'?all:current
      bar.innerHTML=button('refresh',icon('RefreshCw',16)+'刷新','')+button('create',icon('Plus',16)+'新增公司','primary')
      view.innerHTML=`<section class="ptDesk nwDesk"><div class="nwTop"><label>${demo?'演示':'正式'} · 当前公司 <select aria-label="当前公司" name="company">${options(rows,book,h)}</select></label><div>${link(1,'用户端')} ${link(2,'门店端')} ${!demo?button('access','门店访问码'):''}</div></div>
        ${totals([[active==='companies'?'汇总净利润':'本公司净利润',m(total.profit),ui.from+' 至 '+ui.to],['净销售额',m(total.sales),total.orders+' 笔已完成订单'],['期末资金',m(total.closing),'经营净流入 '+m(total.cashflow)],['库存成本',m(total.stock),total.warehouses+' 个仓库 · '+total.stores+' 家门店']])}
        <div class="ptTabs">${Object.entries(tabs).map(([k,t])=>button('tab:'+k,t,k===active?'ptActive':'')).join('')}</div>
        ${({companies,setup,stock,moves:history,orders,profit})[active]()}</section>`
    }
    function switchTo(id){
      if(!find(rows,id)||book===id)return
      localStorage.xlxBook=id
      location.reload()
    }
    const field=(name,label,value='',max=40,required=false)=>`<label class="field">${label}<input name="${name}" maxlength="${max}" value="${h(value)}" ${required?'required':''}></label>`
    const save=(action,p,id)=>commit({op:'network',action,p,id},action==='transfer'?'调拨完成，两仓库存已更新':'仓配设置已保存')
    function edit(action){
      const create=action==='create'
      panel(create?'新增公司':'修改公司名称',field('name','对外显示的公司简称',create?'':current.name,32,true)+foot(create?'新公司使用独立空账本。创建后在当前公司下拉框切换。':'用户端和门店端将显示新名称。'),async v=>{
        try{
          const r=await fetch('/companies',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({book,action,ver:current.ver,name:v.name})})
          const result=await r.json()
          if(!r.ok)throw Error(result.error)
          drawer.close()
          if(!create)return location.reload()
          ui.tab='companies';go('network');msg('已新增 '+result.name)
        }catch(e){warn(e.message)}
      },create?'确认创建':'保存')
    }
    function editArea(id){
      const a=find(areas,id)||{stores:[],priority:[1]}
      panel('配送区域',field('name','区域名称',a.name,40,true)+field('keywords','地址关键词（用逗号或空格分隔）',a.keywords,240)+
        '<h3>发货优先顺序</h3><div class="formgrid">'+warehouses.map((w,i)=>`<label class="field">${i?'备选仓 '+i:'首选仓'}<select name="priority" ${i?'':'required'}>${i?'<option value="">不使用</option>':''}${options(warehouses,a.priority[i],h)}</select></label>`).join('')+'</div><h3>绑定自提门店</h3>'+
        db.stores.map(s=>{
          const other=areas.find(r=>r.id!==id&&r.stores.includes(s.id))
          return `<label class="nwCheck"><input type="checkbox" name="store" value="${s.id}" ${other?'disabled':a.stores.includes(s.id)?'checked':''}>${h(s.name)} ${other?' · 已绑定 '+h(other.name):''}</label>`
        }).join(''),(v,f)=>{
          const data=new FormData(f)
          return save('areas',{name:v.name,keywords:v.keywords,stores:data.getAll('store').map(Number),priority:data.getAll('priority').filter(Boolean).map(Number)},id)
        })
    }
    function transfer(x){
      if(warehouses.length<2)return warn('请先在「仓库与区域」新增调入仓')
      panel('仓库调拨',`<p>${h(x.name)} · ${h(x.batch)}</p><p>从 <b>${wh(x.wh)}</b> 调出，可用 ${x.free} ${h(x.unit)}</p><div class="formgrid">
        <label class="field">调入仓<select name="to">${options(warehouses.filter(w=>w.id!==x.wh),0,h)}</select></label>
        <label class="field">数量（${h(x.unit)}）<input type="number" required name="qty" min="${x.material?1:0.001}" max="${x.free}" step="${x.material?1:0.001}"></label></div>`+
        field('note','经办说明','',180)+foot('确认后立即更新两仓库存，原批次、质检、进价和有效期保持不变。'),v=>save('transfer',{material:x.material,lot:x.lot,from:x.wh,to:+v.to,qty:+v.qty,note:v.note}),'确认调拨')
    }
    function handle(e){
      const code=e.target.closest('[data-nw]')?.dataset.nw
      if(!code)return
      const [key,arg]=code.split(':'),id=+arg||undefined
      if(key==='tab'){ui.tab=arg;return draw()}
      if(key==='refresh')return document.querySelector('[data-act=reload]').click()
      if(key==='open')return switchTo(arg)
      if(key==='next'){ui.from=today;ui.to=shift(today,6);return go('network')}
      if(key==='packing'){
        const data=filtered().filter(o=>['paid','packed'].includes(o.status)).flatMap(o=>o.lines.map(l=>{
          const t=tripOf(db,o)
          return [warehouseName(db,o.wh),areaName(db,o.area),find(db.stores,o.store)?.name,o.date,no(o),stages[o.status],t?tripNo(t):'',l.name,l.batch||'待配',l.qty,l.unit,l.pack?.count||'',l.pack?.label||'']
        }))
        if(!data.length)return warn('当前筛选没有待分货或待提货的订单')
        return csv([['仓库','区域','门店','交付日','订单','状态','车次','商品','批次','基础数量','单位','包装数','规格'],...data],'发货明细')
      }
      if(key==='companyCSV')return csv([head,...rows.map(c=>[c.name,...values(c)]),['合计',...values(all)]],'公司汇总')
      if(['inventory','materials','maps','fleet','orders','team','books'].includes(key))return go(key)
      if(['create','rename'].includes(key))return edit(key)
      if(key==='stock'){ui.wh=id;ui.tab='stock';ui.q=ui.kind='';return draw()}
      if(key==='access')return fetch('/access/'+book).then(r=>r.json()).then(r=>panel('当前公司门店访问码',r.stores.map(x=>'<p>'+h(x.name)+'　'+h(x.access)+'</p>').join('')||'暂无使用访问码的正式门店')).catch(()=>warn('读取失败'))
      if(key==='warehouse'){
        const w=find(warehouses,id)
        return panel(id?'修改仓库':'新增仓库',field('name','仓库名称',w?.name,40,true)+field('address','仓库地址',w?.address,160),v=>save('warehouses',v,id))
      }
      if(key==='area')return editArea(id)
      if(key==='transfer')return transfer(stocks[+arg])
      if(['week','month'].includes(key)){ui.from=shift(today,key==='week'?-6:-29);ui.to=today;go('network')}
    }
    view.onclick=bar.onclick=handle
    view.onchange=e=>{
      const {name,value}=e.target
      if(name==='company')return switchTo(value)
      if(name==='warehouse')ui.wh=+value
      else if(['status','kind'].includes(name))ui[name]=value
      else return
      draw()
    }
    view.onsubmit=e=>{
      e.preventDefault()
      const v=Object.fromEntries(new FormData(e.target))
      if(e.target.dataset.nwForm==='range'){
        if(v.from>v.to)return warn('请核对开始和结束日期')
        ui.from=v.from;ui.to=v.to;go('network')
      }else{ui.q=v.q.trim();draw()}
    }
    draw()
  }
  try{await main()}catch(e){if(view.isConnected){view.textContent='暂时无法加载公司资料';warn(e.message)}}
}
