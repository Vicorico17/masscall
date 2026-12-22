import {chromium} from '@playwright/test';
import {offlineBrowserOrigin} from './phone-fixtures.mjs';

export async function launchBrowser(options){
 const phoneSuite=/(?:^|[\\/])(?:ui|landing-ui|analytics-ui|reply-timing-ui)\.mjs$/.test(process.argv[1]||'');
 if(!phoneSuite&&!process.env.MASSCALL_OFFLINE_TEST)return chromium.launch(options);
 const origin=offlineBrowserOrigin();
 const browser=await chromium.launch({...options,args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
 return {
  close:()=>browser.close(),
  async newPage(settings={}){
   const context=await browser.newContext({...settings,serviceWorkers:'block'});
   await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    // Page-level test mocks run first. Never forward a missed phone mock.
    if(url.origin!==origin)return route.abort();
    if(phoneSuite&&url.pathname.startsWith('/api/')&&
       !(route.request().method()==='GET'&&url.search==='?action=config'))return route.abort();
    return route.continue();
   });
   return context.newPage();
  }
 };
}
