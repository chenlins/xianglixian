import {post,stamp} from './session.js'
import {charges,emptyMotor,modes,fees,vehicleKinds} from './motor.js'
import {fundPicker} from './cashdesk.js'
import {financeDay,fundState} from './funds.js'
import {tripNo} from './delivery.js'

const by=(xs,id)=>xs.find(x=>x.id===+id)
const sum=(xs,f)=>xs.reduce((a,x)=>a+f(x),0)
const km=n=>(n/1000).toFixed(3).replace(/\.?0+$/,'')+' km'
const btn=(k,s,c='link')=>`<button type="button" data-motor="${k}" class="${c}">${s}</button>`
const tr=xs=>'<tr>'+xs.map(s=>'<td>'+s+'</td>').join('')+'</tr>'
const sm=x=>'<small class="mtSub">'+x+'</small>'
const tabs={due:'司机结算',payments:'付款与对账',vehicles:'车辆档案',fees:'车辆费用',drivers:'司机档案',runs:'车次里程'}
let ui={}
export function mountMotor({book,db,rev,esc:h,money,fen,commit,panel,drawer,table,csv,warn,msg}){
  const m=db.motor||emptyMotor(),lines=charges(db),day=financeDay(),accounts=fundState(db.funds)
  if(ui.book!==book)ui={book,tab:'due',month:'',driver:0,vehicle:0}
  const view=document.querySelector('#view'),actions=document.querySelector('#motorActions')
  const D=id=>by(m.drivers,id),V=id=>by(m.vehicles,id),T=id=>by(db.trips,id)
  const title=id=>tripNo(T(id)),amt=n=>money(n,true)
  const invoice=x=>x.receipt?.status==='ok'?'已确认':x.resolution?'已处理':x.receipt?'有异议':'待司机确认'
  const acct=(type,id)=>by(accounts.accounts,accounts.rows.find(x=>x.key===type+':'+id)?.account)?.name||'—'
  const unit={km:'公里',order:'单',trip:'趟',salary:'月'}
  const label=x=>modes[x.mode]+' · '+amt(x.rate)+' / '+unit[x.mode]
  const qty=x=>x.mode==='salary'?x.count+' 趟分摊':x.mode==='km'?km(x.meters):x.mode==='trip'?'1 趟':x.count+' 单'
  const status=x=>x.ready?x.due?x.paid?'部分结算':'待结算':'已结清':m.runs.find(r=>'r'+r.id===x.key)?.done?'待核里程':'配送中'
  const pill=(s,hot=false)=>`<span class="mtPill ${hot?'hot':''}">${s}</span>`
  const option=(id,name,v)=>`<option value="${h(id)}" ${String(id)===String(v)?'selected':''}>${h(name)}</option>`
  const opts=(xs,v)=>xs.map(x=>option(x.id,x.name,v)).join('')
  const input=(k,s,v='',attrs='')=>`<label class="field">${s}<input name="${k}" value="${h(v??'')}" ${attrs}></label>`
  const select=(k,s,inner)=>`<label class="field">${s}<select name="${k}">${inner}</select></label>`
  const moneyAttrs='type="number" step="0.01" min="0.01" max="1000000" required'
  const note=(v='',required=false)=>input('note','备注'+(required?'（必填）':''),v,'maxlength="120" '+(required?'required':''))
  const payInputs=()=>input('date','实际付款日',day,`type="date" required max="${day}"`)+fundPicker(db,h,'trip')+input('ref','付款凭证号（唯一）','','maxlength="60" required placeholder="转账流水号或自编单号"')+note()
  const form=html=>'<div class="mtForm">'+html+'</div>'
  const month=date=>!ui.month||date.startsWith(ui.month)
  const driver=id=>!ui.driver||id===ui.driver
  const vehicle=id=>!ui.vehicle||id===ui.vehicle
  const current=()=>lines.filter(x=>month(x.date)&&driver(x.driver))
  const selectedBills=()=>m.bills.filter(x=>month(x.date)&&driver(x.driver))
  const costs=()=>m.outlays.filter(x=>month(x.date)&&vehicle(x.vehicle))
  const trips=()=>m.runs.filter(x=>month(x.day)&&vehicle(x.vehicle)&&driver(x.driver))
  const run=(action,p,id,notice='已保存')=>commit({op:'motor',action,p,id},notice)
  const payAccess=(op,id)=>post('/driver/'+book,{op,id,rev})
  const tryAction=fn=>async(...args)=>{try{await fn(...args)}catch(e){warn(e.message)}}
  const linked=row=>row?row.linked?'已绑定':row.expires>Date.now()?'待绑定':'已过期':'未绑定'
  function render(){
    const tab=ui.tab,people=['due','payments','runs'].includes(tab),cars=['fees','runs'].includes(tab)
    const pending=lines.filter(x=>x.ready&&x.due)
    const disputed=m.bills.filter(x=>x.receipt?.status==='issue'&&!x.resolution)
    const metrics=[['可结算司机费用',amt(sum(pending,x=>x.due)),new Set(pending.map(x=>x.driver)).size+' 名司机 · 全部月份'],
      ['本月司机实付',amt(sum(m.bills.filter(x=>x.date.slice(0,7)===day.slice(0,7)),x=>x.amount)),'按实际付款日'],
      ['本月车辆支出',amt(sum(m.outlays.filter(x=>x.date.slice(0,7)===day.slice(0,7)),x=>x.amount)),m.vehicles.filter(v=>v.active).length+' 辆启用'],
      ['待核里程 / 异议',m.runs.filter(x=>x.done&&x.review).length+' / '+disputed.length,'全部车次与结算单']]
    const blocks=metrics.map(([k,v,s])=>`<div><span>${k}</span><strong>${v}</strong>${sm(s)}</div>`).join('')
    actions.innerHTML=btn('vehicle','新增车辆','')+btn('driver','新增司机','')+btn('outlay','登记车辆费用','primary')
    let body='',tip='',tools=''
    if(tab==='due'){
      tip='按费用归属月筛选。发车锁定计价，配送完成后可结算。已登记的工资计入成本，付款只更新资金和应付。'
      tools=btn('salary','计提月薪','')+btn('batch','多人结清','')+btn('pay','批量结算','primary')
      const rows=current().slice().reverse()
      body=table(['归属日 / 单据','司机','计价方式','计费量','应计','已付','待付','状态','操作'],rows.map(x=>tr([
        x.date+sm(x.title),h(D(x.driver).name),label(x),qty(x),amt(x.amount),amt(x.paid-(x.offset||0))+(x.offset?sm('另抵赔偿 '+amt(x.offset)):''),amt(x.due),pill(status(x),!x.ready||x.due>0),
        !x.ready&&status(x)==='待核里程'?btn('distance:'+x.key.slice(1),'核定里程'):x.ready&&x.due?btn('pay:'+x.driver,'结算'):'—'
      ])))
    }
    if(tab==='payments'){
      tip='按付款日筛选。每张付款单关联所选费用。未收到款或有差异时，由司机在小程序反馈。'
      body=table(['付款日 / 单号','司机','付款凭证','资金账户','实付','分配明细','回执状态','操作'],selectedBills().reverse().map(x=>tr([
        x.date+sm('JS'+x.id),h(D(x.driver).name),h(x.ref),h(acct('wage',x.id)),amt(x.amount),x.lines.length+' 笔',pill(invoice(x),invoice(x)==='有异议'),btn('bill:'+x.id,'核对明细')
      ])))
    }
    if(tab==='vehicles'){
      tip='排车时输入与档案一致的车牌。发车后使用实际加油凭证，计划油费保留作参考。'
      body=table(['车牌 / 标识','类型','车型 / 承运方','车次','累计轨迹与核定里程','车辆费用合计','状态','操作'],m.vehicles.map(x=>{
        const rs=m.runs.filter(r=>r.vehicle===x.id)
        return tr([h(x.name),vehicleKinds[x.kind],h(x.model||'—')+sm(h(x.provider)),rs.length,km(sum(rs,r=>r.meters)),amt(sum(m.outlays.filter(y=>y.vehicle===x.id),z=>z.amount)),pill(x.active?'启用':'停用',!x.active),
        btn('vehicle:'+x.id,'编辑')+'　'+btn('outlay:'+x.id,'记费用')+'　'+btn('costs:'+x.id,'明细')])
      }))
    }
    if(tab==='fees'){
      tip='按付款日筛选。选定车次的费用进入原车次分摊，其余计为公共运输支出。当前合计 '+amt(sum(costs(),x=>x.amount))+'。'
      body=table(['日期 / 车牌','类型','金额','加油量 / 里程表','付款凭证 / 账户','归属','备注'],costs().reverse().map(x=>tr([
        x.date+sm(h(V(x.vehicle).name)),x.kind,amt(x.amount),(x.ml?x.ml/1000+' L':'—')+sm(x.odometer?km(x.odometer):''),h(x.ref)+sm(h(acct('vehicle',x.id))),
        x.parts.length?x.parts.map(v=>title(v.trip)+' · '+amt(v.amount)).join('<br>'):'公共运输支出',h(x.note)
      ])))
    }
    if(tab==='drivers'){
      tip='司机标识用于排车，同名请加编号。对账口令单独授权本人的完整工资与付款记录，请核实身份后私下发送。'
      body=table(['司机 / 联系方式','计价','待付合计','状态','微信对账','操作'],m.drivers.map(x=>tr([
        h(x.name)+sm(h(x.phone)),label(x),amt(sum(lines.filter(y=>y.driver===x.id),y=>y.due)),pill(x.active?'启用':'停用',!x.active),
        `<span data-access="${x.id}">读取中</span>`,btn('driver:'+x.id,'编辑')+'　'+(x.active?btn('payInvite:'+x.id,'对账口令')+'　'+btn('payRevoke:'+x.id,'撤回')+'　':'')+btn('details:'+x.id,'对账明细')
      ])))
    }
    if(tab==='runs'){
      tip='里程按米保存。缺点、轨迹中断、返仓或与计划偏差明显时请核对里程表，核实前公里工资不能付款。'
      body=table(['发车日 / 车次','车辆 / 司机','装车','计划 / 实际','依据','油费 / 人工','总成本','操作'],trips().reverse().map(r=>{
        const t=T(r.id),c=t.costs
        return tr([r.day+sm(title(r.id)),h(t.vehicle)+sm(h(t.driver)),t.load.length+' 单',(t.km===null?'—':t.km+' km')+sm(r.meters?km(r.meters):'—'),
          pill(!r.done?'配送中':r.review?'待核对':r.source==='gps'?'GPS':'手工核定',r.review)+sm(h(r.note)),
          amt(c.fuel)+' / '+amt(c.labor)+sm('原估 '+amt(r.plannedFuel)+' / '+amt(r.plannedLabor)),amt(c.fuel+c.labor+c.other+c.toll),r.done?btn('distance:'+r.id,'核定里程'):'—'])
      }))
    }
    view.innerHTML=`<div class="mtStats">${blocks}</div><section class="mtSheet">
      <div class="mtTabs">${Object.entries(tabs).map(([k,s])=>btn('tab:'+k,s,tab===k?'current':'')).join('')}</div>
      <div class="mtTools">${people||cars?`<input type="month" aria-label="筛选月份" value="${ui.month}" data-filter="month">`:''}
      ${people?`<select data-filter="driver" aria-label="筛选司机"><option value="0">全部司机</option>${opts(m.drivers,ui.driver)}</select>`:''}
      ${cars?`<select data-filter="vehicle" aria-label="筛选车辆"><option value="0">全部车辆</option>${opts(m.vehicles,ui.vehicle)}</select>`:''}
      ${people||cars?btn('clear','清除筛选'):''}<span></span>${people||cars?btn('csv','导出对账表',''):''}${tools}</div>
      <p class="mtHint">${tip}</p>${body}</section>`
    if(tab==='drivers'){
      const sheet=view.querySelector('.mtSheet')
      payAccess('payBindings').then(({bindings})=>{for(const n of sheet.querySelectorAll('[data-access]'))n.textContent=linked(bindings.find(x=>x.driver===+n.dataset.access))}).catch(e=>warn(e.message))
    }
    view.querySelector('.mtSheet').onchange=e=>{
      const k=e.target.dataset.filter
      if(k){ui[k]=k==='month'?e.target.value:+e.target.value;render()}
    }
    view.querySelector('.mtSheet').onclick=actions.onclick=tryAction(click)
  }
  function edit(car,id){
    const x=by(car?m.vehicles:m.drivers,id)||{active:true}
    const pairs=(map,v)=>Object.entries(map).map(([k,s])=>option(k,s,v)).join('')
    const intro=car?'排车使用完整车牌或唯一标识。外包车需填写承运方。':'按公里单价以元 / 公里填写，固定月薪填写整月金额。调整单价仅影响以后发车，已计月薪保留原金额。'
    const fields=input('name',car?'车牌 / 唯一标识':'司机姓名 / 唯一标识',x.name,'maxlength="32" required '+(id?'readonly':''))+
      (car?select('kind','车辆类型',pairs(vehicleKinds,x.kind))+input('model','品牌车型',x.model,'maxlength="40"')+input('provider','承运方',x.provider,'maxlength="60"'):
      input('phone','联系电话',x.phone,'maxlength="32"')+select('mode','计价方式',pairs(modes,x.mode))+input('rate','单价或月薪（元）',id?x.rate/100:'',moneyAttrs))+
      select('active','状态',option('yes','启用',x.active?'yes':'no')+option('no','停用',x.active?'yes':'no'))+note(x.note)
    panel((id?'编辑':'新增')+(car?'车辆':'司机'),`<p>${intro}</p>`+form(fields),v=>{
      ui.tab=car?'vehicles':'drivers'
      return run(car?'vehicle':'driver',{...v,active:v.active==='yes',...(!car?{rate:fen(v.rate)}:{})},id)
    })
  }
  function outlay(id){
    if(!m.vehicles.length)return warn('请先新增车辆')
    const fields=select('vehicle','车辆',opts(m.vehicles,id||ui.vehicle))+select('kind','费用类型',fees.map(k=>option(k,k)).join(''))+
      input('amount','付款金额（元）','',moneyAttrs)+input('ml','加油量（升，选填）','','type="number" step="0.001" min="0"')+
      input('odometer','里程表（公里，选填）','','type="number" step="0.001" min="0"')+
      select('split','多趟分摊方式','<option value="equal">按趟均摊</option><option value="km">按核定里程</option>')+payInputs()
    panel('登记车辆费用',form(fields)+'<h3>分摊至已发车车次</h3><p>不勾选则作为公共运输支出。按里程分摊后锁定关联里程。已计入车次的项目请勿重复登记。</p><div class="mtList"></div>',(v,f)=>{
      ui.tab='fees';ui.vehicle=+v.vehicle;ui.month=''
      return run('outlay',{...v,vehicle:+v.vehicle,amount:fen(v.amount),ml:Math.round(v.ml*1000),odometer:Math.round(v.odometer*1000),trips:new FormData(f).getAll('trip').map(Number)},0,'已记车辆支出与分摊')
    },'确认已付款','',true)
    const f=drawer.querySelector('form'),box=f.querySelector('.mtList')
    function paint(){
      const kmOnly=f.elements.split.value==='km'
      box.innerHTML=m.runs.filter(r=>r.vehicle===+f.elements.vehicle.value).reverse().map(r=>`<label><input type="checkbox" name="trip" value="${r.id}" ${kmOnly&&(!r.meters||r.review)?'disabled':''}>${r.day} · ${title(r.id)} · ${h(T(r.id).driver)} · ${r.review?'待核对':r.meters?km(r.meters):'暂无里程'}</label>`).join('')||'暂无可关联车次'
    }
    f.elements.vehicle.onchange=f.elements.split.onchange=paint
    f.elements.kind.onchange=()=>{const el=f.elements.ml;el.disabled=f.elements.kind.value!=='加油';el.value=''}
    paint()
  }
  function batch(){
    const rows=current().filter(x=>x.ready&&x.due)
    const grouped=m.drivers.map(d=>({...d,rows:rows.filter(x=>x.driver===d.id)})).filter(d=>d.rows.length)
    if(grouped.length<2)return warn('请清除司机筛选并确保有两名以上可结算司机')
    panel('多人批量结清',`<p>核对 ${ui.month||'全部月份'} 已完结的待付项目。每人生成一张付款单，同一付款批次使用同一资金账户。部分付款请使用单人批量结算。</p>
      <div class="mtList">${grouped.map(d=>`<label><input type="checkbox" name="person" value="${d.id}" checked>${h(d.name)} · ${d.rows.length} 笔 <strong>${amt(sum(d.rows,x=>x.due))}</strong></label>`).join('')}</div>
      <p id="mtBatchSum"></p>${form(payInputs().replace('付款凭证号（唯一）','批次号（唯一）').replace('maxlength="60"','maxlength="40"'))}
      <p>每张凭证号自动附加司机编号。请确认所有勾选司机均已实际转账。</p>`,(v,f)=>{
      const data=chosen(f)
      ui.driver=0;ui.tab='payments';ui.month=''
      return run('batch',{...v,...data},0,'多人付款已分单记账')
    },'确认已付款','',true)
    function chosen(f){
      const selected=new FormData(f).getAll('person').map(Number)
      const list=rows.filter(x=>selected.includes(x.driver))
      return {keys:list.map(x=>x.key),amount:sum(list,x=>x.due)}
    }
    const f=drawer.querySelector('form')
    f.onchange=()=>{const x=chosen(f);f.querySelector('#mtBatchSum').textContent='本批共 '+x.keys.length+' 笔，合计 '+amt(x.amount)}
    f.onchange()
  }
  function settle(id){
    const due=current().filter(x=>x.ready&&x.due)
    const list=m.drivers.filter(x=>due.some(l=>x.id===l.driver))
    if(!list.length)return warn('没有符合条件的应付项目，请先核对里程或调整筛选月份')
    panel('批量结算司机费用',select('driver','收款司机',opts(list,id||ui.driver))+'<div class="mtList"></div><p id="mtSum"></p>'+
      form(input('amount','本次实付（元）','',moneyAttrs)+payInputs())+'<p>按归属日从早到晚抵扣，可修改实付金额部分结算。请在线下确认付款后登记，系统不会转账。</p>',(v,f)=>{
        ui.tab='payments';ui.driver=+v.driver;ui.month=''
        return run('pay',{...v,driver:+v.driver,keys:new FormData(f).getAll('item'),amount:fen(v.amount)},0,'付款及资金流水已记录')
      },'确认已付款','',true)
    const f=drawer.querySelector('form'),box=f.querySelector('.mtList')
    const count=()=>{
      const keys=new FormData(f).getAll('item'),n=sum(due.filter(x=>keys.includes(x.key)),x=>x.due)
      f.querySelector('#mtSum').textContent='已选 '+keys.length+' 笔 · 合计待付 '+amt(n)
      f.elements.amount.value=(n/100).toFixed(2)
      f.elements.amount.max=n/100
    }
    const paint=()=>{
      box.innerHTML=due.filter(x=>x.driver===+f.elements.driver.value).map(x=>`<label><input type="checkbox" checked name="item" value="${x.key}">${x.date} · ${x.title} · ${qty(x)} <strong>${amt(x.due)}</strong></label>`).join('')
      count()
    }
    f.elements.driver.onchange=paint;box.onchange=count;paint()
  }
  function exportRows(){
    const tab=ui.tab
    if(tab==='fees')return csv([['日期','车辆','类型','实付元','加油升','里程表公里','凭证','账户','车次分摊元','备注'],...costs().map(x=>[x.date,V(x.vehicle).name,x.kind,x.amount/100,x.ml/1000,x.odometer/1000,x.ref,acct('vehicle',x.id),x.parts.map(p=>title(p.trip)+' '+p.amount/100).join('、'),x.note])],'车辆费用')
    if(tab==='payments')return csv([['日期','司机','批次','凭证','账户','归属','分项实付元','回执','反馈','处理'],...selectedBills().flatMap(x=>x.lines.map(l=>[x.date,D(x.driver).name,'JS'+x.id,x.ref,acct('wage',x.id),lines.find(r=>r.key===l.key).title,l.amount/100,invoice(x),x.receipt?.note||'',x.resolution||'']))],'付款对账')
    if(tab==='runs')return csv([['日期','车次','车牌','司机','订单','公里','油费元','人工元','说明'],...trips().map(x=>{const t=T(x.id);return [x.day,title(x.id),t.vehicle,t.driver,t.load.length,x.meters/1000,t.costs.fuel/100,t.costs.labor/100,x.note]})],'车次里程')
    return csv([['日期','司机','计费单','计价','单价元','计费量','应计元','已付元','待付元','状态'],...current().map(x=>[x.date,D(x.driver).name,x.title,modes[x.mode],x.rate/100,qty(x),x.amount/100,x.paid/100,x.due/100,status(x)])],'司机费用')
  }
  function click(e){
    const key=e.target.closest('[data-motor]')?.dataset.motor
    if(!key)return
    const [k,arg]=key.split(':'),id=Number(arg)||0
    if(k==='csv')return exportRows()
    if(k==='tab'){ui.tab=arg;return render()}
    if(k==='clear'){Object.assign(ui,{driver:0,vehicle:0,month:''});return render()}
    if(k==='costs'||k==='details'){
      ui.tab=k==='costs'?'fees':'due';ui.month='';ui[k==='costs'?'vehicle':'driver']=id;return render()
    }
    if(k==='vehicle'||k==='driver')return edit(k==='vehicle',id)
    if(k==='outlay')return outlay(id)
    if(k==='batch')return batch()
    if(k==='pay')return settle(id)
    if(k==='salary'){
      const ds=m.drivers.filter(x=>x.active&&x.mode==='salary')
      if(!ds.length)return warn('请先新增固定月薪司机')
      return panel('计提固定月薪','<p>有任务的月份随首趟自动计提。无车次的月份可在这里登记，付款请用批量结算。</p>'+select('driver','司机',ds.map(x=>option(x.id,x.name+' · '+amt(x.rate),ui.driver)).join(''))+
        input('month','工资月份',ui.month||day.slice(0,7),`required type="month" max="${day.slice(0,7)}"`),v=>{
          ui.month=v.month;ui.driver=+v.driver
          return run('salary',{month:v.month},+v.driver)
        })
    }
    if(k==='distance'){
      const r=by(m.runs,id)
      return panel('核定里程 · '+title(id),'<p>当前 '+km(r.meters)+'。请用里程表核对，计公里工资将同步更新。</p>'+
        input('meters','实际公里数',r.meters/1000||'','type="number" min="0.001" max="10000" step="0.001" required')+note('',true),
        v=>run('distance',{meters:Math.round(v.meters*1000),note:v.note},id),'确认里程')
    }
    if(k==='bill'){
      const b=by(m.bills,id),issue=invoice(b)==='有异议'
      return panel('付款单 JS'+b.id,`<p>${h(D(b.driver).name)} · ${amt(b.amount)} · ${b.date}</p><p>${h(acct('wage',id))} · ${h(b.ref)} · ${h(b.note)}</p>
      ${b.lines.map(l=>'<p>'+lines.find(x=>x.key===l.key).title+'　'+amt(l.amount)+'</p>').join('')}
      <p>${invoice(b)} · ${h(b.receipt?.date||'')} ${h(b.receipt?.note||'')}</p>${issue?input('note','核实结果','','maxlength="120" required'):h(b.resolution||'')}`,
      issue?v=>run('resolve',v,id):null,'记录处理结果')
    }
    if(k==='payInvite'||k==='payRevoke'){
      const invite=k==='payInvite'
      return panel('对账授权 · '+h(D(id).name),'<p>原对账口令与绑定立即失效。'+(invite?'新口令可查看这名司机的全部历史费用，对方可确认到账或反馈差异。请核实收款人。':'撤回后不影响已派发的配送任务。')+'</p>',tryAction(async()=>{
        const d=await payAccess(k,id)
        if(!view.isConnected)return
        if(invite)panel('本人对账口令','<p>小程序「门店 → 司机工作台 → 我的结算」输入</p><h2 style="user-select:all;letter-spacing:2px">'+d.code+'</h2><p>一次有效，截止 '+stamp(d.expires)+'。请单独发送。</p>')
        else{drawer.close();msg('已撤回对账权限')}
        render()
      }),invite?'生成口令':'撤回')
    }
  }
  render()
}
