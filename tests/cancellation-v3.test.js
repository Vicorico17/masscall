import './no-network.mjs';
import {fixtureFields,roPhone} from './phone-fixtures.mjs';
import {v3MockBoundary} from '../prototype/v3-mock.mjs';
import {requireReadyBridge} from '../lib/telephony.js';
const health=()=>requireReadyBridge('wss://mock.invalid/media');
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {initializeStore,openPrototype} from '../prototype/cancellation.mjs';
import {MockCalls,ACCOUNT} from '../prototype/mock-calls.mjs';

const {hash}=await import('../lib/demo.js');
const {dial}=await import('../lib/dial.js');
const {buildCallTwiml}=await import('../lib/call-context.js');
const {addOptOut}=await import('../lib/studio.js');
const {suppressionContext,journalNamespace,suppressionKey,suppressByKey}=await import('../lib/permission.js');

// The test-only seam is the HTTP mock. v3 still builds the real signed context
// and derives tenant and global block keys before any synthetic substitution.
function fixture(t){
 const old=process.env;
 process.env={TWILIO_ACCOUNT_SID:ACCOUNT,TWILIO_AUTH_TOKEN:'mock',
  DEMO_HASH_SECRET:'x'.repeat(32),UPSTASH_REDIS_REST_TOKEN:'mock',
  UPSTASH_REDIS_REST_URL:'https://mock.invalid'};
 const directory=mkdtempSync(join(process.cwd(),'.mock-withdraw-'));
 let lab;
 t.after(()=>{process.env=old;lab?.close();rmSync(directory,{recursive:true,force:true})});
 const file=join(directory,'attempts.db'),namespace=journalNamespace(),provider=new MockCalls();
 initializeStore(file,namespace);
 lab=openPrototype({enabled:true,file,namespace,provider});
 const owners=[roPhone(1),roPhone(2)],destinations=[roPhone(3),roPhone(4)];
 const target=to=>fixtureFields({To:to}).To;
 const tenants=owners.map(owner=>lab.forTenant(hash(owner)));
 const registry=owners.flatMap(owner=>destinations.map(to=>({...suppressionContext(to,hash(owner)),
  owner:hash(owner),from:'+12025550180',to:target(to)})));
 const boundary=v3MockBoundary({enabled:true,lab,namespace,registry});
 const blocks=new Set();
 t.mock.method(globalThis,'fetch',async(url,{body,method})=>{
  if(String(url)==='https://mock.invalid/health')
   return Response.json(boundary.health({status:'ok',namespace,withdrawalProtocol:3}));
  if(String(url)==='https://mock.invalid/'){
   const [op,key,n,...args]=JSON.parse(body);
   if(op==='EVAL'){
    // Matching grant fixture. Preserve both v3 suppression boundaries.
    assert.match(key,/masscall-permit/);
    assert.equal(n,5);
    return Response.json({result:Number(!blocks.has(args[0])&&!blocks.has(args[4]))});
   }
   assert.equal(op,'SET');assert.equal(n,'1');
   blocks.add(key);
   boundary.onBlock(key);
   return Response.json({result:'OK'});
  }
  assert.equal(method,'POST');
  assert.ok(String(url).endsWith('/'+ACCOUNT+'/Calls.json'));
  assert.equal(body.get('Record'),'false');
  const chunks=[...body.get('Twiml').matchAll(/name="context\d+" value="([^"]+)"/g)];
  const context=JSON.parse(Buffer.from(chunks.map(x=>x[1]).join(''),'base64url'));
  const to=body.get('To');
  assert.equal(context.namespace,namespace);
  assert.equal(context.suppressionRef,suppressionKey(destinations.find(x=>target(x)===to)));
  const result=await boundary.create({account:ACCOUNT,context,from:body.get('From'),to});
  return Response.json(result,{status:201});
 });
 const start=(index,to)=>{
  const tenant=hash(owners[index]),agent={name:'Ana'},purpose='Test';
  const Twiml=buildCallTwiml({tenant,to,agent,objective:purpose,secret:'fixture',bridge:'wss://mock.invalid/media'});
  return dial({To:to,From:'+12025550180',Twiml,Record:'false'},
   {route:'customer',seller:tenant,purpose,script:{agent,contact:'Test'}});
 };
 return {boundary,registry,owners,destinations,target,provider,lab,tenants,start,blocks};
}

test('v3 Studio exclusion stays tenant-scoped while a global refusal covers all matching attempts',async t=>{
 const {owners,destinations:[a,b],provider,lab,tenants,start,target}=fixture(t);
 const first=await start(0,a),second=await start(1,a),other=await start(0,b);
 await health();
 await addOptOut(owners[0],a);
 await assert.rejects(health(),{status:503});
 assert.equal(tenants[0].blocked(target(a)),true);
 assert.equal(tenants[1].blocked(target(a)),false);
 await lab.drain();
 await health();
 assert.deepEqual(provider.writes.map(w=>w.sid),[first.sid]);
 await assert.rejects(start(0,a),{status:403});
 await suppressByKey(suppressionKey(a));
 await lab.drain();
 assert.deepEqual(provider.writes.map(w=>w.sid),[first.sid,second.sid]);
 assert.equal(provider.calls.get(other.sid).status,'queued');
 await assert.rejects(start(1,a),{status:403});
});

test('missing provider evidence leaves v3 exclusion and cancellation hold in effect',async t=>{
 const {destinations:[a],provider,lab,tenants,start,target,blocks}=fixture(t);
 const call=await start(1,a);
 provider.calls.delete(call.sid);
 await suppressByKey(suppressionKey(a));
 await lab.drain();
 assert.ok(blocks.has(suppressionKey(a)));
 assert.equal(tenants[1].blocked(target(a)),true);
 assert.equal(lab.ready(),false);
 await assert.rejects(health(),{status:503});
 await assert.rejects(start(1,a),{status:403});
 assert.equal(provider.writes.length,0);
});

test('v3 mock adapter requires opt-in and trusted scope and cannot upgrade unhealthy checks',async t=>{
 const {lab,boundary,registry}=fixture(t);
 const {namespace}=lab;
 assert.equal(v3MockBoundary(),null);
 assert.throws(()=>v3MockBoundary({enabled:true,lab,namespace:'0'.repeat(64),registry}));
 assert.throws(()=>v3MockBoundary({enabled:true,lab,namespace,registry:[{...registry[0],tenant:registry[2].tenant}]}));
 assert.equal(boundary.health({status:'unavailable'}).status,'unavailable');
 assert.throws(()=>boundary.onBlock('studio:tenant-block:v3:forged'));
 await assert.rejects(health(),{status:503});
});
