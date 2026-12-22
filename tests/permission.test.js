import './no-network.mjs';
import {roPhone} from './phone-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const {dial}=await import('../lib/dial.js');
const {hash}=await import('../lib/demo.js');
const {addOptOut}=await import('../lib/studio.js');
const {buildCallTwiml}=await import('../lib/call-context.js');
const {suppressionContext,streamSuppressed,scopeTenant,suppressionReady,issueSelfPermission,reviewedGrant,requirePermission,suppressionKey,
        suppressDestination,suppressByKey,suppressedByKey}=await import('../lib/permission.js');

const a=roPhone(2),b=roPhone(3),from='+12025550180';
const scope={route:'campaign',purpose:'Test',seller:'operator',script:{agent:{name:'Ana'},contact:'Test'}};
function event(to,s=scope){
 const now=Date.now();
 return {...s,to,from,issuedAt:now-1000,expiresAt:now+60000,eventId:'synthetic-event-'+to.slice(-8),
  principal:'Test',sourceRef:'fixture',provenance:'reviewed-recipient-event',wording:'Acord de test',
  channel:'automated-voice',version:'1',affirmative:true,withdrawn:false,recording:false};
}
function values(to,plan=scope){
 return {To:to,From:from,Record:'false',Twiml:buildCallTwiml({to,tenant:scopeTenant(to,plan),secret:'fixture',bridge:'wss://mock.invalid/media',objective:'Test'})};
}
// In-memory model of one Redis script invocation. No actual provider or Redis.
function fixture(t){
 const old={...process.env};
 t.after(()=>{process.env=old});
 Object.assign(process.env,{DEMO_HASH_SECRET:'x'.repeat(32),UPSTASH_REDIS_REST_TOKEN:'mock',
  UPSTASH_REDIS_REST_URL:'https://mock.invalid',TWILIO_ACCOUNT_SID:'mock',TWILIO_AUTH_TOKEN:'mock'});
 const db=new Map(),posts=[];
 const state={db,posts,ready:true,offline:false,legacy:new Set(['inventory-v3'])};
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(String(url).endsWith('/Calls.json')){
   posts.push(options.body.get('To'));
   assert.equal(options.body.get('Record'),'false');
   assert.equal(options.body.has('RecordingChannels'),false);
   return Response.json({sid:'CA'+'a'.repeat(32)});
  }
  assert.equal(String(url),'https://mock.invalid/');
  if(state.offline)throw Error('offline');
  const [op,key,n,...params]=JSON.parse(options.body);
  const [block,proof,marker,index,tenantKey]=params.slice(0,n);
  const [raw,digest,source,now,ttl,mode,legacyRef]=params.slice(n);
  const reply=result=>Response.json({result});
  if(op==='SET'){
   if(block==='NX'&&db.has(key))return reply(null);
   db.set(key,n);return reply('OK');
  }
  if(op==='GET')return reply(db.get(key)??null);
  assert.equal(op,'EVAL');
  assert.match(key,/inventory-v3/);
  assert.match(key,/SCARD/);
  if(!state.ready||!state.legacy.has('inventory-v3')||(state.expectedSize!==undefined&&state.legacy.size!==state.expectedSize))return reply(-1);
  if(key.includes('masscall-stream-check')){
   assert.equal(proof,'suppression:legacy:v3:'+hash('legacy-v3'));
   return reply(Number(db.has(marker)||state.legacy.has(marker)||state.legacy.has(raw)||Boolean(index&&db.has(index))));
  }
  if(n===2)return reply(1);
  assert.match(key,/masscall-permit/);assert.ok(n===4||n===5);
  assert.equal(index,'suppression:legacy:v3:'+hash('legacy-v3'));
  if(state.legacy.has(block)||state.legacy.has(legacyRef)||tenantKey&&db.has(tenantKey))return reply(0);
  assert.match(marker,/^suppression:ready:/);
  if(!state.ready)return reply(-1);
  if(db.has(block)||!db.has(proof))return reply(0);
  const p=JSON.parse(db.get(proof));
  if(Object.entries(JSON.parse(raw)).some(([k,v])=>p[k]!==v)||p.digest!==digest||
    p.provenance!==source||p.usedAt||p.withdrawn||!p.affirmative||
    p.expiresAt<=now||p.issuedAt>now||p.expiresAt-p.issuedAt>ttl)return reply(0);
  if(mode==='consume')db.set(proof,JSON.stringify({...p,usedAt:now}));
  return reply(1);
 });
 state.seed=(to,s=scope)=>{
  const {key,grant}=reviewedGrant(to,from,s,event(to,s));
  db.set(key,JSON.stringify(grant));return key;
 };
 return state;
}
test('trusted grants reject changed recipient, seller, route, purpose, script and untraceable events',t=>{
 fixture(t);
 for(const change of [{to:b},{from:b},{seller:'other'},{route:'operator'},{purpose:'Other'},{script:{}},
  {affirmative:false},{withdrawn:true},{recording:true},{channel:'sms'},{sourceRef:''},{principal:''},
  {wording:''},{issuedAt:Date.now()+5000},{expiresAt:Date.now()-1},{provenance:'csv'}]){
  assert.throws(()=>reviewedGrant(a,from,scope,{...event(a),...change}),{status:403});
 }
 assert.throws(()=>reviewedGrant(a,from,scope,{consent:true}),{status:403});
});
test('one grant cannot be spent twice or moved to another destination or plan',async t=>{
 const s=fixture(t);
 s.seed(a);
 for(const [to,change] of [[b,{}],[a,{purpose:'Changed'}],[a,{seller:'other'}],[a,{script:{agent:{name:'changed'}}}]]){
  await assert.rejects(dial(values(to),{...scope,...change}),{status:403});
 }
 await assert.rejects(dial({...values(a),Record:'true'},scope),{status:403});
 await assert.rejects(dial({...values(b),To:a},scope),{status:403});
 await assert.rejects(dial(values(a)),{status:403});
 assert.equal(s.posts.length,0);
 s.seed(b);
 const results=await Promise.allSettled([a,a,b].map(to=>dial(values(to),scope)));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,2);
 assert.deepEqual(s.posts.sort(),['+12025550102','+12025550103']);
});
test('global opt-outs from operator and stream stop all routes after a successful precheck',async t=>{
 for(const block of [()=>suppressDestination(a),()=>suppressByKey(suppressionKey(a))]){
  const s=fixture(t);
  const scopes=[scope,{...scope,route:'operator'},{...scope,seller:hash(b),route:'customer'}];
  for(const plan of scopes){s.seed(a,plan);await requirePermission(a,from,plan)}
  for(const route of ['demo','self']){
   const requestId='mock-verification-'+route;
   const self={route,seller:'Vico',purpose:'test',requestId};
   await issueSelfPermission(a,from,self,requestId,'Acord de test');scopes.push(self);
  }
  await block();
  assert.equal(await suppressedByKey(suppressionKey(a)),true);
  for(const plan of scopes)await assert.rejects(dial(values(a,plan),plan),{status:403});
  s.seed(b);await dial(values(b),scope);
  assert.deepEqual(s.posts,['+12025550103']);
 }
});
test('missing reconciliation, offline storage, expired or withdrawn evidence never reach provider',async t=>{
 const s=fixture(t),key=s.seed(a),p=JSON.parse(s.db.get(key));
 s.ready=false;await assert.rejects(dial(values(a),scope),{status:503});
 s.ready=true;s.offline=true;await assert.rejects(dial(values(a),scope),{status:503});
 s.offline=false;
 for(const change of [{withdrawn:true},{expiresAt:1},{recipient:'other'}]){
  s.db.set(key,JSON.stringify({...p,...change}));
  await assert.rejects(dial(values(a),scope),{status:403});
 }
 assert.equal(s.posts.length,0);
});

