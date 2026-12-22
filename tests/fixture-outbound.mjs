export * from '../lib/telephony.js';
import {Socket} from 'node:net';
let paused=false;
export const pauseFixture=value=>{paused=value};
export const outboundAvailable=()=>!paused&&Socket.prototype.connect.masscallBlocked===true;
