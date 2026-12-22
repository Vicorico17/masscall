import {test} from 'node:test'
import assert from 'node:assert/strict'
import {adapter,fixture} from './server.mjs'
import {unlinkSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

const a='test-alpha',b='test-beta',input={recipientCount:3,requestKey:'lab-one'}
function connect(t,options) {
  const s=adapter({path:':memory:',clock:()=>1000,...options})
  t.after(s.close)
  let id=0
  const send=(method,params)=>s.handle(JSON.stringify({jsonrpc:'2.0',method,id:++id,params})).result
  send('initialize',{protocolVersion:'2025-11-25'})
  const call=(name,args)=>send('tools/call',{name,arguments:args})
  return {list:()=>send('tools/list').tools.map(x=>x.name),call,
    preview:(args=input)=>call('masscall_preview',args),
    usage:()=>call('masscall_usage',{}),status:reference=>call('masscall_status',{reference})}
}
test('default, absent session and unknown owner deny discovery and calls',t=>{
  for(const opts of [{},{owner:a},{owner:a,transport:{authenticate:()=>null}},
    {owner:'owner',transport:fixture(a)},{owner:b,transport:fixture(a)}]){
    const c=connect(t,opts)
    assert.deepEqual(c.list(),[])
    assert.equal(c.preview().isError,true)
  }
})
test('recheck on replay, expiry, revocation, downgrade and billing uncertainty',t=>{
  const transport=fixture(a),c=connect(t,{owner:a,transport})
  assert.deepEqual(c.list(),['masscall_preview','masscall_usage','masscall_status'])
  assert.equal(c.preview().structuredContent.agentUsage.daily,1)
  for(const [target,key,value] of [[transport.grant,'revoked',true],[transport.grant,'expires',1000],
    [transport.me,'phone','fixture-test-beta'],[transport.me,'active',false],[transport.me,'needsPayment',true],
    [transport.me,'hasCustomer',false],[transport.me,'callsEnabled',true],[transport.me,'needsPayment',undefined]]){
    const old=target[key]; target[key]=value
    assert.deepEqual(c.list(),[])
    assert.equal(c.preview().isError,true)
    assert.equal(c.usage().isError,true)
    target[key]=old
  }
  transport.grant.scopes=['usage:read']
  assert.deepEqual(c.list(),['masscall_usage'])
  assert.equal(c.preview().isError,true)
  assert.equal(c.usage().structuredContent.daily,1)
  transport.get=()=>{throw Error('private')}
  assert.deepEqual(c.list(),[])
  assert.doesNotMatch(JSON.stringify(c.usage()),/private/)
})
test('same key across owners, owner-only status, minimized data, no mutation routes',t=>{
  const path=new URL('./test-'+randomUUID()+'.sqlite',import.meta.url)
  const ta=fixture(a),tb=fixture(b)

  const cleanup=[]
  const local={after:fn=>cleanup.push(fn)}
  const x=connect(local,{owner:a,transport:ta,path}),y=connect(local,{owner:b,transport:tb,path})
  t.after(()=>{cleanup.forEach(fn=>fn());unlinkSync(path)})
  const first=x.preview()
  assert.doesNotMatch(JSON.stringify(first),/test-alpha|lab-one|fixture-|phone|sid"/)
  assert.equal(y.usage().structuredContent.daily,0)
  assert.equal(y.preview().structuredContent.agentUsage.replayed,false)
  assert.equal(x.status('example-a').structuredContent.status,'completed')
  assert.equal(y.status('example-b').structuredContent.status,'busy')
  assert.deepEqual(x.status('example-b'),x.status('missing'))
  ta.calls.clear()
  assert.equal(x.status('example-a').isError,true)
  for(const name of ['checkout','contact-call','masscall_usage','report']) assert.equal(x.call(name,{owner:b}).isError,true)
  for(const fields of [{owner:b},{approved:true},{rate:0},{live:true}]) assert.equal(x.preview({...input,...fields}).isError,true)
})
test('quota exhaustion, normalized replay and read-only summary agree',t=>{
  const c=connect(t,{owner:a,transport:fixture(a)})
  for(let i=0;i<5;i++) assert.equal(c.preview({...input,requestKey:'lab-'+i}).structuredContent.price,null)
  assert.match(c.preview().content[0].text,/quota_exceeded/)
  assert.equal(c.preview({...input,requestKey:'lab-0',budgetCents:500}).structuredContent.agentUsage.replayed,true)
  const report=c.usage().structuredContent
  assert.equal(report.daily,5)
  assert.equal(report.simulatedDayCents,1)
  assert.equal(report.executionAllowed,false)
})
test('unavailable storage cannot return a preview or a zero summary',t=>{
  const c=connect(t,{owner:a,transport:fixture(a),path:new URL('./server.mjs/no.sqlite',import.meta.url)})
  assert.equal(c.preview().isError,true)
  assert.equal(c.usage().isError,true)
})
