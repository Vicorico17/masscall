import test from 'node:test';
import assert from 'node:assert/strict';
import {auditOperator} from '../lib/operator-audit.js';

test('operator events only contain fixed fields, enums and a timestamp', t => {
  const log = t.mock.method(console, 'info', () => {});
  assert.equal(auditOperator('call','accepted'), true);
  assert.equal(auditOperator('opt-out','blocked','studio'), true);
  assert.equal(auditOperator('campaign-run','failed','scheduler'), true);
  assert.equal(log.mock.callCount(), 3);
  const [line] = log.mock.calls[0].arguments;
  const data = JSON.parse(line);
  assert.equal(new Date(data.at).toISOString(), data.at);
  assert.deepEqual(data, {event:'masscall.operator', at:data.at, role:'owner', action:'call', result:'accepted'});
});

test('operator audit drops untrusted data instead of logging or coercing it', t => {
  const log = t.mock.method(console, 'info', () => {});
  for (const value of ['call\nother', 'arbitrary text', {toString:()=> 'call'}, null, '__proto__']) {
    assert.equal(auditOperator(value,'accepted'), false);
    assert.equal(auditOperator('call',value), false);
    assert.equal(auditOperator('call','accepted',value), false);
  }
  assert.equal(log.mock.callCount(), 0);
});

test('operator audit reports a logging failure without throwing', t => {
  t.mock.method(console, 'info', () => { throw Error('unavailable'); });
  assert.equal(auditOperator('hangup','accepted'), false);
});
