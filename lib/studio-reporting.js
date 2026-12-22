import {createReporting} from '../api/reporting.js';
import {studioSessionKey,studioConfigured,sessionPhone,ownCallIds} from './studio.js';
import {redis,hash,romanianMobile} from './demo.js';
import {twilio} from './telephony.js';

// Bind to the exact session that was resolved by Studio. Reject missing TTL,
// replacement during lookup, and revoked cookies. No reconstructed 30-day expiry.
const checkSession = `if redis.call('GET',KEYS[1]) ~= ARGV[1] then return -2 end
return redis.call('PTTL',KEYS[1])`;
const sidPattern=/^CA[0-9a-f]{32}$/i;
const outcome=new Map([['completed','call_completed'],
 ...['busy','failed','no-answer','canceled'].map(status=>[status,'call_unsuccessful'])]);
const runtime={
 configured:studioConfigured,sessionPhone,ownCallIds,redis,hash,
 getCall:sid=>twilio('Calls/'+sid+'.json'),
 providerAccount:()=>process.env.TWILIO_ACCOUNT_SID,
 site:()=>process.env.SITE_URL?.replace(/\/$/,'')
};

// Opt-in only. No fallback from Studio login to operator or global report access.
export function studioReporting({store,origin,environment,source=runtime,clock=Date.now}={}) {
 if(environment!=='production'||!store||typeof origin!=='string'||!origin.startsWith('https://')||
    new URL(origin).origin!==origin||origin!==source.site())throw Error('Studio reporting disabled');
 const bindings=new WeakMap();
 const digest=(kind,id)=>source.hash('report:v1:'+kind+':'+id);
 async function session(req){
  if(source.configured()!==true)return null;
  const cookies=String(req.headers.cookie||'').split(';').map(s=>s.trim())
   .filter(s=>s.startsWith('masscall_studio='));
  if(cookies.length!==1||!/^masscall_studio=[A-Za-z0-9_-]{43}$/.test(cookies[0]))return null;
  const phone=await source.sessionPhone(req);
  if(typeof phone!=='string'||!romanianMobile(phone))return null;
  const token=cookies[0].split('=')[1];
  const started=clock();
  const ttl=await source.redis('EVAL',checkSession,1,studioSessionKey(token,source.hash),phone);
  if(!Number.isSafeInteger(ttl)||ttl<=0||ttl>2592000000||started+ttl<=clock())return null;
  const account=digest('account',phone);
  const user={subject:account,account,role:'reviewer',expiresAt:started+ttl,environment};
  bindings.set(user,{phone,req});
  return user;
 }
 async function owned(user){
  const binding=bindings.get(user);
  if(!binding||user.expiresAt<=clock())return [];
  const ids=await source.ownCallIds(binding.phone);
  if(!Array.isArray(ids)||ids.length>20||ids.some(s=>typeof s!=='string'||!sidPattern.test(s)))
   throw Error('Invalid Studio history');
  const current=await session(binding.req);
  if(current?.account!==user.account||clock()>=user.expiresAt)return [];
  return [...new Set(ids)].map(sid=>({sid,ref:digest('review',user.account+':'+sid)}));
 }
 const identity={session,visit:()=>null,
  listCalls:async user=>(await owned(user)).map(x=>x.ref),
  ownsCall:async(user,ref)=>(await owned(user)).some(x=>x.ref===ref)};
 const {handle}=createReporting({store,identity,origin,clock});

 // Internal pull only. No status, timestamp, SID or account supplied by a browser.
 async function reconcile(req,ref){
  const user=await session(req);
  if(!user)throw Error('Session unavailable');
  const call=(await owned(user)).find(x=>x.ref===ref);
  if(!call)throw Error('Call unavailable');
  const {sid}=call;
  // Only contact calls have the server-written consent record in placeCall.
  // Never infer that a missing record is a personal test or a completed call.
  const raw=await source.redis('GET','studio:call:'+sid);
  if(!raw)return 'unclassified';
  const meta=JSON.parse(raw);
  if(meta?.consent!==true||meta.recordingConsent!==true||!romanianMobile(meta.to)||
    typeof meta.contact!=='string'||!meta.contact.trim()||!Number.isFinite(Date.parse(meta.at)))return 'unclassified';
  const account=source.providerAccount();
  if(!/^AC[0-9a-f]{32}$/i.test(account))throw Error('Account unavailable');
  const record=await source.getCall(sid);
  if(record?.sid!==sid||record.account_sid!==account||record.direction!=='outbound-api'||
    record.to!==meta.to)throw Error('Call mismatch');
  const event=outcome.get(record.status);
  if(!event)return 'pending';
  const at=Date.parse(record.end_time);
  if(typeof record.end_time!=='string'||!Number.isSafeInteger(at)||at<Date.parse(meta.at)||at>clock())
   throw Error('Invalid terminal time');
  if(!await identity.ownsCall(user,ref))throw Error('Ownership expired');
  const inserted=await store.record({id:'terminal:'+digest('terminal',account+':'+sid),
   event,at,bucket:'unattributed'});
  return inserted?'recorded':'duplicate';
 }
 return {handle,reconcile};
}
