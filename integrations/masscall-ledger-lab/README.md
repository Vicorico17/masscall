# Masscall agent-preview ledger lab

See [MCP setup](MCP-LAB.md) for the optional adapter. Persistent metering is off by default.

Offline CLI for synthetic data only. Requires Node 24.22.3 as tested, with built-in node:sqlite. No packages, client registration, network services or secrets. Run from this directory.

    node --test --test-isolation=none ledger.test.mjs
    node ledger.mjs test-alpha

Enter one JSON object per line. End input with Ctrl+Z then Enter on Windows. Restart with the same identity and repeat the first line. Use a fresh synthetic key for each new logical operation, including intentionally repeated estimates. The caller must retain the key through retries.

    {"key":"lab-demo-1","args":{"recipientCount":3}}
    {"key":"lab-demo-1","args":{"recipientCount":3,"budgetCents":500}}
    {"key":"lab-demo-1","args":{"recipientCount":4}}
    {"key":"lab-demo-2","args":{"recipientCount":0}}
    {"key":"lab-demo-2","args":{"recipientCount":6}}

On a new database expect event 1, replay 1, key_conflict, invalid_request, event 2. Switching to test-beta starts an independent identity scope. Anyone with local access can choose either fixture. Never put personal data in keys. Use lab- followed by 1–48 lowercase ASCII letters, digits or hyphens.

## Semantics

ledger.mjs calls a frozen copy of the simulation handler in preview-snapshot.mjs in memory. Run the ledger CLI to meter requests. Starting the snapshot directly bypasses this lab. The existing MCP clients and both earlier prototypes remain independent. The wrapper discards the snapshot's process count. No app, Redis, Studio, provider or payment integration runs.

One valid logical preview counts once, regardless of contacts, budget fit or bridge retries. An over-budget preview still uses the preview service. No campaign allocation is made. Price stays null and execution stays disabled. Review, consent, AI disclosure, opt-out and operator accountability reminders remain in the preview. No approval or live operation exists.

usage.sqlite beside the script holds a dedicated preview_events table. A row stores actor, synthetic key, versioned fingerprint of normalized inputs, per-actor ordinal and UTC timestamp. It contains no request or response body. The fingerprint is for equality only and provides no privacy guarantee. The database is local plaintext, ignored by Git, with no expiry or tamper resistance. Protect the file and SQLite sidecars.

BEGIN IMMEDIATE serializes writers before lookup. Composite uniqueness constrains both keys and ordinals per actor. The count comes from committed events plus the current insert inside the transaction. Responses are emitted after commit. A retry preserves the event ordinal and recomputes the simulation with the frozen handler. total is a point-in-time count and may advance. A changed payload under the same key fails. Invalid attempts consume no key. On contention the database waits up to 10 seconds. On storage failure retry with the same key after recovery. No fallback to volatile counting. Tests use disposable databases and independent Node processes.

## Before production

1. Bind the actor and tenant to verified, revocable integration credentials at a trusted service boundary. Enforce scopes and tenant isolation. Never trust a CLI fixture or model-supplied identity. Keep idempotency keys stable across client reconnects independently of JSON-RPC IDs.
2. Move the transaction into shared durable storage with tenant, integration, meter and key uniqueness. Require concurrent multi-host tests, backup and recovery, encryption, restricted access, retention, reconciliation and monitoring. Version normalized payloads and freeze historical receipts across upgrades. Define retry windows before pruning. The local count scan and single writer are lab choices.
3. Agree on billable units, exclusions, plan entitlements and any quota policy separately. No commercial terms follow from this counter. Only after explicit authorization, design a transactional outbox with deduplicated delivery, reconciliation, adjustments and auditable receipts. Keep campaign reserves, Studio subscriptions and preview usage separate. Test in isolation before enabling any billing.
4. Any future calling feature needs independent verified consent, suppression checks, AI disclosure, opt-out handling, accountable operator logs and explicit human review of each concrete call. A ledger event grants no permission.
