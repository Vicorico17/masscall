import {Socket} from 'node:net';
import {fixtureFields} from './phone-fixtures.mjs';

// Keep authorization and signed context bound to the same test identity.
// Only substitute reserved numbers at the mocked provider boundary.
export async function twilio(resource,method,values){
 const masked={};
 for(const key of ['To','From']){
  if(!/^\+447700900\d{3}$/.test(values[key]))masked[key]=values[key];
 }
 if(!Socket.prototype.connect.masscallBlocked || resource!=='Calls.json' || method!=='POST')throw Error('Offline only');
 const r=await fetch('https://dial.invalid/'+process.env.TWILIO_ACCOUNT_SID+'/Calls.json',
  {method,body:new URLSearchParams({...values,...fixtureFields(masked)})});
 const data=await r.json();
 if(!r.ok)throw Object.assign(new Error(data.message),{status:r.status});
 return data;
}

export {outboundAvailable} from './fixture-outbound.mjs';
