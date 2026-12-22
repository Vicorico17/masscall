import {json as respond,readBody,twilio,authorize} from '../lib/telephony.js';
import {auditOperator} from '../lib/operator-audit.js';
import {sessionConfigured,studioConfigured,saveAccount,createSession,sessionPhone,clearSession,activeAccount,premiumTestCall,premiumContactCall,addOptOut,assignNumber,ownCallIds,reserveVerification,challengeTurnstile,normalizeIdentity} from '../lib/studio.js';
import {randomBytes} from 'node:crypto';
import {hash,redis,verifyStudioRequest,romanianMobile} from '../lib/demo.js';

export default async function handler(req,res){
 let auditedAction,role,action;
 function json(response,status,payload){
  if(auditedAction)auditOperator(auditedAction,payload.outcome==='unknown'?'unknown':status>=500?'failed':status>=400?'blocked':'accepted',role);
  if(status>=400&&['test-call','contact-call'].includes(action))payload.outcome??='failed';
  return respond(response,status,payload);
 }
 try{
  action=new URL(req.url,'http://localhost').searchParams.get('action');
  if(req.method==='GET'&&action==='config')return json(res,200,{enabled:sessionConfigured(),turnstileSiteKey:studioConfigured()?process.env.TURNSTILE_SITE_KEY:null});
  const sessionAction=['me','opt-out','logout','history','recordings','audio','delete-recording','call-status'].includes(action);
  if(!sessionConfigured()||(!sessionAction&&!studioConfigured()))return json(res,503,{error:'Conturile premium nu sunt disponibile momentan.'});
  if(req.method==='POST'&&action==='assign-number'){
   if(!authorize(req))return json(res,401,{error:'Owner authentication required.'});
   auditedAction=action;role='owner';
   const body=await readBody(req);if(!romanianMobile(body.phone)||!/^\+40\d{9}$/.test(String(body.number||'')))return json(res,400,{error:'Invalid Romanian account phone or business number.'});
   const data=await assignNumber(body.phone,body.number);return json(res,200,{number:data.number});
  }
  if(req.method==='POST'&&req.headers.origin!==process.env.SITE_URL.replace(/\/$/,''))return json(res,403,{error:'Originea cererii nu este validă.'});
  if(req.method==='POST'&&action==='login-start'){
   const body=await readBody(req),phone=String(body.phone||'').trim();if(!romanianMobile(phone))return json(res,400,{error:'Introdu un număr mobil românesc valid.'});
   if(!await challengeTurnstile(body.challenge,req))return json(res,403,{error:'Verificarea de securitate nu a reușit.'});
   if(!await reserveVerification(req,phone,'studio'))return json(res,429,{error:'Limita de verificări a fost atinsă.'});
   const start=await verifyStudioRequest('Verifications',{To:phone,Channel:'sms'});
   if(start.status!=='pending'||start.to!==phone||!/^VE[0-9a-f]{32}$/i.test(start.sid||''))return json(res,503,{error:'Verificarea nu este disponibilă.'});
   const requestId=randomBytes(24).toString('base64url');
   const key='studio:verification:'+hash(phone);
   const raw=JSON.stringify({sid:start.sid,request:hash(requestId)});
   if(await redis('SET',key,raw,'EX',300)!=='OK')return json(res,503,{error:'Verificarea nu este disponibilă.'});
   return json(res,200,{status:'code-sent',requestId});
  }
  if(req.method==='POST'&&action==='login-check'){
   const body=await readBody(req),phone=String(body.phone||'').trim();if(!romanianMobile(phone)||!/^\d{4,10}$/.test(String(body.code||'')))return json(res,400,{error:'Număr sau cod invalid.'});
   const expired=()=>json(res,409,{error:'Solicită un nou cod pentru acest număr.'});
   if(typeof body.requestId!=='string'||!/^[A-Za-z0-9_-]{32}$/.test(body.requestId))return expired();
   const key='studio:verification:'+hash(phone),raw=await redis('GET',key);
   if(!raw)return expired();
   const pending=JSON.parse(raw);
   if(hash(body.requestId)!==pending.request||!/^VE[0-9a-f]{32}$/i.test(pending.sid))return expired();
   const check=await verifyStudioRequest('VerificationCheck',{VerificationSid:pending.sid,Code:String(body.code)});
   if(check.status!=='approved')return json(res,400,{error:'Codul nu este corect.'});
   if(check.to!==phone||check.sid!==pending.sid||await redis('EVAL',"if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end return redis.call('DEL',KEYS[1])",1,key,raw)!==1)return expired();
   await createSession(res,phone);return json(res,200,{status:'signed-in'});
  }
  const phone=await sessionPhone(req);if(typeof phone!=='string'||!romanianMobile(phone))return json(res,401,{error:'Autentifică-te pentru a continua.'});
  if(req.method==='GET'&&action==='me'){
   // An authenticated session can still reach exclusions during account-data outages.
   const account=await activeAccount(phone).catch(()=>null);
   if(!account?.data)return json(res,200,{phone,active:false,hasCustomer:false,needsPayment:false,billingEnabled:false,callsEnabled:false,accountUnavailable:true});
   const {data,active,needsPayment}=account;
   return json(res,200,{phone,active,hasCustomer:false,needsPayment:!!needsPayment,billingEnabled:false,callsEnabled:false,agent:data.agent,number:data.number||null});
  }
  if(req.method==='GET'&&action==='call-status'){
   const sid=new URL(req.url,'http://localhost').searchParams.get('call');
   if(!/^CA[0-9a-f]{32}$/i.test(sid||'')||!(await ownCallIds(phone)).includes(sid))return json(res,404,{error:'Apelul nu a fost găsit.'});
   const call=await twilio(`Calls/${sid}.json`);
   return json(res,200,{sid,status:call.status||'unknown'});
  }
  if(req.method==='GET'&&action==='history'){
   const ids=await ownCallIds(phone);const calls=await Promise.all(ids.map(async sid=>{try{const call=await twilio(`Calls/${sid}.json`);return {sid,status:call.status,duration:Number(call.duration||0),date:call.date_created,to:call.to}}catch{return {sid,status:'unknown'}}}));
   return json(res,200,{calls});
  }
  if(req.method==='GET'&&action==='recordings'){
   const sid=new URL(req.url,'http://localhost').searchParams.get('call');if(!/^CA[0-9a-f]{32}$/i.test(sid||'')||!(await ownCallIds(phone)).includes(sid))return json(res,404,{error:'Apelul nu a fost găsit.'});
   const data=await twilio(`Calls/${sid}/Recordings.json`);return json(res,200,{recordings:data.recordings.map(r=>({sid:r.sid,status:r.status,duration:r.duration}))});
  }
  if(req.method==='GET'&&action==='audio'){
   const sid=new URL(req.url,'http://localhost').searchParams.get('recording');if(!/^RE[0-9a-f]{32}$/i.test(sid||''))return json(res,400,{error:'Invalid recording ID.'});
   const recording=await twilio(`Recordings/${sid}.json`);if(recording.status!=='completed'||!(await ownCallIds(phone)).includes(recording.call_sid))return json(res,404,{error:'Înregistrarea nu este disponibilă.'});
   const accountSid=process.env.TWILIO_ACCOUNT_SID;
   const response=await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Recordings/${sid}.mp3`,{headers:{Authorization:'Basic '+Buffer.from(`${accountSid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')},signal:AbortSignal.timeout(15000)});
   if(!response.ok)return json(res,502,{error:'Înregistrarea nu s-a încărcat.'});
   res.writeHead(200,{'Content-Type':'audio/mpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});res.end(Buffer.from(await response.arrayBuffer()));return;
  }
  if(req.method!=='POST')return json(res,405,{error:'Method not allowed.'});
  if(['opt-out','delete-recording','test-call','contact-call'].includes(action)){
   auditedAction=action;role='studio';
  }
  // An authenticated workspace can always record a refusal, even after expiry.
  if(action==='opt-out'){
   const body=await readBody(req);
   if(!body||Object.keys(body).some(k=>k!=='to'))return json(res,400,{error:'Excluderea se aplică numai contului tău.'});
   await addOptOut(phone,body.to);
   return json(res,200,{blocked:true,scope:'tenant'});
  }

  if(action==='logout'){await clearSession(req,res);return json(res,200,{status:'signed-out'})}
  if(['checkout','billing-portal','checkout-complete'].includes(action))
   return json(res,503,{error:'Facturarea nu este disponibilă momentan.'});
  if(action==='delete-recording'){
   const body=await readBody(req),sid=String(body.recording||'');if(!/^RE[0-9a-f]{32}$/i.test(sid))return json(res,400,{error:'Invalid recording ID.'});
   const recording=await twilio(`Recordings/${sid}.json`);
   if(recording.status!=='completed'||!(await ownCallIds(phone)).includes(recording.call_sid))return json(res,404,{error:'Înregistrarea nu a fost găsită.'});
   await twilio(`Recordings/${sid}.json`,'DELETE');return json(res,200,{deleted:true});
  }
  const {data,active}=await activeAccount(phone);if(!active)return json(res,402,{error:'Este necesar un abonament premium activ.'});
  if(action==='agent'){
   const body=await readBody(req),identity=body.agent||{};
   if(!['name','company','goal','introduction'].every(key=>String(identity[key]||'').trim()))return json(res,400,{error:'Completează numele, compania, obiectivul și prezentarea.'});
   data.agent=normalizeIdentity(identity);await saveAccount(phone,data);return json(res,200,{agent:data.agent});
  }
  if(['test-call','contact-call'].includes(action)&&process.env.ENABLE_LIVE_CALLS!=='true')return json(res,403,{error:'Apelurile sunt dezactivate.'});
  if(action==='test-call'){
   const body=await readBody(req);if(body.consent!==true||body.to!==phone)return json(res,400,{error:'Confirmă apelul la numărul tău verificat.'});
   const call=await premiumTestCall(phone,data.agent,data.number,body.attemptId);return json(res,201,call);
  }
  if(action==='contact-call'){
   const body=await readBody(req);const call=await premiumContactCall(phone,data,body);return json(res,201,call);
  }
  return json(res,404,{error:'Unknown action.'});
 }catch(error){
  if(error.outcome==='unknown')return json(res,error.status||502,{outcome:'unknown',error:'Nu putem confirma inițierea apelului. Verifică istoricul înainte de a reapela.'});
  return json(res,error.status>=400&&error.status<600?error.status:502,{error:error.code==='VOICE_BRIDGE_UNAVAILABLE'?'Asistentul vocal nu este disponibil momentan. Nu am inițiat apelul; încearcă din nou într-un minut.':error.status>=500?'Serviciul nu este disponibil momentan.':error.message||'Cererea nu a reușit.'})}
}
