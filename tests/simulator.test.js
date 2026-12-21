import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cases,assess,requestFor,greeting} from '../public/simulator-core.js';
import {normalizeRehearsalRequest} from '../lib/rehearsal.js';
const pass=(item,reply,closed=item.close,opening=greeting)=>assess(item,reply,closed,opening).every(([,ok])=>ok);
for(const item of cases)test('simulator '+item.id,()=>{
 assert.ok(pass(item,item.sample));
 assert.ok(!pass(item,''));
 assert.ok(!pass(item,item.sample,!item.close));
 assert.ok(!pass(item,item.sample,item.close,'Bună ziua.'));
 const request=normalizeRehearsalRequest(requestFor(item.cue,'Confirmă programarea.'));
 assert.equal(request.messages[1].content,item.cue);
 assert.equal(request.messages[0].content,greeting);
});
test('refuz, presiune, liniște și promisiuni',()=>{
 const [,change,interrupt,quiet,stop]=cases;
 assert.ok(!pass(change,'Am reprogramat la ora 13. E bine?'));
 assert.ok(!pass(interrupt,'Închei acum, dar revin.'));
 assert.ok(!pass(stop,'Închei acum. Vă sun mâine.'));
 assert.ok(!pass(quiet,'Mă auziți? Confirm atunci.'));
 assert.ok(!pass(quiet,'Mă auziți? Alo?'));
});
