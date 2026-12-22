import {cases, assess, greeting, requestFor} from './simulator-core.js';
const $=id=>document.getElementById(id);
const initial=item=>({opening:greeting,reply:item.sample,closed:item.close,source:'Exemplu local'});
const drafts=cases.map(initial);
let index=0, pending=null;
const buttons=cases.map((item,i)=>{
 const button=document.createElement('button');
 button.onclick=()=>load(i);
 document.querySelector('nav').append(button);
 return button;
});
function results(){
 const draft=drafts[index];
 $('source').textContent=draft.source;
 const total=drafts.filter(d=>d.checks).length;
 const passed=drafts.filter(d=>d.checks?.every(c=>c[1])).length;
 $('progress').textContent=total+' din 5 verificate'+(total?' · '+passed+' reușite':'');
 $('progress').value=total;
 $('report').disabled=!total;
 buttons.forEach((button,i)=>{
  const checks=drafts[i].checks;
  button.textContent=(checks?(checks.every(c=>c[1])?'✓ ':'! '):(i+1)+' · ')+cases[i].title;
  button.setAttribute('aria-pressed',String(i===index));
 });
 $('result').replaceChildren();
 if(!draft.checks)return;
 const list=document.createElement('ul');
 const score=document.createElement('strong');
 score.textContent=draft.checks.filter(c=>c[1]).length+' din '+draft.checks.length+' criterii îndeplinite';
 for(const [label,passed] of draft.checks){
  const row=document.createElement('li');
  row.textContent=(passed?'✓ ':'De revizuit · ')+label;
  list.append(row);
 }
 $('result').append(score,list);
}
function cancel(){
 pending?.abort();
 pending=null;
 $('generate').disabled=false;
 $('notice').textContent='';
}
function load(i){
 cancel();
 index=i;
 const draft=drafts[i],item=cases[i];
 $('title').textContent=item.title;
 $('goal').textContent=item.goal;
 $('cue').textContent=item.cue;
 $('opening').value=draft.opening;
 $('reply').value=draft.reply;
 $('close').checked=draft.closed;
 results();
}
function assessCurrent(){
 window.masscallLocal?.('scenario_checked');
 const draft=drafts[index];
 draft.checks=assess(cases[index],draft.reply,draft.closed,draft.opening);
 results();
}
for(const field of ['reply','opening','close']){
 $(field).oninput=()=>{
  cancel();
  drafts[index]={reply:$('reply').value,opening:$('opening').value,closed:$('close').checked,source:'Versiune editată'};
  results();
 };
}
$('check').onclick=assessCurrent;
$('batch').onclick=()=>{
 window.masscallLocal?.('scenario_checked');
 cancel();
 drafts.forEach((draft,i)=>{
  draft.checks=assess(cases[i],draft.reply,draft.closed,draft.opening);
 });
 const firstProblem=drafts.findIndex(d=>d.checks.some(([,pass])=>!pass));
 load(firstProblem<0?index:firstProblem);
 $('result').scrollIntoView({block:'nearest'});
};
$('reset').onclick=()=>{drafts[index]=initial(cases[index]);load(index)};
$('objective').oninput=$('token').oninput=cancel;
$('generate').onclick=async()=>{
 const token=$('token').value.trim(),objective=$('objective').value.trim(),draft=drafts[index];
 if(!token||!objective||!draft.opening.trim()){
  $('notice').textContent='Completează codul, obiectivul și prezentarea.';
  return;
 }
 const controller=new AbortController();
 pending=controller;
 $('generate').disabled=true;
 $('notice').textContent='Se generează răspunsul…';
 try{
  const response=await fetch('/api/rehearsal',{
   method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:JSON.stringify(requestFor(cases[index].cue,objective,draft.opening)),
   signal:AbortSignal.any([controller.signal,AbortSignal.timeout(42000)])
  });
  const data=await response.json();
  if(pending!==controller)return;
  if(response.status===401){$('notice').textContent='Verifică acest cod de acces.';return}
  if(!response.ok||typeof data.reply!=='string'||!data.reply.trim()||typeof data.callComplete!=='boolean')throw Error();
  Object.assign(draft,{reply:data.reply,closed:data.callComplete,source:'Răspuns AI'});
  load(index);
  assessCurrent();
 }catch{
  if(pending===controller)$('notice').textContent='Testul AI nu este disponibil. Poți continua local.';
 }finally{
  if(pending===controller){pending=null;$('generate').disabled=false}
 }
};
$('report').onclick=()=>{
 const rows=cases.flatMap((item,i)=>drafts[i].checks?[{scenariu:item.title,sursa:drafts[i].source,criterii:Object.fromEntries(drafts[i].checks)}]:[]);
 const link=document.createElement('a');
 link.download='masscall-simulare.json';
 link.href=URL.createObjectURL(new Blob([JSON.stringify(rows,null,2)],{type:'application/json'}));
 link.click();
 setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
try{
 const example=JSON.parse(sessionStorage.getItem('masscall:example'));
 sessionStorage.removeItem('masscall:example');
 if(example && typeof example.opening==='string' && [0,1,2].includes(example.scenario)){
  index=[0,1,2][example.scenario];
  drafts[index].opening=example.opening.slice(0,600);
  drafts[index].source='Din spațiul de lucru';
  $('objective').value=String(example.objective).slice(0,200)+'. Respectă refuzul și nu promite modificări.';
 }
}catch{/* Local defaults work in private browsing. */}
load(index);
