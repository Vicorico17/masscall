import {journalNamespace} from '../lib/permission.js';
import {permissionMock} from './permission-mock.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/telephony.js';
const originalFetch=globalThis.fetch;
const token='test-workspace-token-123456789';
function request(action,{auth=true,method='POST',body={}}={}){const req={url:'/api/telephony?action='+action,method,headers:{authorization:auth?'Bearer '+token:''},body};let status;let payload;const res={writeHead(s){status=s},end(v){payload=v}};return handler(req,res).then(()=>({status,data:JSON.parse(payload)}))}
function env(){Object.assign(process.env,{UPSTASH_REDIS_REST_URL:'https://redis.example.com',UPSTASH_REDIS_REST_TOKEN:'test',DEMO_HASH_SECRET:'h'.repeat(32)});process.env.MASSCALL_ADMIN_TOKEN=token;process.env.TWILIO_ACCOUNT_SID='AC'+'1'.repeat(32);process.env.TWILIO_AUTH_TOKEN='test';process.env.ENABLE_LIVE_CALLS='true';process.env.ENABLE_NUMBER_PURCHASES='false';process.env.VOICE_BRIDGE_URL='wss://bridge.example.com/media';process.env.VOICE_BRIDGE_SECRET='test-bridge-secret'}
test('paid and recording APIs reject unauthenticated requests',async()=>{env();for(const action of ['call','purchase','rename-number','recordings&call=CA'+'1'.repeat(32),'audio&recording=RE'+'1'.repeat(32)]){const r=await request(action,{auth:false});assert.equal(r.status,401)}});
test('purchases stay disabled until explicitly enabled',async()=>{env();const r=await request('purchase',{body:{number:'+14155550142',confirmPurchase:true}});assert.equal(r.status,403)});
test('live call identifies the missing or malformed bridge setting without returning secrets',async()=>{env();delete process.env.VOICE_BRIDGE_URL;let r=await request('call');assert.equal(r.status,503);assert.match(r.data.error,/VOICE_BRIDGE_URL/);env();process.env.VOICE_BRIDGE_URL='https://masscall.onrender.com';r=await request('call');assert.equal(r.status,503);assert.match(r.data.error,/present but invalid/);assert.ok(r.data.error.includes('received "https://masscall.onrender.com"'));env();delete process.env.VOICE_BRIDGE_SECRET;r=await request('call');assert.equal(r.status,503);assert.match(r.data.error,/VOICE_BRIDGE_SECRET/);assert.doesNotMatch(JSON.stringify(r.data),/test-bridge-secret/)});
test('number labels require an owned Twilio number and update its FriendlyName',async()=>{env();const sid='PN'+'a'.repeat(32),requests=[];globalThis.fetch=async(url,options)=>{requests.push({url:String(url),method:options.method,body:options.body&&new URLSearchParams(options.body)});return Response.json({sid,friendly_name:'Reception'})};try{const r=await request('rename-number',{body:{sid,friendlyName:'Sales line'}});assert.equal(r.status,200);assert.equal(requests.length,2);assert.equal(requests[0].method,'GET');assert.equal(requests[1].method,'POST');assert.match(requests[1].url,new RegExp(sid));assert.equal(requests[1].body.get('FriendlyName'),'Sales line');assert.equal((await request('rename-number',{body:{sid:'invalid',friendlyName:'Name'}})).status,400);assert.equal((await request('rename-number',{body:{sid,friendlyName:'x'.repeat(65)}})).status,400)}finally{globalThis.fetch=originalFetch}});
test('calls require calling consent and a valid international destination',async()=>{env();let r=await request('call',{body:{to:'+14155550142',from:'+14155550104',consent:false}});assert.equal(r.status,400);r=await request('call',{body:{to:'+1234',from:'+14155550104',consent:true,recordingConsent:true}});assert.equal(r.status,400)});
test('unrecorded call validates caller ownership and sends call context straight to the live agent',async()=>{env();let created;globalThis.fetch=async(url,options)=>{if(String(url).includes('IncomingPhoneNumbers'))return Response.json({incoming_phone_numbers:[{phone_number:'+14155550104'}]});if(String(url)==='https://bridge.example.com/health')return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok'});if(String(url)==='https://redis.example.com/')return Response.json({result:permissionMock(JSON.parse(options.body))??null});created=new URLSearchParams(options.body);return Response.json({sid:'CA'+'2'.repeat(32),status:'queued'})};try{const r=await request('call',{body:{to:'+447700900123',from:'+14155550104',consent:true,recordingConsent:true,objective:'Confirm appointment',contact:'Ioana Ionescu',callPlan:{category:'Prospects',company:'Atelier',role:'Owner',personNotes:'Asked for a callback.',templateName:'Prospect follow-up',opening:'Ask if now is a good time.',talkingPoints:'Ask about their goals.',closing:'Thank them and agree a next step.',completionTrigger:'They agree on a next step or decline.',branches:[{when:'They ask about price.',then:'Explain the approved price and check their budget.'}]},agent:{name:'Andreea',language:'Romanian',introduction:'Sunt {agent_name}, asistent AI.',opening:'Bună ziua, {full_name}!',closing:'La revedere!',addressMode:'full-name'}}});assert.equal(r.status,201);assert.equal(created.get('To'),'+447700900123');assert.equal(created.get('Record'),'false');assert.equal(created.get('RecordingChannels'),null);assert.equal(created.get('TimeLimit'),'300');assert.match(created.get('Twiml'),/<\/Connect><Say\b/);assert.doesNotMatch(created.get('Twiml'),/înregistrat/);assert.match(created.get('Twiml'),/<Connect><Stream/);assert.match(created.get('Twiml'),/signature/);assert.doesNotMatch(created.get('Twiml'),/test-bridge-secret/);const chunks=[...created.get('Twiml').matchAll(/name="context\d+" value="([^"]+)"/g)].map(m=>m[1]).join('');const context=JSON.parse(Buffer.from(chunks,'base64url').toString());assert.equal(context.recording,false);assert.equal(context.contact,'Ioana Ionescu');assert.equal(context.callPlan.category,'Prospects');assert.equal(context.callPlan.templateName,'Prospect follow-up');assert.equal(context.callPlan.completionTrigger,'They agree on a next step or decline.');assert.deepEqual(context.callPlan.branches,[{when:'They ask about price.',then:'Explain the approved price and check their budget.'}]);assert.equal(context.agent.opening,'Bună ziua, {full_name}!');assert.equal(context.agent.closing,'La revedere!');assert.equal(context.agent.addressMode,'full-name')}finally{globalThis.fetch=originalFetch}});
test('unavailable voice bridge prevents a silent billed call',async()=>{env();let callCreated=false;globalThis.fetch=async url=>{if(String(url).includes('IncomingPhoneNumbers'))return Response.json({incoming_phone_numbers:[{phone_number:'+14155550104'}]});if(String(url)==='https://bridge.example.com/health')return Response.json({status:'starting'},{status:503});callCreated=true;return Response.json({sid:'CA'+'2'.repeat(32)})};try{const r=await request('call',{body:{to:'+447700900123',from:'+14155550104',consent:true,recordingConsent:true,objective:'Confirm appointment'}});assert.equal(r.status,503);assert.match(r.data.error,/No call was placed/);assert.equal(callCreated,false)}finally{globalThis.fetch=originalFetch}});
test('malformed recording IDs cannot become provider URLs',async()=>{env();const r=await request('audio&recording=..%2Fsecret',{method:'GET'});assert.equal(r.status,400)});
test('upstream errors propagate without fake success',async()=>{env();globalThis.fetch=async()=>Response.json({message:'Invalid credentials'},{status:401});try{const r=await request('numbers',{method:'GET'});assert.equal(r.status,401);assert.equal(r.data.error,'Invalid credentials')}finally{globalThis.fetch=originalFetch}});
test('number search defaults to Romanian voice inventory',async()=>{env();let requested;globalThis.fetch=async url=>{requested=String(url);return Response.json({available_phone_numbers:[]})};try{const r=await request('search',{method:'GET'});assert.equal(r.status,200);assert.match(requested,/AvailablePhoneNumbers\/RO\/Local\.json\?VoiceEnabled=true/)}finally{globalThis.fetch=originalFetch}});
test('individual call status requires authentication and a valid SID',async()=>{
 env();assert.equal((await request('call-status&call=invalid',{method:'GET'})).status,400);
 assert.equal((await request('call-status&call=CA'+'1'.repeat(32),{method:'GET',auth:false})).status,401);
 const sid='CA'+'1'.repeat(32);let called;
 globalThis.fetch=async url=>{called=String(url);return Response.json({sid,status:'in-progress',to:'+12025550182',duration:'12',private_field:'hidden'})};
 try{const result=await request('call-status&call='+sid,{method:'GET'});assert.equal(result.status,200);assert.equal(result.data.status,'in-progress');assert.equal('private_field' in result.data,false);assert.ok(called.endsWith('Calls/'+sid+'.json'))}finally{globalThis.fetch=originalFetch}
});

test('hangup cancels pending calls and completes connected calls without changing terminal calls',async()=>{env();const sid='CA'+'8'.repeat(32);try{for(const status of ['queued','ringing','in-progress','completed']){const writes=[];globalThis.fetch=async(url,options)=>{if(options.method==='POST'){writes.push(new URLSearchParams(options.body).get('Status'));return Response.json({sid,status:writes[0]})}return Response.json({sid,status:writes[0]||status})};const result=await request('hangup',{body:{call:sid}});assert.equal(result.status,200);assert.deepEqual(writes,status==='completed'?[]:[status==='in-progress'?'completed':'canceled'])}}finally{globalThis.fetch=originalFetch}});

test('existing private audio URL stays unchanged and stereo is explicitly opt-in',async()=>{
 env();const sid='RE'+'a'.repeat(32),calls=[];
 let responseStatus=200;
 globalThis.fetch=async (url,options)=>{
  calls.push({url:String(url),auth:options.headers.Authorization});
  if(String(url).endsWith('.json'))return Response.json({status:'completed'});
  return new Response('audio',{status:responseStatus});
 };
 const get=async(query,auth=true)=>{
  const req={url:'/api/telephony?action=audio&recording='+sid+query,method:'GET',headers:{authorization:auth?'Bearer '+token:''}};
  let result;await handler(req,{writeHead(status,headers){result={status,headers}},end(body){result.body=body}});
  return result;
 };
 try{
  assert.equal((await get('&channels=2',false)).status,401);assert.equal(calls.length,0);
  assert.equal((await get('')).status,200);assert.ok(calls.at(-1).url.endsWith('mp3'));
  const r=await get('&channels=2');
  assert.equal(r.status,200);assert.equal(r.headers['Cache-Control'],'private, no-store');assert.equal(r.body.toString(),'audio');
  assert.ok(calls.at(-1).url.endsWith('mp3?RequestedChannels=2'));
  assert.ok(calls.at(-1).auth.startsWith('Basic '));
  responseStatus=400;assert.equal((await get('&channels=2')).status,422);
 }finally{globalThis.fetch=originalFetch}
});
test('admin opt-out is idempotent and blocks provider dialing even with consent; unavailable store fails closed',async()=>{
 env();const from='+14155550104',to='+447700900123',store=new Map();
 let posts=0,broken=false;
 globalThis.fetch=async(url,options)=>{
  if(String(url).includes('IncomingPhoneNumbers'))return Response.json({incoming_phone_numbers:[{phone_number:from}]});
  if(String(url)==='https://bridge.example.com/health')return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok'});
  if(String(url)==='https://redis.example.com/'){
   if(broken)return Response.json({});
   const [operation,key,value]=JSON.parse(options.body);
   assert.ok(!key.includes(to));
   if(operation==='SET'){store.set(key,value);return Response.json({result:'OK'})}
   return Response.json({result:store.get(key)||null});
  }
  posts++;throw Error('unexpected dial');
 };
 try{
  assert.equal((await request('opt-out',{body:{to},auth:false})).status,401);
  assert.equal((await request('opt-out',{body:{to:'123'}})).status,400);
  for(let i=0;i<2;i++)assert.equal((await request('opt-out',{body:{to}})).status,200);
  assert.equal(store.size,1);
  const body={from,to,consent:true,recordingConsent:true,objective:'Confirmare'};
  assert.equal((await request('call',{body})).status,403);
  broken=true;
  assert.equal((await request('call',{body})).status,503);
  assert.equal(posts,0);
 }finally{globalThis.fetch=originalFetch}
});

test('operator replay after lost provider response cannot dial twice',async()=>{
 env();
 let reserved=false,posts=0;
 globalThis.fetch=async(url,options)=>{
  if(String(url).includes('IncomingPhoneNumbers'))return Response.json({incoming_phone_numbers:[{phone_number:'+14155550104'}]});
  if(String(url).endsWith('/health'))return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok'});
  if(String(url).includes('redis.example.com')){
   const [command]=JSON.parse(options.body);
   if(command==='EVAL')return Response.json({result:permissionMock(JSON.parse(options.body))});
   if(command==='GET'||reserved)return Response.json({result:null});
   assert.equal(command,'SET');reserved=true;return Response.json({result:'OK'});
  }
  assert.ok(String(url).endsWith('/Calls.json'));posts++;throw new Error('timeout');
 };
 try{
  const body={to:'+447700900123',from:'+14155550104',consent:true,recordingConsent:true,objective:'Test',attemptId:crypto.randomUUID()};
  const first=await request('call',{body}),second=await request('call',{body});
  assert.equal(first.data.outcome,'unknown');assert.equal(second.data.outcome,'unknown');
  assert.equal(second.status,409);assert.equal(posts,1);
 }finally{globalThis.fetch=originalFetch}
});

test('operator flags, injected evidence and LiveKit switches cannot bypass server permission',async()=>{
 env();
 let posts=0,checks=0;
 const old=process.env.ENABLE_LIVEKIT_TEST_CALLS;
 process.env.ENABLE_LIVEKIT_TEST_CALLS='true';
 globalThis.fetch=async(url,options)=>{
  if(String(url).includes('IncomingPhoneNumbers'))return Response.json({incoming_phone_numbers:[{phone_number:'+14155550104'}]});
  if(String(url).endsWith('/health'))return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok'});
  if(String(url).includes('redis.example.com')){
   const command=JSON.parse(options.body);
   if(command[0]==='EVAL'){checks++;return Response.json({result:0})}
   return Response.json({result:null});
  }
  posts++;throw Error('unexpected provider request');
 };
 try{
  const body={to:'+447700900123',from:'+14155550104',consent:true,recordingConsent:true,Record:'true',objective:'Test',scope:{route:'self'},evidence:{approved:true}};
  for(const to of [body.to,'+447700900124']){
   const response=await request('call',{body:{...body,to}});
   assert.ok(response.status>=400);
  }
  assert.equal(checks,2);
  assert.equal((await request('call',{body:{...body,engine:'livekit'}})).status,503);
  assert.equal((await request('engine-config',{method:'GET'})).data.livekitEnabled,false);
  assert.equal(posts,0);
 }finally{
  globalThis.fetch=originalFetch;
  if(old===undefined)delete process.env.ENABLE_LIVEKIT_TEST_CALLS;
  else process.env.ENABLE_LIVEKIT_TEST_CALLS=old;
 }
});
