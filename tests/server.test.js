import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
test('automatic feed works while Telegram is paused and manual imports are refused',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'fusion2-test-'));const marker=path.join(dir,'round');writeFileSync(marker,'662');
 const child=spawn(process.execPath,['--import','./tests/fixtures/feed.js','server.js'],{cwd:process.cwd(),env:{...process.env,PORT:'10037',FUSION2_DATA_DIR:dir,FUSION2_TEST_ROUND:marker},stdio:['ignore','pipe','pipe']});
 try{
  await new Promise((resolve,reject)=>{child.stdout.on('data',chunk=>{if(String(chunk).includes('démarré'))resolve()});child.once('error',reject);child.once('exit',()=>reject(new Error('Test server stopped')))});
  const base='http://localhost:10037';let cookie='';
  const request=async(url,data)=>fetch(base+url,{method:data===undefined?'GET':'POST',headers:{origin:base,cookie,'content-type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
  assert.equal((await request('/api/monitor/stop',{})).status,401);
  const auth=await request('/api/auth',{password:randomBytes(18).toString('hex')});assert.equal(auth.status,200);cookie=auth.headers.get('set-cookie').split(';')[0];
  const monitor=await request('/api/monitor/config',{sources:'-10011\n-10022',destination:'-10033'});assert.equal(monitor.status,200);
  const view=await (await request('/api/state')).json();assert.deepEqual(view.monitor.sources,['-10011','-10022']);assert.equal('token' in view.monitor,false);assert.equal(view.monitor.enabled,false);
  assert.equal((await request('/api/monitor/config',{sources:'-10011',destination:'-10011'})).status,400);
  const initial=await (await request('/api/refresh',{})).json();assert.equal(initial.enabled,false);assert.deepEqual(initial.games.map(g=>g.n),[661,662]);assert.equal(initial.live,663);
  writeFileSync(marker,'663');const next=await (await request('/api/refresh',{})).json();assert.equal(next.enabled,false);assert.deepEqual(next.games.map(g=>g.n),[661,662,663]);assert.equal(next.live,664);
  assert.equal((await request('/api/import',{text:'#N999. 7(2♣5♠) - 9(5♥4♥)'})).status,404);
 }finally{child.kill();await new Promise(resolve=>{if(child.exitCode!==null)resolve();else child.once('exit',resolve)});rmSync(dir,{recursive:true,force:true})}
});
