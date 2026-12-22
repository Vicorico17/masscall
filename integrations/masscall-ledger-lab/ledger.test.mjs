import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {unlinkSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {openLedger} from './ledger.mjs'

const run = promisify(execFile)
const request = (key,n=3)=>({key:'lab-'+key,args:{recipientCount:n}})
function fixture(t) {
  const path = fileURLToPath(new URL('./test-'+randomUUID()+'.sqlite',import.meta.url))
  const ledger = openLedger('test-alpha',path)
  const db = new DatabaseSync(path)
  t.after(()=>{ledger.close(); db.close(); unlinkSync(path)})
  const rows = ()=>db.prepare('SELECT * FROM preview_events ORDER BY ordinal').all()
  async function child(batch) {
    const {stdout} = await run(process.execPath,['--input-type=module','-e',`
      import {openLedger} from './ledger.mjs'
      const l = openLedger('test-alpha',process.argv[1])
      try { console.log(JSON.stringify(JSON.parse(process.argv[2]).map(l.submit))) }
      finally { l.close() }
    `,path,JSON.stringify(batch)],{cwd:new URL('.',import.meta.url),env:{},timeout:30000})
    return JSON.parse(stdout)
  }
  return {ledger,db,rows,child,path}
}

test('invalid inputs never consume keys or disclose raw data',t=>{
  const {ledger,rows,path}=fixture(t)
  assert.throws(()=>openLedger('owner',path))
  for (const bad of [null,{},request('x',0),request('x',21),request('x','3'),
    {...request('x'),identity:'test-beta'},{...request('x'),key:'bad'},
    {key:'lab-x',args:{recipientCount:1,live:true}},
    {key:'lab-x',args:{recipientCount:1,phone:'private'}}])
    assert.deepEqual(ledger.submit(bad),{error:'invalid_request'})
  assert.equal(rows().length,0)
  assert.equal(ledger.submit(request('x')).usage.ordinal,1)
  assert.deepEqual(Object.keys(rows()[0]),['actor','request_key','fingerprint','ordinal','created_utc'])
})

test('distinct test identities, no budget or price effects',t=>{
  const {ledger,path,rows}=fixture(t)
  const other=openLedger('test-beta',path)

  try {
    const a=ledger.submit(request('same',6))
    const b=other.submit(request('same',6))
    assert.deepEqual(a.preview,b.preview)
    assert.equal(a.preview.withinBudget,false)
    assert.equal(a.preview.price,null)
    assert.equal(a.preview.executionAllowed,false)
    assert.equal(a.usage.total,1)
    assert.equal(b.usage.total,1)
    assert.equal(rows().length,2)
  } finally {other.close()}
})

test('process restart, normalized retry and key conflict',async t=>{
  const {child,rows}=fixture(t)
  const [a]=await child([request('first')])
  const [b,c,d,e]=await child([{key:'lab-first',args:{budgetCents:500,recipientCount:3}},
    request('first',4),request('next',6),request('first')])
  assert.equal(a.usage.replayed,false)
  assert.equal(b.usage.replayed,true)
  assert.deepEqual(a.preview,b.preview)
  assert.equal(c.error,'key_conflict')
  assert.equal(d.usage.total,2)
  assert.equal(e.usage.ordinal,1)
  assert.equal(e.usage.total,2)
  assert.equal(rows().length,2)
})

test('rollback on failed insert allows clean retry',t=>{
  const {db,ledger,rows}=fixture(t)
  db.exec("CREATE TRIGGER fail AFTER INSERT ON preview_events BEGIN SELECT RAISE(ABORT,'test'); END")
  assert.equal(ledger.submit(request('retry')).error,'ledger_unavailable')
  assert.equal(rows().length,0)
  db.exec('DROP TRIGGER fail')
  assert.equal(ledger.submit(request('retry')).usage.ordinal,1)
})

test('eight independent writers race on shared and unique keys',async t=>{
  const {child,rows,db}=fixture(t)
  const results=(await Promise.all(Array.from({length:8},(_,i)=>child([
    request('shared'),request('conflict',i%2+1),
    ...Array.from({length:10},(_,j)=>request(i+'-'+j))
  ])))).flat()
  assert.equal(results.filter(x=>x.error==='key_conflict').length,4)
  assert.equal(results.filter(x=>x.usage?.replayed).length,10)
  assert.equal(results.filter(x=>x.usage?.replayed===false).length,82)
  assert.deepEqual(rows().map(x=>x.ordinal),Array.from({length:82},(_,i)=>i+1))
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
})


import {createLabSession} from './lab-mcp.mjs'

test('opt-in schema stays isolated and callers cannot select identities',t=>{
  const {ledger,rows}=fixture(t)
  const session=createLabSession(ledger)
  const plain=createLabSession()
  const send=(handler,method,params)=>handler(JSON.stringify({jsonrpc:'2.0',id:1,method,params})).result
  for (const handler of [session,plain]) {
    send(handler,'initialize',{protocolVersion:'2025-11-25'})
    const tool=send(handler,'tools/list').tools[0]
    assert.equal(tool.inputSchema.required.includes('requestKey'),handler===session)
    assert.equal(tool.annotations.readOnlyHint,handler===plain)
  }
  const invoke=args=>send(session,'tools/call',{name:'masscall_preview',arguments:args})
  const args={recipientCount:3,requestKey:'lab-adapter'}
  assert.equal(invoke({...args,identity:'test-beta'}).isError,true)
  assert.equal(invoke({recipientCount:3}).isError,true)
  assert.equal(rows().length,0)
  assert.equal(invoke(args).structuredContent.agentUsage.replayed,false)
  assert.equal(invoke(args).structuredContent.agentUsage.replayed,true)
  assert.equal(rows().length,1)
})
