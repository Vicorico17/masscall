import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {createSession} from './preview-snapshot.mjs'

const invalid = {error:'invalid_request'}
const unavailable = {error:'ledger_unavailable'}
const int = (x,min,max)=>Number.isSafeInteger(x) && x>=min && x<=max

export function loadPolicy(name) {
  const policies = JSON.parse(readFileSync(new URL('./policies.json',import.meta.url),'utf8'))
  if (!name || !Object.hasOwn(policies,name)) throw Error('Politică absentă')
  return policies[name]
}

export function openLedger(identity, policy, path=new URL('./simulation.sqlite',import.meta.url), clock=Date.now) {
  if (!['test-alpha','test-beta'].includes(identity)) throw Error('Identitate invalidă')
  const {synthetic,currency,perMinute,perDay,includedDaily,microUsdPerPreview:rate}=policy??{}
  if (synthetic!==true || currency!=='USD' || Object.keys(policy).length!==6 ||
      !int(perMinute,1,1000000) || !int(perDay,1,1000000) ||
      !int(includedDaily,0,perDay) || !int(rate,0,1000000000)) throw Error('Politică invalidă')
  const terms=JSON.stringify(['simulation-v1',currency,perMinute,perDay,includedDaily,rate])
  const handle=createSession()
  handle(JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25'}}))
  const db=new DatabaseSync(path,{timeout:10000})
  db.exec(`PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS simulated_events (
      actor TEXT NOT NULL, request_key TEXT NOT NULL, fingerprint TEXT NOT NULL,
      minute INTEGER NOT NULL, day INTEGER NOT NULL, terms TEXT NOT NULL,
      receipt TEXT NOT NULL, PRIMARY KEY(actor,request_key)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS actor_day ON simulated_events(actor,day,minute);`)
  const find=db.prepare('SELECT fingerprint,receipt FROM simulated_events WHERE actor=? AND request_key=?')
  const window=db.prepare(`SELECT count(*) AS daily, count(*) FILTER(WHERE minute=?) AS recent,
    count(*) FILTER(WHERE terms<>?) AS mismatch FROM simulated_events WHERE actor=? AND day=?`)
  const insert=db.prepare('INSERT INTO simulated_events VALUES(?,?,?,?,?,?,?)')
  // Round the daily aggregate half up, never each individual preview.
  const cents=n=>Number((BigInt(Math.max(0,n-includedDaily))*BigInt(rate)+5000n)/10000n)

  function transact(key,fingerprint,preview) {
    const old=find.get(identity,key)
    if (old) {
      if (old.fingerprint!==fingerprint) return {error:'key_conflict'}
      return {preview,usage:{...JSON.parse(old.receipt),replayed:true}}
    }
    const now=clock()
    if (!int(now,0,8640000000000000)) throw Error()
    const minute=Math.floor(now/60000),day=Math.floor(now/86400000)
    const {daily,recent,mismatch}=window.get(minute,terms,identity,day)
    if (mismatch) return {error:'policy_changed'}
    const blocked=daily>=perDay?86400:recent>=perMinute?60:0
    if (blocked) return {error:'quota_exceeded',retryAfterSeconds:blocked-Math.floor(now/1000)%blocked}
    const usage={meter:'agent_preview',synthetic:true,identity,key,replayed:false,
      at:new Date(now).toISOString(),daily:daily+1,minuteRemaining:perMinute-recent-1,
      dayRemaining:perDay-daily-1,currency,perDay,perMinute,includedDaily,microUsdPerPreview:rate,
      simulatedDayCents:cents(daily+1),simulatedDeltaCents:cents(daily+1)-cents(daily)}
    insert.run(identity,key,fingerprint,minute,day,terms,JSON.stringify(usage))
    return {preview,usage}
  }
  function submit(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).length !== 2 || !Object.hasOwn(input,'args') ||
        typeof input.key !== 'string' || !/^lab-[a-z0-9-]{1,48}$/.test(input.key)) return invalid
    const {key,args} = input
    const {result} = handle(JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',
      params:{name:'masscall_preview',arguments:args}}))
    if (result.isError) return invalid
    const {agentUsage:discarded,...preview} = result.structuredContent
    if (preview.executionAllowed !== false || preview.simulation !== true || preview.price !== null)
      return invalid
    const normalized = ['preview-v1',preview.recipientCount,preview.budgetCents,
      preview.reserveCents,preview.bridgeRetries]
    const fingerprint = createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
    try {
      db.exec('BEGIN IMMEDIATE')

      const outcome=transact(key,fingerprint,preview)
      db.exec('COMMIT')
      return outcome
    } catch {
      if (db.isTransaction) db.exec('ROLLBACK')
      return unavailable
    }
  }
  function summary() {
    const now=clock()
    if (!int(now,0,8640000000000000)) throw Error()
    const {daily,recent,mismatch}=window.get(Math.floor(now/60000),terms,identity,Math.floor(now/86400000))
    if (mismatch || daily>perDay || recent>perMinute) throw Error()
    return {meter:'agent_preview',daily,minuteRemaining:perMinute-recent,dayRemaining:perDay-daily,
      currency,simulatedDayCents:cents(daily),includedDaily,microUsdPerPreview:rate}
  }
  return {submit,summary,close:()=>db.close()}
}
