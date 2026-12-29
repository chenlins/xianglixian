import {post,me,stamp} from './session.js'
import {icon} from './icons.js'

let teardown=()=>{},badgeTimer
export const closeRecovery=()=>teardown()
export function backupBadge(){
  clearInterval(badgeTimer)
  const btn=document.querySelector('#backupAlert')
  if(!btn||!me?.owner)return
  async function check(){
    try{
      const {count}=await post('/recovery',{action:'badge'})
      btn.hidden=!count;btn.textContent=count?'备份告警 '+count:''
    }catch{btn.hidden=false;btn.textContent='备份监控异常'}
  }
  check()
  badgeTimer=setInterval(check,30000)
}
const kinds={manual:'手动备份',auto:'每日备份',safety:'恢复前保护'}
const size=n=>n<1024? n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB'
const when=t=>t?stamp(t).slice(0,16):'尚无记录'
const label=(text,c='')=>`<span class="rcLabel ${c}">${text}</span>`
const sub=text=>`<small class="rcSub">${text}</small>`
const copyState=x=>({ok:label('已校验','ok'),error:label('同步失败','bad'),pending:label('同步中'),off:label('未开启')})[x.copy]
const button=(action,text,c='link',id='')=>`<button type="button" class="${c}" data-rc="${action}" data-id="${id}">${text}</button>`
const drillState=d=>d?label(d.ok?'演练通过':'演练失败',d.ok?'ok':'bad')+sub((d.source==='local'?'本地':'副本')+' · '+when(d.at)):label('未演练')
const desc=x=>`${x.stats.books.length} 个账本 · ${x.photos} 张图片 · ${x.configs} 份配置`

