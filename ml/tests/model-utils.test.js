import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {modelVersion,validateModel} from '../src/model-utils.js'
import {predict,sample} from '../src/telemetry.js'
const model=JSON.parse(readFileSync(new URL('../models/model.json',import.meta.url)))

test('shipped model passes validation',()=>{assert.doesNotThrow(()=>validateModel(model))})
test('model version is content-derived and stable',()=>{
  assert.match(modelVersion(model),/^lr-[0-9a-f]{10}$/)
  assert.equal(modelVersion(model),modelVersion(structuredClone(model)))
  if(model.meta)assert.equal(model.meta.version,modelVersion(model))
  const changed=structuredClone(model);changed.weights[0][0]+=1e-6
  assert.notEqual(modelVersion(changed),modelVersion(model))
})
test('validation rejects malformed models',()=>{
  assert.throws(()=>validateModel(null))
  assert.throws(()=>validateModel({...model,mean:[1,2]}))
  assert.throws(()=>validateModel({...model,scale:[1,0,1]}))
  assert.throws(()=>validateModel({...model,weights:[[1,2,3,4]]}))
  assert.throws(()=>validateModel({...model,weights:model.weights.map(()=>[0,0,0,Number.NaN])}))
})
test('prediction depends only on the feature vector',()=>{
  let seed=7;const random=()=>(seed=seed*16807%2147483647)/2147483647
  const s=sample(1,random)
  assert.deepEqual(predict(s.x,model),predict([...s.x],model))
  assert.equal(predict.length,2)
})
