export * from '../lib/studio.js';
// Only the logout action is reachable in the browser fixture.
export const studioConfigured=()=>true;
export const sessionConfigured=()=>true;
