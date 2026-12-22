import {consumePermission,suppressionContext,scopeTenant} from './permission.js';
import {outboundAvailable,twilio} from './telephony.js';

// Reject a stale TwiML payload prepared for another recipient. The bridge
// independently authenticates the signed context before opening AI audio.
function matchesDestination(xml,to,scope){
  if(typeof xml!=='string'||!xml.includes('<Connect><Stream ')||/<(?:Record|Dial|Redirect|Start)\b/i.test(xml))return false;
  const encoded=[...xml.matchAll(/name="context\d+" value="([^"]+)"/g)].map(m=>m[1]).join('');
  let data;
  try {data=JSON.parse(Buffer.from(encoded,'base64url').toString())}catch{return false}
  const expected=suppressionContext(to,scopeTenant(to,scope));
  return data?.recording===false&&data.suppressionRef===expected.suppressionRef&&data.legacyRef===expected.legacyRef&&data.tenant===expected.tenant&&data.namespace===expected.namespace;
}

// Only a definitive rejection can release a reservation. The provider may
// already have accepted a request when its response is lost or unreadable.
export async function dial(values,scope,ticket) {
  // A test reservation can only call its own sink. No fallback to Twilio.
  const demo=scope?.route==='demo';
  if(demo ? typeof ticket!=='function'||values.TimeLimit!=='90'||values.Timeout!=='20' : ticket!==undefined||!outboundAvailable())throw Object.assign(new Error('Apelurile nu sunt disponibile.'),{status:403,outcome:'failed',code:'OUTBOUND_DISABLED'});
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN) {
    throw Object.assign(new Error('Serviciul telefonic nu este configurat.'), {status:503, outcome:'failed'});
  }
  // Snapshot before awaiting Redis. Never forward provider options from a request.
  const {To,From,Twiml,TimeLimit,Timeout}=values;
  if(values.Record!=='false'){
    throw Object.assign(new Error('Înregistrarea apelurilor este dezactivată.'),{status:403,outcome:'failed'});
  }
  values={To,From,Twiml,TimeLimit,Timeout,Record:'false'};
  try {
    if(!matchesDestination(Twiml,To,scope))throw Object.assign(new Error('Contextul apelului nu corespunde destinatarului.'),{status:403});
    await consumePermission(To,From,scope);
  }
  catch(error){throw Object.assign(error,{outcome:'failed'})}
  try {
    const call = demo ? await ticket(Object.freeze(values)) : await twilio('Calls.json', 'POST', values);
    if (!/^CA[0-9a-f]{32}$/i.test(call?.sid ?? '')) throw new Error('Missing call SID');
    return call;
  } catch (error) {
    if (error.status >= 400 && error.status < 500 && error.status !== 408) {
      throw Object.assign(error, {outcome:'failed'});
    }
    throw Object.assign(new Error('Nu putem confirma inițierea apelului. Telefonul poate suna deja. Nu repeta cererea.'), {
      status:502, outcome:'unknown'
    });
  }
}