test('historical opt-outs cover every route before dispatch and after queueing',async t=>{
 const s=fixture(t);
 const plans=[scope,{...scope,route:'operator'},{...scope,seller:hash(b),route:'customer'}];
 for(const p of plans)s.seed(a,p);
 for(const route of ['demo','self']){
  const requestId='mock-verification-'+route;
  const plan={route,seller:'Vico',purpose:'test',requestId};
  await issueSelfPermission(a,from,plan,requestId,'Test');
  plans.push(plan);
 }
 for(const p of plans)await requirePermission(a,from,p);
 s.legacy.add(hash(a));
 for(const p of plans){
  await assert.rejects(dial(values(a,p),p),{status:403});
  assert.equal(await streamSuppressed(suppressionContext(a,scopeTenant(a,p))),true);
 }
 assert.equal(s.posts.length,0);
 assert.equal(await streamSuppressed(suppressionContext(b)),false);
 assert.equal(await suppressionReady(),true);
 s.legacy.clear();
 assert.equal(await suppressionReady(),false);
 await assert.rejects(streamSuppressed(suppressionContext(b)),{status:503});
 s.seed(b);await assert.rejects(dial(values(b),scope),{status:503});
 assert.equal(s.posts.length,0);
});
test('tenant withdrawals cannot cross accounts or be bypassed by swapping a stream context',async t=>{
 const s=fixture(t),other=roPhone(4);
 const one={...scope,seller:hash(b),route:'customer'},two={...one,seller:hash(other)};
 for(const p of [one,two]){s.seed(a,p);await requirePermission(a,from,p)}
 const first=suppressionContext(a,one.seller),second=suppressionContext(a,two.seller);
 await Promise.all([addOptOut(b,a),addOptOut(b,a)]);
 await assert.rejects(dial(values(a,two),one),{status:403});
 await assert.rejects(dial(values(a,one),one),{status:403});
 assert.equal(await streamSuppressed(first),true);
 assert.equal(await streamSuppressed(second),false);
 await dial(values(a,two),two);
 await addOptOut(other,a);
 assert.equal(await streamSuppressed(second),true);
 assert.equal(await streamSuppressed(suppressionContext(a)),false);
 assert.equal(s.posts.length,1);
});
test('post-dispatch withdrawal prevents stream admission without promising carrier cancellation',async t=>{
 const s=fixture(t),ctx=suppressionContext(a);
 s.seed(a);await dial(values(a),scope);
 assert.equal(await streamSuppressed(ctx),false);
 await suppressDestination(a);
 assert.equal(await streamSuppressed(ctx),true);
 assert.equal(s.posts.length,1);
 await assert.rejects(streamSuppressed({suppressionRef:ctx.suppressionRef}));
 s.offline=true;
 await assert.rejects(streamSuppressed(ctx),{status:503});
});

test('loss of one migrated member closes readiness and dispatch, even with a valid sentinel',async t=>{
 const s=fixture(t);
 s.seed(a);s.legacy.add(suppressionKey(a));s.expectedSize=s.legacy.size;
 const ctx=suppressionContext(a);
 assert.equal(await streamSuppressed(ctx),true);
 await assert.rejects(dial(values(a),scope),{status:403});
 s.legacy.delete(suppressionKey(a));
 assert.equal(await suppressionReady(),false);
 await assert.rejects(streamSuppressed(ctx),{status:503});
 await assert.rejects(dial(values(a),scope),{status:503});
 assert.equal(s.posts.length,0);
});
