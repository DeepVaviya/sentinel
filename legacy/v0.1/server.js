import express from 'express'
import {build} from 'esbuild'
import {sample,predict} from './telemetry.js'
import {readFileSync} from 'node:fs'
const model=JSON.parse(readFileSync('model.json'))
await build({entryPoints:['app.jsx'],outfile:'public/app.js',bundle:true,minify:true,define:{'process.env.NODE_ENV':'"production"'}})
const app=express()
app.disable('x-powered-by')
app.get('/api/sample/:id',(req,res)=>{
  if(!/^[0-3]$/.test(req.params.id))return res.sendStatus(400)
  const row=sample(Number(req.params.id))
  const p=predict(row.x,model)
  res.set('Cache-Control','no-store').json({...row,guess:p.indexOf(Math.max(...p))})
})
app.use(express.static('public'))
app.listen(process.env.PORT||3000,process.env.HOST||'127.0.0.1',()=>console.log('Sentinel listening on port',process.env.PORT||3000))
