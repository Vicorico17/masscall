import {Socket} from 'node:net';

// Romanian validation has no verified fiction range. Only construct these
// values in isolated tests. Never use them as examples or provider inputs.
export function offlineBrowserOrigin(env=process.env){
  if(env.MASSCALL_OFFLINE_TEST!=='1')throw Error('Use npm run test:local for phone fixtures');
  const url=new URL(env.MASSCALL_TEST_URL);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.username||url.password)
    throw Error('Phone tests require the isolated loopback preview');
  return url.origin;
}

export function roPhone(index,kind='mobile'){
  if(!Socket.prototype.connect.masscallBlocked)offlineBrowserOrigin();
  if(!Number.isInteger(index)||index<0||index>99||!['fixed','mobile'].includes(kind))
    throw RangeError('Invalid synthetic fixture');
  return '+40'+(kind==='mobile'?'700':'210')+'0009'+String(index).padStart(2,'0');
}

export function fixtureFields(values){
  if(!Socket.prototype.connect.masscallBlocked)throw Error('Network isolation required');
  const copy={...values};
  for(const key of ['To','From']){
    if(!(key in copy))continue;
    const value=String(copy[key]);
    if(/^\+1\d{3}55501\d{2}$/.test(value))continue;
    const match=/^\+40(700|210)0009(\d{2})$/.exec(value);
    if(!match)throw Error('Unexpected telephone fixture');
    copy[key]=(match[1]==='700'?'+120255501':'+141555501')+match[2];
  }
  return copy;
}
