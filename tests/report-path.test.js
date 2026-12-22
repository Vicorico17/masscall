import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import disabled,{createReporting} from '../api/reporting.js';
import {openStore} from '../lib/report-store.js';

const origin='https://unit.invalid', start=Date.parse('2026-03-10T12:00Z');
const campaign='newsletter/email/launch';
const review='/api/reviews?call=shared';
const edit={result:'follow_up',notes:'private fixture',version:0};
function fixture(t) {
 const dir=mkdtempSync(join(tmpdir(),'mc-report-'));
 const file=join(dir,'unit.sqlite');
 let now=start,store,service;
 const clock=()=>now;
 const sessions=new WeakMap();
 const identity={
  visit(req) {
   const id=sessions.get(req);
   if(['one','two','qa'].includes(id))return {id,at:start,bucket:campaign,
    environment:id==='qa'?'simulation':'production'};
  },
  session(req) {
   const s=sessions.get(req);
   if(s==='outage')throw Error('sensitive');
   if(!s)return null;
   return {subject:s,account:s.startsWith('a')?'tenantA':'tenantB',
    environment:s==='sim'?'simulation':'production',expiresAt:s==='expired'?now:now+60000,
    role:['admin','expired','sim'].includes(s)?'report_admin':'reviewer'};
  },
  ownsCall(user,call){return call==='shared'||(call==='onlyA'&&user.account==='tenantA')}
 };
 const events=new Map();
 function restart() {
  store?.close();
  store=openStore(file,clock);
  service=createReporting({store,origin,identity,clock,loadFact:id=>events.get(id)});
 }
 restart();
 t.after(()=>{store.close();unlinkSync(file);rmdirSync(dir)});
 async function request(session,url='/api/reporting',data,source=origin,handler=service.handle) {
  const req=Readable.from(data?[Buffer.from(JSON.stringify(data))]:[]);
  Object.assign(req,{url,method:data?(url.startsWith('/api/reviews')?'PUT':'POST'):'GET',
    headers:{origin:source,'content-type':'application/json'}});
  sessions.set(req,session);
  const out={};
  await handler(req,{
   writeHead(status,h){out.status=status;assert.match(h['Cache-Control'],/no-store/)},
   end(text){out.data=JSON.parse(text)}
  });
  return out;
 }
 return {request,events,restart,advance:ms=>now+=ms,ingest:id=>service.ingest(id),
   fail(){store.record=()=>{throw Error('offline')}}};
}
test('two distinct visits → reopened database → third authenticated session, exact totals',async t=>{
 const {request,restart,fail}=fixture(t);
 const send=(s,event)=>request(s,'/api/activity',{event});
 fail();
 assert.equal((await send('one','visit')).status,503);
 restart();
 for(const user of ['one','two'])for(const event of ['visit','sample','visit','sample']){
  assert.equal((await send(user,event)).status,200);
 }
 restart();
 assert.deepEqual(await request('admin'),{status:200,data:{
  asOf:new Date(start).toISOString(),rows:['sample','visit'].map(event=>({
   day:'2026-03-10',bucket:campaign,event,n:2
  }))}});
});
test('closed by default, failed identity, expired, wrong role, origin, simulation and forged events',async t=>{
 const {request}=fixture(t);
 assert.equal((await request('admin',undefined,null,origin,disabled)).status,503);
 for(const [who,status] of [[null,401],['expired',401],['sim',401],['a1',403],['outage',503]])
  assert.deepEqual(await request(who),{status,data:{}});
 for(const event of ['paid','agent_activated','call_completed','call_unsuccessful','free_verified','customer_feedback'])
  assert.equal((await request('one','/api/activity',{event})).status,400);
 assert.equal((await request('qa','/api/activity',{event:'visit'})).status,403);
 assert.equal((await request('one','/api/activity',{event:'visit',n:10})).status,400);
 assert.equal((await request('one','/api/activity',{event:'visit'},'https://invalid.invalid')).status,403);
 assert.deepEqual((await request('admin')).data.rows,[]);
});
test('internal verified records only, deduplicated across notification IDs and restart, late replay expired',async t=>{
 const {request,events,ingest,restart,advance}=fixture(t);
 const fact={at:start,entity:'opaqueA',environment:'production',verified:true,event:'agent_activated'};
 events.set('bad',{...fact,verified:false});
 events.set('sim',{...fact,environment:'simulation'});
 await assert.rejects(ingest('bad'));await assert.rejects(ingest('sim'));
 events.set('p',fact);events.set('again',fact);
 assert.equal(await ingest('p'),true);
 restart();
 assert.equal(await ingest('again'),false);
 events.set('c',{...fact,event:'call_completed'});
 events.set('d',{...fact,event:'call_unsuccessful'});
 await assert.rejects(ingest('c'));await assert.rejects(ingest('d'));
 events.set('checkout',{...fact,event:'paid'});
 await assert.rejects(ingest('checkout'));
 assert.deepEqual((await request('admin')).data.rows.map(r=>[r.event,r.n]),[['agent_activated',1]]);
 advance(7*86400000);restart();
 await assert.rejects(ingest('again'),RangeError);
 assert.deepEqual((await request('admin')).data.rows,[]);
});
test('private review survives restart, role and tenant isolation, stale replay and retention',async t=>{
 const {request,restart,advance}=fixture(t);
 assert.equal((await request(null,review)).status,401);
 assert.equal((await request('admin',review)).status,403);
 assert.equal((await request('b','/api/reviews?call=onlyA',edit)).status,404);
 assert.equal((await request('a1',review,edit,'https://invalid.invalid')).status,403);
 assert.equal((await request('a1',review,{...edit,account:'tenantB'})).status,400);
 assert.equal((await request('a1',review,edit)).status,200);
 restart();
 assert.deepEqual((await request('a2',review)).data.review,{...edit,version:1});
 assert.deepEqual((await request('b',review)).data,{review:null});
 assert.equal((await request('a2',review,edit)).status,409);
 assert.equal((await request('a2',review,{...edit,version:1,notes:'updated'})).data.review.version,2);
 assert.deepEqual((await request('admin')).data.rows,[]);
 advance(7*86400000);
 assert.deepEqual((await request('a1',review)).data,{review:null});
});


import {openSimulation} from '../local/aggregate.js';
import {createActivity} from '../public/report-activity.js';

test('simulation and reporting refuse each other’s database files',t=>{
 const dir=mkdtempSync(join(tmpdir(),'mc-boundary-'));
 const a=join(dir,'a.db'),b=join(dir,'b.db');
 openStore(a).close();
 openSimulation(b).close();
 t.after(()=>{unlinkSync(a);unlinkSync(b);rmdirSync(dir)});
 assert.throws(()=>openStore(b),/Simulation database refused/);
 assert.throws(()=>openSimulation(a),/Reporting database refused/);
});

test('behavior client retries failed delivery and lost ACK without double counting',async t=>{
 const {request}=fixture(t);
 let attempts=0;
 const record=createActivity(async(url,options)=>{
  if(++attempts===1)return {status:503};
  const res=await request('one',url,JSON.parse(options.body));
  if(attempts===2)throw Error('lost response');
  return {status:res.status,json:async()=>res.data};
 });
 assert.equal(await record('paid'),false);
 assert.equal(await record('visit'),false);
 assert.equal(await record('visit'),false);
 assert.deepEqual(await Promise.all([record('visit'),record('visit')]),[true,true]);
 assert.equal(await record('visit'),true);
 assert.equal(attempts,3);
 assert.equal((await request('admin')).data.rows[0].n,1);
});