export function mountRecovery({esc:h,table,panel,drawer,msg,warn}){
  closeRecovery()
  const view=document.querySelector('#view'),bar=document.querySelector('#backupBar')
  let data,busy=false,ended=false,tab='records',page=0,request=0
  const alerts=()=>data.alerts.slice(0,3).map(a=>`<div class="rcAlert" role="alert"><div><b>${h(a.label)}失败</b>　${h(a.detail)} ${sub(when(a.at)+'　'+h(a.id))}</div>${button('ack','确认知悉','',a.key)}</div>`).join('')
  function draw(){
    const {records,settings:s,events,external}=data
    const last=records[0],verified=records.map(r=>r.drill).filter(d=>d?.ok).sort((a,b)=>b.at-a.at)[0]
    const mode=external?'外部目录':'本机模拟'
    const rows=tab==='records'?records:events
    const pages=Math.max(1,Math.ceil(rows.length/10));page=Math.max(0,Math.min(page,pages-1))
    const slice=rows.slice(page*10,page*10+10)
    bar.innerHTML=button('settings','备份设置','')+button('backup',icon('Database',16)+'立即备份','primary')
    view.innerHTML=`<div class="rcDesk">
      ${alerts()}
      <div class="rcStats">
        <div>自动备份<strong>${s.auto?'每日 '+s.time:'已暂停'}</strong>北京时间 · 保留 ${s.days} 天</div>
        <div>最近本地备份<strong>${last?when(last.at).slice(5):'等待首次备份'}</strong>${last?size(last.bytes)+' · '+kinds[last.kind]:'服务运行时执行'}</div>
        <div>异地副本<strong>${s.mirror?mode:'未开启'}</strong>${s.mirror?external?'请核对远端挂载状态':'同机副本无法抵御整机故障':'仅生成本地备份'}</div>
        <div>最近演练通过<strong>${verified?when(verified.at).slice(5):'尚未演练'}</strong>${verified?(verified.source==='local'?'本地归档':'备份副本')+' · 已验证读写':'在隔离目录验证可恢复性'}</div>
      </div>
      <section class="rcList">
        <div class="rcTop"><div>${button('records','备份记录 · '+records.length,tab==='records'?'rcActive':'link')}${button('events','操作日志',tab==='events'?'rcActive':'link')}</div>${button('refresh',icon('RefreshCw',15)+'刷新','link')}</div>
        <div class="rcHint">${data.busy?h(data.busy)+'，请稍候…':'全站备份覆盖演示和正式公司的账本、图片与配置。恢复会同时替换所有公司的数据。'}</div>
        ${tab==='records'?table(['备份时间','备份内容','副本状态','恢复演练','操作'],slice.map(x=>`<tr>
          <td><b>${when(x.at)}</b>${sub(kinds[x.kind]+' · v'+h(x.version))}</td>
          <td>${desc(x)}${sub(size(x.bytes)+' · '+x.stats.tables+' 张表')}</td>
          <td>${copyState(x)}${x.copyError?sub(h(x.copyError)):x.copiedAt?sub(when(x.copiedAt)):''}</td>
          <td>${drillState(x.drill)}</td>
          <td><div class="rcButtons">${button('info','详情','link',x.id)}${button('drill','演练','link',x.id)}${x.copy!=='ok'?button('copy','同步副本','link',x.id):''}${x.stats.owners?button('restore','恢复','link rcDanger',x.id):'<small>仅离线还原</small>'}</div></td></tr>`)):
        table(['操作时间','任务','结果','详情','操作人'],slice.map(e=>`<tr><td>${when(e.at)}</td><td>${h(e.label)}</td><td>${e.state==='ok'?label('完成','ok'):e.state==='pending'?label('预检通过'):label('失败','bad')}</td><td class="rcText">${h(e.detail)}${sub(h(e.id))}</td><td>${h(e.who)}</td></tr>`))}
        <div class="rcBottom"><span>第 ${page+1} / ${pages} 页</span>${page?button('prev','上一页'):''}${page+1<pages?button('next','下一页'):''}</div>
      </section>
      <details class="rcPaths"><summary>存储位置与恢复密钥　·　${data.keyReady?'请将密钥另存至安全位置':'尚无密钥，首次备份自动创建'}</summary>
        <p>本地归档　${h(data.local)}</p><p>${mode}　${h(data.mirror)}</p><p>恢复密钥　${h(data.key)}</p>
        <p>请单独保管恢复密钥。丢失后，即使拿到备份也无法解密。密钥与备份请分开存放。</p></details>
    </div>`
    for(const b of [...view.querySelectorAll('button[data-rc]'),...bar.querySelectorAll('button')])b.disabled=!!data.busy&&!['refresh','events','records','next','prev','info'].includes(b.dataset.rc)
  }
  function waitForRestart(){
    ended=true
    drawer.close()
    bar.innerHTML=''
    view.innerHTML='<div class="rcPaths">正在生成保护备份并切换站点。服务恢复后请用备份时的店主账号登录，在操作日志中核对结果。</div>'
    let tries=0
    const timer=setInterval(async()=>{
      if(++tries>90){clearInterval(timer);view.innerHTML='<div class="rcAlert">等待服务启动超时，请检查服务状态和操作日志。请勿重复提交恢复。</div>';return}
      try{
        if((await fetch('/health')).ok){clearInterval(timer);sessionStorage.removeItem('xlxAdminSession');location.reload()}
      }catch{}
    },2000)
  }
  async function run(action='list',args={},message=''){
    if(ended||busy)return
    const seq=++request
    busy=action!=='list'
    const save=drawer.querySelector('[type=submit]')
    if(busy){
      if(save)save.disabled=true
      if(data){data.busy=action==='backup'?'正在备份':'任务处理中';draw()}
    }
    try{
      const result=await post('/recovery',{action,...args})
      if(ended||seq!==request)return
      if(result.restarting)return waitForRestart()
      if(message&&drawer.open)drawer.close()
      data=result
      if(message){
        if(['copy','backup'].includes(action)&&data.records.find(x=>!args.id||x.id===args.id)?.copy==='error')msg('副本同步失败，请查看告警')
        else msg(message)
      }
      draw()
      if(busy)backupBadge()
    }catch(e){
      if(ended||seq!==request)return
      if(!data)view.innerHTML=`<div class="rcAlert">${h(e.message)}${button('refresh','重新加载')}</div>`
      else if(busy){warn(e.message);setTimeout(()=>run(),100);backupBadge()}
    }finally{if(seq===request)busy=false;if(save)save.disabled=false}
  }
  function click(e){
    const el=e.target.closest('[data-rc]')
    if(!el||busy)return
    const {rc:key,id}=el.dataset
    if(key==='refresh')return run()
    const s=data.settings,x=data.records.find(r=>r.id===id)
    if(key==='records'||key==='events'){tab=key;page=0;draw();return}
    if(key==='next'||key==='prev'){page+=key==='next'?1:-1;draw();return}
    if(key==='backup'){page=0;tab='records';return run(key,{},'本地备份完成并通过校验')}
    if(key==='copy')return run(key,{id},'副本校验通过')
    if(key==='ack')return run(key,{key:id},'已确认，历史记录保留在操作日志中')
    if(key==='settings'){
      const toggle=(name,v)=>`<select name="${name}"><option value="yes" ${v?'selected':''}>开启</option><option value="no" ${v?'':'selected'}>关闭</option></select>`
      return panel('备份设置',`<div class="grid2">
        <label class="field">每日自动备份${toggle('auto',s.auto)}</label>
        <label class="field">执行时间 · 北京时间<input type="time" name="time" required value="${s.time}"></label>
        <label class="field">保留天数<input type="number" name="days" min="1" max="3650" required value="${s.days}"></label>
        <label class="field">同步副本 · ${data.external?'外部目录':'本机模拟'}${toggle('mirror',s.mirror)}</label>
      </div><p class="rcHelp">服务需保持运行。错过时间会在当天启动后补做。下一次成功备份后，按北京时间自然日清理过期归档及其副本。</p>
      <p class="rcHelp">副本位置　${h(data.mirror)}<br>${data.external?'请先确认远程目录已挂载。':'目前使用本机目录演练。接入异地存储需在服务器配置 XLX_OFFSITE_DIR。'}</p>`,
        v=>run('settings',{settings:{rev:s.rev,auto:v.auto==='yes',time:v.time,days:+v.days,mirror:v.mirror==='yes'}},'备份设置已更新'))
    }
    if(!x)return
    const info=`<p class="rcHelp"><b>${h(x.id)}</b><br>${stamp(x.at)} · ${kinds[x.kind]} · ${h(x.who)}<br>${desc(x)} · ${size(x.bytes)}</p>`
    if(key==='info')return panel('备份详情',info+table(['账本编号','版本','订单数'],x.stats.books.map(b=>`<tr><td>${h(b.id)}</td><td>${b.rev}</td><td>${b.orders}</td></tr>`))+`<p>副本　${copyState(x)}</p><p>${drillState(x.drill)}</p><p>${h(x.drill?.detail||'建议定期从副本发起隔离演练。')}</p>${x.stats.owners?'':'此备份尚未创建店主账号，支持演练和离线还原。'}`,null)
    const restore=key==='restore'
    const source=`<label class="field">选择来源<select name="source"><option value="local">本地备份</option>${x.copy==='ok'?'<option value="mirror">备份副本</option>':''}</select></label>`
    const confirm=restore?`<div class="rcAlert">将覆盖所有公司的订单、账本、员工账号、图片及本地配置。系统先生成保护备份，再重启四项服务。请确认已停止业务操作并记得备份时的店主密码。</div>
      <label class="field">当前店主密码<input type="password" name="password" required autocomplete="current-password"></label>
      <label class="field">输入“恢复全站”确认<input name="confirm" required pattern="恢复全站" autocomplete="off"></label>`:
      '<p class="rcHelp">在独立目录解密并还原，校验图片和配置文件、数据库完整性及账本读写。结束后清理演练目录，现有数据和正在运行的服务保持不变。</p>'
    panel(restore?'确认全站恢复':'恢复演练',info+source+confirm,v=>run(key,{id,...v},'演练已通过，结果已记录'),restore?'恢复全站并重启':'开始演练')
  }
  const timer=setInterval(()=>{if(!ended&&!busy&&!drawer.open&&!document.hidden&&!view.querySelector('details[open]'))run()},10000)
  view.addEventListener('click',click)
  bar.addEventListener('click',click)
  teardown=()=>{ended=true;clearInterval(timer);view.removeEventListener('click',click);bar.removeEventListener('click',click)}
  run()
}
