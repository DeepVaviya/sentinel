// Trains the Sentinel multiclass logistic regression classifier on seeded
// synthetic telemetry. The algorithm, seed, split and hyper-parameters are
// unchanged from v0.1; v0.2 only adds metadata and resolves paths relative to
// this file so the script works from any working directory.
import {sample,predict,names,features} from '../src/telemetry.js'
import {modelVersion} from '../src/model-utils.js'
import {writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {dirname,resolve} from 'node:path'

const here=dirname(fileURLToPath(import.meta.url))
const outFile=process.env.MODEL_OUT??resolve(here,'../models/model.json')

let seed=42
const random=()=> (seed=seed*16807%2147483647)/2147483647
const rows=Array.from({length:5000},()=>{const y=Math.floor(random()*4);return {y,...sample(y,random)}})
const train=rows.slice(0,4000)
const avg=f=>train.reduce((a,r)=>a+f(r),0)/train.length
const mean=features.map((_,i)=>avg(r=>r.x[i]))
const scale=mean.map((mu,i)=>Math.sqrt(avg(r=>(r.x[i]-mu)**2)))
const model={mean,scale,weights:names.map(()=>[0,0,0,0])}
// Multiclass logistic regression, stochastic gradient descent.
for(let epoch=0;epoch<20;epoch++){
  for(const {x,y} of train){
    const p=predict(x,model)
    const z=[1,...x.map((v,i)=>(v-mean[i])/scale[i])]
    model.weights.forEach((w,k)=>z.forEach((v,i)=>w[i]-=.025*(p[k]-Number(y===k))*v))
  }
}
const holdout=rows.slice(4000)
const matrix=names.map(()=>names.map(()=>0))
for(const {x,y} of holdout){
  const p=predict(x,model)
  matrix[y][p.indexOf(Math.max(...p))]++
}
const correct=matrix.reduce((a,row,i)=>a+row[i],0)
console.log('Synthetic holdout only. Rows = actual, columns = predicted',names)
console.table(matrix)
console.log(`Synthetic holdout: ${correct}/${holdout.length} correct. This is a pipeline check, not real-world accuracy.`)

const output={
  ...model,
  meta:{
    version:modelVersion(model),
    algorithm:'multiclass-logistic-regression',
    classes:names,
    features,
    trainedAt:new Date().toISOString(),
    seed:42,
    trainingRows:train.length,
    syntheticHoldout:{samples:holdout.length,correct,confusionMatrix:matrix},
    note:'Trained and evaluated on synthetic data from the same generator. Not a measure of production accuracy.'
  }
}
writeFileSync(outFile,JSON.stringify(output,null,2))
console.log('Wrote',outFile,'version',output.meta.version)
