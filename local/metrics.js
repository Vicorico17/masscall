// The optional aggregate mode sends only fixed categories to this loopback origin.
export const clientEvents=Object.freeze(['visit','sample','tour','preview_created','scenario_checked',
 'free_attempt','feedback_helpful','feedback_unclear','feedback_irrelevant']);
export const labels={
 visit:'Vizită', sample:'Exemplu interactiv', tour:'Tur terminat',
 free_attempt:'Încercare de apel gratuit', free_verified:'Solicitare acceptată',
 free_completed:'Apel gratuit încheiat', free_unsuccessful:'Apel fără succes',
 access_started:'Verificare solicitată', access_verified:'Acces verificat',
 preview_created:'Exemplu configurat', scenario_checked:'Scenariu verificat',
 agent_saved:'Agent salvat', checkout_started:'Checkout inițiat',
 subscription_active:'Abonament activat', paid:'Plată pozitivă confirmată'
};
const fields={
 source:['google','bing','facebook','instagram','linkedin','newsletter','partner','qa'],
 medium:['organic','social','cpc','email','referral','test'],
 campaign:['launch','pilot','demo','qa']
};
export function attribution(params){
 return Object.entries(fields).map(([field,allowed])=>{
  const raw=params.get('utm_'+field);
  if(!raw)return 'direct';
  return allowed.includes(raw.toLowerCase())?raw.toLowerCase():'other';
 }).join('/');
}
const key='masscall:local-funnel:v1';
export const validBucket=b=>typeof b==='string' && b.length<=48 && b.split('/').length===3 &&
 b.split('/').every((v,i)=>[...Object.values(fields)[i],'direct','other'].includes(v));
export function measure(local,session,params,now=Date.now){
 function read(){
  const data=JSON.parse(local.getItem(key)||'null');
  if(!data || !(data.until>now()) || !data.counts)return {until:now()+7*86400000,counts:{}};
  return data;
 }
 function track(event){
  if(!Object.hasOwn(labels,event)||typeof event!=='string')return;
  try{
   const totals=read();
   let visit=JSON.parse(session.getItem(key)||'null');
   if(!visit || visit.until!==totals.until || now()-visit.last>=1800000 || !validBucket(visit.bucket)){
    visit={bucket:attribution(params),seen:[],until:totals.until};
   }
   visit.last=now();
   const row=totals.counts[visit.bucket]??={};
   for(const name of new Set(['visit',event])){
    if(visit.seen.includes(name))continue;
    visit.seen.push(name);
    row[name]=(row[name]||0)+1;
   }
   session.setItem(key,JSON.stringify(visit));
   local.setItem(key,JSON.stringify(totals));
  }catch{/* Storage restrictions must never stop the product flow. */}
 }
 return {track,read,clear(){local.removeItem(key);session.removeItem(key)}};
}

export function aggregateTracker(storage,params,send,clock=Date.now){
 const visitKey='masscall:aggregate:sim:v2';
 const active=new Set();
 const read=()=>JSON.parse(storage.getItem(visitKey)||'null');
 async function deliver(step,{event,id},bucket){
  if(active.has(id)||!clientEvents.includes(event))return;
  active.add(id);
  try{
   if(await send({event,bucket},id)!==true)return;
   // Other actions may have completed or a new visit started during delivery.
   const latest=read();
   if(latest?.pending?.[step]?.id!==id)return;
   delete latest.pending[step];
   latest.seen.push(step);
   storage.setItem(visitKey,JSON.stringify(latest));
  }catch{/* Retry the same receipt on the next action or page load. */}
  finally{active.delete(id)}
 }
 return event=>{
  if(!clientEvents.includes(event))return;
  try{
   const now=clock();
   let state=read();
   if(!state||!validBucket(state.bucket)||!Array.isArray(state.seen)||
     !Number.isFinite(state.last)||now-state.last>=1800000||now<state.last){
    state={bucket:attribution(params),seen:[],pending:{}};
   }
   for(const name of new Set(['visit',event])){
    const step=name.startsWith('feedback_')?'feedback':name;
    if(!state.seen.includes(step))state.pending[step]??={event:name,id:crypto.randomUUID()};
   }
   storage.setItem(visitKey,JSON.stringify({...state,last:now}));
   return Promise.all(Object.entries(state.pending).map(([step,item])=>deliver(step,item,state.bucket)));
  }catch{/* Storage denial must not block the product. */}
 };
}
function attachAggregate(){
 const track=aggregateTracker(sessionStorage,new URLSearchParams(location.search),async(payload,id)=>{
  const response=await fetch('/api/metrics',{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',
   redirect:'error',keepalive:true,headers:{'Content-Type':'application/json','Idempotency-Key':id},
   body:JSON.stringify(payload)});
  return response.status===204;
 });
 window.masscallLocal=track;
 track('visit');
 const result=document.querySelector('#result #summary');
 if(!result)return;
 const box=document.createElement('fieldset');
 box.style.cssText='border:0;margin:16px 0;padding:0;display:flex;gap:8px;flex-wrap:wrap';
 const title=document.createElement('legend');
 title.textContent='Opțional · Cum ți s-a părut turul scris? Un singur răspuns pe vizită.';
 box.append(title);
 for(const [name,label] of [['helpful','Util'],['unclear','Neclar'],['irrelevant','Nepotrivit']]){
  const button=document.createElement('button');
  button.type='button';button.textContent=label;
  button.onclick=()=>{
   track('feedback_'+name);
   box.replaceChildren('Mulțumim pentru feedbackul despre simulare.');
  };
  box.append(button);
 }
 result.after(box);
}
function render(metrics){
 const table=document.querySelector('tbody');
 const entries=Object.entries(metrics.read().counts).filter(([b])=>validBucket(b));
 table.replaceChildren();
 for(const [bucket,row] of entries){
  for(const [name,label] of Object.entries(labels)){
   const tr=table.insertRow();
   for(const value of [bucket,label,row[name]||0])tr.insertCell().textContent=value;
  }
 }
 document.querySelector('#empty').hidden=entries.length>0;
 document.querySelector('#clear').onclick=()=>{metrics.clear();render(metrics)};
}
if(typeof window!=='undefined' && location.hostname==='127.0.0.1'){
 try{
  if(document.documentElement.hasAttribute('data-aggregate'))attachAggregate();
  else {
  const metrics=measure(localStorage,sessionStorage,new URLSearchParams(location.search));
  if(location.pathname==='/metrics'){
   render(metrics);
   window.addEventListener('storage',e=>{if(e.key===key)render(metrics)});
  }else if(document.documentElement.hasAttribute('data-offline')){
   window.masscallLocal=metrics.track;
   metrics.track('visit');
  }
  }
 }catch{
  const empty=document.querySelector('#empty');
  if(empty)empty.textContent='Stocarea locală nu este disponibilă.';
 }
}
