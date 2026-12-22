import {hash,redis} from './demo.js';

// Offline maintenance only. Never expose through an application request handler.
const legacy=/^studio:optout:[a-f0-9]{64}:([a-f0-9]{64})$/;
const globalBlock=/^suppression:v1:[a-f0-9]{64}$/;
function keys(){
 if(!(process.env.DEMO_HASH_SECRET?.trim().length>=32))throw Error('Missing suppression namespace');
 const suffix=hash('legacy-v3');
 return ['suppression:ready:'+hash('studio-global-v3'),'suppression:legacy:v3:'+suffix,
  'suppression:fence:v3:'+suffix,'suppression:runs:v3:'+suffix,'suppression:ready:'+hash('studio-global-v2')];
}
function runId(id){
 if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{16,80}$/.test(id))throw Error('Invalid reconciliation ID');
 return id;
}
export function planReconciliation(snapshot){
 const [namespace]=keys();
 if(snapshot?.namespace!==namespace||snapshot.complete!==true||snapshot.writersFrozen!==true||
    !Array.isArray(snapshot.keys)||snapshot.keys.length!==snapshot.count||snapshot.count>2000)
  throw Error('A complete offline inventory is required');
 const entries=[...snapshot.keys].sort();
 const recipients=new Set();
 for(const [index,key] of entries.entries()){
  if(typeof key!=='string'||entries[index-1]===key)throw Error('Invalid inventory');
  const match=legacy.exec(key);
  if(match)recipients.add(match[1]);
  else if(!globalBlock.test(key))throw Error('Unrecognized suppression key');
 }
 if(!entries.length&&snapshot.emptyConfirmed!==true)throw Error('Empty inventory requires independent confirmation');
 if(snapshot.digest!==hash(JSON.stringify([namespace,entries])))throw Error('Inventory mismatch');
 return {entries,recipients:[...recipients],digest:snapshot.digest};
}

// The marker is the last write. Interrupted runs leave a closed gate. Existing
// exclusions are never removed, including during rollback or partial recovery.
const begin=`-- reconcile-begin
local current=redis.call('GET',KEYS[3])
if current==ARGV[1] then return 1 end
if current or redis.call('HEXISTS',KEYS[4],ARGV[1])==1 then return 0 end
redis.call('DEL',KEYS[1],KEYS[5])
redis.call('HSET',KEYS[4],ARGV[1],'started')
redis.call('SET',KEYS[3],ARGV[1])
return 1`;
const commit=`-- reconcile-commit
local done='done:'..ARGV[2]
if redis.call('GET',KEYS[3])~=ARGV[1] then
 if redis.call('HGET',KEYS[4],ARGV[1])==done and redis.call('GET',KEYS[3])=='done:'..ARGV[1] and redis.call('GET',KEYS[1])==('reconciled-v3:'..redis.call('SCARD',KEYS[2])) and redis.call('SISMEMBER',KEYS[2],'inventory-v3')==1 then return 1 end
 return 0
end
redis.call('DEL',KEYS[1],KEYS[5])
local expected=cjson.decode(ARGV[3])
local actual=redis.call('KEYS','studio:optout:*')
for _,key in ipairs(redis.call('KEYS','suppression:v1:*')) do table.insert(actual,key) end
if #actual~=#expected then return 0 end
table.sort(actual)
for i,key in ipairs(actual) do
 if key~=expected[i] or redis.call('GET',key)~='1' or redis.call('TTL',key)~=-1 then return 0 end
end
redis.call('SADD',KEYS[2],'inventory-v3')
for _,key in ipairs(actual) do
 if string.sub(key,1,15)=='suppression:v1:' then redis.call('SADD',KEYS[2],key) end
end
for _,recipient in ipairs(cjson.decode(ARGV[4])) do redis.call('SADD',KEYS[2],recipient) end
redis.call('PERSIST',KEYS[2])
redis.call('HSET',KEYS[4],ARGV[1],done)
redis.call('SET',KEYS[3],'done:'..ARGV[1])
redis.call('SET',KEYS[1],'reconciled-v3:'..redis.call('SCARD',KEYS[2]))
return 1`;
const rollback=`-- reconcile-rollback
local current=redis.call('GET',KEYS[3])
if current~=ARGV[1] and current~='done:'..ARGV[1] then
 if not current and redis.call('HGET',KEYS[4],ARGV[1])=='rolled-back' and redis.call('EXISTS',KEYS[1])==0 then return 1 end
 return 0
end
redis.call('DEL',KEYS[1],KEYS[5])
redis.call('HSET',KEYS[4],ARGV[1],'rolled-back')
redis.call('DEL',KEYS[3])
return 1`;
async function execute(command,script,id,...args){
 const result=await command('EVAL',script,5,...keys(),runId(id),...args);
 if(result!==1)throw Error('Reconciliation not acknowledged. Keep calling disabled.');
}
export function reconciliation(command=redis){
 return {
  begin:id=>execute(command,begin,id),
  commit(id,snapshot){
   const plan=planReconciliation(snapshot);
   return execute(command,commit,id,plan.digest,JSON.stringify(plan.entries),JSON.stringify(plan.recipients));
  },
  rollback:id=>execute(command,rollback,id)
 };
}
