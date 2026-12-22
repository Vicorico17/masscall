import {hash,redis} from './demo.js';

const number=value=>typeof value==='string'&&/^\+[1-9]\d{7,14}$/.test(value);
const id=value=>typeof value==='string'&&/^[\w-]{16,100}$/.test(value);
const unavailable=()=>Object.assign(new Error('Serviciul de verificare a permisiunilor nu este disponibil.'),{status:503});
const denied=()=>Object.assign(new Error('LipseÈ™te permisiunea valabilÄƒ pentru acest apel sau numÄƒrul este exclus.'),{status:403});
function configured(){
 if(process.env.DEMO_HASH_SECRET?.trim().length>=32&&process.env.UPSTASH_REDIS_REST_TOKEN?.trim()&&/^https:\/\//.test(process.env.UPSTASH_REDIS_REST_URL||''))return;
 throw unavailable();
}
async function store(...args){
 configured();
 try{return await redis(...args)}catch{throw unavailable()}
}
export function suppressionKey(to){
 if(!number(to))throw Object.assign(new Error('NumÄƒrul trebuie sÄƒ fie Ã®n format internaÈ›ional.'),{status:400});
 configured();
 return 'suppression:v1:'+hash('destination:'+to);
}
function checkedRef(ref){
 if(typeof ref!=='string'||!/^suppression:v1:[0-9a-f]{64}$/.test(ref))throw unavailable();
 return ref;
}
export async function suppressByKey(ref){
 if(await store('SET',checkedRef(ref),'1')!=='OK')throw unavailable();
}
export async function suppressedByKey(ref){
 const value=await store('GET',checkedRef(ref));
 if(value===null)return false;
 if(value==='1')return true;
 throw unavailable();
}
export async function suppressDestination(to){return suppressByKey(suppressionKey(to))}
export async function destinationSuppressed(to){return suppressedByKey(suppressionKey(to))}

// A new or rotated namespace must not silently forget legacy Studio opt-outs.
// This sentinel is provisioned only after offline reconciliation.
function migrationKey(){configured();return 'suppression:ready:'+hash('studio-global-v3')}
function legacyKey(){return 'suppression:legacy:v3:'+hash('legacy-v3')}
function inventoryGuard(marker,index){
 return `
local size=redis.call('SCARD',KEYS[${index}])
if redis.call('GET',KEYS[${marker}])~=('reconciled-v3:'..size) or redis.call('SISMEMBER',KEYS[${index}],'inventory-v3')~=1 then return -1 end
if redis.call('TTL',KEYS[${marker}])~=-1 or redis.call('TTL',KEYS[${index}])~=-1 then return -1 end
`;
}
const inventoryCheck=inventoryGuard(1,2);
export async function suppressionReady(){
 return (await store('EVAL',inventoryCheck+'return 1',2,migrationKey(),legacyKey()))===1;
}
const digestPattern=/^[a-f0-9]{64}$/;
export function journalNamespace(){
 configured();
 const endpoint=new URL(process.env.UPSTASH_REDIS_REST_URL);
 if(!process.env.TWILIO_ACCOUNT_SID||endpoint.username||endpoint.password||endpoint.search||endpoint.hash)throw unavailable();
 return hash(JSON.stringify(['withdrawals-v3',endpoint.href.replace(/\/$/,''),process.env.TWILIO_ACCOUNT_SID]));
}
export function suppressionContext(to,tenant){
 const suppressionRef=suppressionKey(to);
 if(tenant!==undefined&&(typeof tenant!=='string'||!digestPattern.test(tenant)))throw denied();
 return {suppressionRef,legacyRef:hash(to),tenant,namespace:journalNamespace()};
}
function tenantKey(tenant,legacyRef){
 return 'studio:tenant-block:v3:'+tenant+':'+legacyRef;
}
export function scopeTenant(to,scope){
 if(scope?.route==='self')return hash(to);
 if(scope?.route==='customer'){
  if(typeof scope.seller!=='string'||!digestPattern.test(scope.seller))throw denied();
  return scope.seller;
 }
}
// Recheck after the provider queue. Only the signed stream context supplies
// these opaque references. Never accept a key or tenant from browser JSON.
export async function streamSuppressed({suppressionRef,legacyRef,tenant,namespace}){
 if(namespace!==journalNamespace())throw unavailable();
 checkedRef(suppressionRef);
 if(typeof legacyRef!=='string'||!digestPattern.test(legacyRef)||
   (tenant!==undefined&&(typeof tenant!=='string'||!digestPattern.test(tenant))))throw unavailable();
 const keys=[migrationKey(),legacyKey(),suppressionRef];
 if(tenant)keys.push(tenantKey(tenant,legacyRef));
 const result=await store('EVAL',`-- masscall-stream-check
${inventoryCheck}
if redis.call('EXISTS',KEYS[3])~=0 or redis.call('SISMEMBER',KEYS[2],KEYS[3])==1 or redis.call('SISMEMBER',KEYS[2],ARGV[1])==1 then return 1 end
if #KEYS==4 and redis.call('EXISTS',KEYS[4])~=0 then return 1 end
return 0`,keys.length,...keys,legacyRef);
 if(result!==0&&result!==1)throw unavailable();
 return result===1;
}
function canonical(value){
 return JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
}
function binding(to,from,scope){
 const block=suppressionKey(to);
 const {route,seller,purpose,script,requestId}=scope||{};
 const self=route==='self'||route==='demo';
 if(!number(from)||typeof purpose!=='string'||!purpose.trim()||typeof seller!=='string'||!seller.trim())throw denied();
 if(self){
  if(seller!=='Vico'||!id(requestId)||!/^\+407\d{8}$/.test(to))throw denied();
 }else if(!['operator','customer','campaign'].includes(route)||!script?.agent||requestId!==undefined)throw denied();
 const recipient=block.slice(-64),caller=hash('caller:'+from);
 const target={route,seller,recipient,caller,channel:'automated-voice',purpose:hash(purpose),
  script:hash(canonical(script??null)),requestId:requestId??'',recording:false};
 const digest=hash(canonical(target));
 return {key:'permission:v2:'+digest,block,target,digest,self};
}

// Only verified self-service requests can mint authorization in the app.
// Third-party grants must come from an independent trusted evidence store.
export async function issueSelfPermission(to,from,scope,requestId,wording){
 const {key,target,digest,self}=binding(to,from,scope);
 if(!self||requestId!==target.requestId||typeof wording!=='string'||!wording.trim())throw denied();
 const now=Date.now();
 const grant={...target,digest,eventId:requestId,affirmative:true,withdrawn:false,
  provenance:scope.route==='demo'?'verified-otp':'verified-session',wording,version:'v2',
  issuedAt:now,expiresAt:now+300000};
 const saved=await store('SET',key,JSON.stringify(grant),'NX','EX',86400);
 if(saved!=='OK')throw unavailable();
}

// Validate, check the global block and consume the grant in a single Redis
// operation. A failed/ambiguous provider response never restores a used grant.
const permitScript=`-- masscall-permit
${inventoryGuard(3,4)}
if redis.call('SISMEMBER',KEYS[4],KEYS[1])==1 or redis.call('SISMEMBER',KEYS[4],ARGV[7])==1 then return 0 end
if #KEYS==5 and redis.call('EXISTS',KEYS[5])~=0 then return 0 end
if redis.call('EXISTS',KEYS[1])~=0 then return 0 end
local raw=redis.call('GET',KEYS[2])
if not raw then return 0 end
local p=cjson.decode(raw)
local expected=cjson.decode(ARGV[1])
for k,v in pairs(expected) do if p[k]~=v then return 0 end end
if p.digest~=ARGV[2] or p.affirmative~=true or p.withdrawn~=false or p.usedAt~=nil then return 0 end
for _,k in ipairs({'wording','version','eventId','provenance'}) do
 if type(p[k])~='string' or not string.find(p[k],'%S') then return 0 end
end
if p.provenance~=ARGV[3] then return 0 end
if p.provenance=='reviewed-recipient-event' then
 if type(p.principal)~='string' or not string.find(p.principal,'%S') or type(p.sourceRef)~='string' or not string.find(p.sourceRef,'%S') then return 0 end
elseif p.requestId~=p.eventId then return 0 end
local now=tonumber(ARGV[4])
if type(p.issuedAt)~='number' or type(p.expiresAt)~='number' or p.issuedAt>now or p.expiresAt<=now or p.expiresAt-p.issuedAt>tonumber(ARGV[5]) then return 0 end
if ARGV[6]=='consume' then
 p.usedAt=now
 redis.call('SET',KEYS[2],cjson.encode(p),'KEEPTTL')
end
return 1`;
async function decide(to,from,scope,mode){
 const {key,block,target,digest,self}=binding(to,from,scope);
 const origin=self?(scope.route==='demo'?'verified-otp':'verified-session'):'reviewed-recipient-event';
 const tenant=scopeTenant(to,scope),legacyRef=hash(to);
 const keys=[block,key,migrationKey(),legacyKey()];
 if(tenant)keys.push(tenantKey(tenant,legacyRef));
 const result=await store('EVAL',permitScript,keys.length,...keys,JSON.stringify(target),digest,origin,Date.now(),self?300000:86400000,mode,legacyRef);
 if(result===0)throw denied();
 if(result!==1)throw unavailable();
}
export const requirePermission=(to,from,scope)=>decide(to,from,scope,'check');
export const consumePermission=(to,from,scope)=>decide(to,from,scope,'consume');

// Offline adapter for a trusted evidence reviewer. No HTTP handler calls this
// function. It neither writes a grant nor verifies that a source event is real.
export function reviewedGrant(to,from,scope,event,now=Date.now()){
 const {key,target,digest,self}=binding(to,from,scope);
 if(self||!event||event.affirmative!==true||event.withdrawn!==false||
    event.channel!=='automated-voice'||event.recording!==false||
    event.to!==to||event.from!==from||event.seller!==scope.seller||
    event.route!==scope.route||event.purpose!==scope.purpose||
    canonical(event.script)!==canonical(scope.script)||
    event.provenance!=='reviewed-recipient-event'||!id(event.eventId)||
    ![event.wording,event.version,event.principal,event.sourceRef].every(s=>typeof s==='string'&&s.trim())||
    !Number.isSafeInteger(event.issuedAt)||!Number.isSafeInteger(event.expiresAt)||
    event.issuedAt>now||event.expiresAt<=now||event.expiresAt-event.issuedAt>86400000)throw denied();
 const {wording,version,principal,sourceRef,eventId,issuedAt,expiresAt,provenance}=event;
 return {key,grant:{...target,digest,wording,version,principal,sourceRef,eventId,issuedAt,expiresAt,provenance,affirmative:true,withdrawn:false}};
}
