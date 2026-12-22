import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openStore} from '../lib/report-store.js';

test('atomic receipts, isolated reviews, UTC expiry and physical pruning', t => {
  const dir = mkdtempSync(join(tmpdir(),'report-store-'));
  const path = join(dir,'fixture.sqlite');
  let now = Date.parse('2026-01-01T23:59:00Z');
  const a = openStore(path,()=>now), b = openStore(path,()=>now);
  const raw = new DatabaseSync(path);
  t.after(()=>{a.close();b.close();raw.close();unlinkSync(path);rmdirSync(dir)});
  const row = {id:'confirmed:1',event:'agent_activated',at:now,bucket:'verified'};
  assert.throws(()=>a.record({...row,at:now+1}), RangeError);
  raw.exec("CREATE TRIGGER broken BEFORE INSERT ON counters BEGIN SELECT RAISE(ABORT,'failure'); END");
  assert.throws(()=>a.record(row),/failure/);
  raw.exec('DROP TRIGGER broken');
  assert.equal(b.record(row),true);
  assert.equal(a.record(row),false);
  assert.deepEqual(b.totals(),[{day:'2026-01-01',event:'agent_activated',bucket:'verified',n:1}]);
  const draft = {result:'other',notes:'private',version:0};
  const saved = a.saveReview('a','1',draft);
  assert.equal(saved.version,1);
  assert.equal(b.review('b','1'),null);
  assert.equal(b.saveReview('b','1',saved),null);
  assert.equal(b.saveReview('a','1',draft),null);
  assert.deepEqual(b.review('a','1'),saved);
  assert.equal(b.saveReview('a','1',saved).version,2);
  assert.equal(a.saveReview('a','1',saved),null);
  now = Date.parse('2026-01-07T23:59:59.999Z');
  assert.equal(a.totals().length,1);
  now++;
  assert.equal(b.review('a','1'),null);
  assert.deepEqual(a.totals(),[]);
  b.prune();
  for (const table of ['counters','receipts','reviews']) {
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM '+table).get().n,0);
  }
  assert.throws(()=>a.record(row),RangeError);
  assert.throws(()=>openStore('simulation.sqlite'),/Dedicated/);
});
