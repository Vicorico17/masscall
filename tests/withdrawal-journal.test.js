import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {createWithdrawalJournal} from '../lib/withdrawal-journal.js';

const namespace='c'.repeat(64);
const a='suppression:v1:'+'a'.repeat(64),b='suppression:v1:'+'b'.repeat(64);
const file=ref=>ref.slice(-64)+'.pending';
function fixture(t){
 const directory=fs.mkdtempSync(join(process.cwd(),'.journal-test-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 fs.writeFileSync(join(directory,'.masscall-v1'),'masscall-withdrawals-v1:'+namespace);
 const timers=[],syncs=[];
 return {directory,timers,syncs,options:{directory,namespace,
  syncDirectory:path=>syncs.push(path),
  schedule:(fn,delay)=>timers.push({fn,delay})}};
}

test('crash between intent and acknowledgment replays on startup, duplicate signals coalesce',async t=>{
 const {options,directory,syncs}=fixture(t);
 const writes=[];
 const first=createWithdrawalJournal({...options,write:ref=>{
  assert.ok(syncs.length>=2);
  assert.ok(fs.existsSync(join(directory,file(ref))));
  writes.push(ref);
  return new Promise(()=>{});
 }});
 assert.equal(first.pending(),false);
 const request=first.save(a);
 assert.equal(first.save(a),request);
 first.save(b);
 assert.deepEqual(writes,[a,b]);
 assert.equal(first.pending(),true);
 const recovered=[];
 const restart=createWithdrawalJournal({...options,write:async ref=>{recovered.push(ref)}});
 assert.equal(restart.pending(),true);
 await restart.ready;
 assert.deepEqual(recovered.sort(),[a,b]);
 assert.equal(restart.pending(),false);
 assert.deepEqual(fs.readdirSync(directory),['.masscall-v1']);
});

test('lost acknowledgment after commit is replayed idempotently; backoff survives a retry failure',async t=>{
 const {options,timers,directory}=fixture(t);
 const store=new Set();
 const first=createWithdrawalJournal({...options,write:async ref=>{store.add(ref);throw Error()}});
 await assert.rejects(first.save(a));
 assert.ok(fs.existsSync(join(directory,file(a))));
 assert.equal(timers.shift().delay,1000);
 let online=false;
 const restart=createWithdrawalJournal({...options,write:async ref=>{
  if(!online)return false;
  store.add(ref);
 }});
 await restart.ready;
 assert.equal(restart.pending(),true);
 await timers.shift().fn();
 assert.equal(timers[0].delay,2000);
 online=true;await timers.shift().fn();
 assert.equal(restart.pending(),false);
 assert.equal(store.size,1);
});

test('missing mount, malformed references, unexpected files and failed directory sync fail closed',async t=>{
 const {options,directory}=fixture(t);
 const writes=[];
 const write=async ref=>{writes.push(ref)};
 const start=()=>createWithdrawalJournal({...options,write});
 assert.equal(createWithdrawalJournal({write}).pending(),true);
 const normal=start();
 await assert.rejects(normal.save('../unsafe'));
 const failed=createWithdrawalJournal({...options,write,syncDirectory(){throw Error()}});
 assert.equal(failed.pending(),true);
 await assert.rejects(failed.save(a));
 assert.deepEqual(writes,[a]);
 assert.ok(fs.existsSync(join(directory,file(a))));
 fs.writeFileSync(join(directory,'unrecognized'),'');
 const broken=start();
 await broken.ready;
 assert.equal(broken.pending(),true);
 fs.unlinkSync(join(directory,'.masscall-v1'));
 assert.equal(normal.pending(),true);
 assert.equal(start().pending(),true);
});

test('restoring a journal into a different namespace cannot acknowledge or discard a withdrawal',async t=>{
 const {options,directory}=fixture(t);
 fs.writeFileSync(join(directory,file(a)),'');
 const writes=[];
 const restored=createWithdrawalJournal({...options,namespace:'d'.repeat(64),write:async ref=>writes.push(ref)});
 await restored.ready;
 assert.equal(restored.pending(),true);
 assert.deepEqual(writes,[]);
 assert.ok(fs.existsSync(join(directory,file(a))));
 const matching=createWithdrawalJournal({...options,write:async ref=>writes.push(ref)});
 await matching.ready;
 assert.deepEqual(writes,[a]);
 assert.equal(matching.pending(),false);
});
