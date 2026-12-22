import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {launchBrowser} from './browser.mjs';
import {roPhone} from './phone-fixtures.mjs';
import {openStore} from '../lib/report-store.js';
import * as fixture from './private-fixture.mjs';
import {expect} from '@playwright/test';

const url=path=>new URL(path,import.meta.url).href;
registerHooks({resolve(name,context,next){
 if(context.parentURL===url('../lib/studio.js')&&name==='./demo.js')
  return {shortCircuit:true,url:url('./private-fixture.mjs')};
 if(context.parentURL===url('../api/studio.js')&&name==='../lib/studio.js')
  return {shortCircuit:true,url:url('./private-studio.mjs')};
 return next(name,context);
}});
globalThis.fetch=async()=>{throw Error('External fetch disabled')};
const {createAppServer}=await import('../server.js');
const {studioReporting}=await import('../lib/studio-reporting.js');
const studio=await import('../lib/studio.js');
const dir=mkdtempSync(join(tmpdir(),'mc-private-ui-')),file=join(dir,'private.sqlite');
let store=openStore(file),browser,base,app;
const errors=[];
const paths=new Set(['/reporting.html','/reporting.js','/api/reporting','/api/reviews','/api/activity']);
const server=createServer(async(req,res)=>{
 try{
  if(req.headers.host!==new URL(base).host ||
     (req.method!=='GET'&&req.headers.origin!==base)){res.writeHead(403);return res.end()}
  const path=new URL(req.url,base).pathname;
  if(req.url==='/fixture'&&req.method==='GET'){
   res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
   return res.end('<form method="post"><button formaction="/fixture/a">A</button><button formaction="/fixture/b">B</button></form>');
  }
  if(req.method==='POST'&&['/fixture/a','/fixture/b'].includes(req.url)){
   await studio.createSession(res,roPhone(req.url.endsWith('/a')?1:2));
   res.writeHead(303,{Location:'/reporting.html'});return res.end();
  }
  if(!paths.has(path)&&!(req.url==='/api/studio?action=logout'&&req.method==='POST')){
   res.writeHead(404);return res.end();
  }
  app.emit('request',req,res);
 }catch(e){errors.push(e.message);res.writeHead(500);res.end()}
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
try{
 base='http://127.0.0.1:'+server.address().port;
 process.env.MASSCALL_OFFLINE_TEST='1';process.env.MASSCALL_TEST_URL=base;process.env.SITE_URL=base;
 const origin='https://studio.invalid';
 fixture.own(roPhone(1),['CA'+'a'.repeat(32)]);
 fixture.own(roPhone(2),['CA'+'b'.repeat(32)]);
 const source={...fixture,sessionPhone:studio.sessionPhone,ownCallIds:studio.ownCallIds,configured:()=>true,site:()=>origin};
 function mount(){
  const adapter=studioReporting({origin,environment:'production',store,source});
  app=createAppServer((req,res)=>{
   // The test proxy has already required the literal loopback origin on writes.
   if(req.headers.origin===base)req.headers.origin=origin;
   return adapter.handle(req,res);
  });
 }
 mount();
 browser=await launchBrowser({channel:'chrome'});
 async function login(owner,width=1100){
  const page=await browser.newPage({viewport:{width,height:820}});
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(5000);
  await page.goto(base+'/fixture');
  await page.getByText(owner,{exact:true}).click();
  await expect(page.locator('#status')).toContainText('Nu ai acces');
  await expect(page.locator('#report')).toBeHidden();
  await page.locator('summary').click();
  await expect(page.locator('#call option')).toHaveCount(1);
  await page.locator('#search button').click();
  await expect(page.locator('#edit')).toBeVisible();
  return page;
 }
 async function status(page,path,method='GET',data){
  return page.evaluate(async({path,method,data})=>{
   const r=await fetch(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
   return [r.status,r.headers.get('Cache-Control'),await r.text()];
  },{path,method,data});
 }
 const a=await login('A');
 const ref=await a.locator('#call').inputValue();
 assert.match(ref,/^[a-f0-9]{64}$/);
 const privatePath='/api/reviews?call='+ref;
 assert.equal((await status(a,'/api/reporting'))[0],403);
 await a.selectOption('#result','follow_up');
 await a.fill('#notes','Only synthetic account A');
 await a.click('#edit button');
 await expect(a.locator('#message')).toHaveText('Evaluare salvată.');
 store.close();store=openStore(file);mount();
 const again=await login('A',360);
 assert.notEqual(a.context(),again.context());
 await expect(again.locator('#notes')).toHaveValue('Only synthetic account A');
 assert.equal(await again.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.equal(await again.evaluate(()=>localStorage.length+sessionStorage.length),0);
 console.log('PASS two independent A sessions after database reopen, mobile layout and global denial');
 const b=await login('B');
 await expect(b.locator('#notes')).toHaveValue('');
 assert.notEqual(await b.locator('#call').inputValue(),ref);
 for(const method of ['GET','PUT']){
  const [code,cache,body]=await status(b,privatePath,method,method==='PUT'?{notes:'forged',version:1,result:'other'}:undefined);
  assert.equal(code,404);assert.match(cache,/no-store/);assert.equal(body,'{}');
 }
 assert.equal((await status(b,'/api/activity','POST',{event:'paid'}))[0],400);
 assert.equal((await status(b,'/api/reporting'))[0],403);
 assert.deepEqual(store.totals(),[]);
 console.log('PASS B cannot read or overwrite A, submit paid, or access global totals');
 const otherTab=await a.context().newPage();
 await otherTab.goto(base+'/reporting.html');
 await otherTab.locator('summary').click();
 await expect(otherTab.locator('#call option')).toHaveCount(1);
 await otherTab.click('#search button');
 await expect(otherTab.locator('#notes')).toHaveValue('Only synthetic account A');
 const before=fixture.sessions();
 await a.click('#logout');
 await expect(a.locator('#status')).toHaveText('Te-ai deconectat.');
 assert.equal(fixture.sessions().length,before.length-1);
 await expect(otherTab.locator('#notes')).toHaveValue('');
 await expect(otherTab.locator('#edit')).toBeHidden();
 for(const path of [privatePath,'/api/reporting','/api/reviews'])assert.equal((await status(a,path))[0],401);
 assert.equal((await status(again,privatePath))[0],200);
 console.log('PASS actual Studio logout clears sibling tab and revokes only the current session');
 fixture.expire(before[1]);
 await again.fill('#notes','expired attempt');
 await again.click('#edit button');
 await expect(again.locator('#edit')).toBeHidden();
 await expect(again.locator('#notes')).toHaveValue('');
 assert.equal((await status(again,privatePath))[0],401);
 const fresh=await login('A');
 await expect(fresh.locator('#notes')).toHaveValue('Only synthetic account A');
 assert.deepEqual(errors,[]);
 console.log('PASS expired write denied, stale contents removed, original persisted review unchanged');
}finally{
 await browser?.close();
 server.closeAllConnections();server.close();store.close();
 unlinkSync(file);rmdirSync(dir);
}
