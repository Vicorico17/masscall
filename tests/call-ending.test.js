import test from 'node:test';
import assert from 'node:assert/strict';
import { createCallEnding, closingInstructions } from '../lib/call-ending.js';

function harness() {
  let now = 0, next = 0, empty = true;
  const timers = new Map(), finished = [];
  const ending = createCallEnding({
    finish: reason => finished.push(reason), isPlaybackEmpty: () => empty,
    schedule(fn, delay) { const id = ++next; timers.set(id, { fn, at: now + delay }); return id; },
    cancel(id) { timers.delete(id); }
  });
  return {
    ending, finished, timers,
    setEmpty(value) { empty = value; ending.playbackChanged(); },
    tick(ms) {
      const target = now + ms;
      while (true) {
        const due = [...timers].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        now = due[1].at; timers.delete(due[0]); due[1].fn();
      }
      now = target;
    }
  };
}

test('normal silence never ends an unfinished call', () => {
  const h = harness();
  h.ending.audioStarted();
  h.setEmpty(true); h.tick(60000);
  assert.deepEqual(h.finished, []);
});

test('end tool waits for speech and acknowledged playback, including resumed audio', () => {
  const h = harness();
  h.ending.request(); h.setEmpty(true); h.tick(2000);
  assert.deepEqual(h.finished, []);
  h.setEmpty(false); h.ending.audioStarted(); h.tick(2000);
  assert.deepEqual(h.finished, []);
  h.setEmpty(true); h.tick(1000);
  h.ending.audioStarted(); h.setEmpty(false); h.tick(500);
  assert.deepEqual(h.finished, []);
  h.setEmpty(true); h.tick(1200);
  assert.deepEqual(h.finished, ['assistant_goodbye_finished']);
  h.tick(30000);
  assert.equal(h.finished.length, 1);
  assert.equal(h.timers.size, 0);
});

test('duplicate end requests cannot reset the deadline when speech or marks never arrive', () => {
  for (const blocked of [false, true]) {
    const h = harness(); h.setEmpty(!blocked);
    assert.equal(h.ending.request(), true);
    h.tick(15000);
    assert.equal(h.ending.request(), false);
    h.ending.audioStarted(); h.tick(5000);
    assert.deepEqual(h.finished, ['goodbye_timeout']);
    h.ending.request(); h.tick(30000);
    assert.equal(h.finished.length, 1);
  }
});

test('disconnect cancels every pending hangup', () => {
  const h = harness(); h.ending.request(); h.ending.audioStarted(); h.setEmpty(true);
  h.ending.dispose(); h.tick(30000);
  assert.deepEqual(h.finished, []);
  assert.equal(h.timers.size, 0);
});

test('closing is a neutral Romanian goodbye and stops invite no follow-up', () => {
  for (const reason of ['goal_complete', 'caller_requested_end']) {
    assert.match(closingInstructions(reason), /Mulțumesc\. O zi bună!/);
    assert.doesNotMatch(closingInstructions(reason), /masscall\.vercel\.app|pupa vico/);
  }
  assert.match(closingInstructions('caller_requested_end'), /without another question or a recap/);
});

import {createWithdrawal} from '../lib/call-ending.js';
test('explicit Romanian refusal or keypad 9 stops immediately and persists only once per stream',async()=>{
 const writes=[],events=[],stops=[],releases=[];
 const stream=id=>createWithdrawal({
  ref:'suppression:v1:'+id.repeat(64),
  write:key=>{writes.push(key);return new Promise(resolve=>releases.push(resolve))},
  halt:()=>stops.push(id),report:event=>events.push(event)
 });
 const a=stream('a'),b=stream('b');
 assert.equal(a.speech('Închide apelul.'),null);
 assert.equal(a.digit('2'),null);
 assert.equal(a.speech('Nu mă mai su'),null);
 assert.equal(b.speech('nați!'),null);
 const first=a.speech('nați!');
 assert.equal(a.digit('9'),first);
 const second=b.digit('9');
 assert.deepEqual(stops,['a','b']);
 assert.deepEqual(events,[]);
 assert.deepEqual(writes,['suppression:v1:'+'a'.repeat(64),'suppression:v1:'+'b'.repeat(64)]);
 releases.forEach(done=>done());
 await Promise.all([first,second]);
 assert.deepEqual(events,['bridge.withdrawal_saved','bridge.withdrawal_saved']);
});
test('withdrawal requires an opaque reference and reports persistence failure without private details',async()=>{
 for(const ref of [null,'','+12025550182','suppression:v1:bad'])assert.throws(()=>createWithdrawal({ref}));
 const events=[];
 const stream=createWithdrawal({ref:'suppression:v1:'+'f'.repeat(64),write:async()=>{throw Error('private data')},halt:()=>events.push('stop'),report:event=>events.push(event)});
 await stream.speech('Îmi retrag consimțământul');
 assert.deepEqual(events,['stop','bridge.withdrawal_write_failed']);
});
