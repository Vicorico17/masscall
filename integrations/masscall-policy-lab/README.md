# Masscall preview policy lab | Synthetic simulations only

Standalone fork of the simulation ledger. No live rates, payment logic, calls, SMS, account lookup or provider I/O. The snapshot keeps price null, execution disabled and the Romanian human review, AI disclosure, permission, opt-out and operator accountability reminders. A receipt grants no permission.

## Run locally

Use Node 24.22.3 as tested, built-ins only. From this directory run:

    node --test --test-isolation=none policy.test.mjs
    node lab-mcp.mjs --simulate-policy test-alpha metered

The second command starts an MCP stdio process. Send these lines in order:

    {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"local","version":"1"}}}
    {"jsonrpc":"2.0","method":"notifications/initialized"}
    {"jsonrpc":"2.0","id":2,"method":"tools/list"}
    {"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"masscall_preview","arguments":{"requestKey":"lab-example","recipientCount":3}}}

Repeat with a new RPC id and the same requestKey for replay. Use synthetic keys only. The first accepted request creates an event in simulation.sqlite beside the script. Tests use disposable databases. With no flags the copied adapter retains its original volatile preview mode. Opt-in requires test-alpha or test-beta and a known policy. Any incomplete flag set, unknown identity or invalid policy stops startup. A caller cannot supply a policy or identity in tool arguments. Use separate identities or separate lab copies to compare plans on the same UTC day.

## Pricing experiments, all hypothetical

All limits apply per synthetic identity. A preview is one validated logical request regardless of contacts or bridge retries. An over-budget preview still consumes one slot. Included requests count toward both quotas. No fixed fee is simulated.

| Policy | Per minute | Per UTC day | Included daily | Synthetic USD per additional preview |
|---|---:|---:|---:|---:|
| sandbox | 5 | 20 | 2 | 0.0025 |
| bundle | 10 | 100 | 100 | 0 |
| metered | 10 | 100 | 10 | 0.005 |

Edit policies.json locally, then restart. Positive integer window caps up to 1,000,000, includedDaily from zero to perDay, integer rate 0–1,000,000,000 micro-USD and synthetic=true are required. USD only. One cent equals 10,000 micro-USD. BigInt computes floor((max(0,daily-includedDaily) × rate + 5000) / 10000). Each delta is the difference of consecutive rounded daily amounts. No floats, FX or fractional remainder carried past midnight. Receipts report synthetic amounts separate from campaign estimates.

BEGIN IMMEDIATE serializes lookup, quota admission, amount calculation and insertion. First accepted terms are pinned per actor-day. Changed terms block new events until UTC rollover. Existing keys replay their original usage receipt even after rollover, with replayed=true. Remaining counts on retries are historical. The preview itself is recomputed. Keys never expire. Changed normalized inputs conflict. Invalid and denied requests leave no event. Quota errors return retryAfterSeconds, with day precedence. The ledger contains plaintext fixture IDs, keys, input digests, timestamps, terms and receipts. Keep it local.

## Optional Windows smoke test

Run python codex-smoke.py with the existing Python 3.13, Node and Codex CLI on PATH. The script starts five ephemeral app-server sessions with process-local settings and disposable homes. No model turn or plugin installation is needed. It copies only lab runtime files to temporary storage. Alpha uses sandbox. Beta uses a temporary synthetic variant with 10/minute and 5/day. The test checks both caps, half-up rounding, normalized retries and persistent identity scopes, then discards the database. Avoid the last minute of the UTC day. The test can pause to avoid a minute rollover. Direct MCP invocation does not test native plugin packaging.

## Production gaps

Fixture selection is not authentication. Direct preview mode is intentionally bypassable. Require verified tenant and integration binding, trusted policy assignment, server-enforced admission on every path, shared transactional storage, trusted clocks, distributed contention and outage testing, retention and dispute rules, versioned receipts, privacy safeguards and independently audited billing/reconciliation before any commercial use. Keep call permissions and per-call human approval separate.
