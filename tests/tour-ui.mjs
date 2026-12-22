import {launchBrowser} from './browser.mjs';
import {expect} from '@playwright/test';
const browser=await launchBrowser({channel:process.env.PLAYWRIGHT_CHANNEL||'chrome'});
try{
 const page=await browser.newPage();
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',req=>{if(req.url().includes('/api/'))errors.push(req.url())});
 for(const width of [360,1280]){
  await page.setViewportSize({width,height:820});
  await page.goto((process.env.MASSCALL_TEST_URL||'http://localhost:3000')+'/tour.html');
  for(const [index,result] of ['Posibilă confirmare','Programare neclară','Refuz'].entries()){
   await page.locator('#options button').nth(index).click();
   await page.locator('#choices button').nth(index).click();
   if(index===1)await page.locator('#choices button').first().click();
   await expect(page.locator('#summary')).toContainText(result);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await page.locator('#retry').click();
   await expect(page.locator('#choices button')).toHaveCount(3);
  }
  await page.locator('#reset').click();
  await expect(page.locator('#dialog')).toContainText('atelier');
 }
 expect(errors).toEqual([]);
 console.log('PASS guest tour desktop + mobile');
}finally{await browser.close()}
