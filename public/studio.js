import {callStatusLabels,terminalCallStatuses} from './call-flow.js';
const $=s=>document.querySelector(s);let phone='',loginRequest='',widgetId;
function message(text,ok=false){$('#studio-message').textContent=text;$('#studio-message').classList.toggle('ok',ok)}
function phoneValue(){const digits=$('#login-phone').value.replace(/\D/g,'');return digits.startsWith('40')?'+'+digits:digits.startsWith('0')?'+4'+digits:'+40'+digits}
async function api(action,body,method='POST'){const r=await fetch('/api/studio?action='+action,{signal:AbortSignal.timeout(60000),method,credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});const data=await r.json();if(!r.ok)throw Object.assign(new Error(data.error||'Cererea nu a reușit.'),{outcome:data.outcome,status:r.status});return data}
function show(section){for(const id of ['login-section','billing-section','agent-section'])$('#'+id).hidden=id!==section;$('#logout').hidden=section==='login-section';if(section!=='login-section')loadHistory()}
function fillAgent(a){const form=$('#studio-agent-form');for(const [key,value] of Object.entries(a)){const control=form.elements.namedItem(key);if(control)control.value=value}preview()}
function preview(){const data=Object.fromEntries(new FormData($('#studio-agent-form')));$('#preview-name').textContent=data.name||'Agentul tău';$('#preview-goal').textContent=data.goal||'Obiectivul apelului apare aici.';$('#preview-introduction').textContent=(data.introduction||'Prezentarea agentului apare aici.').replaceAll('{agent_name}',data.name||'agent').replaceAll('{company_name}',data.company||'compania ta')}
async function refresh(){try{const me=await api('me',null,'GET');phone=me.phone;$('#test-number').textContent=phone;$('#business-number-status').textContent=me.number?'Numărul companiei: '+me.number:'Un număr dedicat va apărea aici după alocare.';$('#contact-call').disabled=!me.number||!me.callsEnabled;
 $('#test-call').disabled=!me.callsEnabled;
 for(const action of ['test-call','contact-call'])resumeAttempt(action);
 $('#workspace-state').hidden=false;
 $('#workspace-state').textContent='Cont ••• '+me.phone.slice(-4)+' · '+(me.accountUnavailable?'Starea abonamentului este indisponibilă':me.active?'Premium activ':'Abonament inactiv')+(me.callsEnabled?'':' · Apelurile sunt dezactivate');
 $('#restore-billing').hidden=true;
 $('#checkout').hidden=true;
 const optOut=$('#opt-out-form');
 $(me.active?'#agent-section':'#billing-section').append(optOut);
 const history=$('.history');if(me.active){$('#agent-section').append(history);fillAgent(me.agent);show('agent-section')}else{$('#billing-section').append(history);show('billing-section')}}catch(error){show('login-section');if(!error.message.includes('Autentifică'))message(error.message)}}
async function load(){try{const cfg=await api('config',null,'GET');if(!cfg.enabled){showWorkspacePreview();return}await refresh();if(!$('#login-section').hidden&&cfg.turnstileSiteKey){const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.onload=()=>{widgetId=window.turnstile.render('#login-turnstile',{sitekey:cfg.turnstileSiteKey})};document.head.append(script)}if(new URL(location.href).searchParams.has('session_id')){
 history.replaceState(null,'','/workspace');message('Starea abonamentului se verifică în cont.');
 }}catch(error){message(error.message)}}
