import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {unlinkSync} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import {openLedger,loadPolicy} from './ledger.mjs'
import {createLabSession} from './lab-mcp.mjs'

const alpha='test-alpha',beta='test-beta',policy=loadPolicy('sandbox')
const req=(i,n=1)=>({key:'lab-'+i,args:{recipientCount:n}})
const start=Date.UTC(2026,0,1)
function fixture(t,terms=policy) {
  const path=fileURLToPath(new URL('./test-'+randomUUID()+'.sqlite',import.meta.url))
  let now=start
  const connections=[]
  function open(actor=alpha,p=terms) {
    const l=openLedger(actor,p,path,()=>now)
    connections.push(l)
    return l
  }
  const ledger=open()
  t.after(()=>{for(const l of connections) l.close(); unlinkSync(path)})
  return {path,ledger,open,tick:ms=>now+=ms}
}
test('missing actor, unknown plan, malformed terms fail closed',()=>{
  for(const a of [null,undefined,'owner','']) assert.throws(()=>openLedger(a,policy,':memory:'))
  for(const p of [undefined,null,{},...[
    {currency:'EUR'},{microUsdPerPreview:0.1},{microUsdPerPreview:-1},{synthetic:false},
    {perMinute:0},{perDay:1},{includedDaily:-1},{typo:2}
  ].map(x=>({...policy,...x}))]) assert.throws(()=>openLedger(alpha,p,':memory:'))
  assert.throws(()=>loadPolicy('missing'))
})
test('daily half-up aggregate, free allowance and independent campaign amounts',t=>{
  const {ledger}=fixture(t,{...policy,perMinute:10})
  const r=[1,2,3,4,5,6].map(i=>ledger.submit(req(i,i===4?20:1)))
  assert.deepEqual(r.map(x=>x.usage.simulatedDayCents),[0,0,0,1,1,1])
  assert.deepEqual(r.map(x=>x.usage.simulatedDeltaCents),[0,0,0,1,0,0])
  assert.equal(r[3].preview.withinBudget,false)
  assert.equal(r[3].preview.requiredCents,2000)
  assert.equal(r[3].preview.price,null)
  assert.equal(r[3].preview.executionAllowed,false)
})
test('UTC windows, quota precedence, invalid input, retries and identities',t=>{
  const {ledger:l,tick,open}=fixture(t,{...policy,perMinute:1,perDay:2})
  assert.equal(l.submit(req(0,0)).error,'invalid_request')
  const first=l.submit(req(1))
  assert.equal(l.submit(req(2)).retryAfterSeconds,60)
  assert.equal(l.submit(req(1,2)).error,'key_conflict')
  assert.equal(open(beta).submit(req(1)).usage.daily,1)
  tick(60000)
  assert.equal(l.submit(req(2)).usage.daily,2)
  assert.equal(l.submit(req(3)).retryAfterSeconds,86340)
  tick(86340000)
  assert.deepEqual(open().submit(req(1)).usage,{...first.usage,replayed:true})
  assert.equal(l.submit(req(3)).usage.daily,1)
})
test('policy pinned within actor-day, historical replay, next day switch',t=>{
  const {ledger:l,tick,open}=fixture(t)
  const a=l.submit(req(1))
  const b=open(alpha,loadPolicy('bundle'))
  assert.equal(b.submit(req(2)).error,'policy_changed')
  assert.deepEqual(b.submit(req(1)).usage,{...a.usage,replayed:true})
  tick(86400000)
  assert.equal(b.submit(req(2)).usage.dayRemaining,99)
})
test('failed write rolls back and can be retried',t=>{
  const {ledger,path}=fixture(t)
  const db=new DatabaseSync(path)
  try {
    db.exec("CREATE TRIGGER broken AFTER INSERT ON simulated_events BEGIN SELECT RAISE(ABORT,'test'); END")
    assert.equal(ledger.submit(req(1)).error,'ledger_unavailable')
    db.exec('DROP TRIGGER broken')
    assert.equal(ledger.submit(req(1)).usage.daily,1)
  } finally {db.close()}
})
test('MCP opt-in, no actor override or execution',t=>{
  const {ledger}=fixture(t)
  for(const current of [undefined,ledger]){
    const handle=createLabSession(current)
    const rpc=(method,params)=>handle(JSON.stringify({jsonrpc:'2.0',method,params,id:1})).result
    rpc('initialize',{protocolVersion:'2025-11-25'})
    const call=args=>rpc('tools/call',{name:'masscall_preview',arguments:args})
    const args=current?{recipientCount:1,requestKey:'lab-x'}:{recipientCount:1}
    assert.equal(call({...args,identity:beta}).isError,true)
    const result=call(args).structuredContent
    assert.equal(result.executionAllowed,false)
    if(current) assert.equal(result.agentUsage.synthetic,true)
    else assert.equal(result.agentUsage.scope,'process')
  }
})
test('process restart and eight competing writers at the quota boundary',async t=>{
  const terms={...policy,perMinute:5,perDay:5}
  const {path}=fixture(t,terms)
  async function child(batch){
    const {stdout}=await promisify(execFile)(process.execPath,['--input-type=module','-e',`
      import {openLedger} from './ledger.mjs'
      const l=openLedger('test-alpha',JSON.parse(process.argv[2]),process.argv[1],()=>Date.UTC(2026,0,1))
      try { console.log(JSON.stringify(JSON.parse(process.argv[3]).map(l.submit))) }
      finally {l.close()}
    `,path,JSON.stringify(terms),JSON.stringify(batch)],{cwd:new URL('.',import.meta.url),env:{},timeout:30000})
    return JSON.parse(stdout)
  }
  const results=(await Promise.all(Array.from({length:8},(_,i)=>child([req('shared'),req(i)])))).flat()
  const fresh=results.filter(x=>x.usage?.replayed===false)
  assert.equal(results.filter(x=>x.error==='quota_exceeded').length,4)
  assert.equal(results.filter(x=>x.usage?.replayed).length,7)
  assert.deepEqual(fresh.map(x=>x.usage.daily).sort(),[1,2,3,4,5])
  assert.equal(fresh.reduce((v,x)=>v+x.usage.simulatedDeltaCents,0),1)
  const [retry,blocked]=await child([req('shared'),req('later')])
  assert.equal(retry.usage.replayed,true)
  assert.equal(blocked.error,'quota_exceeded')
})
test('commercial hypotheses at 100 distinct previews over ten minutes',t=>{
  for (const [name,expected] of [['bundle',0],['metered',45]]) {
    const {ledger,tick}=fixture(t,loadPolicy(name))
    let total=0
    for (let i=1;i<=100;i++) {
      total+=ledger.submit(req(i)).usage.simulatedDeltaCents
      if (i%10===0) tick(60000)
    }
    assert.equal(total,expected)
    assert.equal(ledger.submit(req(101)).error,'quota_exceeded')
  }
})
