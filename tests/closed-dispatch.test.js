import './block-network.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {roPhone} from './phone-fixtures.mjs'
import studio from '../api/studio.js?guard'
import {hash} from '../lib/demo.js'
import {twilio} from '../lib/telephony.js'
import {createCampaign,runCampaignJob} from '../lib/campaigns.js?guard'

test('guard rejects unapproved verbs, malformed termination and direct campaign work without transport',async t=>{
 const fetch=t.mock.method(globalThis,'fetch',()=>assert.fail())
 for(const method of ['PATCH','PUT','DELETE','post','POST'])await assert.rejects(twilio('Calls.json',method,{}),{status:403})
 const resource='Calls/CA'+'a'.repeat(32)+'.json'
 for(const data of [{Status:'queued'},{Status:'completed',extra:true},{FriendlyName:'x'}])
  await assert.rejects(twilio(resource,'POST',data),{status:403})
 await assert.rejects(createCampaign({}),{status:403})
 assert.deepEqual(await runCampaignJob('demo','token'),{status:'disabled'})
 assert.equal(fetch.mock.callCount(),0)
})

test('verified session survives account read outage for scoped refusal only and rejects failed persistence',async t=>{
 const saved=process.env
 process.env={STUDIO_ENABLED:'true',SITE_URL:'https://workspace.invalid',UPSTASH_REDIS_REST_URL:'https://redis.invalid',UPSTASH_REDIS_REST_TOKEN:'fixture',DEMO_HASH_SECRET:'x'.repeat(32)}
 t.after(()=>{process.env=saved})
 const tenant=roPhone(1),to=roPhone(2),writes=[]
 let session=tenant,available=true
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  assert.equal(String(url),'https://redis.invalid/')
  const [op,key,value]=JSON.parse(opts.body)
  if(op==='GET'&&key.startsWith('studio:session:'))return Response.json({result:session})
  if(op==='GET'&&key.startsWith('studio:account:'))throw Error('account unavailable')
  if(op==='SET'){writes.push([key,value]);return Response.json({result:available?'OK':null})}
  throw Error('unexpected operation')
 })
 async function send(action,origin=process.env.SITE_URL){
  const res={writeHead(code){this.code=code},end(body){this.data=JSON.parse(body)}}
  await studio({url:'/api/studio?action='+action,method:action==='me'?'GET':'POST',
   headers:{origin,cookie:'masscall_studio='+'a'.repeat(43)},body:{to}},res)
  return res
 }
 const me=await send('me')
 assert.equal(me.code,200)
 assert.equal(me.data.accountUnavailable,true)
 assert.equal(me.data.active,false)
 assert.equal(me.data.callsEnabled,false)
 assert.equal(me.data.billingEnabled,false)
 assert.equal((await send('opt-out','https://foreign.invalid')).code,403)
 assert.equal((await send('opt-out')).code,200)
 assert.deepEqual(writes,[['studio:tenant-block:v3:'+hash(tenant)+':'+hash(to),'1']])
 available=false
 assert.equal((await send('opt-out')).code,503)
 session={phone:tenant}
 assert.equal((await send('opt-out')).code,401)
 assert.equal(writes.length,2)
})
