const $=s=>document.querySelector(s);let phone='',widgetId;
function message(text,ok=false){$('#studio-message').textContent=text;$('#studio-message').classList.toggle('ok',ok)}
function phoneValue(){const digits=$('#login-phone').value.replace(/\D/g,'');return digits.startsWith('40')?'+'+digits:digits.startsWith('0')?'+4'+digits:'+40'+digits}
async function api(action,body,method='POST'){const r=await fetch('/api/studio?action='+action,{method,credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});const data=await r.json();if(!r.ok)throw new Error(data.error||'Cererea nu a reușit.');return data}
function show(section){for(const id of ['login-section','billing-section','agent-section'])$('#'+id).hidden=id!==section;$('#logout').hidden=section==='login-section';if(section!=='login-section')loadHistory()}
function fillAgent(a){const form=$('#studio-agent-form');for(const [key,value] of Object.entries(a)){const control=form.elements.namedItem(key);if(control)control.value=value}preview()}
function preview(){const data=Object.fromEntries(new FormData($('#studio-agent-form')));$('#preview-name').textContent=data.name||'Agentul tău';$('#preview-goal').textContent=data.goal||'Obiectivul apelului apare aici.';$('#preview-introduction').textContent=(data.introduction||'Prezentarea agentului apare aici.').replaceAll('{agent_name}',data.name||'agent').replaceAll('{company_name}',data.company||'compania ta')}
async function refresh(){try{const me=await api('me',null,'GET');phone=me.phone;$('#test-number').textContent=phone;$('#business-number-status').textContent=me.number?'Numărul companiei: '+me.number:'Un număr dedicat va apărea aici după alocare.';$('#contact-call').disabled=!me.number||!me.callsEnabled;
 $('#test-call').disabled=!me.callsEnabled;
 $('#workspace-state').hidden=false;
 $('#workspace-state').textContent='Cont ••• '+me.phone.slice(-4)+' · '+(me.active?'Premium activ':'Abonament inactiv')+(me.callsEnabled?'':' · Apelurile sunt dezactivate');
 $('#restore-billing').hidden=!me.hasCustomer;
 $('#checkout').hidden=me.needsPayment;
 const history=$('.history');if(me.active){$('#agent-section').append(history);fillAgent(me.agent);show('agent-section')}else{$('#billing-section').append(history);show('billing-section')}}catch(error){show('login-section');if(!error.message.includes('Autentifică'))message(error.message)}}
