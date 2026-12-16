import {createHash} from 'node:crypto'
import {names,features} from './telemetry.js'

/** Content-derived version: identical weights always produce the same id. */
export function modelVersion(model){
  const payload=JSON.stringify({mean:model.mean,scale:model.scale,weights:model.weights})
  return 'lr-'+createHash('sha256').update(payload).digest('hex').slice(0,10)
}

const finiteArray=(v,len)=>Array.isArray(v)&&v.length===len&&v.every(n=>typeof n==='number'&&Number.isFinite(n))

/** Throws a descriptive error if the parsed model.json cannot be used for inference. */
export function validateModel(model){
  if(!model||typeof model!=='object')throw new Error('Model must be a JSON object')
  if(!finiteArray(model.mean,features.length))throw new Error(`model.mean must contain ${features.length} finite numbers`)
  if(!finiteArray(model.scale,features.length)||model.scale.some(s=>s<=0))throw new Error(`model.scale must contain ${features.length} positive numbers`)
  if(!Array.isArray(model.weights)||model.weights.length!==names.length||!model.weights.every(w=>finiteArray(w,features.length+1)))
    throw new Error(`model.weights must be ${names.length} rows of ${features.length+1} finite numbers`)
  return model
}
