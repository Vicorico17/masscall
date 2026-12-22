import './no-network.mjs';
import {roPhone} from './phone-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const {buildCallTwiml}=await import('../lib/call-context.js');
const {dial}=await import('../lib/dial.js');

test('dial never retries uncertain responses or labels them as rejected', async t=>{
  const original=globalThis.fetch;
  const previous={...process.env};
  t.after(()=>{globalThis.fetch=original;process.env=previous});
  process.env.TWILIO_ACCOUNT_SID='mock';
  process.env.TWILIO_AUTH_TOKEN='mock';
  Object.assign(process.env,{UPSTASH_REDIS_REST_URL:'https://mock.invalid',UPSTASH_REDIS_REST_TOKEN:'mock',DEMO_HASH_SECRET:'x'.repeat(32)});
  const values={To:roPhone(2),From:'+12025550180',Record:'false',Twiml:buildCallTwiml({to:roPhone(2),bridge:'wss://mock.invalid/media',secret:'mock',objective:'test'})};
  const scope={route:'operator',seller:'operator',purpose:'test',script:{agent:{}}};
  for(const [reply,outcome] of [
    [()=>{throw new TypeError('connection lost')},'unknown'],
    [()=>new Response('broken',{status:201}),'unknown'],
    [()=>Response.json({status:'queued'}),'unknown'],
    [()=>Response.json({},{status:408}),'unknown'],
    [()=>Response.json({},{status:503}),'unknown'],
    [()=>Response.json({},{status:400}),'failed'],
    [()=>Response.json({},{status:429}),'failed']
  ]){
    let attempts=0;
    globalThis.fetch=async url=>{if(String(url).includes('mock.invalid'))return Response.json({result:1});attempts++;return reply()};
    await assert.rejects(dial(values,scope),{outcome});
    assert.equal(attempts,1);
  }
});
