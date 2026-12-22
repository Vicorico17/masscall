import {dial} from '../lib/dial.js';
import {redis,hash} from '../lib/demo.js';
import {destinationSuppressed,suppressDestination} from '../lib/permission.js';
import {auditOperator} from '../lib/operator-audit.js';
import {validateTranscriptRequest} from '../lib/recording-transcript.js';
import { normalizeIdentity } from '../public/identity.js';
import {outboundAvailable,authorize,twilio,readBody,json,requireReadyBridge} from '../lib/telephony.js';
import {buildCallTwiml} from '../lib/call-context.js';
import {normalizeCallPlan} from '../lib/call-plan.js';

export default async function handler(req,res){
 if(!authorize(req))return json(res,401,{error:'Workspace authentication required.'});
 const url=new URL(req.url,'http://localhost'),action=url.searchParams.get('action');
 const reply=(status,data)=>{
  if(req.method==='POST')auditOperator(action,data?.outcome==='unknown'?'unknown':status>=500?'failed':status>=400?'blocked':'accepted');
  return json(res,status,action==='call'?{outcome:status===201?'accepted':'failed',...data}:data);
 };
 try{
 if(req.method==='GET'&&action==='engine-config')return json(res,200,{callsEnabled:outboundAvailable()&&process.env.ENABLE_LIVE_CALLS==="true",livekitEnabled:false});
 if(req.method==='GET'&&action==='numbers')return json(res,200,await twilio('IncomingPhoneNumbers.json?PageSize=100'));
 if(req.method==='GET'&&action==='search'){
 const country=url.searchParams.get('country')||'RO',digits=url.searchParams.get('digits')||'';
 if(!/^[A-Z]{2}$/.test(country)||!/^\d{0,6}$/.test(digits))return json(res,400,{error:'Invalid country or number filter.'});
 return json(res,200,await twilio(`AvailablePhoneNumbers/${country}/Local.json?VoiceEnabled=true&PageSize=12${digits?'&Contains='+digits:''}`));
 }
 if(req.method==='GET'&&action==='call-status'){
 const sid=url.searchParams.get('call');if(!/^CA[0-9a-f]{32}$/i.test(sid||''))return json(res,400,{error:'Identificatorul apelului este invalid.'});
 const call=await twilio(`Calls/${sid}.json`);return json(res,200,{sid:call.sid,status:call.status,to:call.to,duration:call.duration||'0'});
 }
 if(req.method==='GET'&&action==='calls')return json(res,200,await twilio('Calls.json?PageSize=50'));
 if(req.method==='GET'&&action==='recordings'){
 const call=url.searchParams.get('call');if(!/^CA[0-9a-f]{32}$/i.test(call||''))return json(res,400,{error:'Invalid call ID.'});
 return json(res,200,await twilio(`Calls/${call}/Recordings.json`));
 }
 if(req.method==='GET'&&action==='audio'){
 const recording=url.searchParams.get('recording');if(!/^RE[0-9a-f]{32}$/i.test(recording||''))return json(res,400,{error:'Invalid recording ID.'});
 const metadata=await twilio(`Recordings/${recording}.json`);if(metadata.status!=='completed')return json(res,409,{error:'Recording is not ready yet.'});
 const stereo=url.searchParams.get('channels')==='2';
 const sid=process.env.TWILIO_ACCOUNT_SID;
 const r=await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Recordings/${recording}.mp3${stereo?'?RequestedChannels=2':''}`,{headers:{Authorization:'Basic '+Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')},signal:AbortSignal.timeout(15000)});
 if(stereo&&r.status===400)return json(res,422,{error:'Înregistrarea nu are două piste separate.'});
 if(!r.ok)return json(res,502,{error:'Recording download failed.'});
 res.writeHead(200,{'Content-Type':'audio/mpeg','Cache-Control':'private, no-store','Content-Disposition':'inline','X-Content-Type-Options':'nosniff'});res.end(Buffer.from(await r.arrayBuffer()));return;
 }
 if(req.method!=='POST')return json(res,405,{error:'Method not allowed.'});
 if((action==='call'||action==='purchase')&&!outboundAvailable())return reply(403,{error:'Serviciul de rezervare a costurilor nu este disponibil.'});
 const body=await readBody(req);
 if(action==='opt-out'){
  await suppressDestination(body.to);
  return reply(200,{suppressed:true});
 }
 if(action==='recording-transcript'){
  const input=validateTranscriptRequest(body||{});
  let bridge;
  try{
   bridge=new URL(process.env.VOICE_BRIDGE_URL);
   if(bridge.protocol!=='wss:'||bridge.pathname!=='/media'||bridge.search||bridge.hash||bridge.username||bridge.password||!process.env.VOICE_BRIDGE_SECRET)throw new Error();
   bridge.protocol='https:';bridge.pathname='/recording-transcript';
  }catch{return reply(503,{error:'Serviciul de transcriere nu este configurat.'})}
  let response;
  try{
   response=await fetch(bridge,{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${process.env.VOICE_BRIDGE_SECRET}`,'Content-Type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(65000)});
  }catch{return reply(502,{error:'Serviciul de transcriere nu a răspuns.'})}
  const result=await response.json().catch(()=>({}));
  if(!response.ok)return reply(response.status,{error:result.error||'Serviciul de transcriere nu este disponibil.'});
  if(!Array.isArray(result.segments))return reply(502,{error:'Transcriptul nu este disponibil.'});
  return reply(200,{segments:result.segments});
 }
 if(action==='rename-number'){
 const sid=String(body.sid||''),friendlyName=String(body.friendlyName||'').trim();
 if(!/^PN[0-9a-f]{32}$/i.test(sid))return reply(400,{error:'Select a valid Twilio number.'});
 if(!friendlyName||friendlyName.length>64)return reply(400,{error:'Enter a name between 1 and 64 characters.'});
 const resource=`IncomingPhoneNumbers/${sid}.json`;
 await twilio(resource);
 return reply(200,await twilio(resource,'POST',{FriendlyName:friendlyName}));
 }
 if(action==='purchase'){
 if(process.env.ENABLE_NUMBER_PURCHASES!=='true')return reply(403,{error:'Number purchases are disabled for this workspace.'});
 if(body.confirmPurchase!==true||!/^\+[1-9]\d{7,14}$/.test(body.number||''))return reply(400,{error:'Confirm the purchase and provide a valid number.'});
 const values={PhoneNumber:body.number,FriendlyName:'Masscall business number'};
 // Countries requiring regulatory bundles must supply already-approved resource IDs.
 for(const key of ['BundleSid','AddressSid'])if(body[key]){if(!/^(BU|AD)[a-f0-9]{32}$/i.test(body[key]))return reply(400,{error:'Invalid regulatory resource ID'});values[key]=body[key]}
 return reply(201,await twilio('IncomingPhoneNumbers.json','POST',values));
 }
 if(action==='call'){
 if(process.env.ENABLE_LIVE_CALLS!=='true')return reply(403,{error:'Live calls are disabled.'});
 const engine=body.engine==='livekit'?'livekit':'bridge';
 const bridge=String(process.env.VOICE_BRIDGE_URL||'').trim(),bridgeSecret=String(process.env.VOICE_BRIDGE_SECRET||'').trim();
 if(engine==='livekit'){
  return reply(503,{error:'Apelurile LiveKit sunt dezactivate până la verificarea mecanismului de retragere a acordului.'});
 }else{
  if(!bridge)return reply(503,{error:'This Vercel deployment is not receiving VOICE_BRIDGE_URL. Check its Production environment settings, then redeploy.'});
  if(!/^wss:\/\/[^/?#\s]+\/media$/.test(bridge))return reply(503,{error:`VOICE_BRIDGE_URL is present but invalid. The deployed function received ${JSON.stringify(bridge.slice(0,200))}. Set it to wss://<bridge-host>/media with no quotes, query, or trailing slash.`});
  if(!bridgeSecret)return reply(503,{error:'This Vercel deployment is not receiving VOICE_BRIDGE_SECRET. Check its Production environment settings, then redeploy.'});
 }
 if(!/^\+[1-9]\d{7,14}$/.test(body.to||'')||!/^\+[1-9]\d{7,14}$/.test(body.from||''))return reply(400,{error:'Use international phone numbers such as +407xxxxxxxx.'});
 if(body.consent!==true)return reply(400,{error:'Confirmă permisiunea pentru apel.'});
 const owned=await twilio('IncomingPhoneNumbers.json?PhoneNumber='+encodeURIComponent(body.from));if(!owned.incoming_phone_numbers?.some(n=>n.phone_number===body.from))return reply(400,{error:'Caller ID must belong to this workspace.'});
 const objective=String(body.objective||'').trim();if(!objective||objective.length>2000)return reply(400,{error:'A call objective of up to 2,000 characters is required.'});
 const agent=normalizeIdentity(body.agent);
 const contact=String(body.contact||'').trim().slice(0,80);
 const callPlan=normalizeCallPlan(body.callPlan);
 if(engine==='bridge')await requireReadyBridge(bridge);
 if(await destinationSuppressed(body.to))return reply(403,{error:'Numărul este pe lista de excludere.'});
 if(body.attemptId!==undefined){
  if(!/^[a-f0-9-]{36}$/i.test(body.attemptId))return reply(400,{error:'Identificator invalid.'});
  const reserved=await redis('SET','operator:attempt:'+hash(body.attemptId),'1','NX','EX',86400);
  if(reserved!=='OK')return reply(409,{outcome:'unknown',error:'Cerere deja trimisă. Verifică istoricul.'});
 }
 const scope={route:'operator',seller:'operator',purpose:objective,script:{agent,callPlan,contact,engine}};
 const call=await dial({To:body.to,From:body.from,Twiml:buildCallTwiml({to:body.to,bridge,secret:bridgeSecret,agent,contact,objective,callPlan,recording:false}),Record:'false',TimeLimit:'300',Timeout:'25'},scope);
 return reply(201,call);
 }
 if(action==='hangup'){
  if(!body||Object.keys(body).length!==1||typeof body.call!=='string'||!/^CA[0-9a-f]{32}$/i.test(body.call))return reply(400,{error:'Invalid call ID'});
  const sid=body.call,resource='Calls/'+sid+'.json';
  const unresolved=()=>reply(502,{outcome:'unknown',error:'Starea apelului nu este confirmată.'});
  const terminal=['completed','failed','busy','no-answer','canceled'];
  const read=async()=>{const row=await twilio(resource).catch(()=>null);return row?.sid===sid?row.status:null};
  const before=await read();
  if(terminal.includes(before))return reply(200,{sid,status:before,termination:'already-ended'});
  if(!['queued','initiated','ringing','in-progress'].includes(before))return unresolved();
  // Never resend an ambiguous mutation. Only a fresh read can confirm terminal state.
  await twilio(resource,'POST',{Status:before==='in-progress'?'completed':'canceled'}).catch(()=>null);
  const after=await read();
  if(!terminal.includes(after))return unresolved();
  return reply(200,{sid,status:after,termination:after==='canceled'?'canceled':after==='completed'?'completed':'ended'});
 }
 return reply(404,{error:'Unknown action.'});
 }catch(error){return reply(error.status>=400&&error.status<600?error.status:502,{...(error.outcome?{outcome:error.outcome}:{}),error:error.message||'Provider request failed.'})}
}
