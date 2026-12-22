import {launchBrowser} from './browser.mjs';
import {expect} from '@playwright/test';
const browser=await launchBrowser({channel:process.env.PLAYWRIGHT_CHANNEL||'chrome'});
try{
 const page=await browser.newPage({viewport:{width:360,height:800}});
 let count=0;
 await page.route('**/api/rehearsal',route=>{
  count++;
  return route.fulfill({json:{reply:'Închei acum.',callComplete:true}});
 });
 await page.goto((process.env.MASSCALL_TEST_URL||'http://localhost:3000')+'/simulator.html');
 await page.locator('#batch').click();
 await expect(page.locator('#progress')).toContainText('5 reușite');
 const download=page.waitForEvent('download');
 await page.locator('#report').click();
 const report=await download;
 const {readFile}=await import('node:fs/promises');
 const rows=JSON.parse(await readFile(await report.path(),'utf8'));
 expect(rows).toHaveLength(5);
 expect(count).toBe(0);
 for(const button of await page.locator('nav button').all()){
  await button.click();
  await page.locator('#check').click();
  await expect(page.locator('#result strong')).toBeVisible();
  await expect(page.locator('#result')).not.toContainText('De revizuit');
 }
 await expect(page.locator('#progress')).toContainText('5 din 5');
 await expect(page.locator('#report')).toBeEnabled();
 expect(count).toBe(0);
 await page.locator('#reply').fill('Revin mâine.');
 await page.locator('#check').click();
 await expect(page.locator('#result')).toContainText('De revizuit');
 if(process.env.MASSCALL_OFFLINE_TEST){await expect(page.locator('summary')).toBeHidden();await page.locator('html').evaluate(el=>el.removeAttribute('data-offline'))}
 await page.locator('summary').click();
 await page.locator('#token').fill('mock');
 await page.locator('#generate').click();
 await expect(page.locator('#source')).toContainText('Răspuns AI');
 expect(count).toBe(1);
 for(const width of [360,1280]){
  await page.setViewportSize({width,height:800});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 }
 console.log('PASS simulator');
}finally{await browser.close()}
