import test from 'node:test'
import assert from 'node:assert/strict'
import {twilio} from '../lib/telephony.js'
import {activeAccount} from '../lib/studio.js'
import {existsSync,readFileSync} from 'node:fs'

test('provider gate denies new dials and number purchases before any transport',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',()=>assert.fail('provider dispatch'))
  for(const path of ['Calls.json','IncomingPhoneNumbers.json','Calls.json?x=1'])
    await assert.rejects(twilio(path,'POST',{}),{status:403})
  assert.equal(fetch.mock.callCount(),0)
})
test('unmounted webhook and stale Redis subscription cannot establish paid access',async t=>{
  for(const path of ['api/stripe-webhook.js','billing-lab'])
    assert.equal(existsSync(new URL('../'+path,import.meta.url)),false,path)
  for(const path of ['worker.js','vercel.json','server.js'])
    assert.doesNotMatch(readFileSync(new URL('../'+path,import.meta.url),'utf8'),/stripe-webhook|billing-lab/,path)
  const fetch=t.mock.method(globalThis,'fetch',()=>assert.fail('provider dispatch'))
  const result=await activeAccount('synthetic',async()=>({
    subscription:'sub_old',customer:'cus_old',active:true,paid:true
  }))
  assert.equal(result.active,false)
  assert.equal(fetch.mock.callCount(),0)
})