async function load(){try{const cfg=await api('config',null,'GET');if(!cfg.enabled){showWorkspacePreview();return}await refresh();if(!$('#login-section').hidden){const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.onload=()=>{widgetId=window.turnstile.render('#login-turnstile',{sitekey:cfg.turnstileSiteKey})};document.head.append(script)}const sessionId=new URL(location.href).searchParams.get('session_id');if(sessionId){await api('checkout-complete',{sessionId});history.replaceState(null,'','/workspace');message('Abonamentul este activ. Configurează agentul tău.',true);await refresh()}}catch(error){message(error.message)}}
$('#login-form').addEventListener('submit',async e=>{const target=e.currentTarget;e.preventDefault();const number=phoneValue();if(!/^\+407\d{8}$/.test(number)){message('Introdu un număr mobil din România.');return}const challenge=window.turnstile?.getResponse(widgetId);if(!challenge){message('Completează verificarea de securitate.');return}const button=target.querySelector('button');button.disabled=true;try{await api('login-start',{phone:number,challenge});phone=number;$('#login-form').hidden=true;$('#login-code-form').hidden=false;message('Codul a fost trimis la '+number+'.',true)}catch(error){message(error.message);window.turnstile?.reset(widgetId)}finally{button.disabled=false}});
$('#login-code-form').addEventListener('submit',async e=>{const target=e.currentTarget;e.preventDefault();const button=target.querySelector('button');button.disabled=true;try{await api('login-check',{phone,code:$('#login-code').value});message('Te-ai autentificat.',true);await refresh()}catch(error){message(error.message)}finally{button.disabled=false}});
$('#checkout').addEventListener('click',async e=>{const target=e.currentTarget;target.disabled=true;try{const data=await api('checkout',{});location.href=data.url}catch(error){message(error.message);target.disabled=false}});
$('#studio-agent-form').addEventListener('input',preview);
$('#studio-agent-form').addEventListener('submit',async e=>{const target=e.currentTarget;e.preventDefault();const button=target.querySelector('button[type=submit]');button.disabled=true;try{const agent=Object.fromEntries(new FormData(e.currentTarget));await api('agent',{agent});message('Agentul a fost salvat.',true)}catch(error){message(error.message)}finally{button.disabled=false}});
$('#test-call').addEventListener('click',async e=>{const target=e.currentTarget;if(!$('#test-consent').checked){message('Confirmă că accepți apelul și înregistrarea.');return}target.disabled=true;try{const result=await api('test-call',{consent:true,recordingConsent:true});$('#test-status').textContent='Apel solicitat. Răspunde la '+phone+'. ID: '+result.sid;message('Apelul de test înregistrat a fost pornit.',true)}catch(error){message(error.message)}finally{target.disabled=false}});
async function loadHistory(){try{const data=await api('history',null,'GET'),list=$('#history-list');list.replaceChildren();if(!data.calls.length){const empty=document.createElement('p');empty.textContent='Niciun apel încă.';list.append(empty);return}for(const call of data.calls){const row=document.createElement('div');row.className='history-row';const label=document.createElement('span');label.textContent=`${call.to} · ${call.status} · ${call.duration}s`;const button=document.createElement('button');button.textContent='Înregistrări';button.onclick=()=>showRecordings(call.sid,row);row.append(label,button);list.append(row)}}catch(error){message(error.message)}}
async function showRecordings(callSid,row){try{const result=await api('recordings&call='+encodeURIComponent(callSid),null,'GET');if(row.nextElementSibling?.classList.contains('recording-actions'))row.nextElementSibling.remove();const recordings=result.recordings.filter(r=>r.status==='completed');if(!recordings.length){message('Înregistrarea este în curs de procesare sau nu este disponibilă.');return}const actions=document.createElement('div');actions.className='recording-actions';for(const recording of recordings){const play=document.createElement('button');play.type='button';play.textContent='Ascultă';play.onclick=()=>playRecording(recording.sid,actions);const remove=document.createElement('button');remove.type='button';remove.textContent='Șterge definitiv';remove.onclick=async()=>{if(!window.confirm('Ștergi definitiv această înregistrare?'))return;remove.disabled=true;try{await api('delete-recording',{recording:recording.sid});actions.querySelector('audio')?.remove();play.remove();remove.remove();message('Înregistrarea a fost ștearsă.',true)}catch(error){message(error.message);remove.disabled=false}};actions.append(play,remove)}row.after(actions)}catch(error){message(error.message)}}
async function playRecording(sid,actions){try{const response=await fetch('/api/studio?action=audio&recording='+encodeURIComponent(sid),{credentials:'same-origin'});if(!response.ok)throw new Error('Înregistrarea nu s-a încărcat.');const url=URL.createObjectURL(await response.blob());actions.querySelector('audio')?.remove();const audio=document.createElement('audio');audio.controls=true;audio.src=url;audio.className='history-audio';audio.onended=()=>URL.revokeObjectURL(url);actions.append(audio)}catch(error){message(error.message)}}
$('#refresh-history').addEventListener('click',loadHistory);
$('#billing-portal').addEventListener('click',async e=>{const target=e.currentTarget;target.disabled=true;try{const data=await api('billing-portal',{});location.href=data.url}catch(error){message(error.message);target.disabled=false}});
$('#contact-call-form').addEventListener('submit',async e=>{const target=e.currentTarget;e.preventDefault();const button=$('#contact-call');button.disabled=true;try{const data=Object.fromEntries(new FormData(e.currentTarget));const result=await api('contact-call',{contact:data.contact,to:data.to,consent:$('#contact-consent').checked,recordingConsent:$('#contact-recording-consent').checked});message('Apelul a fost solicitat. ID: '+result.sid,true);target.reset();loadHistory()}catch(error){message(error.message)}finally{button.disabled=false}});
$('#opt-out-form').addEventListener('submit',async e=>{const target=e.currentTarget;e.preventDefault();const to=$('#opt-out-number').value.trim();try{await api('opt-out',{to});message('Numărul '+to+' a fost adăugat pe lista de excludere.',true);target.reset()}catch(error){message(error.message)}});
$('#logout').addEventListener('click',async()=>{try{await api('logout',{});location.href='/workspace'}catch(error){message(error.message)}});
function showWorkspacePreview(){
 message('Mod de probă · Fără SMS, apeluri sau plăți.',true);
 $('#try-workspace').hidden=false;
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
 const fillQuestion=()=>{question.value=questions[scenario.selectedIndex]};
 scenario.addEventListener('change',fillQuestion);
 fillQuestion();
 form.addEventListener('input',()=>{
  $('#try-result').textContent='Verifică din nou scenariul pentru a vedea modificările.';
  $('#try-next').hidden=true;
 });
 form.addEventListener('submit',event=>{
  event.preventDefault();
  const company=$('#try-company').value.trim(),opening=question.value.trim();
  if(!company||!opening){message('Completează compania și întrebarea.');return}
  message('Exemplu local · Nu am inițiat niciun apel.',true);
  $('#try-result').textContent='Sunt Andreea, agentul AI al lui Vico. Te sun din partea companiei '+company+'. '+opening;
  $('#try-next').hidden=false;
  $('#try-next').focus();
 });
}
$('#restore-billing').onclick=()=>$('#billing-portal').click();
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
load();
