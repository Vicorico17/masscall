import {labels} from './metrics.js';

const steps=['visit','sample','tour','preview_created','scenario_checked','free_attempt'];
const feedback={feedback_helpful:'Util',feedback_unclear:'Neclar',feedback_irrelevant:'Nerelevant'};
const fmt=n=>n.toLocaleString('ro-RO');
const pct=(n,total)=>total?(n/total).toLocaleString('ro-RO',{style:'percent',maximumFractionDigits:1}):'—';
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function add(map,key,event,n){
 if(!map.has(key))map.set(key,{});
 const group=map.get(key);
 group[event]=(group[event]||0)+n;
}

function table(title,caption,groups){
 const entries=[...groups].sort(([a,x],[b,y])=>(y.visit||0)-(x.visit||0)||a.localeCompare(b));
 if(title==='Activitate zilnică')entries.sort(([a],[b])=>b.localeCompare(a));
 return `<section><h2>${title}</h2><p>${caption}</p>
 ${!entries.length?'<p>Nu există activitate în acest interval.</p>':`
 <div class="scroll" tabindex="0" role="region" aria-label="${title}">
 <table><caption class="sr">${title}</caption><thead><tr><th scope="col">${title==='Activitate zilnică'?'Data UTC':'Sursă / mediu / campanie'}</th>
 ${['Vizite','Exemple','Tururi finalizate','Configurări','Verificări','Încercări gratuite'].map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead>
 <tbody>${entries.map(([key,row])=>`<tr><th scope="row">${escape(key)}</th>${steps.map(k=>`<td>${fmt(row[k]||0)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`}
 </section>`;
}

export function renderReport(rows,generatedAt){
 const days=new Map(),sources=new Map(),totals=new Map();
 for(const {day,bucket,event,n} of rows){
  if(!(steps.includes(event)||Object.hasOwn(feedback,event))||!Number.isSafeInteger(n)||n<1)continue;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^([a-z]+\/){2}[a-z]+$/.test(bucket))continue;
  add(totals,'all',event,n);
  if(steps.includes(event)){
   add(days,day,event,n);
   add(sources,bucket,event,n);
  }
 }
 const count=k=>totals.get('all')?.[k]||0;
 const votes=Object.keys(feedback).reduce((sum,k)=>sum+count(k),0);
 const max=Math.max(1,...steps.map(count));
 const stats=[['Vizite',count('visit')],['Tururi finalizate',count('tour')],['Exemple configurate',count('preview_created')],['Evaluări primite',votes]];
 return `<!doctype html><html lang="ro"><head><meta charset="utf-8">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
 <meta name="viewport" content="width=device-width,initial-scale=1"><title>Masscall · Raport local</title>
 <style>
 *{box-sizing:border-box}body{margin:0;background:#f6f3fa;color:#24172f;font:16px/1.5 system-ui,sans-serif}
 main{max-width:1140px;margin:auto;padding:clamp(12px,3vw,36px)}header,section,footer{border-radius:20px;padding:clamp(16px,3vw,28px)}
 header{background:#1b1028;color:#fff}header b{font-size:24px;letter-spacing:-1px}header b span{color:#d7ff3f}
 .tag{font-size:12px;font-weight:800;letter-spacing:.06em;background:#d7ff3f;color:#20132b;border-radius:20px;padding:6px 12px}
 .line{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
 h1,h2,p{margin:0}h1{font-size:clamp(28px,5vw,46px);letter-spacing:-.04em;margin-top:24px;line-height:1.15}h2{font-size:21px}
 p{margin:8px 0 16px;color:#62566d}header p{color:#e3daf1}.stats,.pair{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
 .stats div{padding:14px;background:#352348;border-radius:12px;color:#eee5fa;font-size:14px}.stats strong{display:block;color:white;font-size:30px}
 .pair{grid-template-columns:1fr 1fr}section,footer{margin-top:16px;background:#fff;border:1px solid #e5dfeb;min-width:0}
 .bar{background:#efe8f7;height:8px;border-radius:4px;overflow:hidden;margin:5px 0 13px}.bar i{display:block;height:100%;background:#7633bd}
 .note{background:#f1eafb;color:#442069;padding:12px;border-radius:10px;font-size:15px}
 .scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
 td,th{text-align:right;padding:12px;border-bottom:1px solid #eee8f5}th:first-child{text-align:left;white-space:nowrap}thead{background:#f4eefc}
 .sr{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
 code{overflow-wrap:anywhere;color:#622397}li{margin:6px 0}ol{padding-left:22px}
 @media(max-width:720px){.pair{display:block}.stats{grid-template-columns:1fr 1fr}.stats div{padding:10px}}
 @media print{section,header,footer{break-inside:avoid}.scroll{overflow:visible}td,th{padding:4px;font-size:11px}}
 </style></head><body><main>
 <header><div class="line"><b>masscall<span>.</span></b><span class="tag">PRIVAT · SIMULĂRI LOCALE</span></div>
 <h1>De la prima vizită la testare</h1><p>Ultimele 7 zile UTC, inclusiv azi · Generat la ${escape(generatedAt)}</p>
 <div class="stats">${stats.map(([label,value])=>`<div>${label}<strong>${fmt(value)}</strong></div>`).join('')}</div></header>
 <section><h2>${totals.size?'Cum actualizezi raportul':'Începe primul test'}</h2>
 <ol><li>În dosarul aplicației rulează <code>npm.cmd run preview:aggregate</code>.</li>
 <li>Deschide <code>http://127.0.0.1:3334/tour.html</code>, termină turul și oferă opțional o evaluare.</li>
 <li>În alt terminal rulează <code>npm.cmd run report:local</code> și redeschide raportul.</li></ol></section>
 <div class="pair"><section><h2>Utilizarea aplicației</h2><p>Etape independente. O vizită poate include mai multe etape. Vizitele se pot repeta.</p>
 ${steps.map(k=>`<div class="line"><span>${labels[k]}</span><strong>${fmt(count(k))}</strong></div><div class="bar" aria-hidden="true"><i style="width:${100*count(k)/max}%"></i></div>`).join('')}
 <div class="note">Încercarea gratuită indică o acțiune în interfață. Nu confirmă inițierea unei convorbiri.</div></section>
 <section><h2>Cum a fost turul?</h2><p>Evaluări opționale ale turului scris. Procentele se raportează la evaluările primite.</p>
 ${Object.entries(feedback).map(([k,label])=>`<div class="line"><span>${label}</span><strong>${fmt(count(k))} · ${pct(count(k),votes)}</strong></div><div class="bar" aria-hidden="true"><i style="width:${votes?100*count(k)/votes:0}%"></i></div>`).join('')}
 <div class="note">${!votes?'Fără evaluări. Invită participanții să evalueze turul după ultima replică.':[
 count('feedback_helpful')?'Păstrează exemplele utile și verifică din nou după modificări.':'',
 count('feedback_unclear')?'Clarifică instrucțiunile și verifică unde se blochează participanții.':'',
 count('feedback_irrelevant')?'Testează exemple mai apropiate de activitatea participanților.':''].filter(Boolean).join(' ')}</div></section></div>
 ${table('Surse de trafic','Prima sursă observată în vizită. „direct” indică un parametru absent, iar „other” o valoare în afara listei permise.',sources)}
 ${table('Activitate zilnică','Sunt afișate doar zilele cu activitate măsurată. O etapă poate avea loc după ziua de început a vizitei.',days)}
 <footer><h2>Date reale indisponibile</h2><p>Numărul și starea apelurilor reale, evaluările convorbirilor și plățile verificate nu sunt disponibile în acest raport. Valorile de mai sus provin exclusiv din simulări locale.</p>
 <ul>
 <li><b>Apeluri efectuate și stări verificate</b> · neconectate. Istoricul operatorului afișează cel mult 50 de apeluri. Studio păstrează pentru istoric cel mult 20 de identificatori. Aceste liste nu sunt un registru complet.</li>
 <li><b>Evaluări ale operatorilor</b> · excluse. Observațiile se păstrează în browser, fără separare între conturile folosite acolo.</li>
 <li><b>Feedback de la clienți după apel</b> · necolectat. Voturile de mai sus privesc doar turul scris.</li>
 <li><b>Sugestii automate</b> · ipoteze pentru verificare, excluse din rezultate și evaluări.</li>
 </ul>
 <strong>Păstrează fișierul local.</strong> Raportul este o copie statică accesibilă celor care au acces la fișier. Șterge separat copiile vechi.</footer>
 </main></body></html>`;
}
