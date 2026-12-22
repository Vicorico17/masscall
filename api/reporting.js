import {callReviewResults} from '../public/call-review.js';

const key = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const facts = new Map([['agent_activated','activation']]);
const behavior = new Set(['visit','sample','tour']);
const categories = [
 ['google','bing','facebook','instagram','linkedin','newsletter','partner'],
 ['organic','social','cpc','email','referral'], ['launch','demo']
];
function bucket(value) {
 const parts = typeof value === 'string' ? value.split('/') : [];
 return parts.length === 3 && parts.every((v,i)=>[...categories[i],'direct','other'].includes(v));
}
function reply(res,status,data={}) {
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store',
  'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Vary':'Cookie, Authorization'});
 res.end(JSON.stringify(data));
}
async function body(req) {
 let data='';
 for await(const chunk of req) {
  data+=chunk.toString('latin1');
  if(data.length>8192)return null;
 }
 try{return JSON.parse(Buffer.from(data,'latin1').toString('utf8'))}catch{return null}
}

// Dependencies are installed by a trusted server composition root only.
export function createReporting({store,identity,origin,clock=Date.now,loadFact}={}) {
 const enabled=store?.settlementMode==='production' && identity && typeof origin==='string' && /^https:\/\//.test(origin)
  && new URL(origin).origin===origin;
 async function handle(req,res) {
  const send=(code,data)=>reply(res,code,data);
  if(!enabled)return send(503);
  try {
   const url=new URL(req.url,origin);
   const path=url.pathname;
   if(url.origin!==origin || !['/api/reporting','/api/reviews','/api/activity'].includes(path))return send(404);
   const write=req.method!=='GET';
   if(req.method!==(path==='/api/activity'?'POST':path==='/api/reviews'&&write?'PUT':'GET'))return send(405);
   if(write && req.headers.origin!==origin)return send(403);
   if(write && req.headers['content-type']?.split(';')[0]!=='application/json')return send(415);
   if(path==='/api/activity') {
    const input=await body(req);
    if(url.search || !input || Object.keys(input).length!==1 || !behavior.has(input.event))return send(400);
    // Session service supplies the immutable first-touch category, time and opaque visit key.
    const visit=await identity.visit(req);
    if(!visit || visit.environment!=='production' || !key(visit.id) || !bucket(visit.bucket)
      || !Number.isSafeInteger(visit.at) || visit.at>clock() || clock()-visit.at>=1800000)return send(403);
    await store.record({id:'visit:'+visit.id+':'+input.event,event:input.event,at:visit.at,bucket:visit.bucket});
    return send(200,{accepted:true});
   }
   const user=await identity.session(req);
   if(!user || !key(user.subject) || user.environment!=='production' ||
      !Number.isSafeInteger(user.expiresAt) || user.expiresAt<=clock())return send(401);
   if(path==='/api/reporting') {
    if(user.role!=='report_admin')return send(403);
    if(url.search)return send(400);
    return send(200,{asOf:new Date(clock()).toISOString(),rows:await store.totals()});
   }
   if(!key(user.account) || user.role!=='reviewer')return send(403);
   if(!write&&!url.search&&identity.listCalls)return send(200,{calls:await identity.listCalls(user)});
   const call=url.searchParams.get('call');
   if(!key(call)||[...url.searchParams].length!==1)return send(400);
   // Finish reading untrusted input before checking live ownership.
   const input=write?await body(req):null;
   if(user.expiresAt<=clock())return send(401);
   if(await identity.ownsCall(user,call)!==true)return send(404);
   if(!write)return send(200,{review:await store.review(user.account,call)});
   if(!input || Object.keys(input).sort().join(',')!=='notes,result,version' ||
     !callReviewResults.some(r=>r.id===input.result) || typeof input.notes!=='string' ||
     input.notes.length>1000 || !Number.isSafeInteger(input.version) || input.version<0)return send(400);
   const review=await store.saveReview(user.account,call,input);
   return review ? send(200,{review}) : send(409);
  } catch {return send(503)}
 }
 // No HTTP route. Resolve from a verified, committed operational ledger by opaque reference.
 async function ingest(reference) {
  if(!enabled || !key(reference) || typeof loadFact!=='function')throw Error('Reporting unavailable');
  const f=await loadFact(reference);
  if(!f || f.environment!=='production' || f.verified!==true || !facts.has(f.event) ||
     !key(f.entity) || !Number.isSafeInteger(f.at))throw Error('Unverified fact');
  return store.record({id:facts.get(f.event)+':'+f.entity,event:f.event,at:f.at,bucket:'unattributed'});
 }
 return {handle,ingest};
}

// Disabled in every deployment until a real adapter is connected.
export default createReporting().handle;
