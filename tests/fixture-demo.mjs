export * from '../lib/demo.js';
import {verifyStudioRequest as login} from '../lib/demo.js';
import {fixtureFields} from './phone-fixtures.mjs';
export const verifyRequest=(path,values)=>fetch('https://verify.invalid/'+path,{method:'POST',body:new URLSearchParams(fixtureFields(values))}).then(r=>r.json());

export const verifyStudioRequest=(path,values)=>login(path,fixtureFields(values));
