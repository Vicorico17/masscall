import './no-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {fixtureFields,offlineBrowserOrigin,roPhone} from './phone-fixtures.mjs';
import {numberKey} from '../public/identity.js';
import {prepareTestCall} from '../public/call-flow.js';

const dashboard=readFileSync(new URL('../public/dashboard.js',import.meta.url),'utf8');
test('all nine public samples are masked, distinct and rejected by the dial form',()=>{
 const values=[...dashboard.matchAll(/(?:number|to):'([^']*•[^']*)'/g)].map(m=>m[1]);
 assert.equal(values.length,9);
 assert.equal(new Set(values.map(numberKey)).size,9);
 assert.match(dashboard,/id="destination"[^>]*readonly/);
 assert.equal([...dashboard.matchAll(/name:'Contact demo [123]'/g)].length,3);
 for(const value of values){
  for(const to of [value,numberKey(value)]){
   assert.throws(()=>prepareTestCall({to,objective:'Test',consent:true,recordingConsent:true},{simple:false}),/prefix internațional/);
  }
 }
});

test('no full Romanian literals or non-fictional international fixtures in dashboard and tests',()=>{
 const sources=new Map([['dashboard.js',dashboard]]);
 for(const file of readdirSync(new URL('./',import.meta.url))){
  if(/\.m?js$/.test(file))sources.set(file,readFileSync(new URL(file,import.meta.url),'utf8'));
 }
 for(const [path,text] of sources){
  for(const [line,s] of text.split('\n').entries()){
   for(const match of s.matchAll(/(?:\+\d|\b0[237])(?:[ ().-]*\d){8,14}(?!\d)/g)){
    const digits=match[0].replace(/\D/g,'');
    if(digits.length<10)continue;
    assert.ok(/^(?:1\d{3}55501\d{2}|447700900\d{3})$/.test(digits),path+':'+(line+1)+' unexpected phone literal');
   }
  }
 }
});

test('Romanian input stays inside validation and maps to distinct fiction ranges',()=>{
 const source={To:roPhone(1),From:roPhone(1,'fixed'),Code:'mock'};
 assert.deepEqual(fixtureFields(source),{To:'+12025550101',From:'+14155550101',Code:'mock'});
 assert.throws(()=>fixtureFields({To:'unrecognized'}));
 assert.throws(()=>roPhone(100));
 assert.throws(()=>offlineBrowserOrigin({}));
 assert.throws(()=>offlineBrowserOrigin({MASSCALL_OFFLINE_TEST:'1',MASSCALL_TEST_URL:'https://test.invalid'}));
});
