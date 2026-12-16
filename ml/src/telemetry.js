export const names = ['Healthy','Database slowdown','Worker saturation','Cache misses']
export const features = ['Database ms','Worker CPU %','Cache miss %']
export const actions = ['Observe baseline','Inspect slow queries and test an index','Inspect the worker queue and cap concurrency','Check key expiry and warm the cache']
export function sample(id, random=Math.random){
  const noise=()=>random()+random()+random()-1.5
  const severity=.35+random()*.65
  const db=Math.round(32+noise()*18+(id===1?severity*330:0)+(id===3?severity*75:0))
  const cpu=Math.round(28+noise()*12+(id===2?severity*54:0))
  const miss=Math.round(10+noise()*6+(id===3?severity*70:0))
  return {x:[db,cpu,miss],ms:Math.round(40+db+cpu+miss*2+Math.max(0,cpu-40)*10+noise()*10)}
}
export function predict(x,m){
  const scores=m.weights.map(w=>w[0]+x.reduce((v,n,j)=>v+w[j+1]*(n-m.mean[j])/m.scale[j],0))
  const exp=scores.map(v=>Math.exp(v-Math.max(...scores)))
  return exp.map(v=>v/exp.reduce((a,b)=>a+b))
}
