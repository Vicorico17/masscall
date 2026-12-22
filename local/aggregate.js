import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {clientEvents,validBucket} from './metrics.js';

export const directory=fileURLToPath(new URL('../output/analytics/',import.meta.url));
export const simulationFile=directory+'simulation.sqlite';
const utc=ms=>new Date(ms).toISOString().slice(0,10);
const cutoff=ms=>utc(ms-6*86400000);
const valid=row=>clientEvents.includes(row.event)&&validBucket(row.bucket);

// No event log, visitor keys, or externally supplied timestamps or counts.
export function openSimulation(file=simulationFile,clock=Date.now){
 if(file===simulationFile)mkdirSync(directory,{recursive:true});
 const db=new DatabaseSync(file);
 if(db.prepare("SELECT 1 FROM sqlite_master WHERE name IN ('receipts','counters','reviews','fixture_history')").get()){
  db.close();
  throw Error('Reporting database refused');
 }
 db.exec(`CREATE TABLE IF NOT EXISTS simulation (
  day TEXT NOT NULL, bucket TEXT NOT NULL, event TEXT NOT NULL, n INTEGER NOT NULL,
  PRIMARY KEY(day,bucket,event)) WITHOUT ROWID`);
 db.exec('CREATE TABLE IF NOT EXISTS simulation_receipts (id TEXT PRIMARY KEY, day TEXT NOT NULL) WITHOUT ROWID');
 const receipt=db.prepare('INSERT OR IGNORE INTO simulation_receipts VALUES(?,?)');
 const expire=db.prepare('DELETE FROM simulation_receipts WHERE day < ?');
 const evict=db.prepare('DELETE FROM simulation WHERE day < ?');
 const add=db.prepare(`INSERT INTO simulation VALUES(?,?,?,1)
  ON CONFLICT(day,bucket,event) DO UPDATE SET n=n+1`);
 const prune=()=>{const day=cutoff(clock());evict.run(day);expire.run(day)};
 prune();
 const timer=setInterval(prune,3600000);
 timer.unref();
 return {
  record(row,id){
   if(typeof id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id))return false;
   if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==2||
     !Object.hasOwn(row,'bucket')||!Object.hasOwn(row,'event')||!valid(row))return false;
   const day=utc(clock());
   db.exec('BEGIN IMMEDIATE');
   try{
    if(receipt.run(id,day).changes)add.run(day,row.bucket,row.event);
    db.exec('COMMIT');
   }catch(error){db.exec('ROLLBACK');throw error}
   return true;
  },
  prune,close(){clearInterval(timer);db.close()}
 };
}

// Readable only by local filesystem users. Never imported by an HTTP read route.
export function readSimulation(file=simulationFile,now=Date.now()){
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  return db.prepare('SELECT day,bucket,event,n FROM simulation WHERE day BETWEEN ? AND ? ORDER BY day,bucket,event')
   .all(cutoff(now),utc(now)).filter(valid);
 }finally{db.close()}
}

export function collector(store){
 let minute=-1,count=0;
 return async function collect(req,res,origin){
  const done=status=>{res.writeHead(status,{'Cache-Control':'no-store'});res.end()};
  if(req.method!=='POST')return done(405);
  if(req.url!=='/api/metrics'||req.headers.origin!==origin||req.headers.host!==new URL(origin).host)return done(403);
  if(req.headers['content-type']!=='application/json'||req.headers['content-encoding'])return done(415);
  const current=Math.floor(Date.now()/60000);
  if(current!==minute){minute=current;count=0}
  if(++count>300)return done(429);
  let bytes=0,body='';
  try{
   for await(const part of req){
    bytes+=part.length;
    if(bytes>192)return done(413);
    body+=part.toString('utf8');
   }
   return done(store.record(JSON.parse(body),req.headers['idempotency-key'])?204:400);
  }catch(error){return done(error instanceof SyntaxError?400:503)}
 };
}
