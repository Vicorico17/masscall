import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {createInterface} from 'node:readline'
import {createSession} from './preview-snapshot.mjs'

const identities = ['test-alpha','test-beta']
const invalid = {error:'invalid_request'}
const unavailable = {error:'ledger_unavailable'}

export function openLedger(identity, path = new URL('./usage.sqlite', import.meta.url)) {
  if (!identities.includes(identity)) throw new Error('Identitate de test invalidă')
  const db = new DatabaseSync(path, {timeout: 10000})
  const handle = createSession()
  handle(JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25'}}))
  db.exec(`PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS preview_events (
      actor TEXT NOT NULL,
      request_key TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      ordinal INTEGER NOT NULL CHECK(ordinal > 0),
      created_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(actor, request_key),
      UNIQUE(actor, ordinal)
    ) STRICT;`)
  const find = db.prepare('SELECT fingerprint, ordinal FROM preview_events WHERE actor=? AND request_key=?')
  const insert = db.prepare(`INSERT INTO preview_events(actor, request_key, fingerprint, ordinal)
    SELECT ?, ?, ?, coalesce(max(ordinal),0)+1 FROM preview_events WHERE actor=?
    RETURNING ordinal`)
  const count = db.prepare('SELECT count(*) AS total FROM preview_events WHERE actor=?')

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
      const previous = find.get(identity,key)
      if (previous && previous.fingerprint !== fingerprint) {
        db.exec('ROLLBACK')
        return {error:'key_conflict'}
      }
      const {ordinal} = previous ?? insert.get(identity,key,fingerprint,identity)
      const {total} = count.get(identity)
      db.exec('COMMIT')
      return {preview,usage:{meter:'agent_preview',identity,key,ordinal,total,replayed:!!previous}}
    } catch {
      if (db.isTransaction) db.exec('ROLLBACK')
      return unavailable
    }
  }
  return {submit, close:()=>db.close()}
}

if (import.meta.main) {
  let ledger
  try {
    ledger = openLedger(process.argv[2])
    for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
      let input
      try { input = JSON.parse(line) } catch { console.log(JSON.stringify(invalid)); continue }
      console.log(JSON.stringify(ledger.submit(input)))
    }
  } catch {
    console.error('Verifică identitatea de test și disponibilitatea bazei locale.')
    process.exitCode = 1
  } finally { ledger?.close() }
}
