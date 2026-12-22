import './block-network.mjs';
import {registerHooks} from 'node:module';
// Keep real validation and serialization, but replace synthetic destinations
// after binding permissions, before the provider transport. Test process only.
const url=path=>new URL(path,import.meta.url).href;
registerHooks({
 resolve(specifier,context,next){
  if(specifier==='./telephony.js'&&context.parentURL===url('../lib/dial.js'))
   return {shortCircuit:true,url:url('./fixture-dial.mjs')};
  if((specifier==='../lib/telephony.js'&&['telephony','campaigns'].some(n=>context.parentURL===url('../api/'+n+'.js')))||
     (specifier==='./telephony.js'&&context.parentURL===url('../lib/campaigns.js')))
   return {shortCircuit:true,url:url('./fixture-outbound.mjs')};
  for(const name of ['studio']){
   if(context.parentURL===url('../api/'+name+'.js')&&specifier==='../lib/'+name+'.js')
    return {shortCircuit:true,url:url('./fixture-'+name+'.mjs')};
  }
  return next(specifier,context);
 }
});
