import {journalNamespace} from '../lib/permission.js';
import {permissionMock} from './permission-mock.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,createHash} from 'node:crypto';
import handler from '../api/campaigns.js';
import {createCampaign,normalizeCampaign,withinCampaignCallingHours,nextCampaignCallingTime,runCampaignJob,verifyCampaignSignature} from '../lib/campaigns.js';
import {hash} from '../lib/demo.js';

const token='workspace-campaign-test-token-123456';
const originalFetch=globalThis.fetch;
function env(){Object.assign(process.env,{MASSCALL_ADMIN_TOKEN:token,TWILIO_ACCOUNT_SID:'AC'+'1'.repeat(32),TWILIO_AUTH_TOKEN:'twilio-test',ENABLE_LIVE_CALLS:'true',VOICE_BRIDGE_URL:'wss://bridge.example.com/media',VOICE_BRIDGE_SECRET:'bridge-test-secret',QSTASH_TOKEN:'qstash-test',QSTASH_CURRENT_SIGNING_KEY:'current-signing-key-test',QSTASH_NEXT_SIGNING_KEY:'next-signing-key-test',QSTASH_URL:'https://qstash.example.com',UPSTASH_REDIS_REST_URL:'https://redis.example.com',UPSTASH_REDIS_REST_TOKEN:'redis-test',DEMO_HASH_SECRET:'h'.repeat(32),MASSCALL_PUBLIC_URL:'https://masscall.vercel.app'})}
function request(action,{auth=true,method='GET',body={}}={}){const req={url:'/api/campaigns?action='+action,method,headers:{authorization:auth?'Bearer '+token:''},body};let status,payload;const res={writeHead(value){status=value},end(value){payload=value}};return handler(req,res).then(()=>({status,data:JSON.parse(payload)}))}
const person=(overrides={})=>({id:'p1',name:'Contact test',phone:'+12025550131',category:'Prospects',company:'Atelier',role:'Owner',notes:'Interested in automation.',callConsent:true,recordingConsent:true,...overrides});
const campaign=(overrides={})=>({name:'Prospect follow-up',group:'Prospects',from:'+12025550199',runAt:new Date(Date.now()+60*60*1000).toISOString(),recipients:[person()],agent:{name:'Andreea',company:'Masscall',language:'Romanian',goal:'Book a demo',introduction:'Hello'},objective:'Ask whether they want a demo.',callPlan:{category:'Prospects',templateName:'Intro',opening:'Say hello',talkingPoints:'Ask about needs',closing:'Thank them',completionTrigger:'They agree or decline'},...overrides});
test('scheduled campaign validates future time, unique contacts and calling consent',()=>{
 const now=new Date();assert.equal(normalizeCampaign(campaign(),now).recipients.length,1);
 assert.throws(()=>normalizeCampaign(campaign({recipients:[person({callConsent:false})]}),now),/consimțământ/);
 assert.throws(()=>normalizeCampaign(campaign({recipients:[person(),person({id:'p2',name:'Different name'})]}),now),/more than once/);
 assert.throws(()=>normalizeCampaign(campaign({runAt:new Date(now.getTime()+30_000).toISOString()}),now),/one minute/);
 assert.throws(()=>normalizeCampaign(campaign({recipients:Array.from({length:21},(_,i)=>person({id:'p'+i,phone:'+120255501'+String(i).padStart(3,'0')}))}),now),/between 1 and 20/);
});
test('campaign worker only starts weekday calls from 09:00 to 17:55 Romania time',()=>{
 assert.equal(withinCampaignCallingHours(new Date('2026-09-30T07:00:00.000Z')),true); // Wednesday 10:00 EEST
 assert.equal(withinCampaignCallingHours(new Date('2026-09-30T14:54:00.000Z')),true); // 17:54 EEST
 assert.equal(withinCampaignCallingHours(new Date('2026-09-30T14:55:00.000Z')),false); // 17:55 EEST
 assert.equal(withinCampaignCallingHours(new Date('2026-10-03T08:00:00.000Z')),false);
 const next=nextCampaignCallingTime(new Date('2026-10-03T08:00:00.000Z'));
 assert.equal(withinCampaignCallingHours(next),true);
});
test('QStash callback JWT checks current and next signing keys, body, URL and expiry',()=>{
 env();const url='https://masscall.vercel.app/api/campaigns?action=run',body='{"campaignId":"abc","dispatchToken":"123"}';
 const make=(key,claims={})=>{const h=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url'),p=Buffer.from(JSON.stringify({iss:'Upstash',sub:url,exp:2000,nbf:1000,body:createHash('sha256').update(body).digest('base64'),...claims})).toString('base64url'),sig=createHmac('sha256',key).update(h+'.'+p).digest('base64url');return `${h}.${p}.${sig}`};
 assert.equal(verifyCampaignSignature(make('next-signing-key-test',{}),body,url,1500),true);
 assert.equal(verifyCampaignSignature(make('invalid-key'),body,url,1500),false);
 assert.equal(verifyCampaignSignature(make('next-signing-key-test'),body+' ',url,1500),false);
 assert.equal(verifyCampaignSignature(make('next-signing-key-test'),body,url+'/',1500),false);
 assert.equal(verifyCampaignSignature(make('next-signing-key-test',{exp:1200}),body,url,1500),false);
});
test('campaign scheduler route requires owner auth and publishes a consented contact snapshot',async()=>{
 env();let scheduledBody,scheduledAt;const store=new Map(),sets=new Map();
 globalThis.fetch=async(url,options)=>{
  const target=String(url);
  if(target.includes('IncomingPhoneNumbers'))return Response.json({incoming_phone_numbers:[{phone_number:'+12025550199'}]});
  if(target.startsWith('https://qstash.example.com/')){scheduledBody=JSON.parse(options.body);scheduledAt=options.headers['Upstash-Not-Before'];return Response.json({messageId:'msg_123'})}
  if(target.startsWith('https://redis.example.com/')){const command=JSON.parse(options.body),op=String(command[0]).toUpperCase(),key=command[1];if(permissionMock(command)!==undefined)return Response.json({result:permissionMock(command)});if(op==='SET'){store.set(key,String(command[2]));return Response.json({result:'OK'})}if(op==='SADD'){sets.set(key,[...(sets.get(key)||[]),String(command[2])]);return Response.json({result:1})}return Response.json({error:'unexpected redis command'},{status:400})}
  throw new Error('Unexpected URL '+target);
 };
 try{
  const policy={budgetCents:750,reserveCents:150,bridgeRetries:0};
  let response=await request('create',{method:'POST',body:campaign(policy)});assert.equal(response.status,201);
  const stored=JSON.parse(store.get('campaign:'+hash(response.data.campaign.id)));
  for(const [field,value] of Object.entries(policy))assert.equal(stored[field],value);
  assert.equal(scheduledBody.campaignId,response.data.campaign.id);assert.equal(scheduledBody.dispatchToken,response.data.campaign.dispatchToken);assert.ok(Number(scheduledAt)>0);assert.equal(response.data.campaign.messageId,'msg_123');
  const published=await request('create',{method:'POST',body:campaign({recipients:[person({callConsent:false})]})});assert.equal(published.status,400);assert.match(published.data.error,/consimțământ/);
  assert.equal(store.size,1);assert.equal(sets.get('campaign:index').length,1);
  response=await request('create',{auth:false,method:'POST',body:campaign()});assert.equal(response.status,401);
 }finally{globalThis.fetch=originalFetch}
});
test('QStash worker route verifies its callback signature without owner-token auth',async()=>{
 env();const url='https://masscall.vercel.app/api/campaigns?action=run',body=JSON.stringify({campaignId:'missing-campaign',dispatchToken:'dispatch'}),header=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url'),claims=Buffer.from(JSON.stringify({iss:'Upstash',sub:url,exp:2000000000,nbf:1,body:createHash('sha256').update(body).digest('base64')})).toString('base64url'),signature=createHmac('sha256',process.env.QSTASH_CURRENT_SIGNING_KEY).update(header+'.'+claims).digest('base64url');let status,payload;
 globalThis.fetch=async()=>Response.json({result:null});
 try{
  const req={url:'/api/campaigns?action=run',method:'POST',headers:{'upstash-signature':`${header}.${claims}.${signature}`},body};const res={writeHead(code){status=code},end(value){payload=value}};await handler(req,res);assert.equal(status,200);assert.equal(JSON.parse(payload).status,'missing');
  req.headers['upstash-signature']='invalid';await handler(req,res);assert.equal(status,401);
 }finally{globalThis.fetch=originalFetch}
});
test('a campaign waits for any active campaign call from the same Twilio number',async()=>{
 env();const store=new Map(),base=new Date('2026-09-30T07:00:00.000Z');let twilioPosts=0;
 globalThis.fetch=async(url,options)=>{
  const target=String(url);
  if(target.startsWith('https://qstash.example.com/'))return Response.json({messageId:'msg_'+Math.random()});
  if(target.startsWith('https://redis.example.com/')){const c=JSON.parse(options.body),op=String(c[0]).toUpperCase(),key=String(c[1]);if(op==='GET')return Response.json({result:store.get(key)||null});if(op==='SET'){if(c.includes('NX')&&store.has(key))return Response.json({result:null});store.set(key,String(c[2]));return Response.json({result:'OK'})}if(op==='SADD')return Response.json({result:1});if(op==='EVAL')return Response.json({result:1});if(op==='DEL'){store.delete(key);return Response.json({result:1})}throw new Error('Unexpected Redis op '+op)}
  if(target.includes('/Calls/CA'+'9'.repeat(32)+'.json'))return Response.json({sid:'CA'+'9'.repeat(32),status:'in-progress'});
  if(target.includes('/Calls.json')){twilioPosts++;return Response.json({sid:'CA'+'8'.repeat(32),status:'queued'})}
  throw new Error('Unexpected URL '+target);
 };
 try{
  const item=await createCampaign(campaign({runAt:new Date(base.getTime()+60_000).toISOString()}),base);
  store.set('campaign:active:'+hash(item.from),'CA'+'9'.repeat(32));
  const result=await runCampaignJob(item.id,item.dispatchToken,new Date(base.getTime()+2*60_000));
  assert.equal(result.status,'scheduled');assert.equal(twilioPosts,0);
 }finally{globalThis.fetch=originalFetch}
});
test('a campaign retries the same contact when the voice bridge is unavailable',async()=>{
 env();const store=new Map(),base=new Date('2026-09-30T07:00:00.000Z');let twilioPosts=0;
 globalThis.fetch=async(url,options={})=>{
  const target=String(url);
  if(target==='https://bridge.example.com/health')return Response.json({status:'starting'},{status:503});
  if(target.startsWith('https://qstash.example.com/'))return Response.json({messageId:'msg_'+Math.random()});
  if(target.startsWith('https://redis.example.com/')){const c=JSON.parse(options.body),op=String(c[0]).toUpperCase(),key=String(c[1]);if(op==='GET')return Response.json({result:store.get(key)||null});if(op==='SET'){if(c.includes('NX')&&store.has(key))return Response.json({result:null});store.set(key,String(c[2]));return Response.json({result:'OK'})}if(op==='SADD'||op==='EVAL')return Response.json({result:1});throw new Error('Unexpected Redis op '+op)}
  if(target.includes('/Calls.json')){twilioPosts++;return Response.json({sid:'CA'+'8'.repeat(32),status:'queued'})}
  throw new Error('Unexpected URL '+target);
 };
 try{
  const item=await createCampaign(campaign({runAt:new Date(base.getTime()+60_000).toISOString()}),base);
  const result=await runCampaignJob(item.id,item.dispatchToken,new Date(base.getTime()+2*60_000));
  const saved=JSON.parse(store.get('campaign:'+hash(item.id)));
  assert.equal(result.status,'rescheduled');assert.equal(saved.cursor,0);assert.equal(saved.recipients[0].status,'queued');assert.equal(twilioPosts,0);
  assert.equal(saved.reservedCents,0);
  assert.equal(saved.recipients[0].bridgeFailures,1);
  const retry=async current=>{
   store.delete('campaign:lock:'+hash(item.id));
   store.delete('campaign:dial-lock:'+hash(item.from));
   await runCampaignJob(item.id,current.dispatchToken,new Date(current.runAt));
   return JSON.parse(store.get('campaign:'+hash(item.id)));
  };
  const again=await retry(saved);
  assert.equal(Date.parse(again.runAt)-Date.parse(saved.runAt),120000);
  const stopped=await retry(again);
  assert.equal(stopped.status,'needs_review');
  assert.equal(stopped.reservedCents,0);assert.equal(twilioPosts,0);
  store.set('campaign:'+hash(item.id),JSON.stringify({...again,reservedCents:again.budgetCents}));
  assert.equal((await retry(again)).status,'budget_limit');
  assert.equal(twilioPosts,0);
 }finally{globalThis.fetch=originalFetch}
});
test('scheduled jobs never run before the requested second or outside the calling window',()=>{
 assert.equal(nextCampaignCallingTime(new Date('2026-09-30T07:00:45Z')).toISOString(),'2026-09-30T07:01:00.000Z');
 assert.equal(nextCampaignCallingTime(new Date('2026-10-02T14:54:01Z')).toISOString(),'2026-10-05T06:00:00.000Z');
});
test('campaign allocation limits the number of attempts and rejects invalid settings',()=>{
 const c=normalizeCampaign(campaign());
 assert.deepEqual([c.reservedCents,c.budgetCents,c.reserveCents,c.bridgeRetries],[0,500,100,2]);
 for(const invalid of [{budgetCents:2001},{reserveCents:99},{bridgeRetries:4},{bridgeRetries:1.5},{budgetCents:100,recipients:[person(),person({phone:'+12025550132'})]}])
  assert.throws(()=>normalizeCampaign(campaign(invalid)),{status:400});
});
test('disabling live calls stops existing campaign callbacks',async()=>{
 env();process.env.ENABLE_LIVE_CALLS='false';
 try{
  assert.equal((await request('create',{method:'POST',body:campaign()})).status,403);
  assert.deepEqual(await runCampaignJob('abc','token'),{status:'disabled'});
 }
 finally{env()}
});
test('a late opt-out skips the scheduled contact without spending a reserve or dialing',async()=>{
 env();const store=new Map(),base=new Date('2026-09-30T07:00:00.000Z');let posts=0;
 globalThis.fetch=async(url,options)=>{
  if(String(url)==='https://redis.example.com/'){
   const [op,key,value]=JSON.parse(options.body);
   if(op==='SET'){store.set(key,value);return Response.json({result:'OK'})}
   return Response.json({result:op==='GET'?store.get(key)||null:1});
  }
  if(String(url).includes('qstash.example.com'))return Response.json({messageId:'demo'});
  if(String(url)==='https://bridge.example.com/health')return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok'});
  posts++;throw Error('unexpected dial');
 };
 try{
  const item=await createCampaign(campaign({runAt:new Date(base.getTime()+60000).toISOString()}),base);
  const {suppressDestination}=await import('../lib/permission.js');
  await suppressDestination(item.recipients[0].phone);
  const result=await runCampaignJob(item.id,item.dispatchToken,new Date(base.getTime()+120000));
  const saved=JSON.parse(store.get('campaign:'+hash(item.id)));
  assert.equal(result.status,'completed');assert.equal(posts,0);
  assert.equal(saved.recipients[0].skipReason,'opt-out');assert.equal(saved.reservedCents,0);
 }finally{globalThis.fetch=originalFetch}
});

test('campaign flags and forged proof cannot schedule a second recipient without trusted evidence',async()=>{
 env();let checks=0,publishes=0;
 globalThis.fetch=async(url,options)=>{
  if(String(url).includes('redis.example.com')){
   const command=JSON.parse(options.body);
   if(permissionMock(command)!==undefined)return Response.json({result:++checks===1?1:null});
   return Response.json({result:null});
  }
  publishes++;throw Error('unexpected publish');
 };
 try{
  await assert.rejects(createCampaign(campaign({recipients:[person(),person({id:'p2',phone:'+12025550133',permission:{verified:true}})]})));
  assert.equal(checks,2);assert.equal(publishes,0);
 }finally{globalThis.fetch=originalFetch}
});

test('campaign dispatch rechecks evidence, serializes concurrent jobs and never records',async()=>{
 env();
 const {pauseFixture}=await import('./fixture-outbound.mjs')
 for(const allowed of [false,true,'pause']){
  const store=new Map(),posts=[],base=new Date('2026-09-30T07:00:00Z');
  let permits=0;
  globalThis.fetch=async(url,options)=>{
   if(String(url).includes('redis.example.com')){
    const cmd=JSON.parse(options.body),[op,key,value]=cmd;
    if(op==='EVAL'&&key.includes('KEEPTTL')&&cmd[3].startsWith('campaign:')){
     assert.equal(store.get(cmd[3]),cmd[5])
     store.set(cmd[3],cmd[6]);return Response.json({result:1})
    }
    if(permissionMock(cmd)!==undefined)return Response.json({result:++permits===1||allowed?1:null});
    if(op==='SET'){
     if(cmd.includes('NX')&&store.has(key))return Response.json({result:null});
     if(allowed==='pause'&&String(value).includes('\"dialing\"'))pauseFixture(true);
     store.set(key,value);return Response.json({result:'OK'});
    }
    return Response.json({result:op==='GET'?store.get(key)??null:1});
   }
   if(String(url).includes('qstash.example.com'))return Response.json({messageId:'demo'});
   if(String(url).endsWith('/health'))return Response.json({withdrawalProtocol:3,namespace:journalNamespace(),status:'ok'});
   assert.ok(String(url).endsWith('/Calls.json'));posts.push(options.body);
   return Response.json({sid:'CA'+'a'.repeat(32),status:'queued'});
  };
  try{
   const item=await createCampaign(campaign({runAt:new Date(base.getTime()+60000).toISOString(),recipients:[person({recordingConsent:false})]}),base);
   const run=()=>runCampaignJob(item.id,item.dispatchToken,new Date(base.getTime()+120000));
   const results=await Promise.all([run(),run()]);
   assert.ok(results.some(row=>row.status==='already-running'));
   if(allowed==='pause'){
    assert.ok(results.some(row=>row.status==='needs_review'))
    const saved=JSON.parse(store.get('campaign:'+hash(item.id)))
    assert.equal(saved.cursor,0);assert.equal(saved.reservedCents,0)
    assert.equal(posts.length,0);assert.equal(permits,1)
    continue
   }
   assert.equal(permits,2);assert.equal(posts.length,allowed?1:0);
   if(allowed){
    assert.equal(posts[0].get('Record'),'false');
    assert.equal(posts[0].has('RecordingChannels'),false);
    assert.doesNotMatch(posts[0].get('Twiml'),/Înregistrăm|<Record/i);
   }
  }finally{pauseFixture(false);globalThis.fetch=originalFetch}
 }
});

test('unhooked campaign routes and direct job stop before reservations, cursor or recipient permission',async t=>{
 env()
 const {default:guarded}=await import('../api/campaigns.js?guard')
 const jobs=await import('../lib/campaigns.js?guard')
 const fetch=t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected transport'))
 const send=async(action,body,headers)=>{
  const res={writeHead(status){this.status=status},end(raw){this.data=JSON.parse(raw)}}
  await guarded({url:'/api/campaigns?action='+action,method:'POST',headers,body},res)
  return res
 }
 assert.equal((await send('create',campaign(),{authorization:'Bearer '+token})).status,403)
 await assert.rejects(jobs.createCampaign(campaign()),{status:403})
 const body=JSON.stringify({campaignId:'abc',dispatchToken:'123'})
 const h=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url')
 const p=Buffer.from(JSON.stringify({iss:'Upstash',sub:process.env.MASSCALL_PUBLIC_URL+'/api/campaigns?action=run',exp:Math.floor(Date.now()/1000)+60,nbf:0,body:createHash('sha256').update(body).digest('base64')})).toString('base64url')
 const sig=createHmac('sha256',process.env.QSTASH_CURRENT_SIGNING_KEY).update(h+'.'+p).digest('base64url')
 const result=await send('run',body,{'upstash-signature':h+'.'+p+'.'+sig})
 assert.equal(result.status,200)
 assert.deepEqual(result.data,{status:'disabled'})
 assert.deepEqual(await jobs.runCampaignJob('abc','123'),{status:'disabled'})
 assert.equal(fetch.mock.callCount(),0)
})
