# Two-host review pilot

[Pairing](pairing.md) · [Review access](review-gate.md) · [Worker leases](leases.md)

`packages/worker/src/review-pilot.ts` moves one bounded, read-only review between a coordinator and an assigned host as signed messages. It uses the existing `HostTrust` store, `createReviewGate` and `LeaseBook` together and adds only the message layer between them. Everything runs offline in one process: there is no socket, no child process and no provider.

Run the demonstration with `pnpm exec tsx scripts/review-pilot.ts`. It pairs two hosts in a throwaway directory, runs four scenarios on a simulated clock, prints each expectation and exits non-zero if one fails. Add `--keep` to keep the SQLite files. Run the checks with `pnpm exec tsx --test tests/review-pilot.test.ts`.

## Messages

Each message is the exact JSON text plus an Ed25519 signature over `hive/review-pilot/v1`, a newline and that text. Signing uses `node:crypto` with the device keys from pairing. Nothing is encrypted.

| Message | Signed by | Carries |
| --- | --- | --- |
| `offer` | Coordinator | Host, project, job, lease, generation, `access: read-only`, the finding limit, the input files and their digest |
| `claim` | Host | Lease, message number, claim ID |
| `heartbeat` | Host | Lease, message number, fence |
| `result` | Host | Lease, message number, fence, outcome, and a result naming the job and input digest |
| `receipt` | Coordinator | The message number it answers and the decision. Only a claim receipt carries the fence |

The coordinator verifies a host message against the public key in the trust store, then passes the proven device ID to the review gate. The project comes from the coordinator's own record of the lease, never from the host. The host verifies offers and receipts against the coordinator key it pinned at pairing.

## What the pilot proves

The script and the tests exercise each of these against the real trust store, gate and ledger files.

- **Authorization.** An offer needs a trusted host, a project grant, a free review slot and a fresh signed capability report. A stale report is `host-pressure`. Another project is `access-denied`.
- **Bounds.** An input is at most 16 text files, 8 KiB each and 32 KiB in total, with relative paths and no control characters. A result holds at most 64 findings. Each finding must point at a line of a file that was offered, and a result must name the job and the digest of its input. Anything else is `invalid-input` or `invalid-result` and changes no lease.
- **Claim, heartbeat and cancellation.** The host claims with a stable claim ID, receives the fence, and sends a heartbeat after each file. Cancelling unstarted work refuses the claim. Cancelling running work reaches the host on its next receipt, and the host confirms with a `cancelled` result that publishes no findings.
- **One result.** The first valid result from the fence holder is recorded. The same result sent again under a new message number is acknowledged as a replay. Different content for the finished lease is `result-conflict` and the recorded result stands.
- **Replay.** Message numbers increase per lease and the last one is stored before the ledger changes. A captured envelope sent again is `replay`, including after a restart. Another host cannot use up the assigned host's numbers. A host ignores any receipt that does not answer its last message, and never starts a repeated offer again.
- **Wrong host.** A trusted host reporting for another host's lease is `access-denied`. A message signed with one key in another host's name is `bad-signature`.
- **Fencing.** A wrong fence is `stale-fence`. A result after the heartbeat deadline is `not-running`: the lease stays `uncertain`, the report is kept as `lateReport`, and no retry is admitted until someone abandons the lease. The retry on the second host gets a higher fence, and the first host cannot publish into either lease. A newer coordinator generation fences running work the same way.
- **Revocation.** `revoke` revokes the host and flags its live leases. Its later result, heartbeat and resend get `revoked` with no receipt, nothing is recorded, and new offers are `access-denied`. The running lease becomes `uncertain` and keeps its capacity.
- **Persistence.** The coordinator closes and reopens all three SQLite files mid-review. The lease, fence, grants, stored offer and message numbers survive, and the review completes.

## What it does not prove

- **No transport.** The script hands envelopes between two objects. Delivery, ordering, loss, reconnection, addressing and backpressure are untested. So is any denial of service: the size limits apply only after a whole envelope is in memory.
- **No confidentiality.** Offers carry the input in plain text. The offline pilot adds no encryption of its own. The [snippet check](snippet.md) wraps this protocol in a separate encrypted channel.
- **Coordinator key distribution.** The host is given the coordinator's public key directly. Pairing does not deliver or confirm that key yet, and there is no rotation.
- **Read-only by construction only.** The host side calls a pure function with text from the offer. Nothing sandboxes a real reviewer, restricts its files or stops it writing. `simulatedReview` is four fixed text rules, not a review.
- **Self-reported measurements.** Admission uses the numbers in the host's signed report. The signature proves who sent them, not that they are true, and the report does not say which volume its disk figures cover.
- **One process, one clock.** Both hosts are objects in the coordinator's process with a shared simulated clock. Clock skew, two coordinators and real concurrency are not exercised. The host keeps its jobs and message numbers in memory, so a host restart is not covered.
- **Separate transactions.** The trust store, the ledger and the pilot's own file commit separately. The order is chosen so a crash between them costs a retry and never reopens a replay, but that is argued in the code, not tested by killing a process.
- **Cancellation is cooperative.** A revoked or silent host is never proven to have stopped. Its lease stays `uncertain` until a person inspects and abandons it.
- **Server integration.** The [snippet check](snippet.md) uses this module with a fresh in-memory ledger per exchange. Durable job resumption in the offline pilot does not extend to this check.
