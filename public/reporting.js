const $ = selector => document.querySelector(selector);
const labels = new Map(Object.entries({
  visit:'Vizite', sample:'Exemple testate', tour:'Tururi terminate',
  agent_activated:'Agenți activați', paid:'Primele abonamente plătite',
  call_completed:'Apeluri încheiate', call_unsuccessful:'Apeluri fără succes'
}));
async function request(url, options = {}) {
  const res = await fetch(url, {credentials:'same-origin', cache:'no-store', redirect:'error', ...options});
  if(res.status===401)clearPrivate();
  if (!res.ok) throw res.status;
  return res.json();
}
function warning(status) {
  if (status === 401) return 'Autentifică-te din nou.';
  if (status === 403) return 'Nu ai acces la această secțiune.';
  if (status === 404) return 'Înregistrarea nu este disponibilă.';
  if (status === 409) return 'Evaluarea s-a modificat. Caută din nou apelul înainte de editare.';
  return 'Date indisponibile. Verifică din nou înainte de a repeta operațiunea.';
}
function append(parent, tag, value) {
  const el = document.createElement(tag);
  el.textContent = value;
  parent.append(el);
  return el;
}
function clearReport() {
  $('#report').hidden = true;
  $('dl').replaceChildren();
  $('tbody').replaceChildren();
}
async function refresh() {
  clearReport();
  $('#refresh').disabled = true;
  $('#status').textContent = 'Se încarcă…';
  try {
    const {rows, asOf} = await request('/api/reporting');
    const time = new Intl.DateTimeFormat('ro-RO', {dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}).format(new Date(asOf));
    const totals = new Map();
    for (const {day, bucket, event, n} of rows) {
      if (!labels.has(event) || !Number.isSafeInteger(n) || n < 0) throw Error();
      totals.set(event, (totals.get(event) || 0) + n);
      const tr = append($('tbody'), 'tr', '');
      for (const item of [day, bucket, labels.get(event), n]) append(tr, 'td', item);
    }
    for (const [event, title] of labels) {
      const card = append($('dl'), 'div', '');
      append(card, 'dt', title);
      append(card, 'dd', totals.get(event) ?? '—');
    }
    $('#report').hidden = !rows.length;
    $('#status').textContent = 'Actualizat la ' + time + ' UTC. ' +
      (rows.length ? 'Liniuța indică lipsa înregistrărilor.' : 'Nu există înregistrări în acest interval.');
  } catch (e) { clearReport(); $('#status').textContent = warning(e); }
  finally { $('#refresh').disabled = false; }
}
let generation = 0, version = 0;
const logoutSignal=typeof BroadcastChannel==='function'?new BroadcastChannel('masscall-studio-logout'):null;
function clearPrivate(){
 clearReport();resetReview();$('#call').replaceChildren();
 $('details').open=false;
 $('#status').textContent=warning(401);
}
if(logoutSignal)logoutSignal.onmessage=clearPrivate;
$('#logout').onclick=async()=>{
 clearPrivate();
 try {
  await request('/api/studio?action=logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  logoutSignal?.postMessage('logout');
  $('#status').textContent='Te-ai deconectat.';
 }catch{ $('#status').textContent='Deconectarea nu a fost confirmată.'; }
};
function resetReview() {
  generation++;
  $('#edit').reset();
  $('#edit').hidden = true;
  $('#message').textContent = '';
  version = 0;
}
async function review(event) {
  event.preventDefault();
  const saving = event.currentTarget.id === 'edit';
  if (!saving) resetReview();
  const current = ++generation;
  const call = $('#call').value.trim();
  const body = JSON.stringify({result:$('#result').value,notes:$('#notes').value,version});
  const controls = $('details').querySelectorAll('input,button,select,textarea');
  controls.forEach(el => el.disabled = true);
  $('#message').textContent = 'Se procesează…';
  try {
    const data = await request('/api/reviews?call=' + encodeURIComponent(call),
      saving ? {method:'PUT',headers:{'Content-Type':'application/json'},body} : {});
    if (generation !== current) return;
    if (data.review) {
      version = data.review.version;
      $('#result').value = data.review.result;
      $('#notes').value = data.review.notes;
    }
    $('#message').textContent = saving ? 'Evaluare salvată.' : data.review ? 'Evaluare găsită.' : 'Apel fără evaluare.';
    $('#edit').hidden = false;
  } catch (e) {
    if (generation !== current) return;
    resetReview();
    $('#message').textContent = warning(e);
  } finally { controls.forEach(el => el.disabled = false); }
}
$('#refresh').onclick = refresh;
$('#search').onsubmit = $('#edit').onsubmit = review;
$('#call').oninput = resetReview;
$('details').ontoggle = async () => {
  resetReview();
  $('#call').replaceChildren();
  if (!$('details').open) return;
  const current=generation;
  try {
    const {calls}=await request('/api/reviews');
    if(current!==generation)return;
    calls.forEach((ref,i)=>append($('#call'),'option','Apel '+(i+1)+' · '+ref.slice(-8)).value=ref);
    if(!calls.length)$('#message').textContent='Nu există apeluri disponibile.';
  } catch(e) { if(current===generation)$('#message').textContent=warning(e); }
};
// Never leave private content visible indefinitely after session expiry.
async function revalidate(){
 if(document.hidden||!$('details').open)return;
 const ref=$('#call').value;
 try {
  const {calls}=await request('/api/reviews');
  if(ref&&!calls.includes(ref))clearPrivate();
 } catch { clearPrivate(); }
}
document.addEventListener('visibilitychange',revalidate);
setInterval(revalidate,30000);
window.addEventListener('pagehide', () => { clearReport(); resetReview(); $('#call').replaceChildren(); });
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
refresh();
