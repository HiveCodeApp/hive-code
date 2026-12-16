# Read-only review access

[Pairing](pairing.md) · [Worker leases](leases.md) · [Host admission](host.md)

`createReviewGate` in `packages/worker/src/review-gate.ts` combines trusted device identities, project grants and worker capacity for one coordinator. It records admission and lease decisions offline. Live delivery and execution remain separate work.

## Coordinator contract

1. Open the trust store and lease ledger and set each worker’s `review` capacity. Use a single coordinator to serialize changes to trust, grants and reservations. The trust store and ledger use separate transactions.
2. After the operator authorizes a specific project, call `trust.setReviewAccess(workerId, projectId, true)`. Pass `mayReview: trust.mayReview` to the gate. Use `trust.reviewProjects(workerId)` to list grants and pass `false` to remove a grant. Supply a `sample(workerId, projectId)` lookup for authenticated worker telemetry, including free space on the project drive. Missing access or missing measurements block new work. Both lookups must be synchronous. The trust store saves grants across restarts, starts with zero projects per machine and deletes all of a device’s grants when it is revoked. Project IDs are exact, opaque coordinator identifiers. Revoking project access pauses authorization. Regranting it before a lease expires permits that lease again. Cancel any outstanding work that must remain stopped.
3. Call the returned function with the authenticated device ID, the coordinator’s canonical project ID and a validated action. The transport must establish identity independently of the action. Only the coordinator should construct reservations and resource estimates. Never expose the underlying ledger directly to a worker.
4. Reserve with `kind: 'reserve'`, a job ID, an idempotency key in `requestId`, the current generation and memory and disk estimates in bytes. Claim the returned lease with a stable claim ID. Only a successful claim returns the fence needed to send heartbeats and complete the review. Retries must respect `replayed` and the returned state. A repeated receipt never authorizes a second execution.

The gate namespaces job and request IDs by project in the ledger. All operations check the current grant and trusted device. Subsequent operations check the lease’s assigned worker, project and class. A refusal exposes only an error code. Resource checks run on reservation and again before the first claim. The second check includes outstanding reservations. A temporary CPU spike leaves existing heartbeats and result delivery alone.

A revoked worker cannot claim, renew or publish. An unclaimed offer expires normally. A running lease whose worker stops reporting becomes uncertain and continues to hold capacity until inspection. Loss of authorization cannot prove that a remote process has stopped.

## Boundaries

This library provides no network service, authentication protocol, filesystem isolation, job launcher or result verification. The eventual executor must confine reviews to authorized inputs and enforce read-only access. A device signature alone cannot verify a measurement. Keep worker clocks aligned with the coordinator or normalize authenticated measurement times before admission. The gate rejects future timestamps and samples older than the default 30 seconds.

Run the offline integration checks with `pnpm exec tsx --test tests/review-gate.test.ts`.
