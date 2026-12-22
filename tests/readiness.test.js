import {journalNamespace} from '../lib/permission.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHealthProbe,bridgeReady} from '../lib/bridge-health.js';
import {requireReadyBridge} from '../lib/telephony.js';

test('HTTP 200 cannot mask missing or rejected voice checks',async t=>{
 const old={...process.env};t.after(()=>{process.env=old});
 Object.assign(process.env,{UPSTASH_REDIS_REST_URL:'https://mock.invalid',UPSTASH_REDIS_REST_TOKEN:'mock',TWILIO_ACCOUNT_SID:'mock',DEMO_HASH_SECRET:'v'.repeat(32)});
 let data;
 const requests=[];
 t.mock.method(globalThis,'fetch',async url=>{
  requests.push(String(url));
  return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok',...data});
 });
 for(data of [{withdrawalProtocol:2},{namespace:'other'},{withdrawalProtocol:undefined},{ready:false},{modelAccess:{}},{liveModel:'live',modelAccess:{backend:'listed'}},
  ...['authentication_failed','permission_denied','rate_limited','network_error'].map(live=>({modelAccess:{live}}))]){
  await assert.rejects(requireReadyBridge('wss://mock.invalid/media'),{status:503,code:'VOICE_BRIDGE_UNAVAILABLE'});
 }
 assert.deepEqual(requests,Array(10).fill('https://mock.invalid/health'));
});

test('concurrent callers share a probe and refresh after failure and recovery',async()=>{
 let time=0,count=0,available=false;
 const health=createHealthProbe('live','backend',async model=>{
  count++;
  if(!available&&model==='live')throw Error('offline');
  return 'listed';
 },()=>time);
 const [first,second]=await Promise.all([health(),health()]);
 assert.equal(count,2);
 assert.equal(first,second);
 assert.equal(first.status,'unavailable');
 assert.equal(first.modelAccess.live,'network_error');
 available=true;
 time=5000;
 assert.equal(bridgeReady(await health()),true);
 assert.equal(count,4);
 available=false;
 time=35000;
 assert.equal(bridgeReady(await health()),false);
 assert.equal(count,6);
});
