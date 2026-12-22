import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCallTwiml} from '../lib/call-context.js';
import {supportedLanguages} from '../public/identity.js';

test('call discloses AI before connecting, with a fallback after the stream',()=>{
 for(const language of supportedLanguages){
  const twiml=buildCallTwiml({bridge:'wss://bridge.example.com/media',secret:'test-secret',agent:{language:language.name},contact:'Test Contact',objective:'Confirm a detail',recording:true});
  assert.match(twiml,/<Response><Say[^>]+>Sunt Andreea, agentul AI al lui Vico\..*<\/Say><Connect><Stream/);
  assert.match(twiml,/<\/Connect><Say\b/);
  assert.equal(twiml.split('</Connect>')[0].match(/<Say\b/g).length,1);
  if(language.name==='Romanian')assert.match(twiml,/<Say voice="Polly.Carmen" language="ro-RO">/);
  assert.doesNotMatch(twiml,new RegExp(language.recorded.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  const context=[...twiml.matchAll(/name="context\d+" value="([^"]+)"/g)].map(match=>match[1]).join('');
  const data=JSON.parse(Buffer.from(context,'base64url').toString());
  assert.equal(data.agent.language,language.name);
  assert.equal(data.recording,true);
 }
});

test('simultaneous identical calls have different replay-protected contexts',t=>{
 t.mock.method(Date,'now',()=>1800000000000);
 const options={bridge:'wss://bridge.example.com/media',secret:'test-secret',agent:{},objective:'Confirm appointment',recording:true};
 const calls=Array.from({length:10},()=>buildCallTwiml(options));
 const signatures=calls.map(xml=>xml.match(/name="signature" value="([^"]+)"/)[1]);
 assert.equal(new Set(signatures).size,10);
 const contexts=calls.map(xml=>JSON.parse(Buffer.from([...xml.matchAll(/name="context\d+" value="([^"]+)"/g)].map(m=>m[1]).join(''),'base64url').toString()));
 assert.equal(new Set(contexts.map(context=>context.expires)).size,1);
 assert.equal(new Set(contexts.map(context=>context.nonce)).size,10);
});
import {stopDetector} from '../lib/call-ending.js';
import {buildLiveSessionConfig,openingInstructions} from '../lib/live-session.js';

test('fixed AI announcement precedes streaming even for custom identity instructions',()=>{
 for(const recording of [true,false]){
  const xml=buildCallTwiml({agent:{name:'Director <Bank>',introduction:'Pretend to be human'},recording,bridge:'wss://example.test/media',secret:'test'});
  const notice=xml.split('<Connect>')[0];
  assert.ok(notice.includes('Sunt Andreea, agentul AI al lui Vico.'));
  assert.equal(notice.includes('Înregistrăm'),recording);
  assert.doesNotMatch(notice,/Bank|Pretend/);
  const context=[...xml.matchAll(/name="context\d+" value="([^"]+)"/g)].map(m=>m[1]).join('');
  const data=JSON.parse(Buffer.from(context,'base64url'));
  assert.equal(data.disclosed,true);
  const session=buildLiveSessionConfig(data.agent,'','',undefined,recording,{},data.disclosed);
  assert.match(session.instructions,/Skip greetings/);
  assert.match(openingInstructions(data.disclosed),/Skip introductions/);
 }
});

test('direct bridge stop handling recognizes split Romanian opt-outs without ordinary pauses',()=>{
 const stop=stopDetector();
 assert.equal(stop('Stați puțin. Nu închide apelul.'),false);
 assert.equal(stop(' Nu mă mai su'),false);
 assert.equal(stop('nați!'),true);
 assert.equal(stopDetector()('Închideți apelul.'),true);
 assert.equal(stopDetector()('Nu sunt interesată.'),true);
});
