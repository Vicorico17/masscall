import assert from 'node:assert/strict';
import {launchBrowser} from './browser.mjs';

assert.equal(process.env.MASSCALL_OFFLINE_TEST,'1');
const base=new URL(process.env.MASSCALL_TEST_URL);
assert.equal(base.hostname,'127.0.0.1');
const endpoint=new URL('/api/metrics',base).href;
const browser=await launchBrowser({channel:process.env.PLAYWRIGHT_CHANNEL||'chrome'});
try{
 const contexts=new Set();
 for(let i=0;i<2;i++){
  const page=await browser.newPage();
  contexts.add(page.context());
  const requests=[],statuses=[];
  const matches=r=>r.method()==='POST' && new URL(r.url()).pathname==='/api/metrics';
  page.on('request',r=>{if(matches(r))requests.push(r)});
  page.on('response',r=>{if(matches(r.request()))statuses.push(r.status())});
  await page.goto(new URL('/?utm_source=qa&utm_medium=test&utm_campaign=pilot&utm_content=excluded',base).href);
  const sample=page.locator('.sample button').first();
  await sample.click();
  await page.waitForLoadState('networkidle');
  await page.reload();
  await sample.click();
  await page.waitForLoadState('networkidle');
  assert.equal(requests.length,2);
  for(const request of requests){
   assert.equal(request.headers().referer,undefined);
   assert.equal(request.headers().cookie,undefined);
  }
  assert.equal(statuses.length,2);
  assert.ok(statuses.every(status=>status>=200 && status<300));
  assert.deepEqual(requests.map(r=>{
   assert.equal(r.url(),endpoint);
   return r.postDataJSON();
  }).sort((a,b)=>a.event.localeCompare(b.event)),[
   {event:'sample',bucket:'qa/test/pilot'},
   {event:'visit',bucket:'qa/test/pilot'}
  ]);
  if(i===0){
   await page.goto(new URL('/tour.html',base).href);
   await page.locator('#choices button').first().click();
   await page.locator('#result fieldset button').first().click();
   await page.waitForLoadState('networkidle');
   assert.deepEqual(requests.slice(2).map(r=>r.postDataJSON().event).sort(),['feedback_helpful','tour']);
  }
  const status=await page.evaluate(async url=>(await fetch(url)).status,endpoint);
  assert.equal(status,405,'Public read must be blocked');
 }
 assert.equal(contexts.size,2);
 console.log('PASS isolated aggregate visits, first-touch attribution, payload allowlist, reload deduplication and blocked reads');
}finally{await browser.close()}
