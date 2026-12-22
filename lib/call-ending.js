// Short, per-call rolling buffer for split Romanian transcript deltas. Never log it.
export function stopDetector(){
 let recent='';
 return delta=>{
  recent=(recent+delta).slice(-160);
  const phrase=recent.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z]+/g,' ');
  return /\b(?:nu (?:ma |ne )?(?:mai )?(?:sunati|contactati|suna|contacta)|(?<!nu )(?:inchide|inchideti|opreste|opriti) (?:apelul|convorbirea|conversatia)|nu (?:doresc|vreau) sa (?:mai )?(?:fiu contactat[a]?|continui|continuam)|nu sunt interesat[a]?)\b/.test(phrase);
 };
}

export function closingInstructions(reason = 'goal_complete') {
  return [
    reason === 'caller_requested_end'
      ? 'The caller asked to stop. Acknowledge it briefly, without another question or a recap.'
      : 'Confirm only the agreed next step if there is one, in a short sentence.',
    'Give one short, natural goodbye in Romanian, such as “Mulțumesc. O zi bună!” Use no advertising, website invitation, or fixed signature. Do not ask another question or wait for a reply.'
  ].join(' ');
}

// The deadline starts once and is never extended by duplicate tools or more audio.
export function createCallEnding({ finish, isPlaybackEmpty, schedule = setTimeout, cancel = clearTimeout, timeoutMs = 20000, drainMs = 1200 }) {
  let requested = false, speechStarted = false, closed = false;
  let deadline, drain;
  const clearDrain = () => { cancel(drain); drain = undefined; };
  const dispose = () => { closed = true; cancel(deadline); clearDrain(); };
  const end = reason => { if (closed) return; dispose(); void finish(reason); };
  const request = () => {
    if (closed || requested) return false;
    requested = true;
    deadline = schedule(() => end('goodbye_timeout'), timeoutMs);
    return true;
  };
  const playbackChanged = () => {
    if (closed || !requested || !speechStarted) return;
    if (!isPlaybackEmpty()) { clearDrain(); return; }
    if (drain !== undefined) return;
    drain = schedule(() => {
      drain = undefined;
      if (isPlaybackEmpty()) end('assistant_goodbye_finished');
    }, drainMs);
  };
  return {
    request,
    get requested() { return requested; },
    audioStarted() { if (closed || !requested) return; speechStarted = true; clearDrain(); },
    playbackChanged,
    dispose
  };
}

// Distinguish a future-contact refusal from a request to end just this call.
// Each stream owns its own bounded fragment buffer and one write.
export function createWithdrawal({ref,write,halt,report}){
 if(typeof ref!=='string'||!/^suppression:v1:[0-9a-f]{64}$/.test(ref))throw new Error('Invalid suppression reference');
 let recent='',pending;
 function withdraw(){
  if(!pending){
   pending=(async()=>{
    try{await write(ref);report('bridge.withdrawal_saved')}
    catch{report('bridge.withdrawal_write_failed')}
   })();
   halt();
  }
  return pending;
 }
 return {
  digit:value=>value==='9'?withdraw():null,
  speech(delta){
   if(typeof delta!=='string')return null;
   recent=(recent+delta).slice(-180);
   const phrase=recent.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z]+/g,' ');
   return /\b(?:nu (?:ma |ne )?(?:mai )?(?:sunati|contactati|suna|contacta)|nu (?:doresc|vreau) sa (?:mai )?fiu (?:contactat|sunat)[a]?|retrag (?:acordul|consimtamantul))\b/.test(phrase)?withdraw():null;
  }
 };
}
