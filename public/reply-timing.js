const frameMs=20;

// Acoustic activity, not a speech recognizer. Use isolated tracks, then listen
// to the suggested boundaries before treating a result as a spoken reply.
export function activitySpans(samples,rate){
 if(!samples.length||!Number.isFinite(rate)||rate<1000)return [];
 const size=Math.round(rate*frameMs/1000),levels=[];
 for(let i=0;i<samples.length;i+=size){
  let sum=0;const end=Math.min(i+size,samples.length);
  for(let j=i;j<end;j++)sum+=samples[j]**2;
  levels.push(Math.sqrt(sum/(end-i)));
 }
 const sorted=levels.slice().sort((a,b)=>a-b);
 const threshold=Math.max(.006,sorted[Math.floor(sorted.length*.2)]*4,sorted[Math.floor(sorted.length*.95)]*.06);
 const spans=[];let start=-1,last=-1,active=0;
 const flush=()=>{if(active>=6)spans.push({startMs:start*frameMs,endMs:Math.min((last+1)*frameMs,samples.length/rate*1000)});};
 for(let i=0;i<levels.length;i++){
  if(levels[i]<threshold)continue;
  if(i-last>7||start<0){flush();start=i;active=0}
  last=i;active++;
 }
 flush();return spans;
}

export function estimateReplies(caller,agent){
 const rows=[];let index=0,pending=null;
 for(const a of agent){
  while(index<caller.length&&caller[index].startMs<=a.startMs)pending=caller[index++];
  if(!pending)continue; // greeting or continuation without a new caller turn
  rows.push({callerEndMs:pending.endMs,agentStartMs:a.startMs,gapMs:a.startMs-pending.endMs});
  pending=null;
 }
 if(index<caller.length){
  const final=caller.at(-1);
  rows.push({callerEndMs:final.endMs,agentStartMs:null,gapMs:null});
 }
 return rows;
}

export function timingStats(rows){
 const pauses=rows.map(r=>r.gapMs).filter(g=>Number.isFinite(g)&&g>=0).sort((a,b)=>a-b);
 const n=pauses.length,mid=Math.floor(n/2);
 return {count:n,medianMs:n?(n%2?pauses[mid]:(pauses[mid-1]+pauses[mid])/2):null,maxMs:n?pauses[n-1]:null,
  overlaps:rows.filter(r=>r.gapMs<0).length,noReply:rows.filter(r=>r.gapMs===null).length};
}

