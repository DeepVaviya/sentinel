import {it} from 'vitest';
import {existsSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {startTestApp} from './src/tests/helpers.js';
import {env} from './src/config/env.js';
it('serves an isolated console until inspection finishes',async()=>{
 const app=await startTestApp();
 try {
  env.clientOrigins.push(app.baseUrl);
  const result=await fetch(app.baseUrl+'/register');
  console.info(app.baseUrl, result.status, result.headers.get('content-type'));
  await result.text();
  const end=Date.now()+600000;
  while(Date.now()<end&&existsSync('phase11-preview.config.ts'))await wait(1000);
 }finally{await app.close()}
});
