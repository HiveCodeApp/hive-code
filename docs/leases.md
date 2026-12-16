# Worker leases and reservations

[Technical design](architecture.md) · [Host sampling and admission](host.md)

`LeaseBook` records which job may run on which worker, what capacity it holds and whose result remains acceptable. The [review pilot](review-pilot.md) and [paired project tasks](task-hardware.md#send-one-task) use separate ledgers. The task service carries decisions through a signed, encrypted exchange.

For project tasks, Hive stores one private ledger per coordinating project. Starting the coordinator advances its generation. A reservation waits up to three minutes for a claim. A running task needs a heartbeat within 90 seconds. A cancellation after claim or an interrupted run keeps its worker slot charged until inspected. The task service can explicitly abandon a cancelled, still charged lease in the current coordinator generation. This requires the owner to confirm inspection. The normal lease API continues to require the uncertain state. See [recovery steps](task-hardware.md#recover-a-saved-reply).

A completed worker reply includes the assignment proof and a digest. A separate exchange can recover it as inspection text or reissue a missed receipt. This cannot publish a late result as a fresh success or start another task.

Run the scoped check with `pnpm exec tsx --test tests/leases.test.ts tests/task-leases.test.ts tests/task-receipt.test.ts`.

## Model

A lease is one attempt at one job on one worker. State lives in SQLite (`node:sqlite`), in a file or in `:memory:`. Each mutation uses a single `BEGIN IMMEDIATE` transaction, so two callers, or two processes sharing the file, cannot both take the last slot or both claim one lease. A partial unique index also makes the database refuse a second live lease for the same job.

| State | Meaning | Holds capacity |
| --- | --- | --- |
| `reserved` | Capacity is held, work has not started | Yes |
| `running` | The worker claimed it and holds the fence token | Yes |
| `uncertain` | It was running when its lease lapsed or was superseded. Outcome unknown | Yes |
| `succeeded`, `failed`, `cancelled` | Outcome confirmed by the fence holder, or cancelled before starting | No |
| `expired` | Never claimed before the claim deadline. Nothing ran | No |
| `abandoned` | An uncertain lease someone explicitly gave up on | No |

Time comes from the `clock` option (default `Date.now`), so tests drive expiry with a fake clock. Requests and lease operations first apply due expirations. The method `sweep()` does only that and returns the leases that changed.

## Calls

Calls return `{ ok: true, lease, replayed }` or `{ ok: false, code, detail, lease? }`. Malformed arguments throw a `TypeError`.

| Call | Behaviour |
| --- | --- |
| `setWorker(id, capacity)` | Registers a synthetic or real worker: a concurrency limit per job class, optional memory and disk budgets in bytes, and `accepting`. A class that is not listed admits nothing. Lowering capacity or setting `accepting: false` stops new reservations and leaves existing leases alone |
| `request(input)` | Reserves capacity. Checks, in order: request replay, coordinator generation, worker, live lease for the job, `retryOf`, class limit, byte budgets, optional host sample |
| `claim(leaseId, workerId, claimId)` | Moves `reserved` to `running` and issues the fence token, a number that only increases across the ledger |
| `heartbeat(leaseId, fence)` | Extends a running lease by `heartbeatTtlMs`. The reply carries `cancelRequested` |
| `complete(leaseId, fence, outcome, result)` | Records `succeeded`, `failed` or `cancelled` and releases the capacity |
| `cancel(leaseId, reason)` | Cancels unstarted work at once. For running work it only sets `cancelRequested` |
| `abandon(leaseId, reason)` | Ends an uncertain lease after inspection and releases its capacity |
| `advanceGeneration(n)` | Moves to a newer coordinator generation and fences the older one |
| `usage`, `get`, `list`, `generation` | Read the ledger |

## Guarantees

**Idempotent request and claim.** A repeated `requestId` returns the first lease with `replayed: true` and charges nothing, including after a restart. Reusing the id with different parameters is `request-conflict`. A repeated `claimId` returns the same fence token while the lease is running. An expired or closed claim cannot be revived. Any other claimant gets `already-claimed`. A repeated `complete` with the same fence and outcome is a replay.

**Capacity is charged once.** A job has at most one live lease. A second request for it under another request id is `job-active` and names the existing lease. Class limits and byte budgets count `reserved`, `running` and `uncertain` leases.

**Host pressure.** Passing a `HostSample` to `request` also runs `admission` from `admission.ts`. Running jobs already show in the measurement, so only the demand of reservations that have not started is added to the new job's demand. A supplied sample with stale or missing measurements blocks admission. Omitting the sample applies only the ledger budgets.

**Expiry.** A reservation that is not claimed within `claimTtlMs` (30 s by default) becomes `expired` and frees its capacity. A running lease that misses its heartbeat deadline (`heartbeatTtlMs`, 30 s by default) becomes `uncertain`.

**Fencing.** `heartbeat` and `complete` are accepted only for a `running` lease and its current fence. A wrong token is `stale-fence`. The right token on a lease that already lapsed is `not-running`: the lease stays `uncertain`, its `result` stays empty, and the first such report is stored in `lateReport` as evidence. A lease from an older coordinator generation is fenced the same way.

**Uncertain work is never rerun automatically.** An uncertain lease keeps its capacity, because the work may still be running on that machine, and keeps blocking new requests for the job. No amount of elapsed time changes that. The only exits are `abandon`, followed by a new `request`, normally with `retryOf` pointing at the earlier lease. The new attempt gets its own lease and a higher fence, so the old worker still cannot publish.

**Cancellation.** Cancelling a running lease does not free capacity. The worker sees `cancelRequested` on its next heartbeat, stops and confirms with `complete(..., 'cancelled')`. If it goes silent instead, the lease becomes `uncertain` like any other.

## Limits

- A rejected request is not recorded, so the same `requestId` can be sent again once capacity returns. Only accepted requests have a durable receipt.
- `retryOf` is checked to be an earlier lease of the same job. It is a link for the record, not a permission: the live-lease rule is what blocks a retry.
- A late report is refused even though a read-only result might be valid. Whether to use `lateReport` is a decision for whoever inspects the lease.
- Byte budgets sum declared demand. They are advisory unless the host enforces them, for example with cgroups.
- Callers are not authenticated here, and the ledger does not tell a worker anything. Pairing, grants and delivery belong to the transport.
- Terminal leases are kept. There is no pruning yet.
- Each host admits and runs its own turns. Coordinator leases govern explicit handoffs and do not disable independent local scheduling.
