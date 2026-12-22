import {randomUUID} from 'node:crypto';

export const ACCOUNT='AC'+'0'.repeat(32);
const fictional=value=>typeof value==='string' && /^\+1\d{3}55501\d{2}$/.test(value);
const snapshot=call=>Object.freeze({...call});

// The test harness can mutate the backing rows to simulate carrier races.
// Consumers only receive immutable snapshots.
export class MockCalls {
  calls=new Map();
  writes=[];

  async create({from,to,mock_binding}){
    if(!fictional(from)||!fictional(to))throw new Error('Reserved fictional numbers required');
    const sid='CA'+randomUUID().replaceAll('-','');
    // Simulation-only correlation. Twilio is not assumed to echo this value.
    const call={mock_binding,account_sid:ACCOUNT,sid,direction:'outbound-api',from,to,status:'queued',parent_call_sid:null};
    this.calls.set(sid,call);
    return snapshot(call);
  }

  #lookup(sid){
    const call=this.calls.get(sid);
    if(!call)throw Object.assign(new Error('Unknown mock call'),{status:404,code:20404});
    return call;
  }

  async read(sid){
    return snapshot(this.#lookup(sid));
  }

  async update(sid,status){
    this.writes.push(Object.freeze({sid,status}));
    const call=this.#lookup(sid);
    const cancel=status==='canceled' && ['queued','ringing'].includes(call.status);
    const end=status==='completed' && call.status==='in-progress';
    if(!cancel&&!end)throw Object.assign(new Error('Invalid call state'),{status:400,code:21220});
    call.status=status;
    return snapshot(call);
  }
}
