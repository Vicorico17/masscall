import {showInsight} from './insights.js';
const $=selector=>document.querySelector(selector);
const message=(text,ok=false)=>{const el=$('#demo-message');el.textContent=text;el.classList.toggle('success',ok)};
const form=$('#demo-form'),codeForm=$('#code-form');let currentPhone='',statusTimer,widgetId,challengeRequired=false;
function phoneValue(){const digits=$('#phone').value.replace(/\D/g,'');return digits.startsWith('40')?'+'+digits:digits.startsWith('0')?'+4'+digits:'+40'+digits}
async function api(action,body){const r=await fetch('/api/demo?action='+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw new Error(data.error||'Cererea nu a reușit.');return data}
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
async function load(){try{const r=await fetch('/api/demo?action=config',{signal:AbortSignal.timeout(8000)});const cfg=await r.json();if(!r.ok||cfg.enabled!==true){showExample();return}$('#demo-badge').innerHTML='<i></i> DEMO LIVE';$('#caller-id').textContent=cfg.from?'Sunăm de pe '+cfg.from:'';challengeRequired=!!cfg.turnstileSiteKey;if(!challengeRequired){$('#start-button').disabled=false;return}const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.onload=()=>{widgetId=window.turnstile.render('#turnstile',{sitekey:cfg.turnstileSiteKey});$('#start-button').disabled=false};script.onerror=()=>message('Verificarea de securitate nu s-a încărcat. Reîncarcă pagina.');document.head.append(script)}catch{showExample()}}
form.addEventListener('submit',async event=>{event.preventDefault();const phone=phoneValue();if(!/^\+407\d{8}$/.test(phone)){message('Introdu un număr mobil românesc: +407xxxxxxxx.');return}if(!$('#consent').checked){message('Confirmă că dorești să primești apelul.');return}const challenge=window.turnstile?.getResponse?.(widgetId);if(challengeRequired&&!challenge){message('Completează verificarea de securitate.');return}setBusy(form,true);message('Trimitem codul de verificare...');try{await waitForBridge();message('Trimitem codul de verificare...');await api('start',{phone,consent:true,challenge});currentPhone=phone;form.hidden=true;codeForm.hidden=false;$('#code').focus();message('Am trimis un cod prin SMS la '+phone+'.',true)}catch(error){message(error.message);window.turnstile?.reset?.(widgetId)}finally{setBusy(form,false)}});
codeForm.addEventListener('submit',async event=>{event.preventDefault();const code=$('#code').value.trim();setBusy(codeForm,true);message('Verificăm codul și pregătim apelul...');try{await waitForBridge();message('Verificăm codul și pregătim apelul...');const data=await api('call',{phone:currentPhone,code,consent:true});codeForm.hidden=true;$('#call-state').hidden=false;$('#call-title').textContent='Te sunăm acum';$('#call-detail').textContent='Ține telefonul aproape și răspunde la apel.';message('Apelul a fost solicitat.',true);poll(data.token)}catch(error){message(error.message)}finally{setBusy(codeForm,false)}});
$('#change-number').addEventListener('click',()=>{currentPhone='';codeForm.hidden=true;form.hidden=false;$('#code').value='';window.turnstile?.reset?.(widgetId);message('')});
function poll(token){clearInterval(statusTimer);let attempts=0;statusTimer=setInterval(async()=>{if(++attempts>35){clearInterval(statusTimer);return}try{const r=await fetch('/api/demo?action=status&token='+encodeURIComponent(token));if(!r.ok)return;const data=await r.json();const labels={queued:'Pregătim apelul',ringing:'Telefonul sună', 'in-progress':'Conversația este în desfășurare',completed:'Apel încheiat',busy:'Linia este ocupată','no-answer':'Nu s-a răspuns',failed:'Apelul nu a reușit',canceled:'Apel anulat'};$('#call-title').textContent=labels[data.status]||'Verificăm apelul';if(['completed','busy','no-answer','failed','canceled'].includes(data.status)){clearInterval(statusTimer);$('#call-detail').textContent=data.status==='completed'?'Mulțumim că ai încercat Masscall.':'Poți reveni mai târziu sau ne poți contacta pentru ajutor.'}}catch{}},4000)}
document.body.classList.add('example-mode');
load();
function showExample(){
  setBusy(form,true);
  message('Apelurile sunt temporar indisponibile.');
  $('#demo-badge').textContent='DEMO VOCAL';
  const fallback=document.createElement('button');
  fallback.type='button';
  fallback.className='text-button';
  fallback.textContent='Încearcă în text';
  $('.demo-card').append(fallback);
  fallback.onclick=()=>{
  fallback.remove();
  for(const item of form.children) item.hidden=true;
  $('.card-foot').hidden=true;
  document.body.classList.add('example-mode');
  $('.card-index').textContent='01 / PROGRAMARE';
  $('#demo-badge').textContent='DEMO TEXT';
  $('.lede').textContent='Testează o conversație cu Andreea, apoi pregătește un agent pentru compania ta.';
  $('.hero-jump').firstChild.textContent='Creează un agent ';
  $('.hero-jump').href='/workspace';
  $('.demo-card h2').textContent='Cum ai răspunde?';
  $('.card-intro').textContent='Alege o replică. Fără cont, număr de telefon sau costuri.';
  const box=document.createElement('div');
  box.className='sample';
  box.innerHTML=`
    <p class="sample-opening"><strong>Andreea · Agent AI</strong>Sunt Andreea, asistent AI. Te sun pentru programarea de mâine, de la ora 10. Poți ajunge?</p>
    <div role="group" aria-label="Alege un răspuns">
      <button type="button" aria-pressed="false">Da, confirm.</button>
      <button type="button" aria-pressed="false">Aș prefera altă oră.</button>
      <button type="button" aria-pressed="false">Nu mă mai sunați.</button>
    </div>
    <p role="status" aria-live="polite"></p>
    <div class="sample-outcome" aria-live="polite"></div>
    <div class="sample-actions">
      <a class="example-next" href="/simulator.html">Testează 5 scenarii <span aria-hidden="true">↗</span></a>
      <a href="/workspace">Creează un agent <span aria-hidden="true">↗</span></a>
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
    showInsight(box.querySelector('.sample-outcome'),[{role:'caller',text:button.textContent}]);
  }));
  form.append(box);
  message('Exemplu cu răspunsuri prestabilite. Nu se inițiază apeluri.',true);
  };
}
