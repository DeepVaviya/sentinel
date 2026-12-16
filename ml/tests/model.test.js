import test from 'node:test'
import assert from 'node:assert/strict'
import {predict,names} from '../src/telemetry.js'
import {readFileSync} from 'node:fs'
const model=JSON.parse(readFileSync(new URL('../models/model.json',import.meta.url)))
;[[32,28,10],[290,28,10],[32,75,10],[100,28,70]].forEach((x,i)=>{
 test(names[i],()=>{
   const p=predict(x,model)
   assert.ok(Math.abs(p.reduce((a,b)=>a+b)-1)<1e-9)
   assert.equal(p.indexOf(Math.max(...p)),i)
 })
})
