// One bounded metadata probe per refresh, even during concurrent call starts.
export function createHealthProbe(liveModel,backendModel,checkModel,now=Date.now){
 let snapshot,expires=0,pending;
 const models=[...new Set([liveModel,backendModel])];
 return function health(){
  if(pending)return pending;
  if(snapshot&&now()<expires)return Promise.resolve(snapshot);
  pending=Promise.all(models.map(async model=>{
   try{return [model,await checkModel(model)]}
   catch{return [model,'network_error']}
  })).then(entries=>{
   const ready=entries.every(([,value])=>value==='listed');
   expires=now()+(ready?30000:5000);
   snapshot={status:ready?'ok':'unavailable',liveModel,backendModel,modelAccess:Object.fromEntries(entries)};
   return snapshot;
  }).finally(()=>{pending=undefined});
  return pending;
 };
}

export function bridgeReady(data){
 if(data?.status!=='ok'||data.ready===false)return false;
 const access=data.modelAccess;
 // Legacy endpoints may only expose status. Never ignore advertised checks.
 if(access===undefined)return !data.liveModel&&!data.backendModel;
 if(!access||typeof access!=='object'||Array.isArray(access))return false;
 const checks=Object.values(access);
 return checks.length>0&&checks.every(value=>value==='listed')&&
  [data.liveModel,data.backendModel].every(model=>!model||access[model]==='listed');
}
