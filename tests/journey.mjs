import {launchBrowser} from './browser.mjs';
import {expect} from '@playwright/test';

const baseURL=process.env.MASSCALL_TEST_URL||'http://localhost:3000';
const browser=await launchBrowser({channel:process.env.PLAYWRIGHT_CHANNEL||'chrome'});
async function checkPage(page){
 await page.evaluate(()=>document.fonts.ready.then(()=>true));
 await expect(page.locator('html')).toHaveAttribute('lang','ro');
 await expect(page.getByRole('heading',{level:1})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),page.url()).toBeLessThanOrEqual(1);
 const controls=page.locator('button:visible, a[href]:visible, input:visible, textarea:visible, select:visible');
 for(const control of await controls.all())await expect(control).toHaveAccessibleName(/\S/);
}
try{
 for(const width of [360,1280]){
  const page=await browser.newPage({viewport:{width,height:820},serviceWorkers:'block'});
  page.setDefaultTimeout(7000);
  const problems=[];
  page.on('pageerror',err=>problems.push(err.message));
  // Only serve static assets and read-only configuration. Never trigger a paid action.
  await page.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url());
   if(req.method()!=='GET'||(url.pathname.startsWith('/api/')&&
      !(/^\/api\/(demo|studio)$/.test(url.pathname)&&url.search==='?action=config'))){
    problems.push(req.method()+' '+url.pathname);
    return route.abort();
   }
   return route.fallback();
  });
  await page.goto(baseURL);
  const sample=page.locator('.sample button').first();
  await sample.press('Enter');
  await expect(sample).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.sample [role=status]')).toHaveText(/Andreea/);
  await checkPage(page);
  await page.locator('a[href="/workspace?practice=1"]:visible').first().click();
  await page.getByLabel('Companie fictivă').fill('Atelier Lalea');
  await page.locator('#try-case').selectOption({index:1});
  await page.locator('#try-question').fill('Ce interval preferați joi?');
  await page.locator('#try-form button').press('Enter');
  await expect(page.locator('#try-next')).toBeVisible();
  await checkPage(page);
  await page.locator('#try-next').click();
  await expect(page.locator('#opening')).toHaveValue(/Atelier Lalea.*interval preferați joi/);
  await expect(page.locator('#title')).toHaveText('Reprogramare');
  const scenarios=page.getByRole('navigation',{name:'Scenarii de test'}).getByRole('button');
  await expect(scenarios).toHaveCount(5);
  for(const button of await scenarios.all()){
   await button.click();
   await page.locator('#check').press('Enter');
   await expect(page.locator('#result strong')).toBeVisible();
   await expect(page.locator('#result')).not.toContainText('De revizuit');
  }
  await expect(page.locator('#progress')).toContainText('5 din 5');
  await expect(page.locator('#report')).toBeEnabled();
  await checkPage(page);
  expect(problems).toEqual([]);
  await page.close();
  console.log('PASS guest journey, '+width+'px');
 }
}finally{await browser.close()}
