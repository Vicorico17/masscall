// Unit tests install their own provider mocks. Reject accidental real connections.
import {Socket} from 'node:net';
Socket.prototype.connect=function(){throw new Error('Network disabled for local unit tests')};
Socket.prototype.connect.masscallBlocked=true;
globalThis.fetch=async()=>{throw new Error('Unmocked fetch in local unit tests')};
