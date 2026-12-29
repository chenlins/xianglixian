import {termOf} from './purchases.js'

export const emptyPartners=()=>({contracts:[],reviews:[]})
export const grades=['继续观察','长期合作','重点优化','评估退出','已停用']
export const decisions=['继续合作','跟进优化','考虑退出','暂缓判断']
export const standard={sample:10,repeat:20,pickup:95,after:5,margin:8}
export const reviewFields=['orders','done','buyers','newPeople','repeat','eligible','picked','after','net','delivery','commission','pickup','profit']
const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
const check=(ok,s)=>{if(!ok)throw Error(s)}
const date=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d)
const text=(s,max,required=false)=>{
  check(typeof s==='string'&&s.trim().length<=max&&(!required||s.trim()),'请核对协议编号、条款或考核备注')
  return s.trim()
}
const num=(v,max=100,min=0)=>{
  check(Number.isSafeInteger(v)&&v>=min&&v<=max,'请核对考核目标、佣金、数量及金额')
  return v
}
const targets=p=>({sample:num(p.sample,10000,1),repeat:num(p.repeat),pickup:num(p.pickup),after:num(p.after),margin:num(p.margin)})
export function effective(db,id,day=today()){
  return db.partners?.contracts.find(c=>c.store===id&&(!c.closed||day<c.closed)&&c.start<=day&&day<=c.end)
}
// 以新订单创建当天为准。门店原有规则作为没有生效协议时的默认政策。
export function policy(db,s,day=today()){
  const c=effective(db,s.id,day)
  return c?{rate:c.rate,piece:c.piece,term:c.term,agreement:c.id}:{rate:s.rate,piece:s.piece,term:termOf(s.term)}
}
export function contractState(c,day=today()){
  if(c.closed)return c.closed<c.start?'已撤销':'已终止'
  if(day<c.start)return '待生效'
  if(day>c.end)return '已到期'
  return Date.parse(c.end)-Date.parse(day)<=30*86400000?'即将到期':'生效中'
}
const openUntil=c=>c.closed||c.end
function contract(list,p,store,id,created,closed){
  check(date(created)&&date(p.start)&&date(p.end)&&p.start<=p.end&&p.end>=created,'请检查合作起止日，结束日不能早于登记日')
  const ref=text(p.ref,48,true)
  check(!list.some(x=>x.ref===ref),'协议编号已存在，请使用新编号')
  const c={id,store,ref,start:p.start,end:p.end,created,rate:num(p.rate,10000),piece:num(p.piece,1000000),
    term:termOf(p.term),targets:targets(p.targets),terms:text(p.terms,1000,true),note:text(p.note??'',400)}
  if(closed!==undefined){
    check(date(closed)&&closed>=created&&closed<=p.end,'协议终止日期错误')
    c.closed=closed;c.reason=text(p.reason,200,true)
  }
  // 当日终止可以当日重签。历史区间保留，不能重叠补录。
  const last=x=>Date.parse(openUntil(x))+(x.closed?0:86400000)
  const valid=x=>Date.parse(x.start)<last(x)
  check(!valid(c)||!list.some(x=>x.store===store&&valid(x)&&Date.parse(c.start)<last(x)&&Date.parse(x.start)<last(c)),'本店合作期限重叠，请先终止原协议或调整日期')
  return c
}
function review(p,store,id,created,snapshot,completed){
  check(date(created)&&date(p.from)&&date(p.to)&&p.from<=p.to&&p.to<=created,'考核区间不能包含未来日期')
  check(decisions.includes(p.decision)&&(!p.next||date(p.next)&&p.next>=created),'请检查考核结论和复查日期')
  const r={id,store,created,from:p.from,to:p.to,decision:p.decision,note:text(p.note,500,true),next:p.next||'',message:text(p.message??'',240)}
  check(grades.includes(snapshot.grade),'考核建议错误')
  r.snapshot={grade:snapshot.grade,targets:targets(snapshot.targets)}
  for(const k of reviewFields)r.snapshot[k]=num(snapshot[k],Number.MAX_SAFE_INTEGER,k==='profit'?Number.MIN_SAFE_INTEGER:0)
  const s=r.snapshot
  check(s.orders>=s.done&&s.done>=s.buyers&&s.buyers>=Math.max(s.repeat,s.newPeople)&&s.picked<=s.eligible&&s.eligible<=s.orders&&s.after<=s.orders,'考核统计不一致')
  if(completed!==undefined){
    check(r.next&&date(completed)&&completed>=created,'复查日期错误')
    r.completed=completed;r.result=text(p.result,300,true)
  }
  return r
}
export function partnerChange(db,a,report){
  const {store,id,action,p={}}=a,day=today(),data=db.partners||emptyPartners()
  check(db.stores.some(x=>x.id===store),'请选择有效门店')
  const key=db.seq+1
  if(action==='sign'){
    data.contracts.unshift(contract(data.contracts,p,store,key,day))
  }else if(action==='end'){
    const c=data.contracts.find(x=>x.id===id&&x.store===store)
    check(c&&!c.closed&&day<=c.end,'协议不在可终止状态')
    c.reason=text(p.reason,200,true);c.closed=day
    return
  }else if(action==='review'){
    check(date(p.from)&&date(p.to)&&p.from<=p.to&&p.to<=day,'考核区间不能包含未来日期')
    const row=report(db,p.from,p.to).rows.find(x=>x.id===store)
    const entry=review(p,store,key,day,{...row.now,targets:row.targets,grade:row.grade})
    data.reviews.unshift(entry)
  }else if(action==='finish'){
    const r=data.reviews.find(x=>x.id===id&&x.store===store)
    check(r&&r.next&&!r.completed,'请选择待复查的考核')
    r.result=text(p.result,300,true);r.completed=day
    return
  }else throw Error('门店合作操作无效')
  db.seq=key;db.partners=data
}
export function readPartners(input,db,ids){
  const data=input.partners
  if(data!==undefined){
    check(Array.isArray(data?.contracts)&&Array.isArray(data.reviews),'门店合作档案不完整')
    const stores=new Set(db.stores.map(s=>s.id)),day=today()
    const result=db.partners=emptyPartners()
    for(const k of ['contracts','reviews']){
      for(const p of [...data[k]].reverse()){
        const {id,store,created}=p
        check(stores.has(store)&&id>store&&Number.isSafeInteger(id)&&id<=db.seq&&id>(result[k][0]?.id||0)&&!ids.has(id)&&created<=day&&(!p.closed||p.closed<=day)&&(!p.completed||p.completed<=day),'门店合作记录、日期或编号错误')
        ids.add(id)
        result[k].unshift(k==='contracts'?contract(result[k],p,store,id,created,p.closed):review(p,store,id,created,p.snapshot,p.completed))
      }
    }
  }
  const agreements=new Map((db.partners?.contracts||[]).map(c=>[c.id,c]))
  for(const o of db.orders)if(o.agreement!==undefined){
    const c=agreements.get(o.agreement),t=termOf(o.storeTerm)
    check(c&&c.store===o.store&&c.rate===o.rate&&c.piece===o.piece&&c.term.cycle===t.cycle&&c.term.day===t.day,'订单与合作协议不匹配')
  }
}
