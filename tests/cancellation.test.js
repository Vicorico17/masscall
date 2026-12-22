import './no-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {initializeStore,openPrototype} from '../prototype/cancellation.mjs';
import {MockCalls,ACCOUNT} from '../prototype/mock-calls.mjs';

const namespace='a'.repeat(64),owner='b'.repeat(64),other='c'.repeat(64);
const input={attemptId:'mock-request-0001',from:'+14155550110',to:'+12025550120'};
const second={...input,attemptId:'mock-request-0002',to:'+12025550121'};
const deferred=()=>Promise.withResolvers();
function setup(t,timeoutMs=250){
 const dir=mkdtempSync(join(process.cwd(),'.cancel-test-')),file=join(dir,'lab.sqlite');
 let time=1000;
 const provider=new MockCalls(),handles=[];
 const options={enabled:true,file,namespace,provider,clock:()=>time,timeoutMs};
 const open=()=>{const handle=openPrototype(options);handles.push(handle);return handle};
 t.after(()=>{for(const h of handles)h.close();rmSync(dir,{recursive:true,force:true})});
 initializeStore(file,namespace);
 const lab=open();
 return {dir,file,provider,open,options,lab,a:lab.forTenant(owner),b:lab.forTenant(other),advance:ms=>{time+=ms}};
}

test('disabled by default, rejects missing store, wrong namespace, non-mock transport and uncontrolled destinations',async t=>{
 assert.equal(openPrototype(),null);
 const {a,lab,options,provider}=setup(t);
 assert.throws(()=>openPrototype({...options,file:options.file+'-missing'}));
 assert.throws(()=>openPrototype({...options,namespace:other}));
 assert.throws(()=>openPrototype({...options,provider:{}}));
 assert.throws(()=>initializeStore(options.file,namespace));
 assert.throws(()=>lab.forTenant('*'));
 for(const patch of [{owner:other},{sid:'CA'+'1'.repeat(32)},{to:'not-a-fixture'},{from:'invalid'}]){
  await assert.rejects(a.start({...input,...patch}));
 }
 assert.equal(provider.calls.size,0);
 assert.equal(lab.ready(),true);
});

test('one purchased caller, distinct recipients, same recipient across tenants, concurrent withdrawals and worker claims',async t=>{
 const {lab,a,b,provider,open}=setup(t),peer=open();
 const [first,again,sibling,foreign]=await Promise.all([a.start(input),a.start(input),a.start(second),b.start(input)]);
 assert.equal(again.sid,null);
 assert.equal(new Set([first.sid,sibling.sid,foreign.sid]).size,3);
 assert.equal(provider.calls.size,3);
 assert.equal(b.get(second.attemptId),null);
 assert.throws(()=>b.withdraw({sid:first.sid,to:input.to,owner}));
 await assert.rejects(a.start({...input,to:second.to}));
 a.withdraw(input.to);a.withdraw(input.to);
 assert.equal(lab.ready(),false);
 await Promise.all([peer.drain(),lab.drain()]);
 assert.deepEqual(provider.writes,[{sid:first.sid,status:'canceled'}]);
 assert.equal(a.get(input.attemptId).outcome,'canceled');
 assert.equal(a.get(input.attemptId).confirmedAt,1000);
 assert.equal(lab.ready(),true);
 assert.equal(b.blocked(input.to),false);
 await assert.rejects(a.start({...input,attemptId:'mock-request-0003'}));
 assert.equal((await a.start(input)).outcome,'canceled');
 lab.withdrawAll(input.to);await peer.drain();
 assert.equal(provider.calls.get(foreign.sid).status,'canceled');
 assert.equal(provider.calls.get(sibling.sid).status,'queued');
 assert.equal(provider.writes.length,2);
});

test('already terminal calls never get a write and only canceled is labeled canceled',async t=>{
 for(const status of ['completed','no-answer','busy','failed','canceled']){
  const {lab,a,provider}=setup(t);
  const call=await a.start(input);
  provider.calls.get(call.sid).status=status;
  a.withdraw(input.to);await lab.drain();
  assert.equal(provider.writes.length,0);
  assert.equal(a.get(input.attemptId).status,status);
  assert.equal(a.get(input.attemptId).outcome,status==='canceled'?'canceled':'ended');
  assert.equal(lab.ready(),true);
 }
});

test('mismatched provider snapshots are quarantined before any write',async t=>{
 for(const patch of [{sid:'CA'+'f'.repeat(32)},{account_sid:'AC'+'1'.repeat(32)},{from:second.to},{to:second.to},
  {direction:'inbound'},{parent_call_sid:'CA'+'f'.repeat(32)}]){
  const {lab,a,provider}=setup(t);
  const call=await a.start(input);
  Object.assign(provider.calls.get(call.sid),patch);
  a.withdraw(input.to);await lab.drain();
  assert.equal(provider.writes.length,0);
  assert.equal(a.get(input.attemptId).outcome,'review');
  assert.equal(lab.ready(),false);
 }
});

