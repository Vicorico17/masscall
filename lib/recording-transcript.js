import {twilio} from './telephony.js';
const maxBytes=20_000_000,maxSeconds=310;
const problem=(status,message)=>Object.assign(new Error(message),{status});

export function splitRecordingWav(buffer){
 if(buffer.length<44||buffer.length>maxBytes||buffer.toString('ascii',0,4)!=='RIFF'||buffer.toString('ascii',8,12)!=='WAVE')throw problem(422,'Formatul înregistrării stereo nu este acceptat.');
 let format,data;
 for(let pos=12;pos+8<=buffer.length;){
  const name=buffer.toString('ascii',pos,pos+4),size=buffer.readUInt32LE(pos+4),start=pos+8;
  if(size>buffer.length-start)throw problem(422,'Înregistrarea audio este incompletă.');
  if(name==='fmt ')format=buffer.subarray(start,start+size);
  if(name==='data')data=buffer.subarray(start,start+size);
  pos=start+size+(size%2);
 }
 if(!format||format.length<16||!data?.length||data.length%4||format.readUInt16LE(0)!==1||format.readUInt16LE(2)!==2||format.readUInt16LE(12)!==4||format.readUInt16LE(14)!==16)throw problem(422,'Sunt necesare două piste audio separate în format PCM.');
 const rate=format.readUInt32LE(4),frames=data.length/4;
 if(rate<8000||rate>16000||frames/rate>maxSeconds)throw problem(422,'Înregistrarea nu se încadrează în limitele de transcriere.');
 const tracks=[0,1].map(channel=>{
  const mono=Buffer.alloc(44+frames*2);
  mono.write('RIFF',0);mono.writeUInt32LE(mono.length-8,4);mono.write('WAVEfmt ',8);
  mono.writeUInt32LE(16,16);mono.writeUInt16LE(1,20);mono.writeUInt16LE(1,22);
  mono.writeUInt32LE(rate,24);mono.writeUInt32LE(rate*2,28);mono.writeUInt16LE(2,32);mono.writeUInt16LE(16,34);
  mono.write('data',36);mono.writeUInt32LE(frames*2,40);
  for(let n=0;n<frames;n++)mono.writeInt16LE(data.readInt16LE(n*4+channel*2),44+n*2);
  return mono;
 });
 return {tracks,durationMs:Math.round(frames/rate*1000)};
}

async function boundedWav(response){
 if(Number(response.headers.get('content-length'))>maxBytes)throw problem(422,'Înregistrarea este prea mare pentru transcriere.');
 if(!response.body)throw problem(502,'Nu am putut citi înregistrarea.');
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   total+=value.byteLength;
   if(total>maxBytes){await reader.cancel();throw problem(422,'Înregistrarea este prea mare pentru transcriere.')}
   chunks.push(value);
  }
 }finally{reader.releaseLock()}
 return Buffer.concat(chunks,total);
}

export async function transcribeRecording({recording,account,token,openaiKey}){
 if(!openaiKey)throw problem(503,'Transcrierea nu este configurată în acest spațiu.');
 const source=await fetch(`https://api.twilio.com/2010-04-01/Accounts/${account}/Recordings/${recording}.wav?RequestedChannels=2`,{
  headers:{Authorization:'Basic '+Buffer.from(`${account}:${token}`).toString('base64')},signal:AbortSignal.timeout(15000)
 });
 if(source.status===400)throw problem(422,'Înregistrarea nu are două piste separate.');
 if(!source.ok)throw problem(502,'Nu am putut încărca înregistrarea pentru transcriere.');
 const {tracks,durationMs}=splitRecordingWav(await boundedWav(source));
 return Promise.all(tracks.map(async(wav,channel)=>{
  const form=new FormData();
  form.set('model','gpt-4o-transcribe-diarize');form.set('response_format','diarized_json');
  form.set('chunking_strategy','auto');form.set('file',new Blob([wav],{type:'audio/wav'}),'pista.wav');
  let result;
  try{
   result=await fetch('https://api.openai.com/v1/audio/transcriptions',{
    method:'POST',headers:{Authorization:'Bearer '+openaiKey},body:form,signal:AbortSignal.timeout(45000)
   });
  }catch{throw problem(502,'Furnizorul de transcriere nu a răspuns.')}
  if(!result.ok)throw problem(result.status===429?429:502,'Furnizorul nu a putut genera transcriptul.');
  const payload=await result.json();
  if(!Array.isArray(payload?.segments))throw problem(502,'Furnizorul nu a returnat marcajele transcriptului.');
  return payload.segments.slice(0,500).flatMap(segment=>{
   const {start,end,text}=segment||{};
   const startMs=Math.round(start*1000),endMs=Math.min(durationMs,Math.round(end*1000));
   return Number.isFinite(start)&&Number.isFinite(end)&&startMs>=0&&endMs>startMs&&typeof text==='string'&&text.trim()
    ?[{channel,startMs,endMs,text:text.trim().slice(0,4000)}]:[];
  });
 })).then(tracks=>tracks.flat().sort((a,b)=>a.startMs-b.startMs||a.channel-b.channel));
}

export function validateTranscriptRequest({recording,call,consent}={}){
 if(consent!==true)throw problem(400,'Confirmă acordul pentru trimiterea audio la transcriere.');
 if(typeof recording!=='string'||typeof call!=='string'||!/^RE[0-9a-f]{32}$/i.test(recording)||!/^CA[0-9a-f]{32}$/i.test(call))throw problem(400,'Identificator de apel sau de înregistrare invalid.');
 return {recording,call,consent};
}

let active=0;
export async function runRecordingTranscript(input){
 const {recording,call}=validateTranscriptRequest(input);
 if(active>=2)throw problem(429,'Sunt deja două transcrieri în curs. Încearcă mai târziu.');
 active++;
 try{
  const metadata=await twilio(`Recordings/${recording}.json`);
  if(metadata.call_sid!==call)throw problem(404,'Înregistrarea nu aparține acestui apel.');
  if(metadata.status!=='completed')throw problem(409,'Înregistrarea se procesează încă.');
  return await transcribeRecording({recording,account:process.env.TWILIO_ACCOUNT_SID,token:process.env.TWILIO_AUTH_TOKEN,openaiKey:process.env.OPENAI_API_KEY});
 }finally{active--}
}
