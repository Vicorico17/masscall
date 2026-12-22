// Optional test adapter at v3's mock Calls, Redis and bridge-health boundaries.
// Registry rows are trusted fixture setup. This is not a request handler.
import {ACCOUNT} from './mock-calls.mjs';

export function v3MockBoundary({enabled=false,lab,namespace,registry}={}){
 if(enabled!==true)return null;
 if(!lab||!Array.isArray(registry)||!registry.length)throw Error('Missing fixture registry');
 const principals=new Map(),destinations=new Map(),blocks=new Map(),reverse=new Map(),legacy=new Map();
 const opaque=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 const reserved=x=>/^\+1\d{3}55501\d{2}$/.test(x);
 let fault=false;
 function check(valid){
  if(!valid){fault=true;throw Error('Unbound mock transport operation')}
 }
 check(opaque(namespace)&&lab.namespace===namespace);
 for(const {tenant,owner,from,to,legacyRef,suppressionRef} of registry){
  check(opaque(owner)&&opaque(legacyRef)&&reserved(from)&&reserved(to)&&
    /^suppression:v1:[0-9a-f]{64}$/.test(suppressionRef));
  // The trusted system caller uses an isolated owner and has no tenant.
  check(tenant===undefined||tenant===owner);
  const principal=tenant??'system';
  check(!principals.has(principal)||principals.get(principal)===owner);
  for(const [key,value] of principals)check(value!==owner||principal===key);
  principals.set(principal,owner);
  check(!reverse.has(to)||reverse.get(to)===suppressionRef);
  check(!legacy.has(legacyRef)||legacy.get(legacyRef)===to);
  legacy.set(legacyRef,to);
  reverse.set(to,suppressionRef);
  const prior=destinations.get(suppressionRef);
  check(!prior||(prior.to===to&&prior.legacyRef===legacyRef));
  const dest=prior??{to,legacyRef,allowed:new Set()};
  dest.allowed.add(owner+'|'+from);
  destinations.set(suppressionRef,dest);
  blocks.set(suppressionRef,()=>lab.withdrawAll(to));
  if(tenant){
   const key='studio:tenant-block:v3:'+tenant+':'+legacyRef;
   blocks.set(key,()=>lab.forTenant(owner).withdraw(to));
  }
 }
 return Object.freeze({
  async create({account,context,from,to}){
   check(!fault&&account===ACCOUNT&&context?.namespace===namespace&&context.recording===false);
   const owner=principals.get(context.tenant===undefined?'system':context.tenant);
   const dest=destinations.get(context.suppressionRef);
   check(owner&&dest?.allowed.has(owner+'|'+from)&&dest.to===to&&dest.legacyRef===context.legacyRef);
   return lab.forTenant(owner).start({attemptId:context.nonce,from,to});
  },
  // Call only for a trusted suppression write, before acknowledging that write.
  onBlock(key){
   const persist=blocks.get(key);
   check(persist);
   return persist();
  },
  health(current){
   if(fault||!lab.ready())return {status:'unavailable',ready:false};
   return current;
  }
 });
}
