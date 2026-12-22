// Node-only simulation. No HTTP, credential loading, runtime registration or live adapter.
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,lstatSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {ACCOUNT,MockCalls} from './mock-calls.mjs';

const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const fixture=x=>typeof x==='string'&&/^\+1\d{3}55501\d{2}$/.test(x);
const identifier=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{16,80}$/.test(x);
const terminal=new Set(['canceled','completed','busy','failed','no-answer']);
const pending=new Set(['queued','ringing']);
function requireValid(value){if(!value)throw Error('Invalid or unavailable mock cancellation state')}
function database(file){
 const db=new DatabaseSync(file);
 db.exec('PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;');
 return db;
}
// Explicit provisioning only. Restarting with a missing file must never silently
// create an empty store and forget outstanding withdrawals.
export function initializeStore(file,namespace){
 requireValid(isAbsolute(file)&&digest(namespace));
 closeSync(openSync(file,'wx',0o600));
 const db=database(file);
 try{
  db.exec(`
   CREATE TABLE meta (namespace TEXT PRIMARY KEY, account TEXT NOT NULL, version INTEGER NOT NULL);
   CREATE TABLE blocks (owner TEXT, dest TEXT, created INTEGER NOT NULL, PRIMARY KEY(owner,dest)) STRICT;
   CREATE TABLE attempts (
    owner TEXT, id TEXT, binding TEXT NOT NULL UNIQUE, src TEXT NOT NULL, dest TEXT NOT NULL, sid TEXT UNIQUE,
    outcome TEXT NOT NULL DEFAULT 'sending', requested INTEGER NOT NULL DEFAULT 0,
    observed TEXT, confirmed INTEGER, tries INTEGER NOT NULL DEFAULT 0,
    due INTEGER NOT NULL, lease TEXT, expires INTEGER NOT NULL DEFAULT 0,
    last_action TEXT, reason TEXT, connected INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(owner,id)
   ) STRICT;
   CREATE INDEX recipient ON attempts(dest,owner);
   CREATE INDEX work ON attempts(requested,outcome,due);
  `);
  db.prepare('INSERT INTO meta VALUES (?,?,1)').run(namespace,ACCOUNT);
 }finally{db.close()}
}

function matches(call,row){
 return call&&typeof call.sid==='string'&&/^CA[a-f0-9]{32}$/.test(call.sid)&&
  (row.sid===null||row.sid===call.sid)&&call.account_sid===ACCOUNT&&
  call.mock_binding===row.binding&&call.direction==='outbound-api'&&call.parent_call_sid===null&&
  call.from===row.src&&call.to===row.dest;
}
function bounded(operation,ms){
 let timer;
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('mock timeout')),ms)});
 return Promise.race([operation,deadline]).finally(()=>clearTimeout(timer));
}

