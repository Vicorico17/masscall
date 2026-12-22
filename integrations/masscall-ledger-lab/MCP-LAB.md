# Opt-in MCP test ledger

From this directory use Node 24.22.3. The simulation snapshot is bundled so the lab has no application imports. No plugin manifest registers this adapter.

## Run locally

Run node lab-mcp.mjs for the default stdio server. To exercise persistent test usage explicitly, launch node lab-mcp.mjs --test-ledger test-alpha. Only use synthetic data. The sole tool remains masscall_preview. In metered mode it advertises a local write and requires a stable requestKey in addition to the original arguments.

    {"recipientCount":3,"requestKey":"lab-one"}

Reuse the key for retries, including after a lost response. Use a fresh key for a new operation. Neither the identity nor the database path is a tool argument. A valid response replaces the volatile agentUsage with meter, identity, key, ordinal, total and replayed. A changed normalized payload returns key_conflict. Invalid requests consume no event. A storage error must never be treated as a successful unmetered preview. The wrapper validates via the snapshot and the ledger repeats the pure calculation. Never substitute an executing handler.

## Reproduction and observed results

Run python codex-smoke.py with Windows Python 3.13, Node 24 and Codex CLI on PATH. The test uses a disposable database separate from manual runs. Four fresh Codex processes invoked the tool directly via mcpServer/tool/call.

1. Default mode returned process scope and created no database.
2. Alpha recorded event 1. Explicit default budget replayed event 1. Changed inputs and missing key failed. Over-budget preview recorded event 2.
3. Restarted Alpha replayed event 1 with total 2.
4. Beta reused the same key and received its own new event 1 with total 1.

All successful invocations returned executionAllowed false and price null. This verifies direct MCP integration, not packaged plugin installation. The existing ledger.test.mjs covers atomic writes and rollback.

## Production gaps

CLI aliases are selectable fixtures. Require authenticated tenant and integration identities, authorization and trusted request-key generation before relying on counts. Local plaintext SQLite needs replacement with transactional shared storage, tenant-scoped uniqueness, locked-down access, retention, recovery and multi-host retry tests. Store versioned receipts for exact historical replays. The current total changes over time. Direct snapshot access bypasses the meter. Enforce metering at a trusted service boundary before any quota decisions. Keep estimates, Studio subscriptions and usage separate. No pricing, quota enforcement or billing is implemented. Any future settlement requires approved commercial rules, durable deduplicated delivery and reconciliation. No usage receipt authorizes a call. Preserve explicit per-call user review, permission checks, AI disclosure, opt-out and operator accountability.
