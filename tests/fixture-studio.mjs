export * from '../lib/studio.js';
export {verifyRequest} from './fixture-demo.mjs';

import {account} from '../lib/studio.js';
import {Socket} from 'node:net';
// Only the existing offline permission and dial tests receive a synthetic entitlement.
export async function activeAccount(phone){
 const data=await account(phone);
 return {data,active:Socket.prototype.connect.masscallBlocked===true &&
   data.subscription==='sub_test' && data.customer==='cus_test'};
}
