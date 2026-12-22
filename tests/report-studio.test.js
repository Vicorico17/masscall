import {roPhone} from './phone-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import {studioReporting} from '../lib/studio-reporting.js';
import {firstSettlementConsumer} from '../lib/report-settlement.js';
import {openStore} from '../lib/report-store.js';
const origin='https://studio.invalid',now=Date.parse('2026-03-10T12:00Z');
const hash=s=>createHash('sha256').update(s).digest('hex');
const cookie=k=>'masscall_studio='+k.repeat(43);
const a='CA'+'a'.repeat(32),b='CA'+'b'.repeat(32),account='AC'+'c'.repeat(32);
const phoneA=roPhone(1), phoneB=roPhone(2);
const draft={result:'goal_met',notes:'private',version:0};
function fixture(t){
 const store=openStore(':memory:',()=>now);
 t.after(()=>store.close());
 const sessions=new Map([['a',phoneA],['b',phoneB],['c',phoneA]]);
 const calls=new Map([[phoneA,[a]],[phoneB,[b]]]);
 const state={ttl:60000,reads:0,meta:{to:phoneB,contact:'fixture',consent:true,recordingConsent:true,
  at:new Date(now-60000).toISOString()},
  call:{sid:a,status:'completed',account_sid:account,to:phoneB,direction:'outbound-api',end_time:new Date(now-1000).toUTCString()}};
 const source={hash,configured:()=>true,site:()=>origin,providerAccount:()=>account,
  sessionPhone:req=>sessions.get(req.headers.cookie.split('=')[1][0]),
  ownCallIds:phone=>calls.get(phone),
  redis(op,...args){
   if(op==='GET'){assert.equal(args[0],'studio:call:'+a);return state.meta?JSON.stringify(state.meta):null}
   assert.equal(op,'EVAL');assert.match(args[0],/PTTL/);assert.equal(args[1],1);
   return [...sessions].some(([key,p])=>args[2]==='studio:session:v2:'+hash(key.repeat(43))&&args[3]===p)?state.ttl:-2;
  },
  getCall(sid){state.reads++;assert.equal(sid,a);state.hook?.();return state.call}
 };
 const opts={origin,store,source,clock:()=>now,environment:'production'};
 const {handle,reconcile}=studioReporting(opts);
 const reqFor=k=>({headers:{cookie:cookie(k),origin,'content-type':'application/json'}});
 async function request(k,url='/api/reviews',input,headers={}){
  const req=Readable.from(input?[Buffer.from(JSON.stringify(input))]:[]);
  Object.assign(req,{headers:{...reqFor(k).headers,...headers},url,method:input?(url==='/api/activity'?'POST':'PUT'):'GET'});
  let status,data;
  await handle(req,{writeHead(n,h){status=n;assert.match(h['Cache-Control'],/no-store/)},end(s){data=JSON.parse(s)}});
  return {status,data};
 }
 return {request,store,opts,state,calls,sessions,run:(k,ref)=>reconcile(reqFor(k),ref),
  ref:async()=> (await request('a')).data.calls[0]};
}
test('Studio phone scope survives session change, denies another account and global bearer elevation',async t=>{
 const f=fixture(t),ref=await f.ref(),path='/api/reviews?call='+ref;
 assert.match(ref,/^[a-f0-9]{64}$/);assert.notEqual(ref,a);
 assert.equal((await f.request('a',path,draft)).status,200);
 assert.equal((await f.request('c',path)).data.review.notes,'private');
 for(const data of [undefined,draft])assert.equal((await f.request('b',path,data)).status,404);
 assert.equal((await f.request('a','/api/reviews?call='+a)).status,404);
 assert.equal((await f.request('a','/api/reporting',null,{authorization:'Bearer synthetic'})).status,403);
 f.calls.set(phoneA,[]);
 assert.equal((await f.request('a',path)).status,404);
 assert.deepEqual(f.store.totals(),[]);
});
test('revocation, expiration, malformed cookies, disabled Studio and unavailable storage fail closed',async t=>{
 const f=fixture(t);
 for(const ttl of [-2,-1,0,'60000',2592000001]){
  f.state.ttl=ttl;assert.equal((await f.request('a')).status,401);
 }
 f.state.ttl=60000;
 for(const value of ['',cookie('a')+'; '+cookie('b')])assert.equal((await f.request('a',undefined,null,{cookie:value})).status,401);
 f.sessions.delete('a');assert.equal((await f.request('a')).status,401);
 f.opts.source.configured=()=>false;assert.equal((await f.request('b')).status,401);
 f.opts.source.configured=()=>true;
 f.opts.source.redis=()=>{throw Error('private outage')};
 assert.deepEqual(await f.request('b'),{status:503,data:{}});
 assert.throws(()=>studioReporting({...f.opts,environment:'preview'}));
});
test('only server-read contact outcomes count, no browser injection or cross-owner lookup',async t=>{
 const f=fixture(t),ref=await f.ref();
 for(const event of ['call_completed','call_unsuccessful','paid','first_paid_plan.v1'])
  assert.equal((await f.request('a','/api/activity',{event})).status,400);
 assert.equal((await f.request('a','/api/reviews?call='+ref,{...draft,status:'completed'})).status,400);
 await assert.rejects(f.run('b',ref));
 f.state.meta={to:phoneB,contact:'fixture',at:new Date(now-60000).toISOString(),recording:false};
 assert.equal(await f.run('a',ref),'unclassified');
 assert.equal(f.state.reads,0);
 f.state.meta=null;
 assert.equal(await f.run('a',ref),'unclassified');
 assert.equal(f.state.reads,0);
 assert.deepEqual(f.store.totals(),[]);
});
test('failed pull, pending, terminal, repeated terminal, late progress and conflicting terminal',async t=>{
 const f=fixture(t),ref=await f.ref();
 const run=()=>f.run('a',ref);
 f.state.hook=()=>{throw Error('timeout')};await assert.rejects(run());
 f.state.hook=null;
 for(const [status,result] of [['queued','pending'],['unknown','pending'],['completed','recorded'],
   ['completed','duplicate'],['in-progress','pending']]){
  f.state.call.status=status;assert.equal(await run(),result);
 }
 f.state.call.status='failed';await assert.rejects(run(),/conflict/);
 assert.deepEqual(f.store.totals(),[{day:'2026-03-10',bucket:'unattributed',event:'call_completed',n:1}]);
});
test('provider mismatch, invalid time and revocation during pull cannot write',async t=>{
 const f=fixture(t),ref=await f.ref();
 const original=f.state.call;
 for(const change of [{account_sid:'other'},{sid:b},{to:phoneA},{direction:'inbound'},{end_time:null},
   {end_time:new Date(now+10000).toISOString()}]){
  f.state.call={...original,...change};await assert.rejects(f.run('a',ref));
 }
 f.state.call=original;f.state.hook=()=>f.sessions.delete('a');
 await assert.rejects(f.run('a',ref));assert.deepEqual(f.store.totals(),[]);
});
test('no-answer and late retry remain one unsuccessful fact',async t=>{
 const f=fixture(t),ref=await f.ref();f.state.call.status='no-answer';
 assert.equal(await f.run('a',ref),'recorded');
 assert.equal(await f.run('a',ref),'duplicate');
 assert.equal(f.store.totals()[0].event,'call_unsuccessful');
});
test('settlement consumer only accepts a committed first paid plan reference; replay is harmless',async t=>{
 const {store}=fixture(t),reference=hash('purchase'),ownerKey=hash('owner');
 const plan={reference,ownerKey,environment:'production',kind:'first_paid_plan.v1',livemode:true,state:'settled',
  firstForOwner:true,capturedPositive:true,held:false,settledAt:now};
 let row;
 const consume=firstSettlementConsumer({enabled:true,store,readCommitted:async()=>row,clock:()=>now});
 await assert.rejects(consume(plan));
 for(const change of [{environment:'test'},{livemode:false},{held:true},{firstForOwner:false},{kind:'refill'},
  {capturedPositive:false},{state:'pending'},{reference:hash('wrong')}]){
  row={...plan,...change};await assert.rejects(consume(reference));
 }
 assert.deepEqual(store.totals(),[]);
 row=plan;assert.equal(await consume(reference),true);assert.deepEqual(await consume(reference),{duplicate:true,...plan});
 assert.deepEqual(store.totals(),[{day:'2026-03-10',bucket:'unattributed',event:'paid',n:1}]);
});


