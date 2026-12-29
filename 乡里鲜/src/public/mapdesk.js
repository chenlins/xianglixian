import {nodes,mapActive,baseRules,routingDefaults,sourceNames,goals,km,minutes,navigation,mapLink,candidates,freshRoad} from './routing.js'
import {route,warehouseName} from './network.js'
import {goodsFree} from './bins.js'
import {balanceRows} from './stock.js'
import {dateStr} from './domain.js'

const btn=(key,text,cls='link')=>`<button type="button" data-geo="${key}" class="${cls}">${text}</button>`
const select=(name,label,rows,id)=>`<label class="field">${label}<select name="${name}">${rows.map(([v,t])=>`<option value="${v}" ${v===id?'selected':''}>${t}</option>`).join('')}</select></label>`
const input=(name,label,value,min,max,step='0.01')=>`<label class="field">${label}<input required type="number" step="${step}" min="${min}" max="${max}" name="${name}" value="${value??''}"></label>`
const tr=cells=>'<tr>'+cells.map(s=>'<td>'+s+'</td>').join('')+'</tr>'
const a=(url,t)=>`<a href="${url}" target="_blank" rel="noopener noreferrer">${t} ↗</a>`
const locate=(p,name)=>p?a(mapLink(p,name),'高德查看'):''
const line=(p,q)=>a(navigation(p,q),'导航')
const rowBy=(rows,id)=>rows.find(x=>x.id===id)
function sketch(points,path,name){
  if(!points.length)return '<div class="mapEmpty">先给发货仓和自提门店添加坐标</div>'
  const bbox=key=>[Math.min(...points.map(p=>p[key])),Math.max(...points.map(p=>p[key]))]
  const [x0,x1]=bbox('lng'),[y0,y1]=bbox('lat')
  const cos=Math.cos((y0+y1)*Math.PI/360),scale=Math.min(600/Math.max(.0001,(x1-x0)*cos),176/Math.max(.0001,y1-y0))
  const xy=id=>{
    const p=rowBy(points,id)
    return [360+(p.lng-(x0+x1)/2)*scale*cos,122-(p.lat-(y0+y1)/2)*scale]
  }
  const pointsLine=path.map(id=>xy(id).join(',')).join(' ')
  return `<div class="mapGraph"><svg viewBox="0 0 720 244" role="img" aria-label="仓库和自提门店坐标示意">
    ${path.length?`<polyline points="${pointsLine}" stroke="#248772" stroke-width="3" fill="none" stroke-dasharray="7 4"/>`:''}
    ${points.map((p,i)=>{
      const [x,y]=xy(p.id),label=name(p.id),color=p.id<0?'#c97424':'#067d60'
      return `<g transform="translate(${x} ${y})"><title>${label}</title>
        <circle r="14" fill="${color}" stroke="#fff" stroke-width="2"/><text text-anchor="middle" y="5" fill="#fff" font-size="13">${i+1}</text>
        <text text-anchor="${x>525?'end':'start'}" x="${x>525?-20:20}" y="5" font-size="13" fill="#25473e" stroke="#f5f9f6" stroke-width="4" paint-order="stroke">${label}</text></g>`
    }).join('')}</svg><small>橙色为仓库，绿色为门店 · 仅示意站点位置和顺序，实际走法请点导航</small></div>`
}
export function itinerary(j,b,h,money){
  const list=nodes(b),label=id=>h(rowBy(list,id)?.name||'#'+id)
  const path=[j.legs[0].a,...j.legs.map(x=>x.b)]
  const m=v=>money(v,true)
  return `<div class="mapItin"><b>${j.estimated?'含离线估算':'道路里程'} ${km(j.meters)} km　${minutes(j.seconds)} 分钟　预计 ${m(j.amount)}</b>
    <p>行车 ${minutes(j.drive)} 分钟 · 油费 ${m(j.costs.fuel)} · 路费 ${m(j.costs.toll)} · 人工 ${m(j.costs.labor)} · 其他 ${m(j.costs.other)}</p>
    ${j.late?`<p class="neg">预计 ${j.late} 站超时，建议提前发车或分车配送</p>`:''}
    ${sketch(j.points,path,label)}
    ${j.legs.map((l,i)=>{
      const stop=j.arrivals[i]
      return `<div class="mapLeg"><span><b>${label(l.a)} → ${label(l.b)}</b><small class="block">${sourceNames[l.source]} · ${km(l.meters)} km · ${minutes(l.seconds)} 分钟</small></span>
        <span class="${stop.delay?'neg':''}">${stop.at.slice(5).replace('T',' ')}${stop.delay?' · 晚 '+stop.delay+' 分钟':''}</span>${line(rowBy(j.points,l.a),rowBy(j.points,l.b))}</div>`
    }).join('')}<small>每站停留 ${j.rules.wait} 分钟 · 预计结束 ${j.end.replace('T',' ')} · 路况变化会影响到店时间</small></div>`
}
let ui
export async function mountMap(ctx){
  const {db,book,rev,esc:h,panel,drawer,commit,warn,msg,go,money,table}=ctx
  const view=document.querySelector('#view'),bar=document.querySelector('#mapActions')
  if(ui?.book!==book)ui={book,tab:'points',store:0,kind:'',qty:1}
  const cfg=db.routing||routingDefaults(db),{points,roads,rules:r}=cfg
  const sites=nodes(db),label=id=>h(rowBy(sites,id)?.name||'#'+id),point=id=>rowBy(points,id),path='/amap/'+book
  const tabs={points:'仓库与门店',roads:'道路数据',compare:'选仓试算'}
  let configured=false,loading=false
  async function api(body){
    const res=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,rev})}:{cache:'no-store'})
    const data=await res.json()
    if(!res.ok)throw Error(data.error)
    return data
  }
  const save=(p,notice)=>commit({op:'routing',action:'settings',p},notice)
  function settings(){
    panel('车辆与路线策略',`<div class="formgrid">
      ${select('mode','工作模式',[['mixed','智能 · 缺路段时允许估算'],['strict','严格 · 仅有效道路'],['off','关闭 · 按区域优先级']],r.mode)}
      ${select('goal','优化目标',Object.entries(goals),r.goal)}
      ${input('fuel100','百公里油耗（升）',r.fuel100,0,100)}${input('price','油价（元 / 升）',r.price,0,100)}
      ${input('hourly','人工（元 / 小时）',r.hourly,0,999)}${input('wear','其他（元 / 公里）',r.wear,0,99)}
      ${input('wait','每站装卸（分钟）',r.wait,0,180,1)}<label class="field">普通单送达目标<input type="time" name="deadline" required value="${r.deadline}"></label>
      ${input('age','高德路网有效期（小时）',r.age,1,168,1)}${input('ratio','离线绕行系数',r.ratio,1,4)}
      ${input('speed','离线均速（km/h）',r.speed,1,150)}</div>
      <p class="nwFoot">优先减少超时站点。均衡策略按每小时 30 元折算额外时间价值，只影响排序。严格模式可能阻止缺少路段的门店下单。油价和油耗为参考值，请按实际改动。</p>`,v=>{
        for(const key of Object.keys(baseRules))if(typeof r[key]==='number')v[key]=+v[key]
        save({points,rules:v},'路线参数已保存')
      })
  }
  function edit(id){
    const site=rowBy(sites,id),p=point(id)
    panel('定位 · '+label(id),`<label class="field">地址查询（供本次定位使用）<input name="address" maxlength="180" value="${h(site.address)}" placeholder="省、市、区县、街道、门牌号"></label>
      <div class="nwFilter"><button type="button" id="geoFind" ${configured?'':'disabled'}>高德解析地址</button><span id="geoMark"></span></div>
      <div class="formgrid">${input('lng','经度',p?.lng,-180,180,'0.000001')}${input('lat','纬度',p?.lat,-90,90,'0.000001')}</div>
      <p class="nwFoot" id="geoMatch">使用高德 GCJ-02 坐标，经度在前。请核对地图上的装卸入口。修改坐标将清除本站旧的手工和高德路段。</p>`,v=>{
        save({rules:r,points:[...points.filter(x=>x.id!==id),{id,lng:+v.lng,lat:+v.lat}]},'坐标已保存')
      },'保存定位',p?'<button type="button" id="geoClear">清除坐标与路段</button>':'')
    const f=drawer.querySelector('form'),el=f.elements
    const preview=()=>{
      const p={lng:+el.lng.value,lat:+el.lat.value}
      f.querySelector('#geoMark').innerHTML=el.lng.value&&el.lat.value?locate(p,site.name):''
    }
    f.oninput=preview;preview()
    if(p)f.querySelector('#geoClear').onclick=()=>save({rules:r,points:points.filter(x=>x.id!==id)},'坐标已清除')
    f.querySelector('#geoFind').onclick=async e=>{
      const b=e.target;b.disabled=true
      try{
        const hit=await api({action:'geocode',address:el.address.value})
        el.lng.value=hit.lng;el.lat.value=hit.lat
        f.querySelector('#geoMatch').textContent=hit.label+' · '+hit.level+'。请打开高德核对位置后保存。'
        preview()
      }catch(e){warn(e.message)}finally{b.disabled=false}
    }
  }
  function manual(){
    const list=points.map(x=>[x.id,label(x.id)])
    if(list.length<2)return warn('请先定位至少两个站点')
    panel('补录单向路段',`<div class="formgrid">${select('a','起点',list,points[0].id)}${select('b','终点',list,points[1].id)}
      ${input('km','道路距离（公里）','',0.001,18000,'0.001')}${input('time','驾驶时间（分钟）','',0.1,28800,0.1)}
      ${input('toll','过路费（元）',0,0,1000000)}</div><p class="nwFoot">手工路段优先于高德数据，保存同方向会覆盖原值。返程需单独录入。</p>`,
      v=>commit({op:'routing',action:'road',p:{a:+v.a,b:+v.b,meters:Math.round(v.km*1000),seconds:Math.round(v.time*60),toll:Math.round(v.toll*100)}},'路段已保存'))
  }
  function sync(){
    if(!configured)return warn('请先在服务端配置高德 Web 服务 Key')
    if(!db.routing||points.length<2)return warn('请先保存至少两个定位点')
    panel('同步高德驾车路网',`<p>选择同一配送范围的 2 至 10 个站点。此操作会将所选坐标发给高德，不发送顾客资料。</p>
      ${points.map((p,i)=>`<label class="nwCheck"><input type="checkbox" value="${p.id}" name="node" ${i<5?'checked':''}>${label(p.id)}</label>`).join('')}
      <p class="nwFoot" id="geoCount"></p>`,async(v,f)=>{
        if(loading)return
        const ids=new FormData(f).getAll('node').map(Number)
        if(ids.length<2||ids.length>10)return warn('每次选择 2 至 10 个站点')
        loading=true
        const submit=f.querySelector('[type=submit]');submit.disabled=true;submit.textContent='正在查询…'
        try{await api({action:'sync',ids});location.reload()}
        catch(e){warn(e.message)}finally{loading=false;submit.disabled=false;submit.textContent='确认同步'}
      },'确认同步')
    const f=drawer.querySelector('form')
    f.onchange=()=>{
      const n=new FormData(f).getAll('node').length
      f.querySelector('#geoCount').textContent='已选 '+n+' 站，最多调用 '+n*(n-1)+' 次驾车规划，可能消耗服务额度。全部成功后再更新本批路段。'
    }
    f.onchange()
  }
  function comparison(){
    const shops=db.stores.filter(s=>s.enabled),products=db.products.filter(x=>x.enabled)
    if(!shops.length||!products.length)return '<p class="nwFoot">请先添加门店和商品。</p>'
    const store=rowBy(shops,ui.store)||shops[0],item=rowBy(products,ui.kind)||products[0]
    const region=route(db,store.id),free=goodsFree(db)
    const lots=balanceRows(db).filter(l=>l.kind===item.id&&!l.stopped&&(!l.expiry||l.expiry>=dateStr())&&rowBy(db.suppliers,l.supplier)?.enabled)
    let best
    const data=candidates(db,store.id,region.priority).map(x=>{
      const qty=+lots.reduce((s,l)=>s+free(x.id,l.id),0).toFixed(3)
      const l=x.leg,ok=(!item.tracked||qty>=ui.qty)&&(!!l||r.mode!=='strict')
      if(!best&&ok)best=x.id
      return tr([h(warehouseName(db,x.id)),item.tracked?qty+' '+h(item.unit):'按单采购',l?sourceNames[l.source]:'缺少路段',l?km(l.meters):'—',l?minutes(l.seconds)+' 分钟':'—',
        l?money(x.cost,true):'—',best===x.id?'<b class="nwGain">建议发货</b>':ok?'备选':item.tracked&&qty<ui.qty?'库存不足':'路段不可用'])
    })
    return `<form class="nwFilter">${select('store','自提门店',shops.map(s=>[s.id,h(s.name)]),store.id)}
      ${select('kind','商品',products.map(p=>[p.id,h(p.name)]),item.id)}
      ${input('qty','基础数量',ui.qty,0.001,99999,0.001)}<button>试算</button></form>`+
      table(['区域内候选仓','可用库存','来源','单程 km','时间','单程费用','结果'],data)+
      '<p class="nwFoot">按今日单品散装库存估算，不锁库存。正式下单还会核对提货日期、整包装、组合商品、耗材、预占和质检。按单采购商品需另行配货。</p>'
  }
  function draw(){
    const count=roads.filter(l=>l.source==='amap'&&freshRoad(r,l)).length
    bar.innerHTML=btn('rules','车辆与策略','')+btn('fleet','配送排车','primary')
    view.innerHTML=`<section class="ptDesk nwDesk mapDesk"><div class="nwTop"><b>${configured?'高德服务已配置':'高德服务未配置'} · ${!mapActive(db)?'按区域优先级':r.mode==='strict'?'严格道路模式':'允许离线估算'}</b>${btn('sync','同步高德道路','')+btn('manual','补录路段','')}</div>
      <div class="ptTotal"><div>已定位站点<strong>${points.length} / ${sites.length}</strong>仓库与自提门店</div><div>有效高德路段<strong>${count}</strong>缓存 ${r.age} 小时</div><div>每百公里油耗<strong>${r.fuel100} L</strong>油价 ¥${r.price} / 升</div><div>路线策略<strong>${goals[r.goal]}</strong>装卸 ${r.wait} 分钟 / 站</div></div>
      <div class="ptTabs">${Object.entries(tabs).map(([key,t])=>btn('tab:'+key,t,key===ui.tab?'ptActive':'')).join('')}</div>
      ${ui.tab==='points'?sketch(points,[],label)+table(['站点','地址','经度','纬度','操作'],sites.map(s=>{
        const p=point(s.id)
        return tr([label(s.id)+'<small class="block">'+(s.id<0?'仓库':'自提门店')+'</small>',h(s.address)||'—',p?.lng??'未定位',p?.lat??'—',btn('edit:'+s.id,p?'编辑坐标':'添加定位')+'　'+locate(p,s.name)])
      })):ui.tab==='compare'?comparison():table(['起点 → 终点','来源','距离 km','驾驶时间','收费','采集时间','操作'],roads.map((l,i)=>tr([label(l.a)+' → '+label(l.b),sourceNames[l.source]+(freshRoad(r,l)?'':' · 已过期'),km(l.meters),minutes(l.seconds)+' 分钟',money(l.toll,true),l.at?new Date(l.at).toLocaleString('zh-CN'):'—',l.source==='manual'?btn('remove:'+i,'移除手工路段'):line(point(l.a),point(l.b))])))}
      <div class="nwFoot">${!configured?'在服务器 data/amap.json 配置 Web 服务 Key 后可解析地址和同步路网。':''}同步由店主发起。手工路段优先，其次是有效高德路段。离线估算采用直线距离 × ${r.ratio}，均速 ${r.speed} km/h，未知过路费按零估算。
      ${book.startsWith('demo')&&!points.length?btn('sample','在演示账本填入虚构坐标'):''}</div></section>`
    view.onsubmit=e=>{
      e.preventDefault()
      const d=Object.fromEntries(new FormData(e.target))
      Object.assign(ui,{store:+d.store,qty:+d.qty,kind:d.kind});draw()
    }
  }
  function click(e){
    const code=e.target.closest('[data-geo]')?.dataset.geo
    if(!code)return
    const [key,arg]=code.split(':')
    if(key==='tab'){ui.tab=arg;return draw()}
    if(key==='edit')return edit(+arg)
    if(key==='sample')return panel('填入演示坐标','<p>这些坐标仅用于本地演示，并非门店或仓库的真实位置。不要用于实际出车。</p>',()=>save({rules:r,points:sites.map((s,i)=>({id:s.id,lng:+(105.41+i%5*.021).toFixed(6),lat:+(28.84+Math.floor(i/5)*.014+(i%3)*.017).toFixed(6)}))},'已录入演示位置'),'填入示例')
    if(key==='remove')return commit({op:'routing',action:'road',p:roads[+arg],remove:true},'已移除手工路段')
    if(key==='fleet')return go('fleet')
    if(key==='rules')return settings()
    if(key==='manual')return manual()
    if(key==='sync')return sync()
  }
  bar.onclick=view.onclick=click
  try{configured=(await api()).configured}catch(e){if(view.isConnected)warn(e.message)}
  if(view.isConnected)draw()
}

