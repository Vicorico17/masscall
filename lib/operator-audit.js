// Operational events, separate from analytics. Only call after authorization.
// The role is set by the handler. Shared owner access cannot identify a person.
const actions = new Set([
  'call', 'hangup', 'purchase', 'rename-number', 'assign-number',
  'recording-transcript', 'delete-recording', 'test-call', 'contact-call',
  'opt-out', 'campaign-create', 'campaign-cancel', 'campaign-run'
]);
const results = new Set(['accepted', 'blocked', 'failed', 'unknown']);
const roles = new Set(['owner', 'studio', 'scheduler']);

export function auditOperator(action, result, role = 'owner') {
  if (!actions.has(action) || !results.has(result) || !roles.has(role)) return false;
  try {
    console.info(JSON.stringify({
      event: 'masscall.operator', at: new Date().toISOString(), role, action, result
    }));
    return true;
  } catch {
    // A logging failure must never cause a completed provider request to retry.
    return false;
  }
}
