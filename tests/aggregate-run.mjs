import {mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {readSimulation,openSimulation} from '../local/aggregate.js';
import {renderReport} from '../local/report-view.js';

const dir=mkdtempSync(join(tmpdir(),'masscall-simulation-'));
const db=join(dir,'fixture.sqlite');
process.env.MASSCALL_TEST_DB=db;
process.env.PORT='0';
process.argv.push('--offline','--aggregate');
const {server}=await import('../server.js');
if(!server.listening)await once(server,'listening');
try{
 const base='http://127.0.0.1:'+server.address().port;
 process.env.MASSCALL_TEST_URL=base;
 process.env.MASSCALL_OFFLINE_TEST='1';
 process.env.PLAYWRIGHT_CHANNEL='chrome';
 const post=(body,origin=base)=>fetch(base+'/api/metrics',{method:'POST',
  headers:{origin,'idempotency-key':crypto.randomUUID(),'content-type':'application/json'},body:JSON.stringify(body)});
 for(const path of ['/metrics','/api/metrics','/output/analytics/panel.html','/output/analytics/simulation.sqlite','/local/report.js']){
  assert.ok([403,404,405].includes((await fetch(base+path)).status),path);
 }
 const valid={event:'visit',bucket:'qa/test/pilot'};
 assert.equal((await post(valid,'https://invalid.example')).status,403);
 for(const event of ['paid','free_verified','free_completed','free_unsuccessful','subscription_active',
   'operator_review','call','customer_feedback','__proto__','agent_saved','access_verified']){
  assert.equal((await post({...valid,event})).status,400,event);
 }
 for(const extra of [{phone:'fixture'},{mode:'real'},{bucket:'private/test/pilot'},{n:90},{session_id:'fixture'}]){
  assert.equal((await post({...valid,...extra})).status,400);
 }
 assert.equal((await post({event:'x'.repeat(250)})).status,413);
 assert.deepEqual(readSimulation(db),[]);
 console.log('PASS denied reads, forged outcomes, extra fields, oversized and cross-origin requests');
 await import('./aggregate-ui.mjs');
}finally{
 const closed=once(server,'close');
 server.close();await closed;
}
// Reopen on disk after the writer and browsers are gone. Assert full stored rows.
const rows=readSimulation(db);
const day=new Date().toISOString().slice(0,10);
assert.deepEqual(rows.map(r=>({...r})),Object.entries({feedback_helpful:1,sample:2,tour:1,visit:2})
 .map(([event,n])=>({day,bucket:'qa/test/pilot',event,n})));
const report=renderReport(rows,new Date().toISOString());
assert.match(report,/qa\/test\/pilot/);
assert.match(report,/Vizite<strong>2<\/strong>/);
assert.match(report,/Date reale indisponibile/);
assert.doesNotMatch(report,/<script|excluded|private_fixture/i);
const later=Date.now()+7*86400000;
assert.deepEqual(readSimulation(db,later),[]);
openSimulation(db,()=>later).close();
assert.deepEqual(readSimulation(db),[]);
unlinkSync(db);rmdirSync(dir);
console.log('PASS reopened SQLite exact totals: 2 visits, 2 samples, 1 tour, 1 helpful vote; private HTML and 7-day eviction');
