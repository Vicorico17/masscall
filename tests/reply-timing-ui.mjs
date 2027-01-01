import {chromium,expect} from '@playwright/test';
import assert from 'node:assert/strict';

function fixture(){
 const rate=8000,count=rate*10,wav=Buffer.alloc(44+count*4);
 wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
 wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(2,22);
 wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*4,28);wav.writeUInt16LE(4,32);wav.writeUInt16LE(16,34);
 wav.write('data',36);wav.writeUInt32LE(count*4,40);
 for(let i=0;i<count;i++){
  const t=i/rate,on=(...areas)=>areas.some(([a,b])=>t>=a&&t<b),value=Math.round(4200*Math.sin(i/9));
  if(on([1,1.8],[5.5,6.2],[8,8.5]))wav.writeInt16LE(value,44+i*4);
  if(on([.1,.6],[4.1,4.35],[4.8,5],[6,7]))wav.writeInt16LE(value,46+i*4);
 }
 return wav;
}
const stereo=fixture(),call='CA'+'a'.repeat(32),recording='RE'+'b'.repeat(32);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||undefined});
try{
 const page=await browser.newPage({viewport:{width:1280,height:1000}});
 const errors=[];const requests=[];let failStereo=false;
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),action=url.searchParams.get('action');
  requests.push([route.request().method(),action]);
  const respond=data=>route.fulfill({json:data});
  if(action==='numbers')return respond({incoming_phone_numbers:[]});
  if(action==='calls')return respond({calls:[{sid:call,to:'+40000000000',from:'+40000000001',status:'completed',duration:'10'}]});
  if(action==='recordings')return respond({recordings:[{sid:recording,status:'completed',channels:2,duration:10}]});
  if(action==='recording-transcript'){
   assert.deepEqual(route.request().postDataJSON(),{recording,call,consent:true});
   return respond({segments:[
    {channel:1,startMs:100,endMs:600,text:'Bună!'},
    {channel:0,startMs:1000,endMs:1800,text:'O întrebare.'},
    {channel:1,startMs:4860,endMs:5000,text:'Acesta e răspunsul.'},
    {channel:0,startMs:5500,endMs:6200,text:'Încă o întrebare.'},
    {channel:1,startMs:6060,endMs:7000,text:'Am răspuns peste tine.'}
   ]});
  }
  if(action==='audio'){
   assert.equal(route.request().headers().authorization,'Bearer fictional-token-1234567890');
   if(url.searchParams.get('channels')==='2'&&failStereo)return route.fulfill({status:422});
   return route.fulfill({contentType:'audio/wav',body:stereo});
  }
  return respond({campaigns:[],livekitEnabled:false});
 });
 await page.goto((process.env.MASSCALL_TEST_URL||'http://localhost:3000')+'/dashboard');
 await page.locator('#owner-token').fill('fictional-token-1234567890');
 await page.locator('#owner-login button[type=submit]').click();
 await page.locator('[data-panel="logs"]').click();
 const open=()=>page.locator('[data-recording]').click();
 const analyze=()=>page.getByRole('button',{name:'Analizează timpul de răspuns'}).click();
 await open();await analyze();
 await page.setViewportSize({width:390,height:844});
 await page.locator('#timing-caller').selectOption('0');
 const report=page.locator('[data-timing-summary]');
 await expect(report).toContainText('maxim: 2,30 s');
 await page.getByLabel('Începutul răspunsului:').selectOption('4800');
 await expect(report).toContainText('maxim: 3,00 s');
 await expect(report).toContainText('1 suprapuneri');
 await expect(report).toContainText('1 fără răspuns detectat');
 assert.equal(requests.filter(([,a])=>a==='recording-transcript').length,0);
 await page.getByRole('button',{name:'Generează transcriptul cu OpenAI'}).click();
 const transcript=page.locator('[data-transcript-lines]');
 const reply=transcript.locator('li').filter({hasText:'Acesta e răspunsul.'});
 await expect(reply).toContainText('Răspuns selectat după 3,00 s');
 await expect(transcript.locator('li').filter({hasText:'Bună!'})).not.toContainText('Început detectat după');
 await expect(transcript.locator('li').filter({hasText:'Am răspuns peste tine.'})).toContainText('Suprapunere: 0,20 s');
 await expect(transcript).toContainText('Fără răspuns detectat');
 await page.getByRole('button',{name:'Ascultă la marcaj'}).first().click();
 await expect.poll(()=>page.locator('dialog audio').evaluate(audio=>audio.currentTime)).toBeGreaterThan(.7);
 await page.locator('#reply-timing input[type=checkbox]').first().uncheck();
 await expect(report).toContainText('Nicio pauză de răspuns măsurabilă');
 await page.keyboard.press('Escape');
 await expect(page.locator('dialog')).not.toBeVisible();
 failStereo=true;
 await page.setViewportSize({width:1280,height:1000});
 await open();await analyze();
 await expect(page.getByText('Înregistrarea nu are două piste separate.')).toBeVisible();
 assert.deepEqual(requests.filter(([method])=>method!=='GET'),[['POST','recording-transcript']]);
 assert.deepEqual(errors,[]);
 console.log('Owner recording timing report: stereo, skipped greeting, playback, overlap, no reply, unavailable stereo, mobile.');
}finally{await browser.close()}
