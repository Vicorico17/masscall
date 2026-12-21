// Only use customer turns. These suggestions never authorize another call.
const rules=[
 [/\b(nu (?:ma |ne )?mai (?:suna|contacta|apel)|nu (?:ma |ne )?(?:sunati|contactati)|stergeti (?:numarul|datele)|nu (?:sunt interesat|doresc)|refuz)/,'not_interested','Refuz sau solicitare de oprire','Oprește contactarea și verifică excluderea din campanii.'],
 [/\b(numar gresit|ati gresit numarul|nu sunt persoana)/,'wrong_number','Număr posibil greșit','Verifică numărul înainte de orice altă acțiune.'],
 [/\b(reprogram|reveniti|sunati-ma|alta ora|alta zi|nu pot|mai tarziu|nu confirm|anulez)/,'','Programare neclară','Verifică intervalul și acordul înainte să revii.'],
 [/\b(confirm|da,? vin|voi ajunge|sunt de acord)\b/,'goal_met','Posibilă confirmare','Verifică obiectivul și ora în agendă.']
];

export function suggestReview(turns){
 const quotes=turns.filter(t=>t.role==='caller' && typeof t.text==='string')
  .map(t=>t.text.trim()).filter(Boolean);
 for(const [pattern,result,title,nextStep] of rules){
  const quote=quotes.findLast(q=>pattern.test(q.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()));
  if(quote)return {result,title,nextStep,quote:quote.slice(0,240)};
 }
 return {result:'',title:'Rezultat de verificat',nextStep:'Ascultă finalul conversației.',quote:quotes.at(-1)?.slice(0,240)||''};
}

export function showInsight(host,turns,onReview){
 const draft=suggestReview(turns);
 const title=document.createElement('strong'),source=document.createElement('p'),next=document.createElement('p');
 title.textContent='Rezumat orientativ · '+draft.title;
 source.textContent=draft.quote?'Apelant · „'+draft.quote+'”':'Nu există replici ale apelantului.';
 next.textContent=draft.nextStep;
 host.replaceChildren(title,source,next);
 if(onReview && draft.quote){
  const button=document.createElement('button');
  button.type='button';button.className='btn';button.textContent='Verifică înainte de salvare';
  button.onclick=()=>onReview(draft);
  host.append(button);
 }
}
