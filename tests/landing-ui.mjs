import {roPhone} from './phone-fixtures.mjs';
import {launchBrowser} from './browser.mjs';
import assert from 'node:assert/strict';
const mobile=roPhone(1);
const browser=await launchBrowser({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL||undefined});
const page=await browser.newPage({viewport:{width:390,height:844}});
let calls=0,starts=0,readinessChecks=0;const errors=[];page.on('pageerror',error=>errors.push(error.message));
try{
 // A missing mock must fail inside Chrome, before reaching even the offline server.
 await page.goto(process.env.MASSCALL_TEST_URL+'/metrics');
 assert.equal(await page.evaluate(async()=>{
  try{await fetch('/api/fixture-boundary',{method:'POST'});return false}
  catch{return true}
 }),true);
 await page.route('**/api/**',async route=>{
  const req=route.request(),url=new URL(req.url()),action=url.searchParams.get('action');
  assert.equal(url.pathname,'/api/demo');assert.equal(req.headers().authorization,undefined);
  if(action==='status')return route.fulfill({json:{status:'completed'}});
  if(action==='ready'){readinessChecks++;return route.fulfill({status:readinessChecks===1?503:200,json:{ready:readinessChecks>1}})}
  if(action==='config')return route.fulfill({json:{enabled:true,turnstileSiteKey:null,from:null}});
  const body=req.postDataJSON();assert.equal(body.phone,mobile);assert.equal(body.consent,true);
  if(action==='start'){assert.ok(readinessChecks>=2,'Wait for bridge before sending SMS');starts++;return route.fulfill({json:{status:'code-sent',requestId:'r'.repeat(32)}})}
  if(action==='call'){
   if(body.code!=='123456')return route.fulfill({status:400,json:{error:'Codul nu este corect sau a expirat.'}});
   calls++;return route.fulfill({status:201,json:{status:'queued',token:'t'.repeat(32)}});
  }
  throw new Error('Unexpected action '+action);
 });
 const base=process.env.TEST_BASE_URL||'http://localhost:3000/';
 await page.goto(base+'/?utm_source=qa&utm_medium=test&utm_campaign=pilot&utm_content=private');await page.locator('.mode-choice:visible').click();await page.locator('#start-button:enabled').waitFor();
 assert.equal(await page.locator('input[type=password]').count(),0);
 const button=await page.locator('#start-button').boundingBox();assert.ok(button.y+button.height<844,'Test button visible without scrolling on mobile');
 await page.locator('#phone').fill('0'+mobile.slice(3).match(/.{3}/g).join(' '));await page.locator('#consent').check();await page.locator('#start-button').click();await page.locator('#code-form').waitFor({timeout:3000});assert.equal(starts,1);assert.equal(calls,0);
 await page.locator('#code').fill('000000');await page.locator('#code-form .primary-button').click();await page.getByText('Codul nu este corect sau a expirat.').waitFor();assert.equal(calls,0);
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('masscall:local-funnel:v1')).counts);
 if(process.env.MASSCALL_OFFLINE_TEST)assert.deepEqual(await read(),{'qa/test/pilot':{visit:1,free_attempt:1}});
 await page.locator('#code').fill('123456');await page.locator('#code-form .primary-button').click();await page.getByText('Apel în așteptare',{exact:true}).waitFor();assert.equal(calls,1);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
 if(process.env.MASSCALL_OFFLINE_TEST){
  await page.getByText('Apel încheiat',{exact:true}).waitFor({timeout:9000});
  assert.deepEqual(await read(),{'qa/test/pilot':{visit:1,free_attempt:1,free_verified:1,free_completed:1}});
  await page.goto(base+'/metrics');
  assert.equal(await page.locator('tbody tr').filter({hasText:'Apel gratuit încheiat'}).locator('td').last().innerText(),'1');
  await page.locator('#clear').click();
  assert.equal(await page.locator('tbody tr').count(),0);
  console.log('PASS simulated free call completion, attribution, exact counters and local clear');
 }
 console.log('PASS: mobile test visible, no workspace code, SMS verification, wrong-code retry, call request without admin credentials.');
}catch(error){console.error('Page message:',await page.locator('#demo-message').textContent());console.error('Browser errors:',errors);throw error}finally{await browser.close()}
