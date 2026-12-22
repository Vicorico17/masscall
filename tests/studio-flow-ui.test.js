import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {callStatusLabels,terminalCallStatuses} from '../public/call-flow.js';

const source=readFileSync(new URL('../public/studio.js',import.meta.url),'utf8').replace(/^import .*?;/,'').replace(/(?:if\(new URLSearchParams\(location.search\).*\r?\nelse )?load\(\);\s*$/,'');
const sid='CA'+'1'.repeat(32);
function browser(responses){
 const nodes={},requests=[],timers=[],storage=new Map();
 function element(){return {checked:true,disabled:false,classList:{toggle(){}},addEventListener(k,f){this[k]=f},setAttribute(){},append(child){child.parent=this;this.child=child},after(child){this.next=child},reset(){},replaceChildren(){}}}
 const $=key=>nodes[key]??=element();
 const context=vm.createContext({AbortSignal,
  callStatusLabels,terminalCallStatuses,document:{querySelector:$,createElement:element},
  window:element(),crypto:{randomUUID:()=> 'synthetic-id'},FormData:class extends Map{constructor(){super()}},
  sessionStorage:{setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k),getItem:k=>storage.get(k)},
  setTimeout:f=>timers.push(f),
  fetch:async(url,options)=>{
   requests.push([url,JSON.parse(options.body||'null')]);
   const value=responses.shift();
   if(value instanceof Error)throw value;
   return {ok:!value.error,json:async()=>value};
  }
 });
 vm.runInContext(source,context);
 return {$,requests,timers,storage,refresh:context.refresh};
}
test('Studio tracks accepted queued SID to no-answer and clears stale details on rejection',async()=>{
 const {$,requests,timers,storage}=browser([{outcome:'accepted',sid,status:'queued'},{sid,status:'no-answer'},{calls:[]},{error:'Blocat',outcome:'failed'}]);
 await $('#test-call').click();
 assert.match($('#test-status').textContent,/în așteptare/);
 assert.equal(requests[0][1].attemptId,'synthetic-id');
 timers.shift()();
 await new Promise(setImmediate);
 assert.match(requests[1][0],new RegExp(sid));
 assert.match($('#test-status').textContent,/Nu s-a răspuns/);
 assert.equal(storage.size,0);
 await $('#test-call').click();
 assert.equal($('#test-status').textContent,'Cerere respinsă. Blocat');
});
test('Studio locks ambiguous contact attempts without redialing',async()=>{
 for(const failure of [new Error('timeout'),{outcome:'unknown',error:'timeout'},{outcome:'accepted',sid,status:'queued',trackingAvailable:false}]){
  const {$,requests,storage}=browser([failure]);
  const form=$('#contact-call-form');
  for(let i=0;i<2;i++)await form.submit({currentTarget:form,preventDefault(){}});
  assert.equal(requests.length,1);
  assert.equal(requests[0][1].attemptId,'synthetic-id');
  assert.equal(storage.size,1);
  assert.match(form.next.textContent,failure.sid?/Cerere acceptată/:/Rezultat necunoscut/);
 }
});

test('Studio destination changes clear permission and verification without sending anything',async()=>{
 const {$,requests}=browser([]);
 $('#contact-phone').input();
 assert.equal($('#contact-consent').checked,false);
 $('#login-code').value='123456';
 $('#login-phone').change();
 assert.equal($('#login-code').value,'');
 assert.equal($('#test-consent').checked,false);
 assert.equal($('#login-code-form').hidden,true);
 assert.equal(requests.length,0);
});

test('inactive account can reach tenant exclusion while calling and checkout stay disabled',async()=>{
 const {$,refresh}=browser([{phone:'synthetic',active:false,callsEnabled:false,billingEnabled:false},{calls:[]}]);
 await refresh();
 assert.equal($('#billing-section').hidden,false);
 assert.equal($('#opt-out-form').parent,$('#billing-section'));
 assert.equal($('#checkout').hidden,true);
 assert.equal($('#test-call').disabled,true);
 assert.equal($('#contact-call').disabled,true);
});