const seconds=ms=>new Intl.NumberFormat('ro-RO',{minimumFractionDigits:2,maximumFractionDigits:2}).format(ms/1000)+' s';
export function bindReplyTiming(host,player,load){
 const launch=host.querySelector('button'),status=host.querySelector('[role=status]'),details=host.querySelector('[data-timing-details]');
 let context,source,buffer,closed=false;
 const stop=()=>{if(source){source.stop();source=null}};
 launch.onclick=async()=>{
  launch.disabled=true;
  status.textContent='Separăm cele două piste…';
  let decoder;
  try{
   decoder=new OfflineAudioContext(2,1,8000);
   buffer=await decoder.decodeAudioData(await load());
   if(closed)return;
   if(buffer.numberOfChannels!==2||buffer.duration>310)throw new Error('Analiza necesită o înregistrare cu două piste, de maximum 5 minute.');
   const tracks=[0,1].map(i=>activitySpans(buffer.getChannelData(i),buffer.sampleRate));
   if(tracks.some(t=>!t.length))throw new Error('Nu am găsit sunet utilizabil pe ambele piste.');
   status.textContent='';
   details.innerHTML=`
    <div class="modal-actions"><button type="button" class="btn" data-solo="0">Ascultă pista 1</button><button type="button" class="btn" data-solo="1">Ascultă pista 2</button><button type="button" class="btn" data-stop>Oprește pista</button></div>
    <div class="field"><label for="timing-caller">Care este pista apelantului?</label><select id="timing-caller"><option value="">Alege după ce asculți</option><option value="0">Pista 1</option><option value="1">Pista 2</option></select></div>
    <div data-timing-report></div>`;
   details.querySelector('[data-stop]').onclick=stop;
   for(const button of details.querySelectorAll('[data-solo]'))button.onclick=async()=>{
    try{
     player.pause();stop();
     context??=new AudioContext();await context.resume();
     if(closed)return;
     // Keep only one preview active even after fast successive clicks.
     stop();
     const solo=context.createBuffer(1,buffer.length,buffer.sampleRate);
     solo.copyToChannel(buffer.getChannelData(Number(button.dataset.solo)),0);
     const node=context.createBufferSource();source=node;node.buffer=solo;
     node.connect(context.destination);node.onended=()=>{if(source===node)source=null};
     node.start(0,Math.min(player.currentTime,Math.max(0,buffer.duration-.1)),12);
    }catch{status.textContent='Pista nu a putut fi redată.'}
   };
   details.querySelector('select').onchange=e=>{
    stop();const report=details.querySelector('[data-timing-report]');
    if(e.currentTarget.value===''){report.replaceChildren();return}
    const i=Number(e.currentTarget.value),rows=estimateReplies(tracks[i],tracks[1-i]);
    report.innerHTML=`<p class="hint">Estimări din înregistrare, nu din transcript. Salutul nu este inclus. Zgomotul sau un «mhm» pot fi detectate ca răspuns. Ascultă și debifează marcajele greșite. Măsurarea nu include întârzierile până la difuzorul telefonului.</p><p data-timing-summary role="status"></p><button class="btn" type="button" data-copy-timing>Copiază timpii</button><ol></ol>`;
    const list=report.querySelector('ol'),summary=report.querySelector('[data-timing-summary]');
    const refresh=()=>{
     const stats=timingStats(rows.filter((_,k)=>list.children[k].querySelector('input').checked));
     summary.textContent=(stats.count?`Mediană estimată: ${seconds(stats.medianMs)} · maxim: ${seconds(stats.maxMs)} · ${stats.count} pauze`:'Nicio pauză de răspuns măsurabilă')+` · ${stats.overlaps} suprapuneri · ${stats.noReply} fără răspuns detectat`;
    };
    report.querySelector('[data-copy-timing]').onclick=async()=>{
     const timingOnly=Array.from(list.children).filter(li=>li.querySelector('input').checked).map(li=>li.querySelector('label').textContent.trim());
     try{
      await navigator.clipboard.writeText(['Masscall · estimări din sunetul înregistrat',summary.textContent,...timingOnly].join('\n'));
      status.textContent='Timpi copiați. Înregistrarea nu a fost copiată.';
     }catch{status.textContent='Copierea nu a reușit. Poți selecta și copia timpii.'}
    };
    for(const row of rows){
     const li=document.createElement('li'),label=document.createElement('label'),check=document.createElement('input'),listen=document.createElement('button');
     check.type='checkbox';check.checked=true;check.onchange=refresh;
     label.append(check,' '+seconds(row.callerEndMs)+' · '+(row.gapMs===null?'fără răspuns detectat':row.gapMs<0?`suprapunere de ${seconds(-row.gapMs)}`:`pauză de ${seconds(row.gapMs)}`));
     listen.className='btn';listen.type='button';listen.textContent='Ascultă la marcaj';
     listen.onclick=()=>{stop();player.currentTime=Math.max(0,Math.min(row.callerEndMs,row.agentStartMs??row.callerEndMs)/1000-1);player.play().catch(()=>{})};
     li.append(label,' ',listen);list.append(li);
    }
    refresh();
   };
   player.addEventListener('play',stop);
  }catch(error){if(!closed){status.textContent=error instanceof DOMException?'Browserul nu a putut decoda înregistrarea.':error.message;launch.disabled=false}}
 };
 return ()=>{closed=true;stop();player.removeEventListener('play',stop);if(context)void context.close().catch(()=>{});buffer=null};
}