test('a returned SID cannot be bound twice even when both endpoint numbers match',async t=>{
 const {a,b,lab,provider}=setup(t);
 const call=await a.start(input);
 provider.create=async()=>provider.read(call.sid);
 assert.equal((await b.start(input)).outcome,'review');
 b.withdraw(input.to);await lab.drain();
 assert.equal(provider.writes.length,0);
 assert.equal(lab.ready(),false);
});

test('withdrawal before create acknowledgment is durable and attaches only to the original response',async t=>{
 const {a,provider,lab,open}=setup(t,15);
 const reply=deferred(),create=provider.create.bind(provider);
 provider.create=async body=>{const call=await create(body);await reply.promise;return call};
 const request=a.start(input);
 a.withdraw(input.to);
 const peer=open();
 assert.equal(peer.ready(),false);
 assert.equal((await request).outcome,'unknown');
 assert.equal((await a.start(input)).outcome,'unknown');
 assert.equal(await peer.drain(),0);
 assert.equal(provider.calls.size,1);
 reply.resolve();await new Promise(setImmediate);
 await peer.drain();
 assert.equal(a.get(input.attemptId).outcome,'canceled');
 assert.equal(peer.ready(),true);
});

test('unknown acceptance without a SID survives restart and never targets another call',async t=>{
 const {lab,provider,open,a,advance}=setup(t);
 const unrelated=await provider.create(input);
 provider.create=async()=>{throw Error('response lost')};
 assert.equal((await a.start(input)).outcome,'unknown');
 lab.close();advance(100000);
 const peer=open(),client=peer.forTenant(owner);
 client.withdraw(input.to);
 await peer.drain();
 assert.equal(peer.ready(),false);
 assert.equal((await client.start(input)).sid,null);
 await assert.rejects(client.start(second));
 assert.equal(provider.calls.get(unrelated.sid).status,'queued');
 assert.equal(provider.writes.length,0);
});

test('answer during cancellation requires a fresh read and a separate end request',async t=>{
 const {a,lab,provider,advance}=setup(t);
 const call=await a.start(input),update=provider.update.bind(provider);
 provider.update=async(sid,status)=>{
  if(status==='canceled')provider.calls.get(sid).status='in-progress';
  return update(sid,status);
 };
 a.withdraw(input.to);await lab.drain();
 assert.equal(lab.ready(),false);
 assert.equal(a.get(input.attemptId).confirmedAt,null);
 assert.equal(await lab.drain(),0);
 advance(1000);await lab.drain();
 assert.deepEqual(provider.writes.map(w=>w.status),['canceled','completed']);
 assert.equal(a.get(input.attemptId).outcome,'ended');
 assert.equal(a.get(input.attemptId).status,'completed');
 assert.equal(provider.calls.get(call.sid).status,'completed');
});

test('lost update acknowledgment is verified by reading, never by trusting success or failure alone',async t=>{
 const {lab,provider,a}=setup(t,15);
 await a.start(input);
 const update=provider.update.bind(provider);
 provider.update=async(...args)=>{await update(...args);return new Promise(()=>{})};
 a.withdraw(input.to);await lab.drain();
 assert.equal(a.get(input.attemptId).outcome,'canceled');
 assert.equal(provider.writes.length,1);
});

test('a successful-looking write with no terminal evidence stays blocked and backs off to review',async t=>{
 const {lab,a,provider,advance,open}=setup(t);
 const call=await a.start(input);
 let attempts=0;
 provider.update=async()=>{attempts++;return {...call,status:'canceled'}};
 a.withdraw(input.to);await lab.drain();
 assert.equal(a.get(input.attemptId).confirmedAt,null);
 const peer=open();
 for(let i=0;i<8;i++){a.withdraw(input.to);advance(60001);await peer.drain()}
 assert.equal(attempts,8);
 assert.equal(lab.ready(),false);
 assert.equal(a.get(input.attemptId).outcome,'review');
 assert.equal(a.blocked(input.to),true);
});

test('expired worker cannot issue a stale write after another worker confirms the result',async t=>{
 const {lab,a,provider,open,advance}=setup(t);
 const call=await a.start(input),peer=open(),barrier=deferred();
 const read=provider.read.bind(provider);
 let first=true;
 provider.read=async sid=>{
  const before=await read(sid);
  if(first){first=false;await barrier.promise}
  return before;
 };
 a.withdraw(input.to);
 const stale=lab.drain();
 advance(3000);await peer.drain();
 barrier.resolve();await stale;
 assert.deepEqual(provider.writes,[{sid:call.sid,status:'canceled'}]);
 assert.equal(lab.ready(),true);
});

