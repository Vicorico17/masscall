import {launchBrowser} from './browser.mjs';
import {expect} from '@playwright/test';
import {resolve} from 'node:path';
const browser=await launchBrowser({channel:process.env.PLAYWRIGHT_CHANNEL||'chrome',headless:true});
try{
 const page=await browser.newPage();
 const errors=[],requests=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.hostname!=='test.invalid')return route.abort();
  if(url.pathname==='/api/studio'){
   requests.push(url.search);
   return route.fulfill({json:{enabled:false}});
  }
  const asset=url.pathname==='/workspace'?'studio.html':url.pathname.slice(1);
  if(!['studio.html','studio.css','demo.css','studio.js','call-flow.js','call-starters.js','identity.js'].includes(asset))return route.abort();
  return route.fulfill({path:resolve('public',asset)});
 });
 for(const width of [360,1280]){
  await page.setViewportSize({width,height:844});
  await page.goto('https://test.invalid/workspace');
  await expect(page.locator('#try-workspace')).toBeVisible();
  await expect(page.locator('#checkout')).toBeHidden();
  await expect(page.locator('#try-next')).toBeHidden();
  await page.locator('#try-company').fill('<firma>');
  for(const index of [1,2,0]){
   await page.locator('#try-case').selectOption({index});
   await page.locator('#try-form button').click();
   await expect(page.locator('#try-result')).toContainText('<firma>');
   await expect(page.locator('#try-next')).toHaveAttribute('href','/simulator.html');
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
  await page.reload();
  await expect(page.locator('#try-company')).toHaveValue('Atelier Iris');
 }
 expect(requests.every(action=>action==='?action=config')).toBe(true);
 expect(errors).toEqual([]);
 console.log('PASS local workspace preview, 360 and 1280 px, no contacts or billing');
}finally{await browser.close()}
