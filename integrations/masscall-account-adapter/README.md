# Account-bound MCP adapter — offline review only

Fresh sibling copy of selected Masscall policy lab modules. No imports from the application, billing or reporting trees. No network transport, persistent client registration or production mode. The only adapter entry point is server.mjs. The copied preview-snapshot.mjs is an import-only arithmetic fixture. Do not register it or the internal modules as account adapters.

## Run locally

Node 24.22.3 built-ins only. From integrations/masscall-account-adapter:

    node --test --test-isolation=none adapter.test.mjs policy.test.mjs
    python codex-smoke.py

The second test needs Windows Python 3.13 and an existing Codex CLI. It copies only runtime fixtures into temporary storage. It substitutes the local path in the inactive Claude Code example and checks discovery over stdio with a harness. It then uses four empty-home Codex app-server processes with process-local settings and ephemeral read-only threads, without model turns. This exercises direct MCP, not plugin installation. Avoid the last minute of the UTC day. Claude Code was unavailable. No native Claude discovery verified.

    node server.mjs
    node server.mjs --mock test-alpha

The first command exposes zero tools. The second explicitly enables synthetic fixtures for one process. test-beta is the only other allowed alias. The fixture grant expires after an hour. Restarting creates a new fixture grant. This is not a real login. Manual usage creates simulation.sqlite here. Tests use disposable databases. Never use personal data in request keys or copy databases into a review.

- masscall_preview accepts e.g. {"requestKey":"lab-example","recipientCount":3}. Grant scope preview:simulate. All grant records, status values and pricing inputs are synthetic. The adapter binds the sandbox policy, never a tool-supplied rate or owner. The first two valid logical previews per UTC day are included, then 2500 synthetic micro-USD per preview. Caps 5/minute and 20/day per fixture. Only the aggregate is rounded half up to integer cents. These are test vectors only. An over-budget simulation uses one slot and grants no calling authority.
- masscall_usage accepts {} with usage:read. It reads a current UTC aggregate scoped to the fixture and checks pinned terms. No per-event keys, identity, Studio balance or call records. Fresh reads reflect current totals. Replays return historical receipts.
- masscall_status accepts {"reference":"example-a"} for alpha or example-b for beta with status:read. Only a fixture alias is accepted. Even the synthetic call ID is withheld. Unknown and foreign references fail identically. Status and usage reads do not consume preview quota. No transport-level throttling is implemented.

Reusing a key with identical normalized terms replays. Changed inputs conflict. Missing or unavailable storage cannot produce a preview or a fabricated empty usage report. Status depends only on the mock account and ownership stores. Successful responses always include simulation=true, synthetic=true, price=null and executionAllowed=false. No tool can submit approval or initiate a call, campaign, SMS, payment or refund.

## Inspected boundaries and coordinated handoffs

Paths below refer to the read-only app working tree. These observations describe local code, not verified deployed behavior.

1. Studio identity. lib/studio.js:12–19 maps an HttpOnly cookie to a phone via Redis, with a 30-day expiry and logout deletion. activeAccount checks subscription customer ownership and active/trialing status. api/studio.js:35–36 GET /api/studio?action=me exposes phone, active, hasCustomer, needsPayment, callsEnabled, agent and number. Neither browser login nor the workspace admin check delegates MCP scopes. No cookie forwarding, SMS login, admin fallback or real me lookup is implemented. An actual me request can contact the payment provider.
2. Mock-only binding. adapter accepts a synchronous injected authenticate() and get(path). The former is a test seam with no production equivalent. Each discovery, invocation and replay checks owner, synthetic subject, explicit scope, expiry and revocation, then verifies a matching me response with active=true, hasCustomer=true, needsPayment=false and callsEnabled=false. This conservative filter is a lab condition, not a Studio entitlement rule. A grant is also required. Real revocation is absent. Client-side discovery can be stale. Invocation always rechecks. Production requires verified consent to delegate, audience-bound grants, atomic tenant binding, short expiry, refresh/revocation, server-side authorization at every data access and audit of denied and accepted actions.
3. Ownership. api/studio.js:37–53 checks ownCallIds(phone) before provider lookup. lib/studio.js:82 retains only the latest 20. The injected GET /api/studio?action=call-status&call=... maps only a fixture-owned ID, validates the returned ID and minimizes status. No raw history, recordings, destination, credentials or customer details. Production needs durable owner-indexed records and a safe status source. Never point this mock at the provider-backed route.
4. Billing. api/studio.js:68–79 checkout and portal are outside scope. Synthetic balances cannot establish settlement or preview entitlements. Await stable owner/customer uniqueness, approved immutable catalog, verified reconciliation, reversals, shared storage, audited activation and a distinct agent meter before connecting anything. Do not use account JSON, agent receipts or subscription activity as payment evidence. No approved agent prices found.
5. Calls. lib/studio.js:47–80,104–115 separates daily owner attempts (3 tests, 20 outbound, Bucharest), cooldown, duplicate guards, permission, suppression and bridge readiness. api/telephony.js:85–107 and lib/campaigns.js:147–176 independently gate live access, caller ID, consent, budgets and exclusions. Retain the call-fix handoff's uncertain-outcome reconciliation. Never retry a call from a preview key. Any future call requires explicit user review for that exact action, verified calling and recording consent, AI disclosure, immediate opt-out, current suppression check, ownership, hours, funding, operator audit and outcome reconciliation. This adapter cannot dispatch.
6. Reporting. docs/local-measurement.md and local/aggregate.js describe local seven-day UTC totals, with no authenticated account reporting API. No analytics files are read or written. Keep agent events separate from campaign estimates, Studio attempts and conversion metrics. Agree a versioned, minimized event contract with the reporting owner before export. SQLite is plaintext, single-host and has no retention job. Production needs durable shared transactions, transport abuse limits, immutable versioned receipts, privacy controls, and a trusted clock. Fixture choice, local storage and local process access are not security boundaries.

## Client references

[Codex MCP](https://developers.openai.com/codex/mcp) and [Claude Code MCP](https://code.claude.com/docs/en/mcp) support local stdio subprocesses. Supply a command and argument array with a resolvable absolute server path. Keep stdout reserved for MCP. claude-code.example.json is a disabled-by-location example, never loaded automatically here. It supplies no mock flags. The test harness checks both default and explicit mock discovery. No credentials or environment secrets are required. No marketplace or host integration was registered.


## Integration exclusions

Review as a sibling only. The billing handoff requires current reconciled evidence and explicit hold resolution. The mock me response cannot establish either. No credit grants, balance reads, holds, debits or payment operations are connected. Keep preview request keys separate from Studio and operator attempt IDs. Never retry an uncertain call based on a preview receipt. Reporting owns its own seven-day aggregate store. No joins, exports or shared database paths. Never forward fixture IDs, request keys, status references or simulation receipts into analytics.
