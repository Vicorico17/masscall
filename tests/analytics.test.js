import {test} from 'node:test';
import assert from 'node:assert/strict';
import {measure,attribution} from '../local/metrics.js';
import * as studio from '../lib/studio.js';

function storage(){
 const map=new Map();
 return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
}
test('only approved categories survive acquisition input',()=>{
 assert.equal(attribution(new URLSearchParams('utm_source=QA&utm_medium=TEST&utm_campaign=demo')),'qa/test/demo');
 assert.equal(attribution(new URLSearchParams('utm_source=12345678&utm_campaign=private&utm_content=secret')),'other/direct/other');
});
test('first touch survives navigation, duplicate steps, arbitrary input, inactivity and retention',()=>{
 const l=storage(),s=storage();
 let now=0;
 const page=q=>measure(l,s,new URLSearchParams(q),()=>now);
 page('utm_source=qa').track('visit');
 const m=page('utm_source=bing');
 m.track('sample');m.track('sample');m.track('unapproved');m.track('__proto__');
 assert.deepEqual(m.read().counts,{'qa/direct/direct':{visit:1,sample:1}});
 now=1800000;m.track('free_unsuccessful');
 assert.deepEqual(m.read().counts['bing/direct/direct'],{visit:1,free_unsuccessful:1});
 now=7*86400000;
 assert.deepEqual(m.read().counts,{});
});
test('storage denial cannot block calls or registration',()=>{
 assert.doesNotThrow(()=>measure({getItem(){throw Error()}},storage(),new URLSearchParams()).track('visit'));
});
test('legacy exports cannot charge, link a redirect or emit a conversion',()=>{
 for(const key of ['stripe','completeCheckout','createCheckout','createBillingPortal'])
  assert.equal(key in studio,false);
});
