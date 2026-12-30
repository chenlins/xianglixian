// Only a coarse location hint leaves this module. It never grants permissions.
const localDemo=new Map([['茜草邻里店','茜草街道'],['张坝鲜选店','张坝街道'],['泰安自提点','泰安街道'],['黄舣镇店','黄舣镇']])
export function area(location,address='',name=''){
  const {lat,lng}=location||{}
  if(Number.isFinite(lat)&&Number.isFinite(lng)&&lat>=-90&&lat<=90&&lng>=-180&&lng<=180&&(lat||lng)){
    const distance=([,a,b])=>Math.sin((lat-a)*Math.PI/360)**2+
      Math.cos(lat*Math.PI/180)*Math.cos(a*Math.PI/180)*Math.sin((lng-b)*Math.PI/360)**2
    return [['a',30.57,104.07],['b',31.23,121.47],['c',22.54,114.06]].sort((a,b)=>distance(a)-distance(b))[0][0]
  }
  if(/成都|泸州|四川|重庆/.test(address))return 'a'
  if(/上海|江苏|浙江/.test(address))return 'b'
  if(/深圳|广州|广东/.test(address))return 'c'
  // Match both fields for short local demo addresses. A street alone may be ambiguous.
  if(/江阳区|纳溪区|龙马潭区|黄舣镇/.test(address)||localDemo.get(name)===address&&address)return 'a'
  return ''
}
