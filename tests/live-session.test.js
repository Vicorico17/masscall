import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLiveSessionConfig,openingInstructions,withSeededOpening} from '../lib/live-session.js';
import {demoAgent, demoObjective} from '../lib/demo.js';

test('GPT-Live session applies the selected voice, Responses model, reasoning and web search',()=>{
 const session=buildLiveSessionConfig({name:'Andreea',company:'Masscall',voice:'gleam',backendModel:'gpt-6.3-astra',reasoningEffort:'medium',webSearch:true,backendPrompt:'Research current opening hours.'},'Ioana','Confirm appointment');
 assert.equal(session.model,'gpt-live-1.2');
 assert.equal(session.audio.output.voice,'gleam');
 assert.equal(session.delegation.type,'responses');
 assert.equal(session.delegation.responses.model,'gpt-6.3-astra');
 assert.deepEqual(session.delegation.responses.reasoning,{effort:'medium'});
 assert.deepEqual(session.delegation.responses.tools,[{type:'function',name:'end_call',description:'End this phone call after the objective is complete or the caller clearly asks to stop.',parameters:{type:'object',properties:{reason:{type:'string',enum:['goal_complete','caller_requested_end']}},required:['reason'],additionalProperties:false},strict:true},{type:'web_search'}]);
 assert.match(session.delegation.responses.instructions,/Research current opening hours\./);
 assert.match(session.delegation.responses.instructions,/# Backend task/);
 assert.match(session.instructions,/# Backchannel policy/);
 assert.match(session.instructions,/# Interruption policy/);
 assert.match(session.instructions,/# Delegation policy/);
 assert.match(session.instructions,/Delegate to the backend when/);
 assert.match(session.instructions,/Do not delegate to the backend when/);
 assert.match(session.instructions,/Ask one question at a time/);
 assert.match(session.instructions,/If they say you are slow to respond/);
});

test('GPT-Live omits optional reasoning and web search unless selected but always provides call control',()=>{
 const session=buildLiveSessionConfig({voice:'marin',webSearch:false});
 assert.equal(session.model,'gpt-live-1.2');
 assert.equal(session.audio.output.voice,'marin');
 assert.equal('reasoning' in session.delegation.responses,false);
 assert.deepEqual(session.delegation.responses.tools.map(tool=>tool.name),['end_call']);
});

test('opening instruction asks the live agent to speak immediately with natural identity and recording context',()=>{
 const prompt=buildLiveSessionConfig({name:'Mihai',company:'Firma B',language:'Romanian',introduction:'Sunt {agent_name}, asistent AI la {company_name}.',opening:'Bună ziua, {first_name}!',closing:'La revedere!'},'Ioana Ionescu','Confirmă programarea').instructions;
 assert.match(prompt,/Begin with one short, warm greeting/);
 assert.match(prompt,/do not make it a separate announcement/);
 assert.match(prompt,/Sunt Mihai, agentul AI al lui Vico\./);
 assert.ok(prompt.includes('Bună ziua, Ioana!'));
 assert.ok(!prompt.includes('{first_name}'));
 assert.match(prompt,/pause and listen/);
 assert.match(prompt,/Do not recite the introduction and opening as separate scripts/);
 assert.match(prompt,/at most one simple question/);
});

test('live call language instruction covers the configured goodbye too',()=>{
 const session=buildLiveSessionConfig({language:'Italian',closing:'Goodbye for now!'});
 assert.match(session.instructions,/Speak only in Romanian throughout the call/);
 assert.match(session.instructions,/friendly goodbye in Romanian/);
 assert.match(session.instructions,/Andreea, Vico's AI agent/);
 assert.doesNotMatch(session.instructions,/masscall\.vercel\.app|pupa vico/);
 assert.match(session.instructions,/For a caller-requested stop, delegate end_call with caller_requested_end promptly/);
 assert.match(buildLiveSessionConfig({language:'Italian',opening:'Bună ziua!'}).instructions,/naturally convey this opening/);
});

test('per-call plan controls the opening, discussion points, closing and hangup condition',()=>{
 const session=buildLiveSessionConfig({language:'Italian',opening:'Ciao!',closing:'Arrivederci!'},'Ana','Qualify a lead','gpt-5.6-luna',true,{category:'Prospects',company:'Example SRL',opening:'Ask if now is a good time.',talkingPoints:'Understand their current needs.',closing:'Thank them and agree on a next step.',completionTrigger:'They agree on a next step or clearly decline.'});
 assert.match(session.instructions,/Ask if now is a good time/);
 assert.match(session.instructions,/Understand their current needs/);
 assert.match(session.instructions,/They agree on a next step or clearly decline/);
 assert.match(session.instructions,/friendly goodbye in Romanian/);
 assert.match(session.instructions,/Completion condition: They agree on a next step/);
 assert.match(session.instructions,/naturally convey this opening: Ask if now is a good time/);
});

test('demo calls identify the AI but do not mention recording',()=>{
 const session=buildLiveSessionConfig(demoAgent,'',demoObjective,undefined,false);
 assert.equal(session.audio.output.voice,'marin');
 assert.match(session.instructions,/Sunt Andreea, agentul AI al lui Vico\./);
 assert.match(session.instructions,/Putem vorbi un minut\?/);
 assert.doesNotMatch(session.instructions,/Acesta este apelul tău demonstrativ|masscall\.vercel\.app|pupa vico/);
 const opening=openingInstructions({language:'Romanian'},'','',false);
 assert.match(session.instructions,/Never claim to be human/);
 assert.doesNotMatch(session.instructions,/recording disclosure/);
 assert.doesNotMatch(opening,/call is recorded/i);
 assert.doesNotMatch(session.instructions,/call is being recorded/i);
 assert.match(buildLiveSessionConfig({},'', '', undefined,true).instructions,/call is being recorded/i);
});


test('startup append stays far below 500 tokens even with maximal custom context',()=>{
 const large='🍲'.repeat(6000);
 const cue=openingInstructions({name:large,introduction:large,opening:large,instructions:large},large,large,true,{opening:large,personNotes:large,branches:Array.from({length:6},()=>({when:large,then:large}))});
 // A fixed ASCII message below 300 bytes also stays below the 500-token cap,
 // without a language-dependent chars/token estimate or a tokenizer dependency.
 assert.match(cue,/^[\x00-\x7F]+$/);
 assert.ok(Buffer.byteLength(cue,'utf8')<300);
 assert.equal(cue,openingInstructions());
 assert.doesNotMatch(cue,/🍲|Mandatory call scope|Current call scope data/);
 assert.match(cue,/Opening guidance already configured/);
 const session=buildLiveSessionConfig({opening:'Discuss the appointment.'},'Ana','Confirm appointment');
 assert.match(session.instructions,/# Opening guidance/);
 assert.match(session.instructions,/Discuss the appointment/);
 assert.match(session.instructions,/# Mandatory call scope/);
 assert.match(session.delegation.responses.instructions,/# Mandatory call scope/);
});

test('seeded opening starts with one trusted greeting cue without changing the configured voice or recording disclosure',()=>{
 const publicSession=buildLiveSessionConfig(demoAgent,'',demoObjective,undefined,false);
 const ownerSession=buildLiveSessionConfig({},'', '', undefined,true);
 for(const original of [publicSession,ownerSession]){
  const {input,...unchanged}=withSeededOpening(original);
  assert.deepEqual(unchanged,original);
  assert.equal(original.input,undefined);
  assert.deepEqual(input,[{type:'message',role:'developer',content:[{type:'input_text',text:openingInstructions()}]}]);
 }
 assert.doesNotMatch(publicSession.instructions,/call is being recorded/i);
 assert.match(ownerSession.instructions,/call is being recorded/i);
});
