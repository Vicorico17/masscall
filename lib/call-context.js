import {suppressionContext} from './permission.js';
import {createHmac,randomUUID} from 'node:crypto';
import {normalizeIdentity} from '../public/identity.js';
import {normalizeCallPlan} from './call-plan.js';
import {xml} from './telephony.js';

export function buildCallTwiml({to,tenant,bridge,secret,agent,contact='',objective,callPlan={},recording=false}){
 const identity=normalizeIdentity(agent);
 const context=Buffer.from(JSON.stringify({...(to===undefined?{}:suppressionContext(to,tenant)),nonce:randomUUID(),expires:Date.now()+120000,objective,contact,callPlan:normalizeCallPlan(callPlan),recording:Boolean(recording),agent:identity,disclosed:true})).toString('base64url');
 if(context.length>40000)throw Object.assign(new Error('Agent identity is too large for a call.'),{status:400});
 const chunks=context.match(/.{1,400}/g)||[];
 const signature=createHmac('sha256',secret).update(context).digest('hex');
 const parameters=chunks.map((value,i)=>`<Parameter name="context${i}" value="${xml(value)}"/>`).join('');
 const fallback=identity.language==='Romanian'
  ?'<Say voice="Polly.Carmen" language="ro-RO">Ne pare rău. Asistentul vocal nu este disponibil momentan. Vă rugăm să încercați din nou mai târziu.</Say>'
  :'<Say voice="Polly.Joanna" language="en-US">Sorry, the voice assistant is unavailable right now. Please try again later.</Say>';
 const notice=`Sunt ${identity.name}, agentul AI al lui Vico.${recording?' Înregistrăm această conversație.':''} Pentru a nu mai primi apeluri, apăsați nouă după acest mesaj.`;
 return `<Response><Say voice="Polly.Carmen" language="ro-RO">${xml(notice)}</Say><Connect><Stream url="${xml(bridge)}">${parameters}<Parameter name="count" value="${chunks.length}"/><Parameter name="signature" value="${signature}"/></Stream></Connect>${fallback}<Hangup/></Response>`;
}
