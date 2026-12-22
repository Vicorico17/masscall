import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../lib/report-store.js';
import {ReceiptConflict,firstSettlementConsumer} from '../lib/report-settlement.js';

const clock=()=>Date.UTC(2026,1,1,12);
const plan=Object.freeze({reference:'1'.repeat(64),ownerKey:'2'.repeat(64),kind:'first_paid_plan.v1',
 settledAt:clock()-1000,state:'settled',held:false,firstForOwner:true,capturedPositive:true,
 environment:'production',livemode:true});
const options={enabled:true,clock,readCommitted:()=>plan};
test('synthetic contract rejects missing or altered values for each of ten facts',async()=>{
 let proof;
 const store={settlementMode:'production',recordSettlement:()=>proof};
 const run=firstSettlementConsumer({...options,store});
 const valid={duplicate:true,...plan};
 assert.equal(Object.keys(plan).length,10);
 for(const key of Object.keys(valid)){
  proof={...valid};delete proof[key];
  await assert.rejects(run(plan.reference),ReceiptConflict);
  proof={...valid,[key]:null};
  await assert.rejects(run(plan.reference),ReceiptConflict);
  let reads=0;
  proof=Object.defineProperty({...valid},key,{get(){reads++;return valid[key]}});
  await assert.rejects(run(plan.reference),ReceiptConflict);
  assert.equal(reads,0);
 }
 for(const key of ['extra',Symbol('extra')]){
  proof=Object.defineProperty({...valid},key,{value:true});
  await assert.rejects(run(plan.reference),ReceiptConflict);
 }
 proof=Object.fromEntries(Object.entries(valid).reverse());
 assert.deepEqual(await run(plan.reference),valid);
});
test('reopen after lost acknowledgment proves exactly one durable count and rejects fixture claims',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'mc-proof-'));
 const file=join(dir,'unit.sqlite');
 let store=openStore(file,clock);
 t.after(()=>{store.close();rmSync(dir,{recursive:true})});
 const run=row=>firstSettlementConsumer({...options,store,readCommitted:()=>row})(row.reference);
 assert.throws(()=>firstSettlementConsumer({store,clock,readCommitted:()=>plan}),/disabled/);
 await assert.rejects(run({...plan,environment:'fixture',livemode:false}),/unavailable/);
 assert.deepEqual(store.totals(),[]);
 await run(plan);
 store.close();store=openStore(file,clock);
 assert.deepEqual(await run(plan),{duplicate:true,...plan});
 for(const change of [{ownerKey:'3'.repeat(64)},{reference:'4'.repeat(64)},{settledAt:plan.settledAt+1}]){
  await assert.rejects(run({...plan,...change}),ReceiptConflict);
 }
 assert.deepEqual(store.totals(),[{day:'2026-02-01',event:'paid',bucket:'unattributed',n:1}]);
});