test('process exit after provider mutation recovers from disk without resending the update',async t=>{
 const {lab,file,provider,a,advance,dir}=setup(t,100);
 const call=await a.start(input);
 a.withdraw(input.to);
 const snapshot=join(dir,'mock-result.json');
 const child=spawnSync(process.execPath,['--import','./tests/no-network.mjs','--input-type=module','-e',`
  import {openPrototype} from './prototype/cancellation.mjs';
  import {MockCalls} from './prototype/mock-calls.mjs';
  import {writeFileSync} from 'node:fs';
  const [file,namespace,snapshot,raw]=process.argv.slice(1);
  const provider=new MockCalls(),call=JSON.parse(raw);
  provider.calls.set(call.sid,call);
  const update=provider.update.bind(provider);
  provider.update=async(...args)=>{
   const result=await update(...args);
   writeFileSync(snapshot,JSON.stringify(result));
   process.exit(77);
  };
  await openPrototype({enabled:true,file,namespace,provider,clock:()=>1000,timeoutMs:100}).drain();
 `,file,namespace,snapshot,JSON.stringify(provider.calls.get(call.sid))],{env:{},stdio:['ignore','inherit','inherit'],timeout:5000,encoding:'utf8'});
 assert.ifError(child.error);
 assert.equal(child.status,77,child.stderr);
 assert.equal(lab.ready(),false);
 provider.calls.set(call.sid,JSON.parse(readFileSync(snapshot,'utf8')));
 assert.equal(await lab.drain(),0);
 advance(1500);await lab.drain();
 assert.equal(a.get(input.attemptId).outcome,'canceled');
 assert.equal(provider.writes.length,0);
 assert.equal(lab.ready(),true);
});

test('swapped simultaneous creation responses with identical endpoints are never trusted',async t=>{
 const {provider,lab,a,b}=setup(t);
 const create=provider.create.bind(provider),pair=[];
 provider.create=async body=>{
  const call=await create(body);
  const gate=deferred();pair.push({gate,call});
  if(pair.length===2){
   pair[0].gate.resolve(pair[1].call);
   pair[1].gate.resolve(pair[0].call);
  }
  return gate.promise;
 };
 const results=await Promise.all([a.start(input),b.start(input)]);
 assert.ok(results.every(r=>r.outcome==='review'&&r.sid===null));
 lab.withdrawAll(input.to);await lab.drain();
 assert.equal(provider.writes.length,0);
 assert.equal(lab.ready(),false);
});

test('connection evidence survives a retry and contradictory cancellation requires review',async t=>{
 const {provider,lab,a,advance}=setup(t);
 const {sid}=await a.start(input);
 provider.update=async()=>{provider.calls.get(sid).status='in-progress'};
 a.withdraw(input.to);await lab.drain();
 assert.equal(a.get(input.attemptId).status,'in-progress');
 provider.calls.get(sid).status='canceled';
 advance(1000);await lab.drain();
 const record=a.get(input.attemptId);
 assert.equal(record.outcome,'review');assert.equal(record.confirmedAt,null);
 assert.equal(lab.ready(),false);
});

test('ringing and noncancellable states require evidence, including a late write after timeout',async t=>{
 const {provider,lab,a,advance}=setup(t,15);
 const {sid}=await a.start(input);
 provider.calls.get(sid).status='initiated';
 a.withdraw(input.to);await lab.drain();
 assert.equal(provider.writes.length,0);assert.equal(lab.ready(),false);
 provider.calls.get(sid).status='ringing';
 const gate=deferred(),update=provider.update.bind(provider);
 provider.update=async(...args)=>{await gate.promise;return update(...args)};
 advance(1000);await lab.drain();
 assert.equal(a.get(input.attemptId).confirmedAt,null);
 assert.equal(lab.ready(),false);
 gate.resolve();await new Promise(setImmediate);
 assert.equal(lab.ready(),false);
 advance(2000);await lab.drain();
 assert.equal(a.get(input.attemptId).outcome,'canceled');
 assert.equal(provider.writes.length,1);
});

test('missing evidence after a successful update holds across restart until a fresh read',async t=>{
 const {provider,lab,a,advance,open}=setup(t);
 await a.start(input);
 let reads=0;
 const read=provider.read.bind(provider);
 provider.read=async sid=>{if(++reads===2)throw Error('offline');return read(sid)};
 a.withdraw(input.to);await lab.drain();
 assert.equal(a.get(input.attemptId).reason,'read-unconfirmed');
 assert.equal(lab.ready(),false);
 lab.close();const recovered=open();
 assert.equal(recovered.ready(),false);
 advance(1000);await recovered.drain();
 assert.equal(recovered.forTenant(owner).get(input.attemptId).outcome,'canceled');
 assert.equal(provider.writes.length,1);
});
