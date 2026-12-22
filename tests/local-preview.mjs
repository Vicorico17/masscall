import {once} from 'node:events';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';

// A fresh loopback port avoids accidentally testing a different running app.
process.argv.push('--offline');
process.env.PORT='0';
const {server}=await import('../server.js');
if(!server.listening)await once(server,'listening');
try{
 const base='http://127.0.0.1:'+server.address().port;
 for(const path of ['demo','studio']){
  const config=await fetch(base+'/api/'+path+'?action=config');
  assert.deepEqual(await config.json(),{enabled:false});
 }
 for(const action of ['unregistered-endpoint','reporting','reviews','activity','telephony?action=call','demo?action=start','studio?action=checkout','campaigns?action=create','prompts','rehearsal']){
  const response=await fetch(base+'/api/'+action,{method:'POST'});
  assert.equal(response.status,403,action);
 }
 console.log('PASS local isolation');
 const osEnv=Object.fromEntries(Object.entries(process.env).filter(([name])=>
  /^(SystemRoot|Path|Home|UserProfile|ProgramFiles|ProgramFiles\(x86\)|LocalAppData|AppData|Temp|Tmp|ComSpec|Windir|HomeDrive|HomePath)$/i.test(name)));
 for(const suite of ['analytics-ui','onboarding-ui','journey','tour-ui','simulator-ui','studio-ui','ui','landing-ui','reply-timing-ui']){
  if(process.argv[2]==='ui'&&suite!=='ui')continue;
  const child=spawn(process.execPath,['tests/'+suite+'.mjs'],{stdio:'inherit',env:{
   ...osEnv,MASSCALL_OFFLINE_TEST:'1',MASSCALL_TEST_URL:base,TEST_BASE_URL:base,PLAYWRIGHT_CHANNEL:'chrome'
  }});
  const [code]=await once(child,'exit');
  if(code!==0){console.error('Failed:',suite);process.exitCode=1}
 }
}finally{server.close()}
