import React,{useState,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {names,actions,features} from './telemetry.js'
function App(){
 const [id,setId]=useState(0),[history,setHistory]=useState([]),[logs,setLogs]=useState([]),[offline,setOffline]=useState(false)
 const [phase,setPhase]=useState('Monitoring')
 const log=msg=>setLogs(old=>[[new Date().toLocaleTimeString('en-GB'),msg],...old].slice(0,40))
 useEffect(()=>{
   let stopped=false,timer
   async function tick(){
     try{
       const res=await fetch('/api/sample/'+id,{signal:AbortSignal.timeout(4000)})
       const data=await res.json()
       if(stopped)return
       setOffline(false)
       setHistory(old=>[...old,{...data,id}].slice(-60))
     }catch{if(!stopped)setOffline(true)}
     if(!stopped)timer=setTimeout(tick,1000)
   }
   tick()
   return ()=>{stopped=true;clearTimeout(timer)}
 },[id])
 const last=history.at(-1), recent=history.slice(-3)
 const stable=recent.length===3&&recent.every(r=>r.id===id&&r.guess===last.guess)
 useEffect(()=>{
   if(!stable||offline)return
   if(last.guess&&phase==='Monitoring'){
     setPhase('Incident open');log('Detected · '+names[last.guess])
   }else if(!last.guess&&phase==='Verifying'){
     setPhase('Monitoring');log('Resolved · three healthy samples')
   }
 },[history,offline,phase])
 function change(n){
   setId(n)
   if(n)log('Injected · '+names[n])
   else{setPhase('Verifying');log('Approved simulated recovery')}
 }
 const alert=phase==='Incident open'
 const guess=last?.id===id?last.guess:undefined
 return <>
 <header><b><span>◈</span> SENTINEL</b><small>LAB 01　 /　 SYNTHETIC DATA</small></header>
 <section><h1>Incident console</h1><strong className={alert||offline?'bad':''}>●　{offline?'Reconnecting':phase}</strong></section>
 <div className="buttons">{names.slice(1).map((n,i)=><button key={n} disabled={!!id||phase!=='Monitoring'||offline||!last} onClick={()=>change(i+1)}>+ {n}</button>)}
 <button className="recover" disabled={!id||!alert||offline} onClick={()=>change(0)}>Approve simulated recovery</button></div>
 <div className="grid">
 <article><small>CHECKOUT　 /　 RESPONSE TIME</small><h2>{last?.ms??'–'} <em>ms</em></h2>
 <svg viewBox="0 0 600 160" role="img" aria-label="Last 60 latency samples, zero to 800 milliseconds">
 {[10,45,80,115,150].map(y=><path key={y} d={'M0 '+y+'h600'} stroke="#303b49"/>)}
 <polyline points={history.map((r,i)=>[595-(history.length-1-i)*10,150-r.ms*.175].join(',')).join(' ')} fill="none" stroke={alert?'#ff9873':'#57e5c1'} strokeWidth="3"/></svg>
 <footer>Last 60 samples　 ·　 0–800 ms</footer></article>
 <article><small>MODEL　 /　 LOGISTIC REGRESSION</small><h3>{offline?'Feed paused':names[guess]??'Sampling…'}</h3>
 <p>{actions[guess]??'Waiting for telemetry'}</p>
 {features.map((f,i)=><div className="metric" key={f}>{f}<b>{last?.x[i]??'–'}</b></div>)}</article>
 </div>
 <article><small>INCIDENT TIMELINE　 /　 THIS TAB</small>
 {!logs.length&&<p>Choose a fault above. Three matching predictions open an incident.</p>}
 {logs.map(([t,m],i)=><div className="event" key={i}><time>{t}</time>{m}</div>)}</article>
 <footer>Simulation only　 /　 Recovery resets the data generator. No infrastructure is changed.</footer>
 </>
}
createRoot(document.getElementById('root')).render(<App/>)
