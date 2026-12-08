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
