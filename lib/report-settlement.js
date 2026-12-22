// No public ingestion route. Only read an immutable committed projection by reference.
const opaque=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x);
const fields=['reference','ownerKey','kind','settledAt','state','held','firstForOwner',
 'capturedPositive','environment','livemode'];
export class ReceiptConflict extends Error {
 constructor(){super('Settlement receipt conflict');this.name='ReceiptConflict'}
}
export function settlementProjection(row,mode,now){
 if(!row||typeof row!=='object'||!['production','fixture'].includes(mode)||!Number.isSafeInteger(now)||
    Reflect.ownKeys(row).length!==fields.length||
    !fields.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(row,k)??{},'value')))
  throw Error('Settlement unavailable');
 const copy=Object.fromEntries(fields.map(k=>[k,row[k]]));
 if(!opaque(copy.reference)||!opaque(copy.ownerKey)||copy.environment!==mode||
    copy.livemode!==(mode==='production')||copy.kind!=='first_paid_plan.v1'||
    copy.state!=='settled'||copy.held!==false||copy.firstForOwner!==true||
    copy.capturedPositive!==true||!Number.isSafeInteger(copy.settledAt)||copy.settledAt<=0||
    copy.settledAt>now||Math.floor(now/86400000)-Math.floor(copy.settledAt/86400000)>6)
  throw Error('Settlement unavailable');
 return Object.freeze(copy);
}
function prepare({enabled,store,readCommitted,clock=Date.now},mode){
 if(enabled!==true||store?.settlementMode!==mode||typeof store.recordSettlement!=='function'||
   typeof readCommitted!=='function')throw Error('Settlement reporting disabled');
 function load(reference){
  if(!opaque(reference))throw Error('Invalid settlement reference');
  return readCommitted(reference);
 }
 function validate(reference,data){
  const row=settlementProjection(data,mode,clock());
  if(row.reference!==reference)throw Error('Settlement unavailable');
  return row;
 }
 function acknowledge(row,receipt){
  if(receipt===true)return true;
  // Inspect the original proof before copying. Rest/spread drops hidden keys
  // and evaluates getters, which cannot establish durable stored facts.
  if(!receipt||typeof receipt!=='object'||Reflect.ownKeys(receipt).length!==fields.length+1)
   throw new ReceiptConflict();
  const proof={};
  for(const key of ['duplicate',...fields]){
   const descriptor=Object.getOwnPropertyDescriptor(receipt,key);
   if(!descriptor||!Object.hasOwn(descriptor,'value')||
      descriptor.value!==(key==='duplicate'?true:row[key]))throw new ReceiptConflict();
   proof[key]=descriptor.value;
  }
  return Object.freeze(proof);
 }
 return {load,validate,acknowledge};
}

// The live path is deliberately unwired. A leased async publisher must await this.
export function firstSettlementConsumer(options={}){
 const {load,validate,acknowledge}=prepare(options,'production');
 const {store}=options;
 return async reference=>{
  const row=validate(reference,await load(reference));
  return acknowledge(row,await store.recordSettlement(row));
 };
}

// Only v5's synchronous local publisher may use this narrow fixture adapter.
export function fixtureSettlementConsumer(options={}){
 const {load,validate,acknowledge}=prepare(options,'fixture');
 const {store}=options;
 return reference=>{
  const row=validate(reference,load(reference));
  return acknowledge(row,store.recordSettlement(row));
 };
}
