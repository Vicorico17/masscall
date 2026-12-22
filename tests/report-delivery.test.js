import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {aggregateTracker} from '../local/metrics.js';
import {openSimulation,readSimulation} from '../local/aggregate.js';

test('retry transport failure and lost acknowledgment across reload and SQLite restart',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'simulation-delivery-'));
 const file=join(dir,'test.sqlite');
 let writer=openSimulation(file);
 t.after(()=>{writer.close();unlinkSync(file);rmdirSync(dir)});
 let state;
 const storage={getItem:()=>state,setItem:(_,s)=>{state=s}};
 const params=new URLSearchParams('utm_source=qa');
 const ids=new Map();
 await aggregateTracker(storage,params,(payload,id)=>{
  ids.set(payload.event,id);
  if(payload.event==='visit')return false;
  assert.equal(writer.record(payload,id),true);
  throw Error('ack lost');
 })('sample');
 assert.deepEqual(JSON.parse(state).seen,[]);
 assert.equal(readSimulation(file).length,1);
 writer.close();
 writer=openSimulation(file);
 let attempts=0;
 const replay=aggregateTracker(storage,params,(payload,id)=>{
  attempts++;
  assert.equal(id,ids.get(payload.event));
  return writer.record(payload,id);
 });
 await replay('visit');
 await replay('sample');
 assert.equal(attempts,2);
 assert.deepEqual(readSimulation(file).map(r=>[r.event,r.n]),[['sample',1],['visit',1]]);
 assert.deepEqual(JSON.parse(state).pending,{});
 assert.equal(writer.record({event:'visit',bucket:'qa/test/pilot'},'invalid'),false);
});