$('#login-form').addEventListener('submit',async e=>{const target=e.currentTarget;e.preventDefault();const number=phoneValue();if(!/^\+407\d{8}$/.test(number)){message('Introdu un număr mobil din România.');return}const challenge=window.turnstile?.getResponse(widgetId);if(!challenge){message('Completează verificarea de securitate.');return}const button=target.querySelector('button');button.disabled=true;try{const started=await api('login-start',{phone:number,challenge});if(number!==phoneValue())return;loginRequest=started.requestId;window.masscallLocal?.('access_started');phone=number;$('#login-form').hidden=true;$('#login-code-form').hidden=false;message('Codul a fost trimis la '+number+'.',true)}catch(error){message(error.message);window.turnstile?.reset(widgetId)}finally{button.disabled=false}});
$('#login-code-form').addEventListener('submit',async e=>{const target=e.currentTarget;e.preventDefault();const button=target.querySelector('button');button.disabled=true;try{if(!phone||phone!==phoneValue())throw new Error('Solicită un cod nou pentru acest număr.');await api('login-check',{phone,requestId:loginRequest,code:$('#login-code').value});window.masscallLocal?.('access_verified');message('Te-ai autentificat.',true);await refresh()}catch(error){
 if(error.status===409){
  loginRequest='';phone='';$('#login-code').value='';
  $('#login-code-form').hidden=true;$('#login-form').hidden=false;
  window.turnstile?.reset?.(widgetId);
 }
 message(error.message)
}finally{button.disabled=false}});
$('#studio-agent-form').addEventListener('input',preview);
$('#studio-agent-form').addEventListener('submit',async e=>{const target=e.currentTarget;e.preventDefault();const button=target.querySelector('button[type=submit]');button.disabled=true;try{const agent=Object.fromEntries(new FormData(e.currentTarget));await api('agent',{agent});window.masscallLocal?.('agent_saved');message('Agentul a fost salvat.',true)}catch(error){message(error.message)}finally{button.disabled=false}});
function clearContactPermission(){
 $('#contact-consent').checked=false;

}
for(const event of ['input','change']){
 $('#contact-phone').addEventListener(event,clearContactPermission);
 $('#login-phone').addEventListener(event,()=>{
  loginRequest='';$('#login-code').value='';
  $('#test-consent').checked=false;
  clearContactPermission();
  if(!$('#login-code-form').hidden){
   phone='';
   $('#login-code-form').hidden=true;
   $('#login-form').hidden=false;
  }
 });
}
const contactStatus=document.createElement('p');
contactStatus.setAttribute('role','status');
$('#contact-call-form').after(contactStatus);
const pending=new Map();
const attemptKey=action=>'masscall:pending:'+phone+':'+action;
function remember(action,attempt){
 const key=attemptKey(action);
 if(attempt)pending.set(key,attempt);else pending.delete(key);
 try{
  if(attempt)sessionStorage.setItem(key,JSON.stringify(attempt));
  else sessionStorage.removeItem(key);
 }catch{/* The page still keeps its in-memory lock. */}
}
function statusNode(action){return action==='test-call'?$('#test-status'):contactStatus}
function resumeAttempt(action){
 const key=attemptKey(action);
 if(pending.has(key)){$('#'+action).disabled=true;return}
 let attempt;
 try{attempt=JSON.parse(sessionStorage.getItem(key))}catch{return}
 if(!attempt)return;
 pending.set(key,attempt);
 $('#'+action).disabled=true;
 if(attempt.sid && attempt.trackingAvailable!==false)void track(action,attempt);
 else uncertain(action,attempt);
}
function uncertain(action,attempt){
 const node=statusNode(action);
 node.textContent=attempt.sid
  ? 'Cerere acceptată. Starea apelului nu este disponibilă. ID: '+attempt.sid
  : 'Rezultat necunoscut. Telefonul poate suna deja. Nu repeta apelul.';
 const recover=document.createElement('button');
 recover.type='button';
 const canPoll=attempt.sid && attempt.trackingAvailable!==false;
 recover.textContent=canPoll?'Verifică din nou starea':'Am verificat istoricul și destinatarul';
 recover.onclick=()=>{
  if(pending.get(attemptKey(action))!==attempt)return;
  if(canPoll){recover.remove();void track(action,attempt);return}
  if(!window.confirm('Ai confirmat că nu există un apel în curs? Această acțiune doar deblochează formularul.'))return;
  remember(action,null);
  recover.remove();
  void refresh();
 };
 node.append(recover);
}
async function track(action,attempt){
 const current=()=>pending.get(attemptKey(action))===attempt;
 const node=statusNode(action);
 for(let i=0;i<80 && current();i++){
  const label=callStatusLabels[attempt.status]||'Stare indisponibilă';
  node.textContent='Cerere acceptată. '+label+'. ID: '+attempt.sid;
  if(terminalCallStatuses.has(attempt.status)){
   remember(action,null);
   $('#'+action).disabled=false;
   void loadHistory();
   return;
  }
  if(attempt.trackingAvailable===false)break;
  await new Promise(resolve=>setTimeout(resolve,5000));
  if(!current())return;
  try{
   const call=await api('call-status&call='+encodeURIComponent(attempt.sid),null,'GET');
   if(call.sid!==attempt.sid)break;
   attempt.status=call.status;
  }catch{break}
 }
 if(current())uncertain(action,attempt);
}
async function place(action,body){
 const button=$('#'+action),node=statusNode(action);
 if(button.disabled||pending.has(attemptKey(action)))return;
 node.textContent='';
 message('');
 if(!body.consent){message('Confirmă că accepți apelul.');return}
 const attempt={attemptId:crypto.randomUUID()};
 remember(action,attempt);
 button.disabled=true;
 node.textContent='Se trimite cererea de apel.';
 let result;
 try{
  result=await api(action,{...body,attemptId:attempt.attemptId});
 }catch(error){
  if(error.outcome!=='failed'){uncertain(action,attempt);return}
  remember(action,null);
  button.disabled=false;
  node.textContent='Cerere respinsă. '+error.message;
  return;
 }
 if(result.outcome!=='accepted'||!/^CA[a-f0-9]{32}$/i.test(result.sid)){uncertain(action,attempt);return}
 Object.assign(attempt,{sid:result.sid,status:result.status,trackingAvailable:result.trackingAvailable});
 remember(action,attempt);
 if(action==='contact-call')$('#contact-call-form').reset();
 void track(action,attempt);
}
$('#test-call').addEventListener('click',()=>place('test-call',{consent:$('#test-consent').checked,to:phone}));
async function loadHistory(){try{const data=await api('history',null,'GET'),list=$('#history-list');list.replaceChildren();if(!data.calls.length){const empty=document.createElement('p');empty.textContent='Niciun apel încă.';list.append(empty);return}for(const call of data.calls){const row=document.createElement('div');row.className='history-row';const label=document.createElement('span');label.textContent=`${call.to||call.sid} · ${callStatusLabels[call.status]||'Stare indisponibilă'}${call.duration?' · '+call.duration+'s':''}`;const button=document.createElement('button');button.textContent='Înregistrări';button.onclick=()=>showRecordings(call.sid,row);row.append(label,button);list.append(row)}}catch(error){message(error.message)}}
async function showRecordings(callSid,row){try{const result=await api('recordings&call='+encodeURIComponent(callSid),null,'GET');if(row.nextElementSibling?.classList.contains('recording-actions'))row.nextElementSibling.remove();const recordings=result.recordings.filter(r=>r.status==='completed');if(!recordings.length){message('Înregistrarea este în curs de procesare sau nu este disponibilă.');return}const actions=document.createElement('div');actions.className='recording-actions';for(const recording of recordings){const play=document.createElement('button');play.type='button';play.textContent='Ascultă';play.onclick=()=>playRecording(recording.sid,actions);const remove=document.createElement('button');remove.type='button';remove.textContent='Șterge definitiv';remove.onclick=async()=>{if(!window.confirm('Ștergi definitiv această înregistrare?'))return;remove.disabled=true;try{await api('delete-recording',{recording:recording.sid});actions.querySelector('audio')?.remove();play.remove();remove.remove();message('Înregistrarea a fost ștearsă.',true)}catch(error){message(error.message);remove.disabled=false}};actions.append(play,remove)}row.after(actions)}catch(error){message(error.message)}}
async function playRecording(sid,actions){try{const response=await fetch('/api/studio?action=audio&recording='+encodeURIComponent(sid),{credentials:'same-origin'});if(!response.ok)throw new Error('Înregistrarea nu s-a încărcat.');const url=URL.createObjectURL(await response.blob());actions.querySelector('audio')?.remove();const audio=document.createElement('audio');audio.controls=true;audio.src=url;audio.className='history-audio';audio.onended=()=>URL.revokeObjectURL(url);actions.append(audio)}catch(error){message(error.message)}}
$('#refresh-history').addEventListener('click',loadHistory);
$('#contact-call-form').addEventListener('submit',e=>{
 e.preventDefault();
 const data=Object.fromEntries(new FormData(e.currentTarget));
 return place('contact-call',{contact:data.contact,to:data.to,consent:$('#contact-consent').checked});
});
$('#opt-out-form').addEventListener('submit',async e=>{const target=e.currentTarget;e.preventDefault();const to=$('#opt-out-number').value.trim();try{await api('opt-out',{to});message('Numărul '+to+' a fost exclus din apelurile acestui cont.',true);target.reset()}catch(error){message(error.message)}});
$('#logout').addEventListener('click',async()=>{try{await api('logout',{});if(typeof BroadcastChannel==='function'){const c=new BroadcastChannel('masscall-studio-logout');c.postMessage('logout');c.close()}location.href='/workspace'}catch(error){message(error.message)}});
function showWorkspacePreview(){
 message('Mod de probă · Fără SMS, apeluri sau plăți.',true);
 $('#try-workspace').hidden=false;
 $('.studio-heading h1').textContent='Prima ta conversație';
 $('.studio-heading p').textContent='Alege un obiectiv și adaptează exemplul. Îl poți testa în text.';
 const questions=[
  'Mai este potrivită ora 10 pentru programarea de mâine?',
  'Ce alt interval ar fi potrivit pentru vizita de joi?',
  'Cum a decurs livrarea comenzii tale?'
 ];
 const form=$('#try-form'), scenario=$('#try-case'), question=$('#try-question');
 $('#try-next').addEventListener('click',()=>{
  try{
   sessionStorage.setItem('masscall:example',JSON.stringify({
    opening:$('#try-result').textContent,scenario:scenario.selectedIndex,
    objective:scenario.selectedOptions[0].textContent
   }));
  }catch{/* The simulator still works without browser storage. */}
 });
 const fields=[$('#try-company'),question];
 form.noValidate=true;
 function mark(field,invalid){
  field.setAttribute('aria-invalid',String(invalid));
  if(invalid)field.setAttribute('aria-describedby',field.dataset.error);
  else field.removeAttribute('aria-describedby');
  document.getElementById(field.dataset.error).hidden=!invalid;
 }
 form.addEventListener('input',event=>{
  if(fields.includes(event.target)&&event.target.value.trim())mark(event.target,false);
 });
 const fillQuestion=()=>{question.value=questions[scenario.selectedIndex];mark(question,false)};
 scenario.addEventListener('change',fillQuestion);
 fillQuestion();
 form.addEventListener('input',()=>{
  $('#try-result').textContent='Verifică din nou scenariul pentru a vedea modificările.';
  $('#try-next').hidden=true;
 });
 form.addEventListener('submit',event=>{
  event.preventDefault();
  const company=$('#try-company').value.trim(),opening=question.value.trim();
  for(const field of fields)mark(field,!field.value.trim());
  const invalid=fields.find(field=>!field.value.trim());
  if(invalid){invalid.focus();return}
  message('Exemplu local · Nu am inițiat niciun apel.',true);
  $('#try-result').textContent='Sunt Andreea, agentul AI al lui Vico. Te sun din partea companiei '+company+'. '+opening;
  window.masscallLocal?.('preview_created');
  $('#try-next').hidden=false;
  $('#try-result').focus();
 });
}
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
if(new URLSearchParams(location.search).get("practice")==="1")showWorkspacePreview();
else load();
