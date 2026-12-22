// Imported exclusively through the isolated browser test module hooks.
import {createHash} from 'node:crypto';
export * from '../lib/demo.js';
export const hash=value=>createHash('sha256').update(value).digest('hex');
const values=new Map();
export const sessions=()=>[...values.keys()].filter(k=>k.startsWith('studio:session:'));
export const expire=key=>{values.get(key).until=Date.now()-1};
export const own=(phone,sids)=>values.set('studio:calls:'+hash(phone),sids);
export function redis(op,key,...args){
 if(op==='SET'){
  if(args[1]!=='EX'||args[2]!==2592000)throw Error('Unexpected session lifetime');
  values.set(key,{value:args[0],until:Date.now()+args[2]*1000});return 'OK';
 }
 if(op==='DEL')return Number(values.delete(key));
 if(op==='GET'){
  const row=values.get(key);
  return row&&row.until>Date.now()?row.value:null;
 }
 if(op==='LRANGE')return values.get(key)?.slice(args[0],args[1]+1)||[];
 if(op==='EVAL'&&key.includes('PTTL')){
  const row=values.get(args[1]);
  return row&&row.value===args[2]?row.until-Date.now():-2;
 }
 throw Error('Unexpected fixture command');
}
