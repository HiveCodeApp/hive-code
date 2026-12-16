# Host pairing and trust

`packages/worker/src/pairing.ts` is the first M4 backend slice: the rules by which a second machine becomes a trusted host. It is a pure library. It opens no sockets, starts no timers and writes no files. The caller carries the messages and stores the snapshot. The machine pool uses the registry to list trusted machines. Signed activity older than 30 seconds is hidden, while hardware details remain visible.

For durable state, use `openTrustStore(file, { coordinatorId })` from the worker package. It commits successful trust changes in SQLite before returning. Call `close()` on shutdown. Use a private folder for the database. Device keys stay with the device. Open invitations expire on restart and can be invalidated by concurrent changes in another process. The local service keeps this database and its coordinator ID under the private Hive state folder.

See [automatic machine reports](device-sync.md) for the desktop and browser pairing flow.

## Flow

1. **Identity.** Each device calls `generateDeviceIdentity()` once and keeps the Ed25519 private key (`exportDevicePrivateKey`, `loadDeviceIdentity`). Its `deviceId` is the SHA-256 of the public key.
2. **Invitation.** The operator calls `trust.createInvitation()` on the coordinator and passes the result to the device out of band (QR or paste). It holds a 160-bit token, lasts 10 minutes by default (1 hour at most) and works once. At most 16 are open at a time.
3. **Request.** The device calls `createPairingRequest(identity, invitation, { name })`. The request is signed with the device key and proves the token by HMAC, so the token itself is never sent.
4. **Pending.** `trust.submitPairingRequest(envelope)` checks the invitation, proof and signature, consumes the invitation and records the device as `pending`. A pending device has no rights.
5. **Approval.** The operator compares `fingerprint(host.publicKey)` with the code the device shows, then calls `trust.approve(deviceId, { operator })`. `trust.reject(deviceId)` drops the request.
6. **Reports.** A trusted device sends `signCapabilityReport(identity, { coordinatorId, counter, capabilities })`. `trust.acceptReport(envelope)` accepts it only if the host is trusted, the signature matches the stored key, the report names this coordinator, it is at most 5 minutes old (60 seconds of clock skew allowed ahead) and its counter is higher than the last accepted one.
7. **Revocation.** `trust.revoke(deviceId, { operator, reason })` is permanent for that key. Its reports are refused, its stored capabilities are cleared and the key cannot pair again. A revoked machine needs a new identity and a new approval.

Every coordinator call returns `{ ok: true, host }` or `{ ok: false, reason }`. Returned records are copies.

```ts
const trust = new HostTrust({ coordinatorId: 'home', snapshot: saved });
const invitation = trust.createInvitation();
// on the device
const device = generateDeviceIdentity();
const request = createPairingRequest(device, invitation, { name: 'render-box' });
// back on the coordinator
trust.submitPairingRequest(request);
trust.approve(device.deviceId, { operator: 'owner' });
trust.acceptReport(signCapabilityReport(device, { coordinatorId: 'home', counter: 1, capabilities }));
save(trust.snapshot());
```

## What is stored

`trust.snapshot()` is plain JSON with host records: public key, name, status, who decided and when, the last counter and the last capabilities. It holds no private keys and no tokens. Open invitations are not in it, so they stop working when the process restarts. The constructor validates a snapshot and refuses one from another coordinator or one whose host id does not match its key.

When using the in-memory version directly, save the snapshot after every call that returns `ok`. A coordinator restored from an older snapshot will accept reports it had already seen and will forget a revocation made since.

## Limits

- **Reports describe, they do not grant.** A report is the host's own claim about its OS, cores, memory, GPUs and encoders. It is authenticated, not verified: a trusted host can lie. Placement must still apply the checks in `host.md`, such as a test encode before a GPU is believed.
- **No built-in encryption.** Messages are signed but not encrypted, and the library does not authenticate the coordinator to the device. Send them over a channel that does both.
- **The invitation token is a bearer secret** until it is used or expires. Anyone who gets it first can file a pending request. Operator approval with the fingerprint check is the defense. The fingerprint is 80 bits of the key hash.
- **One coordinator, one operator.** There are no roles, no approval quorum and no audit log beyond `decidedBy` and `decidedAt`. Operator names are labels the caller supplies; the library does not authenticate the operator.
- **No key rotation.** A device that changes its key is a new device.
- **The device must persist its report counter** and never reuse a value. A device that loses it can resume from the current time in milliseconds.
- **Clocks.** Freshness uses the coordinator's clock. A device more than 60 seconds ahead or 5 minutes behind has its reports refused. Both limits are constructor options.
- See [worker leases](leases.md), [project task grants and recovery](task-hardware.md#send-one-task) and [phone access and optional alerts](companion.md) for the additional permissions those features require.
- The trust registry supports up to 1,024 records including revoked identities.
