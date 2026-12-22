import {settlementProjection,ReceiptConflict} from './report-settlement.js';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';

const utc = ms => new Date(ms).toISOString().slice(0,10);
const floor = now => utc(now - 6 * 86400000);
const plain = row => row ? {...row} : null;

// Dedicated single-host reference adapter. Supply opaque event keys, never PII.
// Production needs shared transactional storage and a scheduled prune job.
export function openStore(file,clock=Date.now){
  return connect(file,clock,'production');
}
export function openFixtureStore(file,clock=Date.now){
  return connect(file,clock,'fixture');
}
function connect(file,clock,mode) {
  if(typeof file!=='string'||(mode==='fixture')!==file.toLowerCase().endsWith('.fixture.sqlite'))
    throw Error('Wrong reporting store type');
  if (typeof file !== 'string' || !file || /simulation\.sqlite$/i.test(file)) {
    throw new Error('Dedicated reporting database required');
  }
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=10000; PRAGMA synchronous=FULL');
    // Bind once, under a writer lock. Require manual migration for any unmarked data.
    db.exec('BEGIN IMMEDIATE');
    const marked=db.prepare("SELECT 1 FROM sqlite_master WHERE name='report_domain'").get();
    if(marked){
      if(db.prepare('SELECT mode FROM report_domain WHERE singleton=1').get()?.mode!==mode)
        throw Error('Reporting domain mismatch');
    }else{
      const names=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
      if(names.some(r=>['simulation','fixture_history'].includes(r.name)))throw Error('Simulation database refused');
      if(names.length)
        throw Error('Unrecognized reporting database');
      db.exec('CREATE TABLE report_domain(singleton INTEGER PRIMARY KEY CHECK(singleton=1),mode TEXT NOT NULL)');
      db.prepare('INSERT INTO report_domain VALUES(1,?)').run(mode);
    }
    db.exec('COMMIT');
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name IN ('simulation','fixture_history')").get()) {
      throw new Error('Simulation database refused');
    }
    db.exec(`
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS receipts (
        id TEXT PRIMARY KEY, day TEXT NOT NULL
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS receipt_days ON receipts(day);
      CREATE TABLE IF NOT EXISTS counters (
        day TEXT, event TEXT, bucket TEXT, n INTEGER NOT NULL,
        PRIMARY KEY(day,event,bucket)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS settlement_receipts (
        id TEXT PRIMARY KEY, reference TEXT UNIQUE NOT NULL, day TEXT NOT NULL, payload TEXT NOT NULL
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS settlement_receipt_day ON settlement_receipts(day);
      CREATE TRIGGER IF NOT EXISTS immutable_receipt BEFORE UPDATE ON settlement_receipts
        BEGIN SELECT RAISE(ABORT,'Immutable reporting receipt'); END;
      CREATE TABLE IF NOT EXISTS reviews (
        account TEXT, call TEXT, result TEXT NOT NULL, notes TEXT NOT NULL,
        version INTEGER NOT NULL, day TEXT NOT NULL,
        PRIMARY KEY(account,call)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS review_days ON reviews(day);
    `);
    // Detect conflicting terminal replays without retaining any raw call identifier.
    db.exec('CREATE TABLE IF NOT EXISTS terminal_facts (id TEXT PRIMARY KEY, event TEXT, at_ms INTEGER, day TEXT) WITHOUT ROWID');
    function write(operation) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const value = operation(clock());
        db.exec('COMMIT');
        return value;
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    }
    function prune() {
      write(now => {
        for (const table of ['receipts','counters','reviews','terminal_facts','settlement_receipts']) {
          db.prepare('DELETE FROM '+table+' WHERE day < ?').run(floor(now));
        }
      });
    }
    prune();
    const timer = setInterval(() => {
      try { prune() } catch { console.error('Reporting retention sweep failed') }
    },3600000);
    timer.unref();
    return {
      prune,
      close(){ clearInterval(timer); db.close() },
      get settlementMode(){return mode},
      recordSettlement(input){
        return write(now=>{
          const row=settlementProjection(input,mode,now);
          const id=createHash('sha256').update('first-payment:'+row.ownerKey).digest('hex');
          const day=utc(row.settledAt);
          const old=db.prepare('SELECT day FROM receipts WHERE id=?').get(id);
          const matches=db.prepare('SELECT * FROM settlement_receipts WHERE id=? OR reference=?')
            .all(id,row.reference);
          if(old||matches.length){
            // A legacy ID or partial receipt cannot prove a matching original purchase.
            const saved=matches[0];
            if(matches.length!==1||old?.day!==day||saved.id!==id||saved.reference!==row.reference||
              saved.day!==day||saved.payload!==JSON.stringify(row))throw new ReceiptConflict();
            const original=JSON.parse(saved.payload);
            return Object.freeze({duplicate:true,...original});
          }
          db.prepare('INSERT INTO receipts VALUES(?,?)').run(id,day);
          db.prepare('INSERT INTO settlement_receipts VALUES(?,?,?,?)').run(id,row.reference,day,JSON.stringify(row));
          db.prepare("INSERT INTO counters VALUES(?,'paid','unattributed',1) ON CONFLICT(day,event,bucket) DO UPDATE SET n=n+1").run(day);
          return true;
        });
      },
      record({id,event,at,bucket}) {
        if(mode!=='production'||event==='paid'||id.startsWith('first-payment:'))throw Error('Use settlement consumer');
        return write(now => {
          if (!Number.isSafeInteger(at) || at > now || utc(at) < floor(now)) {
            throw new RangeError('Outside reporting window');
          }
          const day = utc(at);
          const digest = createHash('sha256').update(id).digest('hex');
          const inserted = db.prepare('INSERT INTO receipts VALUES (?,?) ON CONFLICT(id) DO NOTHING')
            .run(digest,day);
          if(id.startsWith('terminal:')){
            if(!inserted.changes){
              const prev=db.prepare('SELECT event,at_ms FROM terminal_facts WHERE id=?').get(digest);
              if(!prev || prev.event!==event || prev.at_ms!==at)throw Error('Terminal conflict requires reconciliation');
            }else db.prepare('INSERT INTO terminal_facts VALUES(?,?,?,?)').run(digest,event,at,day);
          }
          if (!inserted.changes) return false;
          db.prepare(`INSERT INTO counters VALUES(?,?,?,1)
            ON CONFLICT(day,event,bucket) DO UPDATE SET n=n+1`).run(day,event,bucket);
          return true;
        });
      },
      totals() {
        const now = clock();
        return db.prepare(`SELECT day,event,bucket,n FROM counters WHERE day BETWEEN ? AND ?
          ORDER BY day,event,bucket`).all(floor(now),utc(now)).map(plain);
      },
      review(account,call) {
        const now = clock();
        return plain(db.prepare(`SELECT result,notes,version FROM reviews
          WHERE account=? AND call=? AND day BETWEEN ? AND ?`).get(account,call,floor(now),utc(now)));
      },
      saveReview(account,call,{result,notes,version}) {
        return write(now => {
          db.prepare('DELETE FROM reviews WHERE account=? AND call=? AND day<?').run(account,call,floor(now));
          if (version === 0) {
            return plain(db.prepare(`INSERT INTO reviews VALUES(?,?,?,?,1,?)
              ON CONFLICT(account,call) DO NOTHING RETURNING result,notes,version`)
              .get(account,call,result,notes,utc(now)));
          }
          return plain(db.prepare(`UPDATE reviews SET result=?,notes=?,version=version+1,day=?
            WHERE account=? AND call=? AND version=? RETURNING result,notes,version`)
            .get(result,notes,utc(now),account,call,version));
        });
      }
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
