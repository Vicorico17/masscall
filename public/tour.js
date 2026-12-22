import {showInsight} from './insights.js';

const scenarios=[
 ['Vizită la atelier','Daria','vizita la atelier de mâine, la ora 10'],
 ['Lecție de pian','Matei','lecția de pian de joi, la ora 16'],
 ['Livrare colet','Ilinca','livrarea coletului de vineri, la ora 12']
];
const branches=[
 ['Da, confirm.','Mulțumesc pentru confirmare. O zi frumoasă!'],
 ['Aș prefera altă oră.','Sigur. Ce interval ți s-ar potrivi?'],
 ['Nu mă mai sunați.','Înțeleg. Respect solicitarea și închei apelul acum.']
];
const $=id=>document.getElementById(id);
let index=0,turns=[];
function say(role,text){
 turns.push({role,text});
 const bubble=document.createElement('p'),who=document.createElement('b');
 who.textContent=role==='caller'?scenarios[index][1]:'Andreea · AI';
 bubble.className=role;
 bubble.append(who,text);
 $('dialog').append(bubble);
}
function options(items,done){
 $('choices').replaceChildren();
 for(const [text,answer] of items){
  const button=document.createElement('button');
  button.textContent=text;
  button.onclick=()=>{
   say('caller',text);
   say('agent',answer);
   if(!done && text===branches[1][0]){
    options(['Înainte de prânz.','După ora 17.'].map(value=>[value,'Mulțumesc! Un coleg va verifica disponibilitatea. Ora nouă rămâne de confirmat.']),true);
    $('choices').firstChild.focus();
   }else{
    $('choices').replaceChildren();
    $('result').hidden=false;
    window.masscallLocal?.('tour');
    showInsight($('summary'),turns);
    $('step').textContent='3. Verifică rezultatul';
    $('summary').tabIndex=-1;
    $('summary').focus();
   }
  };
  $('choices').append(button);
 }
}
function begin(i){
 index=i;turns=[];
 $('result').hidden=true;
 $('summary').replaceChildren();
 $('dialog').replaceChildren();
 $('step').textContent='2. Răspunde în locul clientului';
 Array.from($('options').children).forEach((el,j)=>el.setAttribute('aria-pressed',String(i===j)));
 say('agent','Sunt Andreea, agentul AI al lui Vico. Te sun pentru '+scenarios[i][2]+'. Îți convine ora?');
 options(branches,false);
}
scenarios.forEach(([title,name],i)=>{
 const btn=document.createElement('button'),detail=document.createElement('small');
 detail.textContent=name+' · Contact fictiv';
 btn.append(title,detail);
 btn.onclick=()=>begin(i);
 $('options').append(btn);
});
$('reset').onclick=()=>{begin(0);$('options').firstChild.focus()};
$('retry').onclick=()=>{begin(index);$('step').focus()};
begin(0);
