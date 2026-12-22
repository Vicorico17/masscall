import test from 'node:test';
import assert from 'node:assert/strict';
import { parallelCallRequests } from '../public/parallel-calls.js';

const setup = {from:'+14155550104',objective:'Confirm appointment',agent:{name:'Ana'},callPlan:{category:'Wrong category',personNotes:'Private notes for someone else',opening:'Hello',completionTrigger:'Confirmed'}};

test('two-call test validates both destinations before dialing', () => {
  for (const numbers of [['+12025550101'], ['+12025550101','bad'], ['+12025550101','+1 202 555 0101']]) {
    assert.throws(() => parallelCallRequests(setup, numbers));
  }
  assert.throws(() => parallelCallRequests({...setup,from:''}, ['+12025550101','+12025550102']));
});

test('parallel recipients get separate contexts and never inherit another selected person', () => {
  const requests = parallelCallRequests(setup, ['+1 202 555 0101','+12025550102'], [{phone:'+12025550101',name:'Contact A',category:'Customers',notes:'Contact A only'}]);
  assert.equal(requests[0].contact,'Contact A');
  assert.equal(requests[0].callPlan.personNotes,'Contact A only');
  assert.equal(requests[1].contact,'');
  assert.equal(requests[1].callPlan.personNotes,'');
  assert.equal(requests[1].callPlan.category,'');
  assert.equal(requests[0].objective,setup.objective);
  requests[0].agent.name='Changed'; requests[0].callPlan.opening='Changed';
  assert.equal(requests[1].agent.name,'Ana');
  assert.equal(setup.agent.name,'Ana');
  assert.equal(requests[1].callPlan.opening,'Hello');
});
