// Opt-in only. Create one instance per validated visit. No persistent client identifiers.
export function createActivity(send=globalThis.fetch) {
 const done=new Set(), pending=new Map();
 function record(event) {
  if(!['visit','sample','tour'].includes(event))return Promise.resolve(false);
  if(done.has(event))return Promise.resolve(true);
  if(pending.has(event))return pending.get(event);
  const attempt=Promise.resolve().then(async()=>{
   try {
    const response=await send('/api/activity',{method:'POST',credentials:'same-origin',
     cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',keepalive:true,
     signal:AbortSignal.timeout(5000),headers:{'Content-Type':'application/json'},
     body:JSON.stringify({event})});
    if(response.status!==200 || (await response.json()).accepted!==true)return false;
    done.add(event);
    return true;
   } catch {return false}
   finally {pending.delete(event)}
  });
  pending.set(event,attempt);
  return attempt;
 }
 return record;
}
