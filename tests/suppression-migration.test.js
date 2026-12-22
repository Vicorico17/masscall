import test from 'node:test';
import assert from 'node:assert/strict';
import {hash} from '../lib/demo.js';
import {planReconciliation,reconciliation} from '../lib/suppression-migration.js';

function setup(t){
 const previous=process.env.DEMO_HASH_SECRET;
 process.env.DEMO_HASH_SECRET='m'.repeat(32);
 t.after(()=>{if(previous===undefined)delete process.env.DEMO_HASH_SECRET;else process.env.DEMO_HASH_SECRET=previous});
 const namespace='suppression:ready:'+hash('studio-global-v3');
 const recipient=hash('synthetic destination');
 const legacy=owner=>'studio:optout:'+hash(owner)+':'+recipient;
 const source=[legacy('a'),legacy('b'),'suppression:v1:'+hash('global')].sort();
 function snapshot(keys=source){
  return {namespace,complete:true,writersFrozen:true,count:keys.length,keys:[...keys],digest:hash(JSON.stringify([namespace,[...keys].sort()]))};
 }
 const db={source,ready:false,blocks:new Set(),seen:new Map(),current:null};
 const command=async(op,script,count,marker,index,fence,seen,v2,id,digest,entries,recipients)=>{
  assert.equal(op,'EVAL');assert.equal(count,5);assert.equal(v2,'suppression:ready:'+hash('studio-global-v2'));assert.equal(marker,namespace);
  assert.equal(index,'suppression:legacy:v3:'+hash('legacy-v3'));
  if(script.startsWith('-- reconcile-begin')){assert.ok(script.includes("KEYS[1],KEYS[5]"));
   if(db.current===id)return 1;
   if(db.current||db.seen.has(id))return 0;
   db.current=id;db.ready=false;db.seen.set(id,'started');return 1;
  }
  if(script.startsWith('-- reconcile-rollback')){
   if(![id,'done:'+id].includes(db.current))return Number(!db.current&&!db.ready&&db.seen.get(id)==='rolled-back');
   db.current=null;db.ready=false;db.seen.set(id,'rolled-back');return 1;
  }
  assert.ok(script.indexOf("redis.call('SADD'")<script.lastIndexOf("redis.call('SET',KEYS[1]"));
  if(db.current!==id)return Number(db.ready&&db.current==='done:'+id&&db.seen.get(id)===digest);
  if(JSON.stringify([...db.source].sort())!==entries)return 0;
  db.blocks.add('inventory-v3');
  for(const key of db.source)if(key.startsWith('suppression:v1:'))db.blocks.add(key);
  assert.match(script,/SCARD/);
  for(const item of JSON.parse(recipients))db.blocks.add(item);
  if(db.interrupted)throw Error('interrupted');
  db.current='done:'+id;db.seen.set(id,digest);db.ready=true;
  if(db.lost)throw Error('response lost');
  return 1;
 };
 return {snapshot,recipient,db,api:reconciliation(command)};
}
const a='migration-test-001',b='migration-test-002';
test('migration rejects unknown namespaces, partial or malformed inventories',t=>{
 const {snapshot,recipient}=setup(t);
 assert.deepEqual(planReconciliation(snapshot()).recipients,[recipient]);
 assert.throws(()=>planReconciliation(snapshot([])));
 for(const patch of [{namespace:'other'},{count:0},{complete:false},{writersFrozen:false},{digest:''}]){
  assert.throws(()=>planReconciliation({...snapshot(),...patch}));
 }
 for(const rows of [['studio:optout:bad'],Array(2).fill(snapshot().keys[0])])assert.throws(()=>planReconciliation(snapshot(rows)));
});
test('migration fences competing jobs and stale commits, including after rollback',async t=>{
 const {api,snapshot,db,recipient}=setup(t);
 const results=await Promise.allSettled([api.begin(a),api.begin(b)]);
 assert.deepEqual(results.map(r=>r.status),['fulfilled','rejected']);
 await api.begin(a);
 const old=snapshot();db.source.push('suppression:v1:'+hash('new block'));
 await assert.rejects(api.commit(a,old));assert.equal(db.ready,false);
 db.interrupted=true;await assert.rejects(api.commit(a,snapshot()));assert.equal(db.ready,false);
 await api.rollback(a);await api.rollback(a);
 assert.ok(db.blocks.has(recipient));await assert.rejects(api.begin(a));
 await api.begin(b);await assert.rejects(api.commit(a,snapshot()));
 db.interrupted=false;db.lost=true;
 await assert.rejects(api.commit(b,snapshot()));await api.commit(b,snapshot());
 assert.equal(db.ready,true);await assert.rejects(api.rollback(a));assert.equal(db.ready,true);
 await api.rollback(b);assert.equal(db.ready,false);
 assert.ok(db.blocks.has('suppression:v1:'+hash('new block')));assert.equal(db.source.length,4);assert.ok(db.blocks.has('inventory-v3'));
 await assert.rejects(api.commit(b,snapshot()));
});
