import {showInsight} from './insights.js';
const $=selector=>document.querySelector(selector);
const message=(text,ok=false)=>{const el=$('#demo-message');el.textContent=text;el.classList.toggle('success',ok)};
const form=$('#demo-form'),codeForm=$('#code-form');let revision=0,currentPhone='',requestId='',statusTimer,widgetId,challengeRequired=false;
function phoneValue(){const digits=$('#phone').value.replace(/\D/g,'');return digits.startsWith('40')?'+'+digits:digits.startsWith('0')?'+4'+digits:'+40'+digits}
async function api(action,body){const r=await fetch('/api/demo?action='+action,{method:'POST',signal:AbortSignal.timeout(60000),headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();if(!r.ok||data.outcome==='failed'||data.outcome==='unknown')throw Object.assign(new Error(data.error||'Cererea nu a reușit.'),{outcome:data.outcome||(r.status>=400&&r.status<500&&r.status!==408?'failed':'unknown'),verificationOutcome:data.verificationOutcome,callSubmitted:data.callSubmitted,otpConsumed:data.otpConsumed});return data}
function setBusy(form,busy){form.querySelectorAll('button,input').forEach(el=>el.disabled=busy)}
// Wake the bridge before sending an SMS or consuming its one-time code.
async function waitForBridge(){
 for(let attempt=0;attempt<5;attempt++){
  message(attempt?'Asistentul încă pornește. Mai durează puțin…':'Pregătim asistentul vocal…');
  try{const r=await fetch('/api/demo?action=ready',{signal:AbortSignal.timeout(22000)});if(r.ok&&(await r.json()).ready)return}catch{}
  if(attempt<4)await new Promise(resolve=>setTimeout(resolve,2000));
 }
 throw new Error('Asistentul nu a pornit încă. Încearcă din nou peste un minut; nu am solicitat apelul.');
}
async function load(){try{const r=await fetch('/api/demo?action=config',{signal:AbortSignal.timeout(8000)});const cfg=await r.json();if(!r.ok||typeof cfg.enabled!=='boolean')throw Error();
 if(!cfg.enabled)return;
 switchMode.hidden=false;
 $('#caller-id').textContent=cfg.from?'Sunăm de pe '+cfg.from:'';challengeRequired=!!cfg.turnstileSiteKey;if(!challengeRequired){$('#start-button').disabled=false;return}const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.onload=()=>{widgetId=window.turnstile.render('#turnstile',{sitekey:cfg.turnstileSiteKey});$('#start-button').disabled=false};script.onerror=()=>message('Verificarea de securitate nu s-a încărcat. Reîncarcă pagina.');document.head.append(script)}catch{retry.hidden=false}}
form.addEventListener('submit',async event=>{event.preventDefault();if(dialing||form.hidden||$('#start-button').disabled)return;const version=++revision,phone=phoneValue();if(!/^\+407\d{8}$/.test(phone)){message('Introdu un număr mobil românesc: +407xxxxxxxx.');return}if(!$('#consent').checked){message('Confirmă că dorești să primești apelul.');return}const challenge=window.turnstile?.getResponse?.(widgetId);if(challengeRequired&&!challenge){message('Completează verificarea de securitate.');return}window.masscallLocal?.('free_attempt');switchMode.hidden=true;setBusy(form,true);message('Trimitem codul de verificare...');try{await waitForBridge();if(version!==revision||phone!==phoneValue()||!$('#consent').checked){resetCode();return}message('Trimitem codul de verificare...');const started=await api('start',{phone,consent:true,challenge});if(!/^[A-Za-z0-9_-]{32}$/.test(started.requestId||''))throw Error('Nu am putut confirma trimiterea codului.');requestId=started.requestId;if(version!==revision||phone!==phoneValue()||!$('#consent').checked){resetCode();return}currentPhone=phone;form.hidden=true;codeForm.hidden=false;$('#code').focus();message('Am trimis un cod prin SMS la '+phone+'.',true)}catch(error){message(error.message);window.turnstile?.reset?.(widgetId)}finally{setBusy(form,false);switchMode.hidden=form.hidden}});
let dialing=false;
function resetCode(){
 switchMode.hidden=false;
 $('#consent').checked=false;
 requestId='';currentPhone='';codeForm.hidden=true;form.hidden=false;$('#code').value='';
 window.turnstile?.reset?.(widgetId);
}
function changeDestination(){
 revision++;
 if(dialing||!$('#call-state').hidden)return;
 $('#consent').checked=false;
 $('#code').value='';
 if(currentPhone){resetCode();message('Confirmă noul număr pentru a primi un alt cod.')}
}
$('#phone').addEventListener('input',changeDestination);
$('#phone').addEventListener('change',changeDestination);
function displayCall(title,detail){
 codeForm.hidden=true;$('#call-state').hidden=false;
 $('#call-title').textContent=title;$('#call-detail').textContent=detail;
}
const labels={queued:'Apel în așteptare',initiated:'Se inițiază apelul',ringing:'Telefonul sună','in-progress':'Apel conectat',completed:'Apel încheiat',busy:'Linia este ocupată','no-answer':'Nu s-a răspuns',failed:'Apelul nu a reușit',canceled:'Apel anulat'};
function renderStatus(status){
 const terminal=['completed','busy','no-answer','failed','canceled'].includes(status);
 displayCall(Object.hasOwn(labels,status)?labels[status]:'Verificăm starea apelului',
  terminal?(status==='completed'?'Mulțumim că ai încercat Masscall.':'Poți reveni mai târziu sau ne poți contacta pentru ajutor.'):
  status==='in-progress'?'Conexiunea telefonică este activă.':'Ține telefonul aproape.');
 message('');
 if(terminal)window.masscallLocal?.(status==='completed'?'free_completed':'free_unsuccessful');
 return terminal;
}
codeForm.addEventListener('submit',async event=>{
 event.preventDefault();
 if(dialing||codeForm.hidden)return;
 if(!currentPhone||currentPhone!==phoneValue()||!$('#consent').checked){resetCode();message('Confirmă numărul și solicită un cod nou.');return}
 dialing=true;setBusy(codeForm,true);
 let submitted=false,data;
 try{
  await waitForBridge();
  message('Verificăm codul și pregătim apelul...');
  if(currentPhone!==phoneValue()||!$('#consent').checked){resetCode();return}
  submitted=true;
  data=await api('call',{requestId,phone:currentPhone,code:$('#code').value.trim(),consent:true});
  if(data.outcome!=='accepted'&&!data.token)throw new Error();
 }catch(error){
  if(submitted&&error.verificationOutcome==='unknown'&&error.callSubmitted===false){
   $('#code').value='';requestId='';
   displayCall('Verificare neconfirmată','Nu am inițiat apelul. Nu retrimite codul.');
   message(error.message);
  }else if(submitted&&error.outcome!=='failed'){
   displayCall('Rezultat necunoscut','Telefonul poate suna deja. Nu solicita un alt apel.');
   message('Nu am putut confirma rezultatul cererii.');
  }else if(error.otpConsumed){
   resetCode();message(error.message+' Pentru o nouă încercare solicită un cod nou.');
  }else message(error.message);
  return;
 }finally{dialing=false;setBusy(codeForm,false)}
 if(!renderStatus(data.status)){
  if(data.token&&data.trackingAvailable!==false)poll(data.token);
  else displayCall('Cerere acceptată','Nu putem urmări starea apelului. Nu solicita un alt apel.');
 }
 window.masscallLocal?.('free_verified');
});
$('#change-number').addEventListener('click',()=>{if(!dialing&&!codeForm.hidden){resetCode();message('')}});
function poll(token){
 let attempts=0;
 const check=async()=>{
  let status;
  try{
   const r=await fetch('/api/demo?action=status&token='+encodeURIComponent(token),{signal:AbortSignal.timeout(10000),cache:'no-store'});
   if(r.ok)status=(await r.json()).status;
  }catch{}
  if(Object.hasOwn(labels,status)){
   if(renderStatus(status))return;
  }else displayCall('Stare necunoscută','Verificăm din nou starea apelului. Nu solicita un alt apel.');
  if(++attempts<35){statusTimer=setTimeout(check,4000);return}
  displayCall('Stare necunoscută','Monitorizarea s-a oprit. Nu solicita un alt apel.');
  const retry=document.createElement('button');
  retry.type='button';retry.textContent='Verifică din nou starea';
  retry.addEventListener('click',()=>{retry.remove();message('Verificăm starea apelului…');poll(token)},{once:true});
  $('#call-state').append(retry);
 };
 clearTimeout(statusTimer);statusTimer=setTimeout(check,4000);
}
const switchMode=document.createElement('button');
const retry=document.createElement('button');
for(const control of [switchMode,retry]){
 control.type='button';
 control.hidden=true;
 control.className='text-button mode-choice';
 $('.demo-card').append(control);
}
retry.textContent='Apel real indisponibil · Verifică din nou';
retry.onclick=()=>{retry.hidden=true;load()};
switchMode.textContent='Preferi un apel real? Vezi pașii';

document.body.classList.add('example-mode');
const box=document.createElement('div');
  box.className='sample';
  box.innerHTML=`
    <p class="sample-opening"><strong>Andreea · Agent AI</strong>Sunt Andreea, agentul AI al lui Vico. Te sun pentru programarea de mâine, de la ora 10. Poți ajunge?</p>
    <div role="group" aria-label="Alege un răspuns">
      <button type="button" aria-pressed="false">Da, confirm.</button>
      <button type="button" aria-pressed="false">Aș prefera altă oră.</button>
      <button type="button" aria-pressed="false">Nu mă mai sunați.</button>
    </div>
    <p role="status" aria-live="polite"></p>
    <div class="sample-outcome" aria-live="polite"></div>
    <div class="sample-actions">
      <a class="example-next" href="/workspace?practice=1">Personalizează conversația <span aria-hidden="true">→</span></a>
      <a href="/simulator.html">Vezi cele 5 scenarii</a>
    </div>`;
  const answers=[
    'Mulțumesc pentru confirmare. Ne vedem mâine la ora 10. O zi bună!',
    'Sigur. Ce interval ți s-ar potrivi? Un coleg va verifica disponibilitatea.',
    'Înțeleg. Îmi pare rău pentru deranj. Închei apelul acum.'
  ];
  const options=box.querySelectorAll('button');
  options.forEach((button,index)=>button.addEventListener('click',()=>{
    options.forEach(option=>option.setAttribute('aria-pressed',String(option===button)));
    box.querySelector('[role=status]').textContent='Andreea · '+answers[index];
    window.masscallLocal?.('sample');
    showInsight(box.querySelector('.sample-outcome'),[{role:'caller',text:button.textContent}]);
  }));
form.before(box);
switchMode.onclick=()=>{
 const real=form.hidden;
 box.hidden=real;
 form.hidden=!real;
 $('.card-foot').hidden=!real;
 $('#demo-badge').textContent=real?'APEL REAL':'DEMO TEXT';
 $('.card-index').textContent=real?'01 / TELEFON':'01 / PROGRAMARE';
 $('.demo-card h2').textContent=real?'Primește un apel real':'Cum ai răspunde?';
 $('.card-intro').textContent=real?'Andreea, agentul AI al lui Vico, te va suna pe numărul verificat.':'Alege o replică prestabilită. Fără cont, apeluri sau costuri.';
 switchMode.textContent=real?'Revino la demonstrația text':'Preferi un apel real? Vezi pașii';
 $('#consent').checked=false;
 message('');
 (real?$('#phone'):options[0]).focus();
};
load();
