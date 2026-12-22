// Standalone fixture lab. No route, provider integration, real account IDs or review data.
// The host supplies synthetic acceptance records and status snapshots independently of the caller.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';

const week=7*86400000;
const phases=['accepted','queued','ringing','in-progress'];
const terminal=['completed','failed','no-answer','busy','canceled'];
function requireValid(value){if(!value)throw Error('Invalid synthetic history input')}
function key(s){
 requireValid(typeof s==='string' && /^fixture_[a-zA-Z0-9_-]{1,60}$/.test(s));
 return s;
}
const digest=call=>createHash('sha256').update(call).digest('hex');

export function openLocalHistory({file,acceptance,snapshot,clock=Date.now}){
 requireValid(typeof file==='string' && file.endsWith('.history-fixture.sqlite') &&
   typeof acceptance==='function' && typeof snapshot==='function');
 const db=new DatabaseSync(file);
 const get=(sql,...args)=>db.prepare(sql).get(...args);
 const run=(sql,...args)=>db.prepare(sql).run(...args);
 const tx=fn=>{
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result}
  catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e}
 };
 const cutoff=()=>clock()-week;
 function prune(){
  tx(()=>{
   const min=cutoff();
   run('DELETE FROM fixture_history WHERE started<=?',min);
   run('DELETE FROM fixture_deleted WHERE started<=?',min);
  });
 }
 try{
  requireValid(!get("SELECT name FROM sqlite_master WHERE name NOT IN ('fixture_history','fixture_deleted','fixture_owner')"));
  db.exec(`PRAGMA secure_delete=ON;
   CREATE TABLE IF NOT EXISTS fixture_history(
    call TEXT PRIMARY KEY, owner TEXT NOT NULL, started INTEGER NOT NULL,
    status TEXT NOT NULL, observed INTEGER NOT NULL) WITHOUT ROWID;
   CREATE INDEX IF NOT EXISTS fixture_owner ON fixture_history(owner,started,call);
   CREATE TABLE IF NOT EXISTS fixture_deleted(hash TEXT PRIMARY KEY,started INTEGER NOT NULL) WITHOUT ROWID;`);
  prune();
 }catch(e){db.close();throw e}
 const timer=setInterval(()=>{try{prune()}catch{console.error('Fixture history sweep failed')}},3600000);
 timer.unref();
 const find=(owner,call)=>get('SELECT call,started,status,observed FROM fixture_history WHERE owner=? AND call=? AND started>?',
    key(owner),key(call),cutoff());
 return {
  close(){clearInterval(timer);db.close()},prune,
  async accept(call){
   const record=await acceptance(key(call));
   requireValid(record?.environment==='fixture' && record.call===call);
   const {owner,started}=record;
   key(owner);
   return tx(()=>{
    requireValid(Number.isSafeInteger(started)&&started>cutoff()&&started<=clock());
    if(get('SELECT 1 FROM fixture_deleted WHERE hash=?',digest(call)))return false;
    const prev=get('SELECT owner,started FROM fixture_history WHERE call=?',call);
    if(prev){requireValid(prev.owner===owner&&prev.started===started);return false}
    run("INSERT INTO fixture_history VALUES(?,?,?,'accepted',?)",call,owner,started,started);
    return true;
   });
  },
  list(owner,before=null){
   key(owner);
   if(before)requireValid(Number.isSafeInteger(before.started)&&key(before.call));
   return db.prepare(`SELECT call,started,status,observed FROM fixture_history WHERE owner=? AND started>?
    AND (started,call)<(?,?) ORDER BY started DESC,call DESC LIMIT 50`)
    .all(owner,cutoff(),before?.started??Number.MAX_SAFE_INTEGER,before?.call??'').map(row=>({...row}));
  },
  erase(owner,call){
   return tx(()=>{
    const row=find(owner,call);
    if(!row)return false;
    run('INSERT INTO fixture_deleted VALUES(?,?)',digest(call),row.started);
    run('DELETE FROM fixture_history WHERE owner=? AND call=?',owner,call);
    return true;
   });
  },
  async reconcile(owner,call){
   if(!find(owner,call))return 'unavailable';
   const next=await snapshot(call);
   requireValid(next?.environment==='fixture' && next.call===call && next.owner===owner);
   const {status,observed}=next;
   return tx(()=>{
    const row=find(owner,call);
    if(!row)return 'unavailable';
    requireValid(Number.isSafeInteger(observed)&&observed>=row.started&&observed<=clock());
    if(status==='unknown')return 'pending';
    requireValid(terminal.includes(status)||phases.includes(status));
    if(terminal.includes(row.status)){
     if(terminal.includes(status))requireValid(status===row.status&&observed===row.observed);
     return 'unchanged';
    }
    if(observed<row.observed||(!terminal.includes(status)&&phases.indexOf(status)<=phases.indexOf(row.status)))
     return 'unchanged';
    run('UPDATE fixture_history SET status=?,observed=? WHERE owner=? AND call=?',status,observed,owner,call);
    return 'updated';
   });
  }
 };
}