export function openPrototype({enabled=false,file,namespace,provider,clock=Date.now,timeoutMs=500}={}){
 if(enabled!==true)return null;
 requireValid(provider instanceof MockCalls&&digest(namespace)&&isAbsolute(file)&&
  lstatSync(file).isFile()&&Number.isInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=30000);
 const db=database(file);
 let fault=false,closed=false;
 const leaseMs=4*timeoutMs+1000;
 const get=(sql,...args)=>db.prepare(sql).get(...args);
 const run=(sql,...args)=>db.prepare(sql).run(...args);
 try{
  requireValid(get('PRAGMA quick_check').quick_check==='ok');
  const meta=get('SELECT * FROM meta');
  requireValid(meta?.namespace===namespace&&meta.account===ACCOUNT&&meta.version===1);
 }catch(e){db.close();throw e}
 function tx(fn){
  requireValid(!closed&&!fault);
  try{
   db.exec('BEGIN IMMEDIATE');
   const result=fn();
   db.exec('COMMIT');
   return result;
  }catch(e){
   if(db.isTransaction)db.exec('ROLLBACK');
   if(e.code?.startsWith('ERR_SQLITE'))fault=true;
   throw e;
  }
 }
 const row=(owner,id)=>get('SELECT * FROM attempts WHERE owner=? AND id=?',owner,id);
 const blocked=(owner,to)=>!!get("SELECT 1 FROM blocks WHERE dest=? AND owner IN ('*',?)",to,owner);
 function uncertain(includeSending){
  return !!get(`SELECT 1 FROM attempts WHERE outcome IN ('unknown','review')
   OR (outcome='sending' AND (? OR due<=?))
   OR (requested=1 AND confirmed IS NULL) LIMIT 1`,Number(includeSending),clock());
 }
 function ready(){
  try{return tx(()=>!uncertain(true))}catch{return false}
 }
 function withdraw(owner,to){
  requireValid(fixture(to));
  return tx(()=>{
   run('INSERT OR IGNORE INTO blocks VALUES(?,?,?)',owner,to,clock());
   // Include creates in flight. Late acceptance fills in the SID without
   // clearing requested. Replays cannot reset backoff or revive terminal rows.
   run(`UPDATE attempts SET requested=1 WHERE dest=? AND (?='*' OR owner=?)`,to,owner,owner);
   return {suppressed:true};
  });
 }
 function result(r){
  return {sid:r.sid,outcome:r.outcome,status:r.observed,confirmedAt:r.confirmed,
   withdrawal:Boolean(r.requested),reason:r.reason,tries:r.tries,lastAction:r.last_action};
 }
 async function start(owner,input){
  const {attemptId:id,from,to}=input;
  requireValid(Object.keys(input).every(k=>['attemptId','from','to'].includes(k))&&
    identifier(id)&&fixture(from)&&fixture(to));
  const binding=randomUUID();
  const existing=tx(()=>{
   const prior=row(owner,id);
   if(prior){
    requireValid(prior.src===from&&prior.dest===to);
    return result(prior);
   }
   requireValid(!blocked(owner,to)&&!uncertain(false));
   run('INSERT INTO attempts(owner,id,binding,src,dest,due) VALUES(?,?,?,?,?,?)',owner,id,binding,from,to,clock()+timeoutMs);
  });
  if(existing)return existing;
  // Only this invocation's create promise can attach its SID. No recipient,
  // timestamp or list search, browser SID or out-of-band reassignment.
  const bind=call=>tx(()=>{
   const prior=row(owner,id);
   requireValid(!prior.sid&&['sending','unknown'].includes(prior.outcome));
   if(!matches(call,prior)||get('SELECT 1 FROM attempts WHERE sid=?',call.sid)){
    run("UPDATE attempts SET outcome='review',reason='binding' WHERE owner=? AND id=?",owner,id);
   }else{
    run(`UPDATE attempts SET sid=?,outcome='accepted',observed=?,connected=?,due=?,reason=NULL
     WHERE owner=? AND id=?`,call.sid,pending.has(call.status)||call.status==='in-progress'?call.status:null,
      Number(call.status==='in-progress'),clock(),owner,id);
   }
   return result(row(owner,id));
  });
  try{
   const created=provider.create({from,to,mock_binding:binding});
   return await bounded(Promise.resolve(created).then(bind),timeoutMs);
  }catch{
   return tx(()=>{
    run("UPDATE attempts SET outcome='unknown',reason='create-unconfirmed' WHERE owner=? AND id=? AND sid IS NULL AND outcome='sending'",owner,id);
    return result(row(owner,id));
   });
  }
 }
 function claim(){
  return tx(()=>{
   const now=clock();
   run("UPDATE attempts SET outcome='unknown',reason='create-unconfirmed' WHERE outcome='sending' AND due<=?",now);
   run("UPDATE attempts SET outcome='review',reason='retry-exhausted',lease=NULL,expires=0 WHERE requested=1 AND outcome='accepted' AND tries>=8 AND expires<=?",now);
   const item=get(`SELECT * FROM attempts WHERE requested=1 AND outcome='accepted'
    AND due<=? AND expires<=? ORDER BY due,rowid LIMIT 1`,now,now);
   if(!item)return;
   item.lease=randomUUID();
   item.tries++;
   run('UPDATE attempts SET lease=?,expires=?,tries=? WHERE sid=?',item.lease,now+leaseMs,item.tries,item.sid);
   return item;
  });
 }
 // Fence every write, including the decision immediately before a provider
 // operation. A worker resuming after lease expiry cannot replace later evidence.
 function guarded(item,fn){
  return tx(()=>{
   const r=row(item.owner,item.id);
   if(r.lease!==item.lease||r.expires<=clock()||r.sid!==item.sid)return false;
   fn(r);
   return true;
  });
 }
 function retry(item,reason,manual=false){
  guarded(item,()=>run(`UPDATE attempts SET lease=NULL,expires=0,reason=?,outcome=?,due=? WHERE sid=?`,
   reason,manual||item.tries>=8?'review':'accepted',clock()+Math.min(60000,1000*2**(item.tries-1)),item.sid));
 }
 async function inspect(item){
  const read=()=>bounded(provider.read(item.sid),timeoutMs);
  function observe(call){
   if(!matches(call,item)){retry(item,'ownership',true);return false}
   if(!terminal.has(call.status)){
    // Even the follow-up read after a write is evidence of a connection.
    // Once answered, a later canceled or pre-answer state is inconsistent.
    let consistent=true;
    const valid=guarded(item,r=>{
     if(r.connected&&pending.has(call.status)){
      run("UPDATE attempts SET outcome='review',reason='status-regression',lease=NULL,expires=0 WHERE sid=?",r.sid);
      consistent=false;
     }else{
      run('UPDATE attempts SET observed=?,connected=max(connected,?) WHERE sid=?',
       typeof call.status==='string'?call.status:null,Number(call.status==='in-progress'),r.sid);
     }
    });
    return valid&&consistent;
   }
   guarded(item,r=>{
    if(call.status==='canceled'&&r.connected){
     run("UPDATE attempts SET outcome='review',reason='contradictory-status',lease=NULL,expires=0 WHERE sid=?",r.sid);
    }else{
     run(`UPDATE attempts SET outcome=?,observed=?,confirmed=?,lease=NULL,expires=0,reason=NULL WHERE sid=?`,
      call.status==='canceled'?'canceled':'ended',call.status,clock(),r.sid);
    }
   });
   return false;
  }
  try{
   const before=await read();
   if(!observe(before))return;
   const action=pending.has(before.status)?'canceled':before.status==='in-progress'?'completed':null;
   if(!action){retry(item,'unrecognized-status');return}

   if(!guarded(item,()=>run(`UPDATE attempts SET last_action=? WHERE sid=?`,
      action,item.sid)))return;
   // A write acknowledgement or invalid-state error is not terminal evidence.
   // Always read again, even if cancellation raced an answer or timed out.
   try{await bounded(provider.update(item.sid,action),timeoutMs)}catch{}
   if(observe(await read()))retry(item,'still-active');
  }catch{retry(item,'read-unconfirmed')}
 }
 async function drain(limit=32){
  requireValid(Number.isInteger(limit)&&limit>0&&limit<=100);
  let count=0;
  while(count<limit){
   const item=claim();
   if(!item)break;
   await inspect(item);count++;
  }
  return count;
 }
 function forTenant(owner){
  requireValid(digest(owner));
  return Object.freeze({
   start:input=>start(owner,input),
   withdraw:to=>withdraw(owner,to),
   blocked(to){requireValid(fixture(to));return tx(()=>blocked(owner,to))},
   get(id){requireValid(identifier(id));return tx(()=>{const r=row(owner,id);return r?result(r):null})}
  });
 }
 return Object.freeze({namespace,forTenant,withdrawAll:to=>withdraw('*',to),ready,drain,
  close(){if(!closed){closed=true;db.close()}}});
}
