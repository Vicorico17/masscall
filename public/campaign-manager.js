const usd=cents=>new Intl.NumberFormat('ro-RO',{style:'currency',currency:'USD'}).format(cents/100);

export function mountCampaigns(form,token){
 if(!form||form.querySelector('[name=budgetCents]'))return;
 const submit=form.querySelector('button[type=submit]');
 const available=!submit.disabled;
 submit.disabled=true;
 form.querySelector('.campaign-confirm').insertAdjacentHTML('beforebegin',`
  <div class="form-grid">
   <div class="field"><label for="campaign-budget">Buget estimat · cenți USD</label>
    <input id="campaign-budget" type="number" min="100" max="2000" step="1" name="budgetCents" required value="500"></div>
   <div class="field"><label for="campaign-reserve">Rezervă per apel · cenți USD</label>
    <input id="campaign-reserve" type="number" min="100" max="2000" step="1" name="reserveCents" required value="100"></div>
  </div>
  <div class="field"><label for="bridge-retries">Reîncercări înainte de apel dacă serviciul vocal nu răspunde</label>
   <select id="bridge-retries" name="bridgeRetries"><option value="0">Niciuna</option><option value="1">O dată, după un minut</option><option value="2" selected>Două, după 1 și 2 minute</option><option value="3">Trei, după 1, 2 și 4 minute</option></select>
   <small>Fiecare persoană este apelată o singură dată. Estimarea limitează numărul de apeluri. Costul facturat de furnizori poate fi mai mare.</small>
   <strong data-estimate role="status"></strong>
   <small data-access role="status">Verificăm accesul la apeluri…</small>
  </div>`);
 const access=form.querySelector('[data-access]');
 function update(){
  const {budgetCents,reserveCents,runAt}=form.elements;
  const count=form.querySelectorAll('[name=recipient]:checked').length;
  const estimate=count*reserveCents.valueAsNumber;
  const over=estimate>budgetCents.valueAsNumber;
  budgetCents.setCustomValidity(over?'Mărește bugetul sau selectează mai puține persoane.':'');
  const date=new Date(runAt.value);
  const local=Number.isFinite(date.getTime())?' · Ora solicitată în București '+date.toLocaleString('ro-RO',{timeZone:'Europe/Bucharest'}):'';
  form.querySelector('[data-estimate]').textContent=Number.isFinite(estimate)&&Number.isFinite(budgetCents.valueAsNumber)
   ?count+' contacte · '+usd(estimate)+' din '+usd(budgetCents.valueAsNumber)+(over?' · Buget insuficient':'')+local
   :'Completează bugetul și rezerva.';
 }
 form.addEventListener('input',update);
 form.addEventListener('change',()=>queueMicrotask(update));
 update();
 let ready=false;
 form.addEventListener('submit',event=>{
  if(!ready){event.preventDefault();event.stopImmediatePropagation()}
 },true);
 fetch('/api/telephony?action=engine-config',{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)})
  .then(async response=>{
   if(!response.ok)throw new Error();
   ready=available&&(await response.json()).callsEnabled===true;
   submit.disabled=!ready;
   access.textContent=ready?'Programarea este activă.':'Programarea este dezactivată. Poți calcula o estimare.';
  }).catch(()=>{access.textContent='Verificarea a eșuat. Reîncarcă pagina înainte de programare.'});
}
