import {launchBrowser} from './browser.mjs';
import {expect} from '@playwright/test';
import {resolve} from 'node:path';

const browser=await launchBrowser({channel:process.env.PLAYWRIGHT_CHANNEL||'chrome'});
try{
 for(const width of [320,360,390,768,1280]){
  const page=await browser.newPage({viewport:{width,height:800},serviceWorkers:'block'});
  page.setDefaultTimeout(3500);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  let config=0;
  await page.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url());
   if(req.method()!=='GET'||url.origin!=='http://test.invalid'){
    if(req.method()!=='GET')errors.push(req.method());
    return route.abort();
   }
   if(url.pathname==='/api/demo'&&url.search==='?action=config'){
    config++;
    return route.fulfill({status:config===1?503:200,json:{enabled:true}});
   }
   if(url.pathname.startsWith('/api/')){errors.push(url.pathname);return route.abort()}
   const asset=({'/':'demo.html','/workspace':'studio.html'})[url.pathname]||url.pathname.slice(1);
   return route.fulfill({path:resolve('public',asset)});
  });
  async function fits(){
   expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  }
  await page.goto('http://test.invalid/');
  await expect(page.locator('#phone')).toBeHidden();
  await page.getByText(/Verifică din nou/).click();
  await expect(page.locator('#phone')).toBeHidden();
  await page.getByText(/Preferi un apel real/).click();
  await expect(page.locator('#demo-badge')).toHaveText('APEL REAL');
  await expect(page.locator('#consent')).not.toBeChecked();
  await page.check('#consent');
  await page.fill('#phone','07');
  await expect(page.locator('#consent')).not.toBeChecked();
  await fits();
  await page.getByText(/Revino la demonstrația text/).click();
  await expect(page.locator('#phone')).toBeHidden();
  await page.locator('.sample button').last().press('Enter');
  await expect(page.locator('.sample [role=status]')).toContainText('Închei');
  await fits();
  await page.click('.example-next');
  await page.fill('#try-company','   ');
  await page.fill('#try-question','');
  await page.click('#try-form button');
  await expect(page.locator('#try-company')).toBeFocused();
  await expect(page.locator('#try-company')).toHaveAccessibleDescription(/Introdu numele/);
  await page.fill('#try-company','Atelier Iris');
  await page.click('#try-form button');
  await expect(page.locator('#try-question')).toBeFocused();
  await page.fill('#try-question','Mai este potrivită ora 10?');
  await page.click('#try-form button');
  await expect(page.locator('#try-result')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#try-next')).toBeFocused();
  await page.fill('#try-company','Atelier Lalea');
  await expect(page.locator('#try-next')).toBeHidden();
  await page.click('#try-form button');
  await fits();
  await page.click('#try-next');
  await expect(page.locator('#opening')).toHaveValue(/Atelier Lalea/);
  expect(await page.evaluate(()=>sessionStorage.getItem('masscall:example'))).toBeNull();
  await fits();
  expect(errors).toEqual([]);
  await page.close();
  console.log('PASS onboarding '+width);
 }
}finally{await browser.close()}