import {sessionPhone as readPhone} from '../lib/studio.js';
import {hash as sessionHash} from '../lib/demo.js';
test('disposable integration: Studio GET and reporting PTTL require identical v2 binding',async t=>{
 const f=fixture(t), prior=globalThis.fetch;
 const settings={DEMO_HASH_SECRET:'fictional'.repeat(5),UPSTASH_REDIS_REST_URL:'https://mock.invalid',UPSTASH_REDIS_REST_TOKEN:'mock'};
 for(const [name,value] of Object.entries(settings)){
  const old=process.env[name];process.env[name]=value;
  t.after(()=>{if(old===undefined)delete process.env[name];else process.env[name]=old});
 }
 t.after(()=>{globalThis.fetch=prior});
 const expected='studio:session:v2:'+sessionHash('a'.repeat(43));
 let valid=false,checked=0;
 globalThis.fetch=async (url,options)=>{
  assert.equal(url,'https://mock.invalid/');
  assert.deepEqual(JSON.parse(options.body),['GET',expected]);
  return Response.json({result:valid?phoneA:null});
 };
 const source=f.opts.source, oldRedis=source.redis;
 source.sessionPhone=readPhone;source.hash=sessionHash;
 source.redis=(op,...args)=>{
  if(op!=='EVAL')return oldRedis(op,...args);
  assert.equal(args[2],expected);assert.equal(args[3],phoneA);checked++;return 60000;
 };
 assert.equal((await f.request('a')).status,401);
 valid=true;assert.equal((await f.request('a')).status,200);assert.ok(checked>0);
 valid=false;assert.equal((await f.request('a')).status,401);
});
