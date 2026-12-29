// 所有金额为分，比例为万分之一。每项赔偿独立记账，旧单按单一责任方读取。
const check=(ok,text)=>{if(!ok)throw Error(text)}
export const payers=['driver','warehouse','supplier','store','carrier']
export const sharesOf=x=>x.shares||(x.party?[{party:x.party,amount:x.due||0}]:[])
export const paidBy=(x,party)=>x.payments.reduce((s,p)=>s+((p.party||x.party)===party?p.amount:0),0)
export const owedBy=(x,party)=>(sharesOf(x).find(s=>s.party===party)?.amount||0)-paidBy(x,party)
export function apportion(due,mode,rows){
  check(Number.isSafeInteger(due)&&due>0&&due<=1e10&&['percent','amount'].includes(mode),'请核对分摊总额和方式')
  check(Array.isArray(rows)&&rows.length>=2&&rows.length<=payers.length&&new Set(rows.map(s=>s.party)).size===rows.length,'请填写至少两方且不能重复')
  let total=0
  const shares=rows.map(s=>{
    const value=mode==='amount'?s.amount:s.rate
    check(payers.includes(s.party)&&Number.isSafeInteger(value)&&value>0&&value<=(mode==='amount'?due:10000),'请检查分摊方及比例或金额')
    total+=value
    return mode==='amount'?{party:s.party,amount:value}:{party:s.party,rate:value,amount:Math.floor(due*value/10000)}
  }).sort((a,b)=>payers.indexOf(a.party)-payers.indexOf(b.party))
  if(mode==='amount')check(total===due,'分摊金额合计必须等于应赔总额')
  else{
    check(total===10000,'分摊比例合计必须为 100%')
    const rest=due-shares.reduce((n,s)=>n+s.amount,0)
    const priority=[...shares].sort((a,b)=>due*b.rate%10000-due*a.rate%10000)
    for(let i=0;i<rest;i++)priority[i].amount++
    check(shares.every(s=>s.amount>0),'每方至少分摊 0.01 元，请调整比例')
  }
  return shares
}
