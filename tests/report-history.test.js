import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openLocalHistory} from '../lib/local-call-history.js';

const A='fixture_a',B='fixture_b',call='fixture_1',started=Date.UTC(2026,0,1);
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'mc-fixture-'));
 const file=join(dir,'unit.history-fixture.sqlite');
 const s={now:started+1000,owner:A,status:'completed',observed:started+500,environment:'fixture'};
 const options={file,clock:()=>s.now,
  acceptance:id=>({owner:s.owner,environment:s.environment,call:id,started}),
  snapshot:id=>s.hook?s.hook():({owner:s.owner,environment:s.environment,call:id,status:s.status,observed:s.observed})};
 s.file=file;
 s.db=openLocalHistory(options);
 s.restart=()=>{s.db.close();s.db=openLocalHistory(options)};
 t.after(()=>{s.db.close();unlinkSync(file);rmdirSync(dir)});
 return s;
}
test('local history paginates beyond 20 across reopen, isolates owners and blocks reassignment',async t=>{
 const s=fixture(t);
 for(let i=0;i<65;i++)assert.equal(await s.db.accept('fixture_'+i),true);
 s.restart();
 const first=s.db.list(A),second=s.db.list(A,first.at(-1));
 assert.equal(first.length,50);
 assert.equal(new Set([...first,...second].map(r=>r.call)).size,65);
 assert.deepEqual(s.db.list(B),[]);
 assert.equal(s.db.erase(B,call),false);
 assert.equal(await s.db.reconcile(B,call),'unavailable');
 assert.equal(await s.db.accept(call),false);
 s.owner=B;
 await assert.rejects(s.db.accept(call));
 await assert.rejects(s.db.reconcile(A,call));
 s.environment='production';
 await assert.rejects(s.db.accept('fixture_99'));
});
test('failed reconciliation retries, late progress cannot regress and conflicting terminal fails closed',async t=>{
 const s=fixture(t);
 await s.db.accept(call);
 const pull=()=>s.db.reconcile(A,call);
 s.hook=()=>{throw Error('offline')};
 await assert.rejects(pull());
 s.restart();s.hook=null;
 for(const [status,result] of [['unknown','pending'],['ringing','updated'],['queued','unchanged'],
  ['completed','updated'],['in-progress','unchanged'],['completed','unchanged']]){
  s.status=status;assert.equal(await pull(),result);
 }
 s.status='busy';await assert.rejects(pull());
 assert.equal(s.db.list(A)[0].status,'completed');
});
test('delete during pull, tombstone across restart and physical eviction at seven days',async t=>{
 const s=fixture(t);
 await s.db.accept(call);await s.db.accept('fixture_2');
 const {promise,resolve}=Promise.withResolvers();
 s.hook=()=>promise;
 const pending=s.db.reconcile(A,call);
 assert.equal(s.db.erase(A,call),true);
 resolve({owner:A,call,status:'completed',observed:s.observed,environment:'fixture'});
 assert.equal(await pending,'unavailable');
 s.restart();
 assert.equal(await s.db.accept(call),false);
 assert.equal(s.db.list(A).length,1);
 s.now=started+7*86400000;
 assert.deepEqual(s.db.list(A),[]);
 s.db.prune();
 await assert.rejects(s.db.accept(call));
 const raw=new DatabaseSync(s.file,{readOnly:true});
 try{for(const name of ['fixture_history','fixture_deleted'])
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM '+name).get().n,0);
 }finally{raw.close()}
});
