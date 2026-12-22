import './no-network.mjs';
const {journalNamespace}=await import('../lib/permission.js');
import {roPhone} from './phone-fixtures.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const {hash}=await import('../lib/demo.js');
import {permissionMock} from './permission-mock.js';
const {default:handler}=await import('../api/studio.js');
const {withinCallingHours,premiumContactCall}=await import('../lib/studio.js');
const originalFetch=globalThis.fetch;
function env(){Object.assign(process.env,{ENABLE_LIVE_CALLS:'true',STUDIO_ENABLED:'true',TWILIO_ACCOUNT_SID:'AC'+'1'.repeat(32),TWILIO_AUTH_TOKEN:'test',TWILIO_VERIFY_SERVICE_SID:'VA'+'2'.repeat(32),DEMO_FROM_NUMBER:roPhone(1,'fixed'),VOICE_BRIDGE_URL:'wss://bridge.example.com/media',VOICE_BRIDGE_SECRET:'bridge-secret',UPSTASH_REDIS_REST_URL:'https://redis.example.com',UPSTASH_REDIS_REST_TOKEN:'redis-test',DEMO_HASH_SECRET:'h'.repeat(32),TURNSTILE_SECRET_KEY:'turnstile-test',TURNSTILE_SITE_KEY:'public-site-test',STRIPE_SECRET_KEY:'stripe-test',STRIPE_PRICE_ID:'price_test',SITE_URL:'https://masscall.example.com'})}
async function request(action,body={},cookie='',method='POST',route=handler){const req={url:'/api/studio?action='+action,method,headers:{cookie,origin:'https://masscall.example.com'},body};let status,payload;const res={setHeader(){},writeHead(s){status=s},end(v){payload=v}};await route(req,res);return {status,data:JSON.parse(payload)}}
test('premium studio requires authentication and active subscription',async()=>{env();assert.equal((await request('agent',{agent:{}})).status,401);globalThis.fetch=async(url,options)=>{if(String(url).includes('redis.example.com')){const command=JSON.parse(options.body);if(command[0]==='GET'&&String(command[1]).startsWith('studio:session:'))return Response.json({result:roPhone(1)});return Response.json({result:null})}throw new Error('Unexpected request')};try{const cookie='masscall_studio='+'a'.repeat(43);assert.equal((await request('agent',{agent:{name:'A',company:'B',goal:'C',introduction:'D'}},cookie)).status,402)}finally{globalThis.fetch=originalFetch}});
test('paid Romanian agent can save a voice and place an unrecorded call to the verified mobile',async()=>{
 env();let created;const cookie='masscall_studio='+'a'.repeat(43);let savedAccount;
 globalThis.fetch=async(url,options={})=>{
  const target=String(url);
  if(target.includes('redis.example.com')){const command=JSON.parse(options.body);if(command[0]==='EXISTS')return Response.json({result:0});if(command[0]==='GET'&&command[1].startsWith('suppression:'))return Response.json({result:null});if(command[0]==='GET'){if(String(command[1]).startsWith('studio:session:'))return Response.json({result:roPhone(1)});if(String(command[1]).startsWith('studio:account:'))return Response.json({result:savedAccount||JSON.stringify({agent:{name:'Andreea',company:'Studio',goal:'Confirmă o programare',introduction:'Sunt asistent AI',voice:'marin',language:'Romanian'},subscription:'sub_test',customer:'cus_test'})})}if(command[0]==='SET'&&String(command[1]).startsWith('studio:account:'))savedAccount=command[2];return Response.json({result:command[0]==='EVAL'?1:'OK'})}
  if(target.includes('api.stripe.com/v1/subscriptions/sub_test'))return Response.json({customer:'cus_test',status:'active'});
  if(target==='https://bridge.example.com/health')return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok'});
  if(target.includes('/Calls.json')){created=new URLSearchParams(options.body);return Response.json({sid:'CA'+'3'.repeat(32),status:'queued'})}
  throw new Error('Unexpected request '+target);
 };
 try{
  const agent={name:'Elena',company:'Atelier',goal:'Confirmă programarea',introduction:'Sunt {agent_name}, asistent AI al {company_name}.',voice:'cedar',language:'Romanian'};
  let r=await request('agent',{agent},cookie);assert.equal(r.status,200);assert.equal(r.data.agent.voice,'cedar');assert.ok(savedAccount);
  r=await request('test-call',{to:roPhone(1),attemptId:'test-attempt-00002',consent:true,recordingConsent:true},cookie);assert.equal(r.status,201);assert.equal(created.get('To'),'+12025550101');assert.equal(created.get('Record'),'false');assert.equal(created.has('RecordingChannels'),false);assert.equal(created.has('RecordingTrack'),false);assert.doesNotMatch(created.get('Twiml'),/Înregistrăm/);assert.match(created.get('Twiml'),/<\/Connect><Say\b/);assert.match(created.get('Twiml'),/<Connect><Stream/);assert.equal(JSON.parse(Buffer.from([...created.get('Twiml').matchAll(/name="context\d+" value="([^"]+)"/g)].map(match=>match[1]).join(''),'base64url').toString()).recording,false);
 }finally{globalThis.fetch=originalFetch}
});
test('customer calls obey Romanian business hours',()=>{
 assert.equal(withinCallingHours(new Date('2026-09-23T06:00:00Z')),true);
 assert.equal(withinCallingHours(new Date('2026-09-23T15:00:00Z')),false);
 assert.equal(withinCallingHours(new Date('2026-09-26T10:00:00Z')),false);
});
test('contact calls require consent and an assigned number',async()=>{
 env();const agent={name:'Elena',company:'Atelier',goal:'Confirmă programarea',introduction:'Sunt asistent AI',language:'Romanian',voice:'marin'};
 await assert.rejects(()=>premiumContactCall(roPhone(1),{agent},{attemptId:'test-attempt-00001',to:roPhone(2),contact:'Contact test',consent:true,recordingConsent:true},new Date('2026-09-23T10:00:00Z')),error=>error.status===403);
 await assert.rejects(()=>premiumContactCall(roPhone(1),{agent,number:'+12025550180'},{attemptId:'test-attempt-00001',to:roPhone(2),contact:'Contact test',consent:false,recordingConsent:false},new Date('2026-09-23T10:00:00Z')),error=>error.status===400);
});
test('paid contact call uses assigned number, goal and Romanian mobile without recording',async()=>{
 env();let created;
 globalThis.fetch=async(url,options={})=>{
  const target=String(url);
  if(target.includes('redis.example.com')){const [cmd]=JSON.parse(options.body);return Response.json({result:{EVAL:1,GET:null,EXISTS:0,SET:'OK',LPUSH:1,LTRIM:'OK'}[cmd]})}
  if(target==='https://bridge.example.com/health')return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok'});
  if(target.includes('/Calls.json')){created=new URLSearchParams(options.body);return Response.json({sid:'CA'+'4'.repeat(32),status:'queued'})}
  throw new Error('Unexpected request '+target);
 };
 try{
  const data={number:'+12025550180',agent:{name:'Elena',company:'Atelier',goal:'Confirmă o programare',introduction:'Sunt asistentul AI.',language:'Romanian',voice:'cedar'}};
  const call=await premiumContactCall(roPhone(1),data,{attemptId:'test-attempt-00001',to:roPhone(2),contact:'Contact test',consent:true,recordingConsent:true},new Date('2026-09-23T10:00:00Z'));
  assert.match(call.sid,/^CA/);assert.equal(created.get('To'),'+12025550102');assert.equal(created.get('From'),'+12025550180');assert.equal(created.get('Record'),'false');assert.equal(created.has('RecordingChannels'),false);assert.equal(created.has('RecordingTrack'),false);assert.doesNotMatch(created.get('Twiml'),/Înregistrăm/);assert.match(created.get('Twiml'),/<\/Connect><Say\b/);assert.match(created.get('Twiml'),/<Connect><Stream/);assert.equal(JSON.parse(Buffer.from([...created.get('Twiml').matchAll(/name="context\d+" value="([^"]+)"/g)].map(match=>match[1]).join(''),'base64url').toString()).recording,false);
 }finally{globalThis.fetch=originalFetch}
});
test('opted-out contacts cannot be called again',async()=>{
 env();globalThis.fetch=async(url,options={})=>{const command=JSON.parse(options.body);if(String(url).includes('redis.example.com')&&command[0]==='EXISTS')return Response.json({result:1});throw new Error('Unexpected provider call')};
 try{await assert.rejects(()=>premiumContactCall(roPhone(1),{number:'+12025550180',agent:{goal:'Test'}},{attemptId:'test-attempt-00001',to:roPhone(2),contact:'Contact test',consent:true,recordingConsent:true},new Date('2026-09-23T10:00:00Z')),error=>error.status===403)}finally{globalThis.fetch=originalFetch}
});
test('stored customer and fabricated redirect cannot initiate or activate billing',async()=>{
 env();const cookie='masscall_studio='+'a'.repeat(43);let external=0;
 globalThis.fetch=async(url,options)=>{
  if(!String(url).includes('redis.example.com')){external++;throw Error('Unexpected request')}
  const [,key]=JSON.parse(options.body);
  return Response.json({result:key.startsWith('studio:session:')?roPhone(1):JSON.stringify({customer:'cus_owned'})});
 };
 try{
  for(const action of ['checkout','checkout-complete','billing-portal']){
   const response=await request(action,{sessionId:'cs_test_fixture',amount:1,paid:true},cookie);
   assert.equal(response.status,503);assert.equal(response.data.paid,undefined);
  }
  assert.equal(external,0);
 }finally{globalThis.fetch=originalFetch}
});
test('recording deletion requires ownership of its call',async()=>{
 env();const cookie='masscall_studio='+'a'.repeat(43),recording='RE'+'6'.repeat(32);let deletes=0,owned=false;
 globalThis.fetch=async(url,options={})=>{
  const target=String(url);
  if(target.includes('redis.example.com')){const command=JSON.parse(options.body);if(command[0]==='GET'&&String(command[1]).startsWith('studio:session:'))return Response.json({result:roPhone(1)});if(command[0]==='GET'&&String(command[1]).startsWith('studio:account:'))return Response.json({result:JSON.stringify({agent:{},customer:'cus_owned',subscription:'sub_owned'})});if(command[0]==='LRANGE')return Response.json({result:owned?['CA'+'7'.repeat(32)]:[]})}
  if(target.includes('subscriptions/sub_owned'))return Response.json({customer:'cus_test',status:'active'});
  if(target.includes('/Recordings/'+recording+'.json')){if(options.method==='DELETE'){deletes++;return new Response(null,{status:204})}return Response.json({status:'completed',call_sid:'CA'+'7'.repeat(32)})}
  throw new Error('Unexpected request '+target);
 };
 try{assert.equal((await request('delete-recording',{recording},cookie)).status,404);assert.equal(deletes,0);owned=true;assert.equal((await request('delete-recording',{recording},cookie)).status,200);assert.equal(deletes,1)}finally{globalThis.fetch=originalFetch}
});

test('disabled workspace denies checkout and calls without external requests',async()=>{
 env();process.env.STUDIO_ENABLED='false';
 const calls=[];
 globalThis.fetch=async url=>{calls.push(url);throw new Error('No external traffic expected')};
 try{
  assert.equal((await request('config',{},'','GET')).data.enabled,false);
  for(const action of ['checkout','contact-call','login-start','billing-portal'])assert.equal((await request(action)).status,503);
  assert.deepEqual(calls,[]);
 }finally{globalThis.fetch=originalFetch;env()}
});

test('workspace blocks duplicate checkout, foreign subscription and disabled calls',async()=>{
 env();process.env.ENABLE_LIVE_CALLS='false';
 const cookie='masscall_studio='+'b'.repeat(43);
 let owner='cus_own',count=0;
 globalThis.fetch=async(url,options)=>{
  if(url.includes('redis.example.com')){
   const [,key]=JSON.parse(options.body);
   return Response.json({result:key.startsWith('studio:session:')?roPhone(1):JSON.stringify({subscription:'sub_own',customer:'cus_own'})});
  }
  if(url.endsWith('/subscriptions/sub_own'))return Response.json({status:'active',customer:owner});
  count++;throw new Error('Unexpected request');
 };
 try{
  assert.equal((await request('checkout',{},cookie)).status,503);
  assert.equal((await request('test-call',{to:roPhone(1),attemptId:'test-attempt-00002',consent:true,recordingConsent:true},cookie)).status,402);
  owner='cus_other';
  assert.equal((await request('me',{},cookie,'GET')).data.active,false);
  assert.equal(count,0);
 }finally{globalThis.fetch=originalFetch;env()}
});
test('global refusal, late refusal, unavailable suppression and rapid redial block dialing',async()=>{
 env();
 for(const [mode,status] of [['global',403],['late',403],['failed',503],['rapid',429]]){
  let reads=0;
  globalThis.fetch=async(url,options={})=>{
   if(String(url)==='https://bridge.example.com/health')return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok'});
   assert.match(String(url),/redis\.example\.com/);
   const [cmd,key]=JSON.parse(options.body);
   if(cmd==='GET')assert.match(key,/^suppression:v1:/);
   const result={GET:mode==='global'?'1':null,EXISTS:mode==='failed'?null:mode==='late'&&cmd==='EXISTS'&&++reads===2?1:0,EVAL:mode==='rapid'?-2:1,SET:null}[cmd];
   return Response.json({result});
  };
  try{await assert.rejects(()=>premiumContactCall(roPhone(1),{number:'+12025550180',agent:{goal:'Test'}},{attemptId:'test-attempt-00001',to:roPhone(2),contact:'Contact test',consent:true,recordingConsent:true},new Date('2026-09-23T10:00:00Z')),e=>e.status===status)}
  finally{globalThis.fetch=originalFetch}
 }
});
test('authenticated opt-out works without billing and checks write acknowledgement',async()=>{
 env();let result='OK';const writes=[];const cookie='masscall_studio='+'a'.repeat(43);
 globalThis.fetch=async(url,options)=>{
  assert.match(String(url),/redis\.example\.com/);
  const [cmd,key]=JSON.parse(options.body);
  if(cmd==='GET'){assert.match(key,/^studio:session:/);return Response.json({result:roPhone(1)})}
  assert.equal(cmd,'SET');writes.push(key);assert.match(key,/^studio:tenant-block:v3:[a-f0-9]{64}:[a-f0-9]{64}$/);return Response.json({result});
 };
 try{
  assert.equal((await request('opt-out',{to:roPhone(2)},cookie)).status,200);
  assert.deepEqual(writes,[`studio:tenant-block:v3:${hash(roPhone(1))}:${hash(roPhone(2))}`]);
  result=null;
  assert.equal((await request('opt-out',{to:roPhone(2)},cookie)).status,503);
 }finally{globalThis.fetch=originalFetch}
});

test('Studio reserves once, keeps ambiguous attempts and releases only rejected calls',async()=>{
 env();
 const cookie='masscall_studio='+'a'.repeat(43),reserved=new Set();
 let dials=0,mode='timeout',releases=0;
 globalThis.fetch=async(url,options)=>{
  if(String(url).includes('redis.example.com')){
   const command=JSON.parse(options.body),[cmd,key,count,quota,attempt]=command;
   const permit=permissionMock(command);if(permit!==undefined)return Response.json({result:permit});
   if(cmd==='EXISTS')return Response.json({result:0});
   if(cmd==='GET'&&key.startsWith('suppression:'))return Response.json({result:null});
   if(cmd==='GET')return Response.json({result:key.startsWith('studio:session:')?roPhone(1):JSON.stringify({agent:{goal:'Test'},subscription:'sub_test',customer:'cus_test'})});
   if(cmd==='LPUSH')throw Error('offline');
   assert.equal(cmd,'EVAL');assert.equal(count,2);assert.match(quota,/studio:test:/);
   if(key.includes('DECR')){reserved.delete(attempt);releases++;return Response.json({result:1})}
   if(reserved.has(attempt))return Response.json({result:-1});
   reserved.add(attempt);return Response.json({result:1});
  }
  if(String(url).includes('api.stripe.com'))return Response.json({customer:'cus_test',status:'active'});
  if(String(url).endsWith('/health'))return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok'});
  assert.ok(String(url).endsWith('/Calls.json'));dials++;
  if(mode==='timeout')throw Error('timeout');
  if(mode==='reject')return Response.json({message:'rejected'},{status:400});
  return Response.json({sid:'CA'+'1'.repeat(32),status:'queued'});
 };
 const run=id=>request('test-call',{to:roPhone(1),consent:true,recordingConsent:true,attemptId:'test-attempt-0000'+id},cookie);
 try{
  assert.equal((await request('test-call',{to:roPhone(4),consent:true,attemptId:'test-attempt-0000x'},cookie)).status,400);
  assert.equal(dials,0);
  assert.equal((await run(1)).data.outcome,'unknown');
  assert.equal((await run(1)).status,409);
  assert.equal(dials,1);assert.equal(releases,0);
  mode='reject';assert.equal((await run(2)).data.outcome,'failed');assert.equal(releases,1);
  mode='accept';const accepted=await run(2);
  assert.equal(accepted.data.outcome,'accepted');assert.equal(accepted.data.trackingAvailable,false);
  assert.equal((await run(2)).status,409);assert.equal(dials,3);
 }finally{globalThis.fetch=originalFetch}
});

test('one Studio number can submit two contact calls before either returns',async()=>{
 env();
 const posts=[],pending=[],locks=new Set(),data={number:'+12025550180',agent:{goal:'Test'}};
 globalThis.fetch=async(url,options)=>{
  if(String(url).includes('redis.example.com')){
   const command=JSON.parse(options.body),[cmd,script,n,quota,attempt,lock]=command;
   const permit=permissionMock(command);if(permit!==undefined)return Response.json({result:permit});
   if(cmd==='EVAL'){
    assert.equal(n,3);assert.match(quota,/studio:outbound:/);assert.match(attempt,/studio:attempt:/);
    assert.ok(script.indexOf("EXISTS',KEYS[3]")>=0&&script.indexOf("EXISTS',KEYS[3]")<script.indexOf("INCR'"));
    if(locks.has(lock))return Response.json({result:-2});
    locks.add(lock);return Response.json({result:1});
   }
   return Response.json({result:{GET:null,EXISTS:0,LPUSH:1,LTRIM:'OK',SET:'OK'}[cmd]});
  }
  if(String(url).endsWith('/health'))return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok'});
  assert.ok(String(url).endsWith('/Calls.json'));
  posts.push([options.body.get('From'),options.body.get('To')]);
  return new Promise(resolve=>{
   pending.push(resolve);
   if(pending.length===2)pending.forEach((done,i)=>done(Response.json({sid:'CA'+String(i).repeat(32),status:'queued'})));
  });
 };
 const start=(to,id)=>premiumContactCall(roPhone(1),data,{to,contact:'Test',consent:true,recordingConsent:true,attemptId:'contact-attempt-000'+id},new Date('2026-09-23T10:00:00Z'));
 try{
  const targets=[roPhone(2),roPhone(3)];
  const [a,b]=await Promise.all(targets.map(start));
  assert.notEqual(a.sid,b.sid);assert.deepEqual(posts.sort(),['+12025550102','+12025550103'].map(to=>[data.number,to]));
  await assert.rejects(start(targets[0],3),e=>e.status===429);
  assert.equal(posts.length,2);
 }finally{globalThis.fetch=originalFetch}
});

test('Studio history keeps working rows and polls only owned calls',async()=>{
 env();
 const ids=['1','2'].map(n=>'CA'+n.repeat(32)),cookie='masscall_studio='+'a'.repeat(43);
 const get=action=>request(action,{},cookie,'GET');
 globalThis.fetch=async(url,options)=>{
  if(String(url).includes('redis.example.com')){
   const [cmd]=JSON.parse(options.body);
   return Response.json({result:cmd==='GET'?roPhone(1):ids});
  }
  if(String(url).includes(ids[1]))throw Error('offline');
  assert.ok(String(url).includes(ids[0]));return Response.json({status:'busy'});
 };
 try{
  assert.deepEqual((await get('history')).data.calls.map(row=>row.status),['busy','unknown']);
  assert.equal((await get('call-status&call='+ids[0])).data.status,'busy');
  assert.equal((await get('call-status&call=CA'+'3'.repeat(32))).status,404);
 }finally{globalThis.fetch=originalFetch}
});

test('customer flags and forged proof cannot replace a server permission or bypass suppression',async()=>{
 env();
 for(const missing of [null,0]){
  let posts=0,checked=0;
  globalThis.fetch=async(url,options)=>{
   if(String(url).includes('redis.example.com')){
    const command=JSON.parse(options.body);
    if(permissionMock(command)!==undefined){
     checked++;
     return Response.json({result:missing});
    }
    return Response.json({result:{EVAL:1,GET:null,EXISTS:0}[command[0]]});
   }
   if(String(url).endsWith('/health'))return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok'});
   posts++;
   throw Error('forbidden');
  };
  try{
   const body={to:roPhone(2),contact:'Test',consent:true,recordingConsent:true,permission:{valid:true},route:'self',attemptId:'customer-replay-test'};
   await assert.rejects(premiumContactCall(roPhone(1),{number:'+12025550180',agent:{goal:'Test'}},body,new Date('2026-09-23T10:00:00Z')));
   assert.equal(checked,1);
   assert.equal(posts,0);
  }finally{globalThis.fetch=originalFetch}
 }
});

test('Studio login rejects a demo-only code, wrong recipient, changed SID and concurrent replay',async t=>{
 env();
 const phone=roPhone(2),sid='VE'+'a'.repeat(32),service='VA'+'b'.repeat(32);
 let pending,checks=0,sessions=0,mode='to';
 t.after(()=>{globalThis.fetch=originalFetch;delete process.env.TWILIO_STUDIO_VERIFY_SERVICE_SID});
 globalThis.fetch=async(url,options)=>{
  if(String(url).includes('turnstile'))return Response.json({success:true});
  if(String(url).includes('redis.example.com')){
   const [op,key,value,k,expected]=JSON.parse(options.body);
   if(op==='SET'){
    if(key.startsWith('studio:session:v2:'))sessions++;
    else pending=value;
    return Response.json({result:'OK'});
   }
   if(op==='GET')return Response.json({result:pending??null});
   if(op==='EVAL'&&k.startsWith('studio:verification:')){
    const match=!!pending&&pending===expected;
    if(match)pending=null;
    return Response.json({result:Number(match)});
   }
   return Response.json({result:1});
  }
  assert.ok(String(url).includes('/'+service+'/'));
  if(String(url).endsWith('/Verifications'))return Response.json({status:'pending',to:phone,sid});
  assert.equal(options.body.get('VerificationSid'),sid);checks++;
  return Response.json({status:'approved',to:mode==='to'?roPhone(3):phone,sid:mode==='sid'?'VE'+'c'.repeat(32):sid});
 };
 const start=()=>request('login-start',{phone,challenge:'X'.repeat(28)});
 const check=requestId=>request('login-check',{phone,code:'123456',requestId});
 assert.equal((await check('a'.repeat(32))).status,409);
 process.env.TWILIO_STUDIO_VERIFY_SERVICE_SID=process.env.TWILIO_VERIFY_SERVICE_SID;
 assert.equal((await start()).status,503);
 process.env.TWILIO_STUDIO_VERIFY_SERVICE_SID=service;
 const {data:{requestId}}=await start();
 assert.equal((await check('b'.repeat(32))).status,409);assert.equal(checks,0);
 assert.equal((await check(requestId)).status,409);
 mode='sid';assert.equal((await check(requestId)).status,409);
 mode='ok';
 assert.deepEqual((await Promise.all([check(requestId),check(requestId)])).map(r=>r.status).sort(),[200,409]);
 assert.equal(sessions,1);
});

test('manual exclusions cannot impersonate another tenant or create global blocks',async t=>{
 env();
 const cookie='masscall_studio='+'a'.repeat(43),owner=roPhone(1),other=roPhone(2),to=roPhone(3);
 const ownKey=`studio:tenant-block:v3:${hash(owner)}:${hash(to)}`;
 const entries=new Set();
 let fail=false;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.match(String(url),/redis\.example\.com/);
  const [cmd,key]=JSON.parse(options.body);
  if(cmd==='GET'){assert.match(key,/^studio:session:v2:/);return Response.json({result:owner})}
  assert.equal(cmd,'SET');assert.equal(key,ownKey);entries.add(key);
  if(fail)throw Error('ack lost');
  return Response.json({result:'OK'});
 });
 assert.equal((await request('opt-out',{to})).status,401);
 for(const fields of [{owner:other},{phone:other},{scope:'global'},{tenant:hash(other)},{global:true}]){
  assert.equal((await request('opt-out',{to,...fields},cookie)).status,400);
 }
 assert.equal(entries.size,0);
 fail=true;assert.equal((await request('opt-out',{to},cookie)).status,503);
 fail=false;
 const results=await Promise.all([1,2].map(()=>request('opt-out',{to},cookie)));
 assert.ok(results.every(r=>r.status===200&&r.data.scope==='tenant'));
 assert.deepEqual([...entries],[ownKey]);
});

test('both historical and current exclusions stop only the affected Studio tenant before readiness',async t=>{
 env();
 const owner=roPhone(1),other=roPhone(2),to=roPhone(3);
 let blocked,reads=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(String(url).endsWith('/health')){reads++;return Response.json({status:'unavailable'},{status:503})}
  const [op,key,legacy]=JSON.parse(options.body);
  if(op==='EXISTS'){
   assert.match(key,/^studio:tenant-block:v3:/);assert.match(legacy,/^studio:optout:/);
   return Response.json({result:Number(blocked.has(key))+Number(blocked.has(legacy))});
  }
  assert.equal(op,'GET');assert.match(key,/^suppression:v1:/);
  return Response.json({result:null});
 });
 const attempt=phone=>premiumContactCall(phone,{number:'+12025550180',agent:{goal:'Test'}},
  {to,contact:'Test',consent:true,attemptId:'test-attempt-00001'},new Date('2026-09-23T10:00:00Z'));
 const keys=['studio:tenant-block:v3','studio:optout'].map(prefix=>`${prefix}:${hash(owner)}:${hash(to)}`);
 for(const subset of [[keys[0]],[keys[1]],keys]){
  blocked=new Set(subset);
  await assert.rejects(attempt(owner),{status:403});
 }
 assert.equal(reads,0);
 await assert.rejects(attempt(other),{status:503,code:'VOICE_BRIDGE_UNAVAILABLE'});
 assert.equal(reads,1);
});

test('unsubscribed Studio with no Stripe config keeps tenant exclusion and denies dispatch before permission',async()=>{
 env()
 delete process.env.STRIPE_SECRET_KEY
 delete process.env.STRIPE_PRICE_ID
 // Bypass the test-only synthetic entitlement by importing the actual route.
 const {default:route}=await import('../api/studio.js?guard')
 const cookie='masscall_studio='+'a'.repeat(43), commands=[]
 globalThis.fetch=async(url,options)=>{
  assert.match(String(url),/redis\.example\.com/)
  const [op,key]=JSON.parse(options.body)
  commands.push([op,key])
  if(op==='GET'&&key.startsWith('studio:session:'))return Response.json({result:roPhone(1)})
  if(op==='GET'&&key.startsWith('studio:account:'))return Response.json({result:JSON.stringify({subscription:'sub_test',customer:'cus_test'})})
  if(op==='SET'&&key==='studio:tenant-block:v3:'+hash(roPhone(1))+':'+hash(roPhone(2)))return Response.json({result:'OK'})
  throw Error('unexpected command')
 }
 try{
  assert.equal((await request('config',{},'','GET',route)).data.enabled,true)
  assert.equal((await request('opt-out',{to:roPhone(2)},cookie,'POST',route)).status,200)
  assert.equal(commands.length,2)
  commands.length=0
  for(const action of ['test-call','contact-call']){
   assert.equal((await request(action,{to:roPhone(1),consent:true},cookie,'POST',route)).status,402)
  }
  assert.deepEqual(commands.map(([op])=>op),['GET','GET','GET','GET'])
  delete process.env.VOICE_BRIDGE_SECRET
  delete process.env.TWILIO_ACCOUNT_SID
  assert.equal((await request('opt-out',{to:roPhone(2)},cookie,'POST',route)).status,200)
  assert.equal((await request('opt-out',{to:roPhone(2),tenant:'other'},cookie,'POST',route)).status,400)
  assert.equal((await request('opt-out',{to:roPhone(2)},'','POST',route)).status,401)
 }finally{globalThis.fetch=originalFetch;env()}
})
