import {dial} from './dial.js';
import {randomBytes} from 'node:crypto';
import {destinationSuppressed,issueSelfPermission} from './permission.js';
import {redis,hash,romanianMobile,verifyRequest,reserveVerification,challengeTurnstile} from './demo.js';
import {normalizeIdentity} from '../public/identity.js';
import {buildCallTwiml} from './call-context.js';
import {twilio,requireReadyBridge} from './telephony.js';

export const sessionConfigured=()=>process.env.STUDIO_ENABLED==='true'&&
 /^https:\/\//.test(process.env.SITE_URL||'')&&/^https:\/\//.test(process.env.UPSTASH_REDIS_REST_URL||'')&&
 String(process.env.DEMO_HASH_SECRET||'').length>=32&&!!process.env.UPSTASH_REDIS_REST_TOKEN;
export const studioConfigured=()=>process.env.STUDIO_ENABLED==='true'&&/^AC[0-9a-f]{32}$/i.test(process.env.TWILIO_ACCOUNT_SID||'')&&/^VA[0-9a-f]{32}$/i.test(process.env.TWILIO_VERIFY_SERVICE_SID||'')&&/^\+40\d{9}$/.test(process.env.DEMO_FROM_NUMBER||'')&&/^wss:\/\/[^?#]+$/.test(process.env.VOICE_BRIDGE_URL||'')&&/^https:\/\//.test(process.env.UPSTASH_REDIS_REST_URL||'')&&/^https:\/\//.test(process.env.SITE_URL||'')&&String(process.env.DEMO_HASH_SECRET||'').length>=32&&!!(process.env.TWILIO_AUTH_TOKEN&&process.env.VOICE_BRIDGE_SECRET&&process.env.UPSTASH_REDIS_REST_TOKEN&&process.env.TURNSTILE_SECRET_KEY&&process.env.TURNSTILE_SITE_KEY);
const accountKey=phone=>`studio:account:${hash(phone)}`;
export const accountDefault=()=>({agent:normalizeIdentity({name:'Andreea',company:'Compania ta',language:'Romanian',goal:'Confirmă o programare și află dacă ora este potrivită.',introduction:'Bună ziua, sunt {agent_name}, asistentul AI al companiei {company_name}.'}),subscription:null,customer:null});
export async function account(phone){const data=await redis('GET',accountKey(phone));return data?JSON.parse(data):accountDefault()}
export async function saveAccount(phone,data){await redis('SET',accountKey(phone),JSON.stringify(data))}
export const studioSessionKey=(token,digest=hash)=>'studio:session:v2:'+digest(token);
export async function createSession(res,phone){const token=randomBytes(32).toString('base64url');if(await redis('SET',studioSessionKey(token),phone,'EX',2592000)!=='OK')throw Object.assign(new Error('Sesiunea nu a fost salvată.'),{status:503});const secure=process.env.SITE_URL?.startsWith('https://')?'; Secure':'';res.setHeader('Set-Cookie',`masscall_studio=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure}`)}
export async function sessionPhone(req){const cookie=String(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('masscall_studio='));const token=cookie?.slice('masscall_studio='.length);if(!token||!/^[A-Za-z0-9_-]{43}$/.test(token))return null;return redis('GET',studioSessionKey(token))}
export async function clearSession(req,res){const cookie=String(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('masscall_studio='));const token=cookie?.slice('masscall_studio='.length);if(token)await redis('DEL',studioSessionKey(token));res.setHeader('Set-Cookie','masscall_studio=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0')}
// Legacy subscription IDs and redirects cannot establish current paid access.
// No provider fallback until the shared billing authority is implemented.
export async function activeAccount(phone,read=account){
 return {data:await read(phone),active:false,needsPayment:false};
}
// Test and customer calls share the per-attempt guard, not a caller-number lock.
const reserveScript=`
if redis.call('EXISTS',KEYS[2])==1 then return -1 end
if #KEYS==3 and redis.call('EXISTS',KEYS[3])==1 then return -2 end
if tonumber(redis.call('GET',KEYS[1]) or '0')>=tonumber(ARGV[1]) then return 0 end
redis.call('INCR',KEYS[1])
redis.call('EXPIRE',KEYS[1],172800)
redis.call('SET',KEYS[2],ARGV[2],'EX',172800)
if #KEYS==3 then redis.call('SET',KEYS[3],ARGV[2],'EX',300) end
return 1`;
const releaseScript=`
if redis.call('GET',KEYS[2])~=ARGV[1] then return 0 end
redis.call('DEL',KEYS[2])
if #KEYS==3 and redis.call('GET',KEYS[3])==ARGV[1] then redis.call('DEL',KEYS[3]) end
if tonumber(redis.call('GET',KEYS[1]) or '0')>0 then redis.call('DECR',KEYS[1]) end
return 1`;

async function placeCall({phone,agent,from,to,contact,attemptId,now,test=false}){
 if(typeof attemptId!=='string'||!/^[a-zA-Z0-9_-]{16,80}$/.test(attemptId))
  throw Object.assign(new Error('Identificator de apel invalid.'),{status:400});
 if(test&&to!==phone)throw Object.assign(new Error('Numărul nu corespunde contului.'),{status:403});
 const owner=hash(phone),token=randomBytes(16).toString('hex');
 const date=now.toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'});
 const keys=[`studio:${test?'test':'outbound'}:${owner}:${date}`,`studio:attempt:${owner}:${attemptId}`];
 if(!test)keys.push(`studio:cooldown:${owner}:${hash(to)}`);
 const Twiml=buildCallTwiml({to,tenant:owner,bridge:process.env.VOICE_BRIDGE_URL,secret:process.env.VOICE_BRIDGE_SECRET,agent,contact,objective:agent.goal,recording:false});
 const result=await redis('EVAL',reserveScript,keys.length,...keys,test?3:20,token);
 if(result===-1)throw Object.assign(new Error('Cererea a fost deja primită. Verifică istoricul.'),{status:409,outcome:'unknown'});
 if(result===-2)throw Object.assign(new Error('Așteaptă cinci minute înainte de a reapela acest contact.'),{status:429});
 if(result===0)throw Object.assign(new Error('Ai atins limita zilnică de apeluri.'),{status:429});
 if(result!==1)throw Object.assign(new Error('Rezervarea apelului nu este disponibilă.'),{status:503});
 let call;
 try{
  const scope=test?{route:'self',seller:'Vico',purpose:agent.goal,requestId:attemptId}
   :{route:'customer',seller:owner,purpose:agent.goal,script:{agent,contact}};
  if(test){
   try{await issueSelfPermission(to,from,scope,attemptId,'Solicit un singur apel de test de la agentul AI al lui Vico la numărul meu verificat, fără înregistrare.')}
   catch(error){throw Object.assign(error,{outcome:'failed'})}
  }
  call=await dial({To:to,From:from,Twiml,Record:'false',TimeLimit:test?'180':'300',Timeout:'25'},scope);
 }catch(error){
  // Never free a reservation on timeout or another ambiguous provider response.
  if(error.outcome==='failed')await redis('EVAL',releaseScript,keys.length,...keys,token).catch(()=>{});
  throw error;
 }
 let trackingAvailable=false;
 try{
  const count=await redis('LPUSH',`studio:calls:${owner}`,call.sid);
  trackingAvailable=Number.isInteger(count)&&count>0;
  await redis('LTRIM',`studio:calls:${owner}`,0,19);
  if(!test)await redis('SET',`studio:call:${call.sid}`,JSON.stringify({to,contact,at:now.toISOString(),recording:false}),'EX',2592000);
 }catch{console.warn('studio.call_persistence_failed')}
 return {sid:call.sid,status:call.status||'unknown',outcome:'accepted',trackingAvailable};
}
export async function premiumTestCall(phone,agent,assignedNumber,attemptId){
 if(!romanianMobile(phone))throw new Error('Este necesar un număr mobil românesc verificat.');
 await requireReadyBridge();
 await checkContact(phone,phone);
 return placeCall({phone,agent,from:assignedNumber||process.env.DEMO_FROM_NUMBER,to:phone,attemptId,now:new Date(),test:true});
}
export async function ownCallIds(phone){return await redis('LRANGE',`studio:calls:${hash(phone)}`,0,19)||[]}
export async function assignNumber(phone,number){
 const owned=await twilio('IncomingPhoneNumbers.json?PhoneNumber='+encodeURIComponent(number));
 if(!owned.incoming_phone_numbers?.some(n=>n.phone_number===number))throw Object.assign(new Error('Number is not owned by this Twilio account.'),{status:400});
 const key=`studio:number:${hash(number)}`,existing=await redis('GET',key),owner=hash(phone);
 if(existing&&existing!==owner)throw Object.assign(new Error('Number is already assigned.'),{status:409});
 if(!existing&&await redis('SET',key,owner,'NX')!=='OK')throw Object.assign(new Error('Number assignment conflicted.'),{status:409});
 const data=await account(phone);data.number=number;await saveAccount(phone,data);return data;
}
export function withinCallingHours(now=new Date()){
 const local=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Bucharest',weekday:'short',hour:'2-digit',hourCycle:'h23'}).formatToParts(now);
 const weekday=local.find(x=>x.type==='weekday')?.value,hour=Number(local.find(x=>x.type==='hour')?.value);
 return !['Sat','Sun'].includes(weekday)&&hour>=9&&hour<18;
}
// Tenant authority comes from the authenticated session, never a request field.
// Keep new writes out of the frozen historical reconciliation namespace.
function tenantBlockKey(phone,to){
 if(typeof phone!=='string'||!romanianMobile(phone))throw Object.assign(new Error('Sesiune invalidă.'),{status:401});
 if(typeof to!=='string'||!romanianMobile(to))throw Object.assign(new Error('Număr mobil invalid.'),{status:400});
 return `studio:tenant-block:v3:${hash(phone)}:${hash(to)}`;
}
const exclusionUnavailable=()=>Object.assign(new Error('Lista de excludere nu este disponibilă.'),{status:503});
export async function addOptOut(phone,to){
 const key=tenantBlockKey(phone,to);
 if(await redis('SET',key,'1').catch(()=>null)!=='OK')throw exclusionUnavailable();
}
async function checkContact(phone,to){
 const key=tenantBlockKey(phone,to);
 const excluded=await redis('EXISTS',key,`studio:optout:${hash(phone)}:${hash(to)}`).catch(()=>null);
 if(![0,1,2].includes(excluded))throw exclusionUnavailable();
 if(excluded!==0||await destinationSuppressed(to))
  throw Object.assign(new Error('Acest număr este exclus de la apeluri.'),{status:403});
}
export async function premiumContactCall(phone,data,{to,contact,consent,attemptId},now=new Date()){
 if(!data.number)throw Object.assign(new Error('A dedicated business number has not been assigned yet.'),{status:403});
 if(typeof to!=='string'||!romanianMobile(to)||typeof contact!=='string'||!contact.trim()||contact.length>80)throw Object.assign(new Error('Enter a Romanian mobile and contact name.'),{status:400});
 if(consent!==true)throw Object.assign(new Error('Confirmă permisiunea de apel.'),{status:400});
 await checkContact(phone,to);
 if(!withinCallingHours(now))throw Object.assign(new Error('Customer calls are available Monday to Friday, 09:00–18:00 Romania time.'),{status:403});
 await requireReadyBridge();
 await checkContact(phone,to);
 return placeCall({phone,agent:data.agent,from:data.number,to,contact:contact.trim(),attemptId,now});
}
export {verifyRequest,reserveVerification,challengeTurnstile,normalizeIdentity};
