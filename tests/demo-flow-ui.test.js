import {roPhone} from './phone-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const script=readFileSync(new URL('../public/demo.js',import.meta.url),'utf8').replace(/^import .*$/m,'');
function demo(result,onStart){
 const elements={},timers=[],calls=[];
 const element=()=>({focus(){},hidden:true,value:'123456',before(){},classList:{toggle(){},add(){}},querySelectorAll:()=>[],addEventListener(key,fn){this[key]=fn},append(child){this.child=child},remove(){}});
 const get=id=>elements[id]??=element();
 const fetch=async url=>{
  const action=new URL(url,'https://mock.invalid').searchParams.get('action');
  if(action==='config')return Response.json({enabled:true});
  if(action==='start'&&onStart)return onStart();
  if(action==='start')return Response.json({status:'code-sent',requestId:'r'.repeat(32)});
  if(action==='ready')return Response.json({ready:true});
  if(action==='status')return calls.filter(x=>x==='poll').length<35?(calls.push('poll'),Response.error()):Response.json({status:'completed'});
  assert.equal(action,'call');calls.push(action);return result();
 };
 vm.runInNewContext(script,{document:{body:element(),querySelector:get,createElement:element},window:{},AbortSignal,fetch,setTimeout:fn=>timers.push(fn),clearTimeout(){}});
 get('#phone').value='0'+roPhone(1).slice(3);get('#consent').checked=true;get('#demo-form').hidden=false;
 const start=()=>get('#demo-form').submit({preventDefault(){}});
 return {get,calls,start,tick:()=>timers.shift()(),submit:()=>get('#code-form').submit({preventDefault(){}})};
}
test('demo polls sequentially, recovers status without redial after exhaustion',async()=>{
 const ui=demo(()=>Response.json({outcome:'accepted',status:'queued',token:'fake'}));
 await ui.start();await Promise.all([ui.submit(),ui.submit()]);
 assert.equal(ui.get('#call-title').textContent,'Apel în așteptare');
 for(let i=0;i<35;i++)await ui.tick();
 assert.equal(ui.get('#call-title').textContent,'Stare necunoscută');
 ui.get('#call-state').child.click();await ui.tick();
 assert.equal(ui.get('#call-title').textContent,'Apel încheiat');
 assert.equal(ui.calls.filter(x=>x==='call').length,1);
});
test('demo locks unknown or accepted untracked calls and recovers consumed OTP on definite failure',async()=>{
 for(const [result,title] of [
  [()=>{throw Error('timeout')},'Rezultat necunoscut'],
  [()=>Response.json({outcome:'unknown'},{status:502}),'Rezultat necunoscut'],
  [()=>Response.json({outcome:'accepted',trackingAvailable:false}),'Cerere acceptată']
 ]){
  const ui=demo(result);await ui.start();await ui.submit();await ui.submit();
  assert.equal(ui.get('#call-title').textContent,title);assert.deepEqual(ui.calls,['call']);
 }
 const ui=demo(()=>Response.json({outcome:'failed',otpConsumed:true},{status:503}));
 await ui.start();await ui.submit();assert.equal(ui.get('#demo-form').hidden,false);assert.equal(ui.get('#code').value,'');
 assert.match(ui.get('#demo-message').textContent,/cod nou/);
});

test('changing demo number invalidates consent and OTP even without an input event',async()=>{
 for(const method of ['click','input','change','silent']){
  const ui=demo(()=>{throw Error('must not dial')});
  await ui.start();
  ui.get('#code').value='123456';
  if(method==='click')ui.get('#change-number').click();
  ui.get('#phone').value='0'+roPhone(2).slice(3);
  if(method==='input'||method==='change')ui.get('#phone')[method]();
  await ui.submit();
  assert.equal(ui.get('#consent').checked,false);
  assert.equal(ui.get('#code').value,'');
  assert.equal(ui.get('#code-form').hidden,true);
  assert.deepEqual(ui.calls,[]);
 }
});

test('ignore late start after recipient changes away and back',async()=>{
 const started=Promise.withResolvers(),reply=Promise.withResolvers()
 const ui=demo(()=>assert.fail(),()=>{started.resolve();return reply.promise})
 const task=ui.start();await started.promise
 for(const n of [2,1]){ui.get('#phone').value='0'+roPhone(n).slice(3);ui.get('#phone').input()}
 ui.get('#consent').checked=true
 reply.resolve(Response.json({requestId:'z'.repeat(32)}));await task
 assert.equal(ui.get('#code-form').hidden,true)
 assert.equal(ui.get('#consent').checked,false)
 assert.equal(ui.get('#code').value,'')
 assert.deepEqual(ui.calls,[])
})

test('uncertain verification locks OTP retry without suggesting the phone may ring',async()=>{
 const ui=demo(()=>Response.json({outcome:'unknown',verificationOutcome:'unknown',callSubmitted:false,otpConsumed:null,error:'Verificare neconfirmată.'},{status:502}))
 await ui.start();await ui.submit();await ui.submit()
 assert.equal(ui.get('#call-title').textContent,'Verificare neconfirmată')
 assert.match(ui.get('#call-detail').textContent,/Nu am inițiat apelul/)
 assert.equal(ui.get('#code').value,'')
 assert.deepEqual(ui.calls,['call'])
})
