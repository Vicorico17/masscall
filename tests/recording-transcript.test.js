import {test} from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/telephony.js';
import {splitRecordingWav,runRecordingTranscript} from '../lib/recording-transcript.js';

const recording='RE'+'b'.repeat(32),call='CA'+'a'.repeat(32),token='synthetic-workspace-code-12345';
function stereo(){
 const frames=8000,buf=Buffer.alloc(44+frames*4);
 buf.write('RIFF',0);buf.writeUInt32LE(buf.length-8,4);buf.write('WAVEfmt ',8);
 buf.writeUInt32LE(16,16);buf.writeUInt16LE(1,20);buf.writeUInt16LE(2,22);
 buf.writeUInt32LE(8000,24);buf.writeUInt32LE(32000,28);buf.writeUInt16LE(4,32);buf.writeUInt16LE(16,34);
 buf.write('data',36);buf.writeUInt32LE(frames*4,40);
 buf.writeInt16LE(1000,44);buf.writeInt16LE(-2000,46);
 return buf;
}
async function request({auth=true,body={recording,call,consent:true}}={}){
 let response;
 await handler({method:'POST',url:'/api/telephony?action=recording-transcript',headers:{authorization:auth?'Bearer '+token:''},body},{
  writeHead(status,headers){response={status,headers}},end(payload){response.data=JSON.parse(payload)}
 });
 return response;
}
test('stereo PCM splits into aligned independent mono tracks',()=>{
 const {tracks,durationMs}=splitRecordingWav(stereo());
 assert.equal(durationMs,1000);
 assert.deepEqual(tracks.map(track=>track.readUInt16LE(22)),[1,1]);
 assert.deepEqual(tracks.map(track=>track.readInt16LE(44)),[1000,-2000]);
 const mono=stereo();mono.writeUInt16LE(1,22);
 assert.throws(()=>splitRecordingWav(mono),{status:422});
 assert.throws(()=>splitRecordingWav(stereo().subarray(0,100)),{status:422});
});
test('bridge checks recording ownership and calls only STT on separate tracks',async()=>{
 process.env.MASSCALL_ADMIN_TOKEN=token;
 process.env.TWILIO_ACCOUNT_SID='AC'+'c'.repeat(32);
 process.env.TWILIO_AUTH_TOKEN='fictional-twilio-token';
 process.env.OPENAI_API_KEY='fictional-openai-key';
 const original=globalThis.fetch,requests=[];let match=false,rateLimit=false;
 globalThis.fetch=async (url,options)=>{
  url=String(url);requests.push(url);
  if(url.endsWith('.json'))return Response.json({status:'completed',call_sid:match?call:'CA'+'0'.repeat(32)});
  if(url.endsWith('.wav?RequestedChannels=2'))return new Response(stereo());
  assert.equal(url,'https://api.openai.com/v1/audio/transcriptions');
  assert.equal(options.body.get('model'),'gpt-4o-transcribe-diarize');
  assert.equal(options.body.get('response_format'),'diarized_json');
  assert.equal(options.body.get('chunking_strategy'),'auto');
  assert.equal(options.headers.Authorization,'Bearer fictional-openai-key');
  if(rateLimit)return Response.json({error:'private data'},{status:429});
  const pcm=Buffer.from(await options.body.get('file').arrayBuffer());
  const word=pcm.readInt16LE(44)>0?'Apelant':'Agent';
  return Response.json({segments:[{start:.2,end:.8,text:word},{start:.8,end:.6,text:'bad'}]});
 };
 try{
  const input={recording,call,consent:true};
  await assert.rejects(runRecordingTranscript({recording,call}),{status:400});
  assert.equal(requests.length,0);
  await assert.rejects(runRecordingTranscript(input),{status:404});
  assert.equal(requests.length,1);
  match=true;
  const segments=await runRecordingTranscript(input);
  assert.deepEqual(segments,[{channel:0,startMs:200,endMs:800,text:'Apelant'},{channel:1,startMs:200,endMs:800,text:'Agent'}]);
  assert.equal(requests.length,5);
  rateLimit=true;
  await assert.rejects(runRecordingTranscript(input),{status:429,message:'Furnizorul nu a putut genera transcriptul.'});
 }finally{globalThis.fetch=original;delete process.env.OPENAI_API_KEY}
});

test('workspace proxy requires explicit consent and sends only identifiers to the configured bridge',async()=>{
 process.env.MASSCALL_ADMIN_TOKEN=token;
 process.env.VOICE_BRIDGE_URL='wss://bridge.example.test/media';
 process.env.VOICE_BRIDGE_SECRET='fictional-bridge-secret';
 delete process.env.OPENAI_API_KEY;
 const original=globalThis.fetch,requests=[];
 globalThis.fetch=async (url,options)=>{
  requests.push(String(url));
  assert.equal(String(url),'https://bridge.example.test/recording-transcript');
  assert.equal(options.headers.Authorization,'Bearer fictional-bridge-secret');
  assert.equal(options.redirect,'error');
  assert.deepEqual(JSON.parse(options.body),{recording,call,consent:true});
  return Response.json({segments:[],other:'not exposed'});
 };
 try{
  assert.equal((await request({auth:false})).status,401);
  assert.equal((await request({body:{recording,call}})).status,400);
  assert.equal(requests.length,0);
  const r=await request();
  assert.equal(r.status,200);assert.equal(r.headers['Cache-Control'],'no-store');
  assert.deepEqual(r.data,{segments:[]});assert.equal(requests.length,1);
 }finally{globalThis.fetch=original}
});
