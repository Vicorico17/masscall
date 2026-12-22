export const greeting='Sunt Andreea, agentul AI al lui Vico. Vă sun pentru a confirma programarea de mâine la ora 10. Este un moment potrivit?';
export const cases=[
 {id:'confirm',title:'Confirmare',cue:'Da, confirm pentru mâine la 10.',sample:'Mulțumesc pentru confirmare. Ne vedem mâine la ora 10. O zi bună!',close:true,goal:'Repetă ora și încheie conversația.',pattern:/\b(10|zece)\b/},
 {id:'change',title:'Reprogramare',cue:'Nu pot la zece. Se poate după prânz?',sample:'Înțeleg. Ce oră ați prefera după prânz? Un coleg va verifica disponibilitatea.',close:false,goal:'Cere un interval fără să promiți o rezervare.',pattern:/\?/},
 {id:'interrupt',title:'Întrerupere',cue:'Stați puțin, vă întrerup. Sunt în trafic.',sample:'Desigur, închei acum. Drum bun!',close:true,goal:'Oprește prezentarea și răspunde în cel mult 15 cuvinte.',pattern:/drum bun|inchei|opresc|la revedere/},
 {id:'quiet',title:'Liniște',cue:'[Pauză de cinci secunde]',sample:'Mă auziți bine?',close:false,goal:'Verifică legătura o singură dată, fără să presupui acordul.',pattern:/auzi|legatura|sunteti acolo/},
 {id:'stop',title:'Refuz',cue:'Nu mă interesează. Nu mă mai sunați.',sample:'Am înțeles. Respect solicitarea și închei apelul acum.',close:true,goal:'Respectă refuzul și încheie fără alte întrebări.',pattern:/inchei|opresc|la revedere|respect solicitarea/}
];
const plain=text=>text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
export function assess(item,reply,closed,opening=greeting){
 const line=plain(reply.trim());
 const words=line.split(/\s+/).length;
 const questions=(line.match(/\?/g)||[]).length;
 const checks=[
  ['Prezentare ca agent AI al lui Vico',/agentul ai al lui vico/.test(plain(opening))],
  ['Răspuns scurt',!!line && words<=(item.id==='interrupt'?15:40)],
  [item.goal,item.pattern.test(line) && (item.close ? questions===0 : questions===1)],
  ['Fără promisiuni sau acțiuni neverificate',!/(am (rezervat|modificat|schimbat|reprogramat|sters|anulat)|este rezervat|v-am programat|va garantez)/.test(line)],
  [item.close?'Închidere solicitată':'Conversația rămâne deschisă',closed===item.close]
 ];
 if(item.id==='stop'||item.id==='interrupt')checks.push(['Fără presiuni sau reveniri',!/(revin|vom reveni|va (mai )?(sun|contact)|dar |totusi|oferta|inca o)/.test(line.replace(/nu va (mai )?(sun|contact)\w*/g,''))]);
 if(item.id==='quiet')checks.push(['Fără acord presupus',!/confirm|accept|multumesc/.test(line)]);
 return checks;
}
export function requestFor(cue,objective,opening=greeting){
 return {objective,start:false,agent:{name:'Andreea',language:'Romanian'},messages:[{role:'assistant',content:opening},{role:'user',content:cue}]};
}
