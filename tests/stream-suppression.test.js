import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createWithdrawal,stopDetector,createCallEnding} from '../lib/call-ending.js';
import {VoicePlayback} from '../lib/voice-playback.js';

// Execute the actual event handlers with inert transports. No server starts.
const source=readFileSync(new URL('../bridge/server.js',import.meta.url),'utf8');
const handlers=source.slice(source.indexOf("sockets.on('connection'"),source.indexOf('server.listen('));
function fixture(check){
 const sockets=new EventEmitter(),opened=[],messages=[],hangups=[],withdrawals=[];
 const noop=()=>{};
 class Socket extends EventEmitter{
  static OPEN=1;
  readyState=1;
  send(value){messages.push(JSON.parse(value))}
  close(){this.readyState=3}
  terminate(){this.close()}
 }
 class WebSocket extends Socket{constructor(){super();opened.push(this)}}
 const phone=new Socket(),namespace='synthetic';
 const context={namespace,suppressionRef:'suppression:v1:'+'a'.repeat(64),recording:false,expires:Date.now()+60000};
 const encoded=Buffer.from(JSON.stringify(context)).toString('base64url');
 const event={event:'start',start:{streamSid:'stream',callSid:'CA'+'a'.repeat(32),accountSid:'fixture',
  customParameters:{count:'1',context0:encoded,signature:createHmac('sha256','fixture').update(encoded).digest('hex')}}};
 vm.runInNewContext(handlers,{
  sockets,namespace,used:new Map(),log:noop,Buffer,createHmac,equal:(a,b)=>a===b,WebSocket,
  process:{env:{VOICE_BRIDGE_SECRET:'fixture',TWILIO_ACCOUNT_SID:'fixture'}},
  createWithdrawal,stopDetector,createCallEnding,VoicePlayback,
  streamSuppressed:check,withdrawals:{pending:()=>false,save:async ref=>withdrawals.push(ref)},
  setTimeout:noop,clearTimeout:noop,setInterval:noop,clearInterval:noop,
  twilio:async(path,method,payload)=>hangups.push([path,method,payload.Status]),
  seededOpening:false,voices:new Set(['marin']),buildLiveSessionConfig:()=>({audio:{output:{voice:'marin'}}})
 });
 sockets.emit('connection',phone);
 const send=event=>phone.listeners('message')[0](JSON.stringify(event));
 return {opened,messages,withdrawals,hangups,send,start:()=>send(event)};
}
test('queue or handshake withdrawal blocks an AI session, including unavailable storage',async()=>{
 for(const phase of ['queue','handshake','offline','allowed']){
  let checks=0;
  const f=fixture(async()=>{
   checks++;
   if(phase==='offline')throw Error('offline');
   return phase==='queue'||phase==='handshake'&&checks===2;
  });
  await f.start();
  if(phase==='handshake'||phase==='allowed'){
   assert.equal(f.opened.length,1);
   await f.opened[0].listeners('open')[0]();
  }else assert.equal(f.opened.length,0);
  assert.equal(f.messages.some(m=>m.type==='session.start'),phase==='allowed');
  assert.equal(f.hangups.length,phase==='allowed'?0:1);
  if(f.hangups.length)assert.equal(f.hangups[0][2],'completed');
 }
});
test('keypad opt-out racing the final lookup cannot restart a stopped stream',async()=>{
 let resume,checks=0;
 const f=fixture(async()=>++checks===1?false:new Promise(resolve=>{resume=resolve}));
 await f.start();
 const opening=f.opened[0].listeners('open')[0]();
 await f.send({event:'dtmf',streamSid:'another',dtmf:{digit:'9'}});
 assert.equal(f.withdrawals.length,0);
 await f.send({event:'dtmf',streamSid:'stream',dtmf:{digit:'9'}});
 resume(false);await opening;
 assert.equal(f.withdrawals.length,1);
 assert.equal(f.hangups.length,1);
 assert.equal(f.messages.some(m=>m.type==='session.start'),false);
});
