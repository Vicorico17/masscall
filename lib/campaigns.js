import {dial} from './dial.js';
import {destinationSuppressed,requirePermission} from './permission.js';
import {createHash,createHmac,timingSafeEqual,randomUUID} from 'node:crypto';
import {redis,hash} from './demo.js';
import {outboundAvailable,twilio,equal,requireReadyBridge} from './telephony.js';
import {buildCallTwiml} from './call-context.js';
import {normalizeCallPlan} from './call-plan.js';
import {normalizeIdentity} from '../public/identity.js';

const campaignKey=id=>`campaign:${hash(id)}`;
const MAX_RECIPIENTS=20;
const NEXT_CONTACT_DELAY=45;
const CALLBACK_PATH='/api/campaigns?action=run';
const schedulerReady=()=>Boolean(process.env.QSTASH_TOKEN&&process.env.QSTASH_CURRENT_SIGNING_KEY&&process.env.QSTASH_NEXT_SIGNING_KEY&&process.env.UPSTASH_REDIS_REST_URL&&process.env.UPSTASH_REDIS_REST_TOKEN&&String(process.env.DEMO_HASH_SECRET||'').length>=32&&publicOrigin());
function publicOrigin(){
 const value=process.env.MASSCALL_PUBLIC_URL||process.env.SITE_URL||(process.env.VERCEL_PROJECT_PRODUCTION_URL&&`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
 if(!value)return '';
 try{const url=new URL(value);return url.protocol==='https:'&&url.pathname==='/'&&!url.username&&!url.password&&!url.search&&!url.hash?url.origin:''}catch{return ''}
}
const callbackUrl=()=>publicOrigin()+CALLBACK_PATH;
function validateDestination(value){
 if(typeof value!=='string'||!/^\+[1-9]\d{7,14}$/.test(value))throw Object.assign(new Error('Campaign contacts need valid international phone numbers.'),{status:400});
 return value;
}
const hourFormatter=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Bucharest',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function callingHourParts(date){return hourFormatter.formatToParts(date)}
export function withinCampaignCallingHours(date=new Date()){
 const parts=callingHourParts(date),weekday=parts.find(x=>x.type==='weekday')?.value,hour=Number(parts.find(x=>x.type==='hour')?.value),minute=Number(parts.find(x=>x.type==='minute')?.value);
 return !['Sat','Sun'].includes(weekday)&&hour>=9&&(hour<17||(hour===17&&minute<55));
}
export function nextCampaignCallingTime(date=new Date()){
 const candidate=new Date(Math.ceil(date.getTime()/60000)*60000);
 candidate.setUTCSeconds(0,0);
 for(let i=0;i<=8*24*60;i++){
  if(withinCampaignCallingHours(candidate))return candidate;
  candidate.setUTCMinutes(candidate.getUTCMinutes()+1);
 }
 throw new Error('Could not find the next Romania calling window.');
}
function bounded(value,max){return String(value||'').trim().slice(0,max)}
function sanitizeRecipient(person){
 if(!person||typeof person!=='object')throw Object.assign(new Error('Invalid campaign contact.'),{status:400});
 if(person.callConsent!==true)throw Object.assign(new Error('Este necesar consimțământul pentru apel.'),{status:400});
 return {id:bounded(person.id,80)||randomUUID(),name:bounded(person.name,80),phone:validateDestination(person.phone),category:bounded(person.category,80),company:bounded(person.company,100),role:bounded(person.role,100),notes:bounded(person.notes,1000),callConsent:true,status:'queued',sid:''};
}
// USD cents are estimated allocations, not provider charges.
export function campaignPolicy({budgetCents=500,reserveCents=100,bridgeRetries=2}={}) {
 if(!Number.isSafeInteger(budgetCents)||budgetCents<100||budgetCents>2000||
    !Number.isSafeInteger(reserveCents)||reserveCents<100||reserveCents>budgetCents||
    !Number.isSafeInteger(bridgeRetries)||bridgeRetries<0||bridgeRetries>3)
  throw Object.assign(new Error('Verifică bugetul și numărul de reîncercări.'),{status:400});
 return {budgetCents,reserveCents,bridgeRetries};
}
export function normalizeCampaign(input={},now=new Date()){
 const name=bounded(input.name,100),group=bounded(input.group,80),from=validateDestination(input.from),runAt=String(input.runAt||''),date=new Date(runAt);
 if(!name||!group)throw Object.assign(new Error('Enter a campaign name and target group.'),{status:400});
 if(!/^\d{4}-\d\d-\d\dT/.test(runAt)||Number.isNaN(date.getTime())||date.getTime()<now.getTime()+60_000)throw Object.assign(new Error('Choose a campaign time at least one minute in the future.'),{status:400});
 if(date.getTime()>now.getTime()+7*24*60*60_000)throw Object.assign(new Error('Choose a date within the next seven days.'),{status:400});
 if(!Array.isArray(input.recipients)||!input.recipients.length||input.recipients.length>MAX_RECIPIENTS)throw Object.assign(new Error(`Select between 1 and ${MAX_RECIPIENTS} contacts.`),{status:400});
 const recipients=input.recipients.map(sanitizeRecipient),phones=new Set();
 for(const item of recipients){if(phones.has(item.phone))throw Object.assign(new Error('A phone number appears more than once in this campaign.'),{status:400});phones.add(item.phone)}
 const agent=normalizeIdentity(input.agent||{}),objective=bounded(input.objective,2000);
 if(!objective)throw Object.assign(new Error('A call objective is required.'),{status:400});
 const callPlan=normalizeCallPlan(input.callPlan||{});
 const policy=campaignPolicy(input);
 if(policy.reserveCents*recipients.length>policy.budgetCents)
  throw Object.assign(new Error('Buget insuficient pentru contactele selectate.'),{status:400});
 return {...policy,reservedCents:0,id:randomUUID(),name,group,from,runAt:date.toISOString(),createdAt:now.toISOString(),status:'scheduled',agent,objective,callPlan,recipients,cursor:0,messageId:'',lastError:''};
}

function signatureMatches(signature,body,url,key,nowSeconds){
 if(!signature||!key)return false;
 const pieces=String(signature).split('.');if(pieces.length!==3)return false;
 let header,claims;try{header=JSON.parse(Buffer.from(pieces[0],'base64url').toString());claims=JSON.parse(Buffer.from(pieces[1],'base64url').toString())}catch{return false}
 if(header.alg!=='HS256'||claims.iss!=='Upstash'||claims.sub!==url||!Number.isFinite(claims.exp)||!Number.isFinite(claims.nbf)||claims.exp<nowSeconds||claims.nbf>nowSeconds||typeof claims.body!=='string')return false;
 const digest=createHash('sha256').update(body).digest();
 if(!equal(claims.body,digest.toString('base64'))&&!equal(claims.body,digest.toString('base64url'))&&!equal(claims.body,digest.toString('base64url')+'='))return false;
 const expected=createHmac('sha256',key).update(`${pieces[0]}.${pieces[1]}`).digest();let supplied;try{supplied=Buffer.from(pieces[2],'base64url')}catch{return false}
 return supplied.length===expected.length&&timingSafeEqual(supplied,expected);
}
export function verifyCampaignSignature(signature,body,url,nowSeconds=Math.floor(Date.now()/1000)){
 return signatureMatches(signature,body,url,process.env.QSTASH_CURRENT_SIGNING_KEY,nowSeconds)||signatureMatches(signature,body,url,process.env.QSTASH_NEXT_SIGNING_KEY,nowSeconds);
}
async function qstash(method,path,body,headers={}){
 if(!schedulerReady())throw Object.assign(new Error('Configurarea QStash, Redis sau a adresei publice este incompletă.'),{status:503});
 const base=(process.env.QSTASH_URL||'https://qstash.upstash.io').replace(/\/$/,'');
 const response=await fetch(base+path,{method,headers:{Authorization:`Bearer ${process.env.QSTASH_TOKEN}`,'Content-Type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
 const data=await response.json().catch(()=>({}));if(!response.ok)throw Object.assign(new Error(data.error||data.message||'The campaign scheduler rejected this request.'),{status:502});return data;
}
async function enqueue(campaign,runAt){
 const when=nextCampaignCallingTime(runAt),url=callbackUrl(),dispatchToken=randomUUID();
 const result=await qstash('POST',`/v2/publish/${encodeURIComponent(url)}`,{campaignId:campaign.id,dispatchToken},{'Upstash-Not-Before':String(Math.ceil(when.getTime()/1000)),'Upstash-Retries':'3','Upstash-Label':'masscall-campaign'});
 return {...result,dispatchToken};
}
function campaignScope(campaign,person){
 return {route:'campaign',seller:'operator',purpose:campaign.objective,
  script:{agent:campaign.agent,callPlan:campaign.callPlan,contact:person.name}};
}
export async function createCampaign(input,now=new Date()){
 if(!outboundAvailable())throw Object.assign(new Error('Apelurile sunt indisponibile.'),{status:403});
 if(!schedulerReady())throw Object.assign(new Error('Configurarea QStash, Redis sau a adresei publice este incompletă.'),{status:503});
 const campaign=normalizeCampaign(input,now),firstRun=nextCampaignCallingTime(new Date(campaign.runAt));campaign.runAt=firstRun.toISOString();
 if(firstRun.getTime()>now.getTime()+7*24*60*60_000)throw Object.assign(new Error('The next Romania calling window is beyond the scheduler’s seven-day limit. Choose an earlier date.'),{status:400});
 for(const person of campaign.recipients){
  await requirePermission(person.phone,campaign.from,campaignScope(campaign,person));
 }
 const scheduled=await enqueue(campaign,firstRun);campaign.messageId=String(scheduled.messageId||'');campaign.dispatchToken=scheduled.dispatchToken;
 await saveCampaign(campaign);await redis('SADD','campaign:index',campaign.id);
 return campaign;
}
export async function getCampaigns(){
 const ids=await redis('SMEMBERS','campaign:index')||[],all=await Promise.all(ids.map(async id=>{const value=await redis('GET',campaignKey(id));return value?JSON.parse(value):null}));
 return all.filter(Boolean).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
export async function cancelCampaign(id){
 if(!/^[0-9a-f-]{36}$/i.test(String(id||'')))throw Object.assign(new Error('Invalid campaign ID.'),{status:400});
 const lockKey='campaign:lock:'+hash(id),lock=randomUUID();
 if(await redis('SET',lockKey,lock,'NX','EX',120)!=='OK')throw Object.assign(new Error('Campania procesează un apel. Reîncearcă anularea în câteva secunde.'),{status:409});
 try{
 const key=campaignKey(id),raw=await redis('GET',key);if(!raw)throw Object.assign(new Error('Campaign not found.'),{status:404});
 const campaign=JSON.parse(raw);if(['completed','cancelled'].includes(campaign.status))return campaign;
 campaign.status='cancelled';campaign.updatedAt=new Date().toISOString();await redis('SET',key,JSON.stringify(campaign),'EX',30*24*60*60);return campaign;
 }finally{await redis('EVAL',unlockScript,1,lockKey,lock)}
}
async function saveCampaign(campaign){
 campaign.updatedAt=new Date().toISOString();
 if(await redis('SET',campaignKey(campaign.id),JSON.stringify(campaign),'EX',30*24*60*60)!=='OK')
  throw Object.assign(new Error('Nu am putut confirma salvarea campaniei.'),{status:503});
}
const unlockScript=`if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end;return 0`;
const dailyCallScript=`local n=tonumber(redis.call('GET',KEYS[1]) or '0');if n>=tonumber(ARGV[1]) then return 0 end;redis.call('INCR',KEYS[1]);redis.call('EXPIRE',KEYS[1],172800);return 1`;
function bucharestDay(date){return date.toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'})}
export async function runCampaignJob(campaignId,dispatchToken,now=new Date()){
 if(!outboundAvailable()||process.env.ENABLE_LIVE_CALLS!=='true')return {status:'disabled'};
 const key=campaignKey(campaignId),raw=await redis('GET',key);if(!raw)return {status:'missing'};
 let campaign=JSON.parse(raw);if(!dispatchToken||campaign.dispatchToken!==dispatchToken)return {status:'stale-job'};if(['completed','cancelled','failed','needs_review','daily_limit','budget_limit'].includes(campaign.status))return {status:campaign.status};
 const lockKey=`campaign:lock:${hash(campaignId)}`,lock=cryptoRandomId();if(await redis('SET',lockKey,lock,'NX','EX',120)!=='OK')return {status:'already-running'};
 let dialLockKey='',dialLock='';
 try{
  const current=await redis('GET',key);if(!current)return {status:'missing'};campaign=JSON.parse(current);
  if(campaign.dispatchToken!==dispatchToken)return {status:'stale-job'};
  if(new Date(campaign.runAt).getTime()>now.getTime())return {status:'too-early'};
  if(campaign.status==='cancelled')return {status:'cancelled'};
  if(!withinCampaignCallingHours(now)){const next=nextCampaignCallingTime(new Date(now.getTime()+60_000)),scheduled=await enqueue(campaign,next);campaign.status='scheduled';campaign.runAt=next.toISOString();campaign.messageId=String(scheduled.messageId||'');campaign.dispatchToken=scheduled.dispatchToken;await saveCampaign(campaign);return {status:'rescheduled',runAt:campaign.runAt}}
  const activeKey=`campaign:active:${hash(campaign.from)}`,active=await redis('GET',activeKey);
  if(active){
   if(String(active).startsWith('review:'))return await continueCampaign(campaign,now);
   if(/^CA[0-9a-f]{32}$/i.test(active)){
    const currentCall=await twilio(`Calls/${active}.json`);
    if(['queued','ringing','in-progress'].includes(currentCall.status))return await continueCampaign(campaign,now);
    await redis('DEL',activeKey);
   }else await redis('DEL',activeKey);
  }
  if(campaign.cursor>=campaign.recipients.length){campaign.status='completed';await saveCampaign(campaign);return {status:'completed'}}
  if(now.toLocaleTimeString('en-GB',{timeZone:'Europe/Bucharest',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})>='17:55'){
   const next=nextCampaignCallingTime(new Date(now.getTime()+10*60_000)),scheduled=await enqueue(campaign,next);campaign.status='scheduled';campaign.runAt=next.toISOString();campaign.messageId=String(scheduled.messageId||'');campaign.dispatchToken=scheduled.dispatchToken;await saveCampaign(campaign);return {status:'rescheduled',runAt:campaign.runAt}
  }
  const person=campaign.recipients[campaign.cursor];
  if(person.status==='dialing'){campaign.status='needs_review';campaign.lastError='A previous Twilio request ended without a confirmed result. Review this contact before retrying.';await saveCampaign(campaign);return {status:campaign.status}}
  if(person.callConsent!==true){person.status='skipped';campaign.cursor++;await saveCampaign(campaign);return await continueCampaign(campaign,now)}
  const policy=campaignPolicy(campaign);
  if(!Number.isSafeInteger(campaign.reservedCents)||campaign.reservedCents<0||campaign.reservedCents+policy.reserveCents>policy.budgetCents){
   campaign.status='budget_limit';campaign.lastError='Lipsește bugetul sau s-a epuizat.';await saveCampaign(campaign);return {status:campaign.status};
  }
  dialLockKey=`campaign:dial-lock:${hash(campaign.from)}`;dialLock=cryptoRandomId();
  if(await redis('SET',dialLockKey,dialLock,'NX','EX',60)!=='OK'){dialLockKey='';dialLock='';return await continueCampaign(campaign,now)}
  const activeAgain=await redis('GET',activeKey);
  if(activeAgain){await redis('EVAL',unlockScript,1,dialLockKey,dialLock);dialLockKey='';dialLock='';return await continueCampaign(campaign,now)}
  try{await requireReadyBridge()}catch{
   person.bridgeFailures=(person.bridgeFailures||0)+1;
   if(person.bridgeFailures>policy.bridgeRetries){
    campaign.status='needs_review';campaign.lastError='Serviciul vocal nu răspunde. Campania a fost oprită înainte de apel.';await saveCampaign(campaign);return {status:campaign.status};
   }
   const next=nextCampaignCallingTime(new Date(now.getTime()+60_000*2**(person.bridgeFailures-1))),scheduled=await enqueue(campaign,next);
   campaign.status='scheduled';campaign.runAt=next.toISOString();campaign.messageId=String(scheduled.messageId||'');campaign.dispatchToken=scheduled.dispatchToken;
   campaign.lastError='Serviciul vocal este indisponibil. Reîncercăm conectarea înainte de apel.';await saveCampaign(campaign);
   return {status:'rescheduled',runAt:campaign.runAt};
  }
  if(!outboundAvailable())return {status:'disabled'};
  // A recipient can withdraw after the job was queued. Never rely on the saved flags alone.
  if(await destinationSuppressed(person.phone)){
   person.status='skipped';person.skipReason='opt-out';campaign.cursor++;
   if(campaign.cursor===campaign.recipients.length){
    campaign.status='completed';await saveCampaign(campaign);return {status:'completed'};
   }
   await saveCampaign(campaign);return await continueCampaign(campaign,now);
  }
  if(!outboundAvailable())return {status:'disabled'};
  const daily=`campaign:daily:${hash(campaign.from)}:${bucharestDay(now)}`;
  if(Number(await redis('EVAL',dailyCallScript,1,daily,20))!==1){campaign.status='daily_limit';campaign.lastError='The daily limit of 20 campaign calls was reached.';await saveCampaign(campaign);return {status:campaign.status}}
  const previousStatus=person.status;
  campaign.reservedCents+=policy.reserveCents;
  campaign.lastError='';
  person.status='dialing';await saveCampaign(campaign);
  try{
   const twiml=buildCallTwiml({to:person.phone,bridge:process.env.VOICE_BRIDGE_URL,secret:process.env.VOICE_BRIDGE_SECRET,agent:campaign.agent,contact:person.name,objective:campaign.objective,callPlan:campaign.callPlan,recording:false});
   const call=await dial({To:person.phone,From:campaign.from,Twiml:twiml,Record:'false',TimeLimit:'300',Timeout:'25'},campaignScope(campaign,person));
   if(!/^CA[0-9a-f]{32}$/i.test(call.sid||''))throw new Error('Twilio did not return a valid call ID.');
   await redis('SET',activeKey,call.sid,'EX',420);
   person.sid=call.sid;person.status='queued';person.queuedAt=new Date().toISOString();campaign.cursor++;
   const latestRaw=await redis('GET',key),latest=latestRaw?JSON.parse(latestRaw):campaign;
   campaign.status=latest.status==='cancelled'?'cancelled':'running';await saveCampaign(campaign);
  }catch(error){
   if(error.code==='OUTBOUND_DISABLED'){
    const expected=JSON.stringify(campaign);
    campaign.reservedCents-=policy.reserveCents;
    person.status=previousStatus;
    campaign.status='needs_review';
    // Undo only this worker's exact saved reservation, never overwrite a cancellation.
    const rollback="if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2],'KEEPTTL'); if tonumber(redis.call('GET',KEYS[2]) or '0')>0 then redis.call('DECR',KEYS[2]) end; return 1";
    if(await redis('EVAL',rollback,2,key,daily,expected,JSON.stringify(campaign))!==1)
     return {status:'needs_review'};
    return {status:campaign.status};
   }
   if(error.status&&error.status<500){person.status='failed';person.error=bounded(error.message,200);campaign.cursor++;campaign.lastError=person.error;await saveCampaign(campaign);return await continueCampaign(campaign,now)}
   await redis('SET',activeKey,'review:'+campaign.id,'EX',3600);
   campaign.status='needs_review';campaign.lastError='Twilio did not confirm whether the call started. Review this contact to prevent a duplicate call.';await saveCampaign(campaign);return {status:campaign.status}
  }
  return await continueCampaign(campaign,now);
 }finally{if(dialLockKey)await redis('EVAL',unlockScript,1,dialLockKey,dialLock);await redis('EVAL',unlockScript,1,lockKey,lock)}
}
function cryptoRandomId(){return randomUUID()}
async function continueCampaign(campaign,now){
 if(campaign.status==='cancelled')return {status:'cancelled'};
 const next=nextCampaignCallingTime(new Date(now.getTime()+NEXT_CONTACT_DELAY*1000));
 const scheduled=await enqueue(campaign,next);campaign.status='scheduled';campaign.runAt=next.toISOString();campaign.messageId=String(scheduled.messageId||'');campaign.dispatchToken=scheduled.dispatchToken;await saveCampaign(campaign);return {status:'scheduled',runAt:campaign.runAt}
}
export const campaignConstants={MAX_RECIPIENTS,NEXT_CONTACT_DELAY,CALLBACK_PATH};
