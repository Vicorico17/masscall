import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import prompts from './api/prompts.js';
import config from './api/config.js';
import telephony from './api/telephony.js';
import demo from './api/demo.js';
import reporting from './api/reporting.js';
import studio from './api/studio.js';
import rehearsal from './api/rehearsal.js';
import campaigns from './api/campaigns.js';
const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'public');
const offline=process.argv.includes('--offline');
const aggregate=offline&&process.argv.includes('--aggregate');
const metrics=aggregate?await import('./local/aggregate.js'):null;
const store=metrics?.openSimulation(process.env.MASSCALL_TEST_DB||undefined);
const collect=aggregate?metrics.collector(store):null;
export function createAppServer(reportHandler=reporting){
return http.createServer(async(req,res)=>{
 let url;
 try{url=new URL(req.url,'http://localhost')}catch{res.writeHead(400);return res.end()}
 if(offline){
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; form-action 'self'");
  res.setHeader('Cache-Control','no-store');
  if(aggregate && url.pathname==='/api/metrics')
   return collect(req,res,'http://127.0.0.1:'+server.address().port);
  if(aggregate && url.pathname==='/metrics'){res.writeHead(404);return res.end()}
  if(url.pathname==='/metrics' || url.pathname==='/local-metrics.js'){
   const script=url.pathname.endsWith('.js');
   res.setHeader('Content-Type',script?'text/javascript; charset=utf-8':'text/html; charset=utf-8');
   const asset=new URL(script?'./local/metrics.js':'./local/metrics.html',import.meta.url);
   return fs.readFile(asset,(err,data)=>{
    if(err)res.writeHead(404);
    res.end(data);
   });
  }
  if(url.pathname.startsWith('/api/')){
   const configOnly=req.method==='GET' && url.searchParams.get('action')==='config' &&
    ['/api/demo','/api/studio'].includes(url.pathname);
   res.writeHead(configOnly?200:403,{'Content-Type':'application/json; charset=utf-8'});
   return res.end(JSON.stringify(configOnly?{enabled:false}:{error:'Mod local. Serviciile externe sunt dezactivate.'}));
  }
 }
 if(['/api/reporting','/api/reviews','/api/activity'].includes(url.pathname))return reportHandler(req,res);
 if(url.pathname==='/api/prompts')return prompts(req,res);
 if(url.pathname==='/api/config')return config(req,res);
 if(url.pathname==='/api/telephony')return telephony(req,res);
 if(url.pathname==='/api/demo')return demo(req,res);
 if(url.pathname==='/api/studio')return studio(req,res);
 if(url.pathname==='/api/rehearsal')return rehearsal(req,res);
 if(url.pathname==='/api/campaigns')return campaigns(req,res);
 if(url.pathname.startsWith('/api/')){res.writeHead(404);return res.end('Not found')}
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);return res.end()}
 if(['/studio','/studio/','/studio.html','/demo.html','/dashboard.html'].includes(url.pathname)){const destination=url.pathname.startsWith('/studio')?'/dashboard':url.pathname==='/dashboard.html'?'/dashboard':'/';res.writeHead(308,{Location:destination});return res.end()}
 let pathname;try{pathname=decodeURIComponent(url.pathname)}catch{res.writeHead(400);return res.end()}
 if(['/workspace','/workspace/'].includes(pathname))pathname='/studio.html';
 const file=path.resolve(root,'.'+(pathname==='/'?'/demo.html':pathname==='/dashboard'?'/dashboard.html':pathname));
 if(!file.startsWith(root+path.sep)){res.writeHead(404);return res.end()}
 fs.readFile(file,(error,data)=>{if(error){res.writeHead(404);return res.end('Not found')};if(offline && file.endsWith('.html')){
  data=data.toString().replace('<html ', aggregate?'<html data-offline data-aggregate ':'<html data-offline ')
   .replace(/<link[^>]*href="https:\/\/[^>]+>/gi,'')
   .replace(/href="https:\/\/[^"]+"/g,'href="/tour.html"')
   .replace(/<head>/i,'<head><script type="module" src="/local-metrics.js"></script>');
 }
 res.writeHead(200,{'Content-Type':({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'})[path.extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff'});res.end(req.method==='HEAD'?undefined:data)})
});
}
export const server=createAppServer();
if(offline){
 if(store)server.once('close',()=>store.close());
 server.listen(Number(process.env.PORT||(aggregate?3334:3333)),'127.0.0.1',()=>console.log('Masscall local · http://127.0.0.1:'+server.address().port));
}else if(import.meta.main)server.listen(process.env.PORT||3000,()=>console.log('Masscall listening on port '+(process.env.PORT||3000)));
