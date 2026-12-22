# Withdrawal cancellation lab for suppression v3

Apply the incremental patch from the same project root as v3 after running git apply --check. It adds six files. No service imports these modules. Reversing this increment with git apply -R leaves v3 intact. Keep any outstanding journal and suppression data across rollback. Never initialize over a missing operational database.

## What the simulation models

Twilio documents updating an individual Call with Status=canceled before answer and Status=completed to end an active call. A queued call canceled before dispatch can produce no status callbacks. [Twilio Call resource](https://www.twilio.com/docs/voice/api/call-resource)

The lab reads the exact account and SID, requests canceled only for queued or ringing, and requests completed separately after observing in-progress. An invalid state is one possible race, with no assumption about a particular response code. [Twilio invalid call state](https://www.twilio.com/docs/api/errors/21220)

An update acknowledgment, timeout or error never proves termination. A fresh matching read of canceled is required for that label. Prior connection evidence makes a later canceled result contradictory and stops automation. Completed, busy, failed and no-answer are ended with their observed status retained. None proves the worker caused the result or prevented ringing, audio or charges.

## Local review

Run Node 24 with existing dependencies from the patched project root.

    node --import ./tests/no-network.mjs --test --test-isolation=none tests/*.test.js

Both openPrototype and v3MockBoundary require explicit enabled=true. Use only a newly provisioned disposable SQLite file, reserved fixture numbers and MockCalls. See tests/cancellation-v3.test.js for wiring. The fixture intercepts v3 dial submission, Studio addOptOut, global suppressByKey and bridge health. It trusts locally generated contexts and simulates grant checks. It does not authenticate incoming requests. Existing dial, manual hangup, withdrawal journal, UI, analytics and readiness code remain unchanged.

A trusted tenant capability submits a stable attempt ID from the mock call context. A committed sending row precedes creation. Replaying that tenant and ID returns the stored outcome without redial. A new nonce is a different attempt. No SID is selected by phone lookup. The lab checks the account, unique SID, outbound parent leg, both endpoints and a synthetic per-attempt binding. Tenant withdrawals affect only that owner. A privileged global block covers all matching destinations. Blocks and pending work commit together locally, including creates in flight. They never expire or clear on confirmation.

Call drain periodically and after restart. Each pass defaults to 32 items. Expiring leases fence local writes. Every retry reads first, with exponential delays up to 60 seconds and review after eight claims. Unknown creation with no SID never triggers a new create. A late response can attach only through the original promise. Lost responses after process death require manual reconciliation. Pending withdrawal, unknown or review blocks new lab admissions across tenants. Health also closes during creation. Independent concurrent submissions may overlap before the creation deadline. A process-exit test recovers after simulated mutation before confirmation.

## Release blockers

- There is no live transport, scheduled worker, production readiness gate, authenticated operator recovery tool or UI for this feature. The trusted registry, tenant factory and global block method must never be exposed to clients. No authorization to terminate connected calls is implied.
- The mock echoes mock_binding. Do not expect Twilio to return it. Production needs reliable authenticated create correlation, immutable ownership, verified account and signed callback handling, and a resolution process for lost SIDs. Prior calls without bindings are outside coverage.
- SQLite is local to this lab. V3 Redis suppression and this database have no shared transaction. A crash between those writes needs durable event replay and reconciliation before reopening readiness. Unknown registry writes can trip a process-local fault only. Production also needs durable storage monitoring, access controls, retention, recovery and protection against stale restores.
- An expired lease cannot recall an already dispatched update. A connection can occur between read and write. The model assumes authoritative reads and does not establish provider consistency, exact-once delivery, account permissions, queue timing, child-leg behavior or cancellation latency. A separate authorized provider exercise would need controlled destinations and evidence for queued, ringing, connected and already-ended calls, timeouts, callbacks and billing. No live behavior or reported user symptom is verified.
