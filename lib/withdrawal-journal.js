import fs from 'node:fs';
import {isAbsolute,join} from 'node:path';

function syncPath(path,flags){
 const fd=fs.openSync(path,flags,0o600);
 try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
}

const prefix='suppression:v1:';
const marker='.masscall-v1';
const valid=/^[a-f0-9]{64}$/;

// Single writer on a dedicated persistent volume. The directory entry itself
// is the intent. No body can be torn or partially parsed after a crash.
export function createWithdrawalJournal({
 directory,namespace,write,
 syncDirectory=path=>syncPath(path,'r'),
 schedule=(fn,ms)=>setTimeout(fn,ms).unref()
}){
 const queued=new Map();
 let fault=false;
 function filename(ref){return join(directory,ref.slice(prefix.length)+'.pending')}
 function checkMount(){
  if(!directory||!isAbsolute(directory)||!fs.lstatSync(directory).isDirectory())throw Error();
  const file=join(directory,marker);
  if(!valid.test(namespace||'')||!fs.lstatSync(file).isFile()||fs.readFileSync(file,'utf8').trim()!=='masscall-withdrawals-v1:'+namespace)throw Error();
 }
 function record(ref){
  checkMount();
  const file=filename(ref);
  try{syncPath(file,'wx')}
  catch(error){
   if(error.code!=='EEXIST')throw error;
   const stat=fs.lstatSync(file);
   if(!stat.isFile()||stat.size!==0)throw Error();
   syncPath(file,'r+');
  }
  syncDirectory(directory);
 }
 function save(ref){
  if(typeof ref!=='string'||!ref.startsWith(prefix)||!valid.test(ref.slice(prefix.length))){
   return Promise.reject(Error('Invalid withdrawal reference'));
  }
  if(queued.has(ref))return queued.get(ref);
  async function attempt(delay){
   let durable=true;
   try{record(ref)}catch{
    // Never claim readiness following an I/O fault. Still try the shared
    // block so a broken disk alone cannot prevent an immediate withdrawal.
    fault=true;durable=false;
   }
   try{
    if(await write(ref)===false)throw Error();
    if(!durable)throw Error();
    checkMount();
    fs.unlinkSync(filename(ref));
    syncDirectory(directory);
    queued.delete(ref);
   }catch{
    schedule(()=>attempt(Math.min(delay*2,60000)).catch(()=>{}),delay);
    throw Error('Withdrawal persistence not confirmed');
   }
  }
  // Install the lock before invoking the writer, including synchronous errors.
  queued.set(ref,null);
  const first=attempt(1000);
  queued.set(ref,first);
  return first;
 }
 const recovered=[];
 try{
  checkMount();
  const probe=join(directory,'.probe');
  if(fs.existsSync(probe)){
   if(!fs.lstatSync(probe).isFile()||fs.statSync(probe).size!==0)throw Error();
   fs.unlinkSync(probe);
  }
  syncPath(probe,'wx');
  fs.unlinkSync(probe);
  syncDirectory(directory);
  for(const name of fs.readdirSync(directory)){
   if(name===marker)continue;
   if(!name.endsWith('.pending')||!valid.test(name.slice(0,-8))){fault=true;continue}
   const stat=fs.lstatSync(join(directory,name));
   if(!stat.isFile()||stat.size!==0){fault=true;continue}
   recovered.push(save(prefix+name.slice(0,-8)));
  }
 }catch{fault=true}
 function pending(){
  try{checkMount()}catch{fault=true}
  return fault||queued.size>0;
 }
 return {pending,save,ready:Promise.allSettled(recovered)};
}
