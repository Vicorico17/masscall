import {readBody,json as respond,twilio,requireReadyBridge} from '../lib/telephony.js';
import {randomBytes} from 'node:crypto';
import {demoFromNumber,hash,redis,demoObjective} from '../lib/demo.js';
import {streamSuppressed,suppressionContext,issueSelfPermission} from '../lib/permission.js';
const wording='Solicit un singur apel demonstrativ automat de la agentul AI al Vico pe acest număr. Apelul nu se înregistrează.';
const verificationKey=phone=>'demo:request:v2:'+hash(phone);
const binding=(requestId,from)=>hash(JSON.stringify([requestId,from,wording,demoObjective]));
const consumeRequest=`if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end
return redis.call('DEL',KEYS[1])`;
import {demoStatusConfigured,demoSpendAvailable,demoConfigured,romanianMobile,reserveVerification,reserveCall,releaseCall,verifyRequest,createDemoCall,challengeTurnstile,statusToken,callForToken} from '../lib/demo.js';

// The HTTP export never accepts an adapter from a request or environment.
export default createDemoHandler();
export function createDemoHandler(fixture){
 const offline=fixture?.mockOnly===true&&['authorize','verify','reserve'].every(k=>typeof fixture[k]==='function');
 const verify=offline?fixture.verify:verifyRequest;
 return async function handler(req,res){
 let otpConsumed=false;
 function json(response,status,payload){
  if(status>=400)payload.outcome??='failed';
  return respond(response,status,payload);
 }
 try{
  const url=new URL(req.url,'http://localhost');const action=url.searchParams.get('action');
  const statusRead=req.method==='GET'&&action==='status';
  const available=!statusRead&&demoConfigured()&&(offline?await fixture.authorize(action)===true:demoSpendAvailable());
  if(req.method==='GET'&&action==='config')return json(res,200,{enabled:available,country:'RO',from:available?process.env.DEMO_FROM_NUMBER:null,turnstileSiteKey:available?process.env.TURNSTILE_SITE_KEY:null,recorded:false});
  if(!(statusRead?demoStatusConfigured():available))return json(res,503,{error:'Apelurile demonstrative nu sunt disponibile momentan.'});
  if(req.method==='GET'&&action==='ready'){
   await requireReadyBridge();await demoFromNumber();return json(res,200,{ready:true});
  }
  if(req.method==='GET'&&action==='status'){
   const sid=await callForToken(url.searchParams.get('token'));
   if(!/^CA[0-9a-f]{32}$/i.test(sid||''))return json(res,404,{error:'Apelul nu a fost găsit.'});
   const call=await twilio(`Calls/${sid}.json`);
   if(call.sid!==sid)return json(res,502,{error:'Starea apelului nu este confirmată.'});
   return json(res,200,{status:call.status,duration:Number(call.duration||0)});
  }
  if(req.method!=='POST')return json(res,405,{error:'Method not allowed.'});
  const body=await readBody(req),phone=String(body.phone||'').trim();
  if(['route','ticket','price','amount','owner','grant','mockOnly','from','timeLimit','budget','attempt'].some(key=>Object.hasOwn(body,key)))
   return json(res,400,{error:'Cererea conține câmpuri nepermise.'});
  if(!romanianMobile(phone))return json(res,400,{error:'Introdu un număr mobil românesc în format +407xxxxxxxx.'});
  if(action==='start'){
   if(body.consent!==true)return json(res,400,{error:'Confirmă că dorești să primești apelul demonstrativ.'});
   if(!await challengeTurnstile(body.challenge,req))return json(res,403,{error:'Verificarea de securitate nu a reușit.'});
   if(!await reserveVerification(req,phone))return json(res,429,{error:'Limita de încercări a fost atinsă. Revino mai târziu.'});
   await requireReadyBridge();
   const from=await demoFromNumber();
   if(await streamSuppressed(suppressionContext(phone)))return json(res,403,{error:'Numărul este pe lista de excludere.'});
   if(!offline||await fixture.authorize('sms',phone,from)!==true)return json(res,503,{error:'Verificarea este indisponibilă.'});
   const started=await verify('Verifications',{To:phone,Channel:'sms'});
   if(started.status!=='pending'||started.to!==phone||!/^VE[0-9a-f]{32}$/i.test(started.sid||''))throw new Error('Verification unavailable');
   const requestId=randomBytes(24).toString('base64url');
   const proof=JSON.stringify({sid:started.sid,binding:binding(requestId,from)});
   if(await redis('SET',verificationKey(phone),proof,'EX',300)!=='OK')throw new Error('Verification unavailable');
   return json(res,200,{status:'code-sent',requestId});
  }
  if(action==='call'){
   if(body.consent!==true)return json(res,400,{error:'Confirmă că dorești să primești apelul demonstrativ.'});
   if(!/^\d{4,10}$/.test(String(body.code||'')))return json(res,400,{error:'Introdu codul primit prin SMS.'});
   // Check readiness before consuming the one-time SMS code.
   await requireReadyBridge();
   const from=await demoFromNumber();
   const {requestId}=body;
   const invalid=()=>json(res,409,{otpConsumed:true,error:'Cererea a expirat sau numărul a fost schimbat.'});
   if(typeof requestId!=='string'||!/^[A-Za-z0-9_-]{32}$/.test(requestId))return invalid();
   if(await streamSuppressed(suppressionContext(phone)))return json(res,403,{error:'Numărul este pe lista de excludere.'});
   const key=verificationKey(phone),raw=await redis('GET',key);
   if(!raw)return invalid();
   const proof=JSON.parse(raw);
   if(proof.binding!==binding(requestId,from)||!/^VE[0-9a-f]{32}$/i.test(proof.sid||''))return invalid();
   if(!offline||await fixture.authorize('proof',phone,from,requestId)!==true)return json(res,503,{error:'Verificarea este indisponibilă.'});
   // Claim the server's exact attempt before consuming either OTP or request proof.
   const ticket=await fixture.reserve(Object.freeze({phone,from,requestId,purpose:demoObjective,wording,seconds:90,timeout:20,record:false}));
   if(typeof ticket!=='function')return json(res,409,{otpConsumed:false,error:'Apel indisponibil.'});
   // Both holds must exist before Verify. A missing rollback hook cannot authorize a retry.
   let reservation;
   try{reservation=await reserveCall(req,phone)}
   catch{
    await ticket.releaseUnsent?.('quota-unconfirmed');
    return json(res,503,{otpConsumed:false,error:'Limita de apeluri nu a putut fi verificată.'});
   }
   if(!reservation){
    await ticket.releaseUnsent?.('quota-denied');
    return json(res,429,{outcome:'failed',otpConsumed:false,error:'Acest număr a folosit deja apelul gratuit sau limita zilnică a fost atinsă.'});
   }
   // A lost or unbound answer cannot establish OTP consumption. Preserve both holds.
   const uncertain=(status=502)=>json(res,status,{outcome:'unknown',verificationOutcome:'unknown',
    otpConsumed:null,callSubmitted:false,error:'Nu putem confirma verificarea codului. Nu am inițiat apelul. Nu retrimite codul.'});
   let check;
   try{check=await verify('VerificationCheck',{VerificationSid:proof.sid,Code:String(body.code)})}
   catch{return uncertain()}
   if(!check||!['approved','pending'].includes(check.status))return uncertain();
   if(check.to!==phone||check.sid!==proof.sid)return uncertain(409);
   if(check.status==='pending'){
    await releaseCall(reservation);
    await ticket.releaseUnsent?.('code-rejected');
    return json(res,400,{otpConsumed:false,error:'Codul nu este corect sau a expirat.'});
   }
   otpConsumed=true;
   if(await redis('EVAL',consumeRequest,1,key,raw)!==1)return invalid();
   const scope={route:'demo',seller:'Vico',purpose:demoObjective,requestId};
   let call;
   try{
    if(await fixture.authorize('dispatch',phone,from,requestId)!==true)
     throw Object.assign(new Error('Apel indisponibil.'),{status:503,outcome:'failed'});
    await issueSelfPermission(phone,from,scope,requestId,wording);
    call=await createDemoCall(phone,from,scope,ticket);
   }catch(error){
    // Unknown provider outcomes may already have dialed. Don't enable a duplicate.
    if(error.outcome!=='unknown')await releaseCall(reservation);
    throw error;
   }
   // A tracking outage cannot undo provider acceptance.
   const token=await statusToken(call.sid).catch(()=>null);
   return json(res,201,{outcome:'accepted',status:call.status,token,trackingAvailable:!!token});
  }
  return json(res,404,{error:'Unknown action.'});
 }catch(error){
  const outcome=error.outcome==='unknown'?'unknown':'failed';
  const message=outcome==='unknown'?'Este posibil ca telefonul să sune deja. Nu relua apelul.':
   error.code==='VOICE_BRIDGE_UNAVAILABLE'?'Asistentul vocal nu este disponibil momentan. Nu am inițiat apelul.':
   'Cererea nu a putut fi finalizată.';
  return json(res,error.status>=400&&error.status<600?error.status:502,{outcome,otpConsumed,error:message});
 }
}

}
