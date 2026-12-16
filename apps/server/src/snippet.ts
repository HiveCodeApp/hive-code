import { createHash, createPublicKey, randomBytes, randomUUID, sign, verify } from 'node:crypto';
import { z } from 'zod';
import type { SnippetState } from '../../../packages/contracts/src/snippet.ts';
import type { DeviceIdentity, SignedEnvelope } from '../../../packages/worker/src/pairing.ts';
import type { openTrustStore } from '../../../packages/worker/src/trust-store.ts';
import { generateChannelKey, openPacket, sealPacket } from '../../../packages/worker/src/review-channel.ts';
import { openReviewMailbox } from '../../../packages/worker/src/review-mailbox.ts';
import { LeaseBook } from '../../../packages/worker/src/leases.ts';
import {
  createPilotWorker,
  openReviewPilot,
  simulatedReview,
  type ReviewResult,
} from '../../../packages/worker/src/review-pilot.ts';

const id = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const input = z
  .string()
  .min(1)
  .max(8192)
  .refine(
    (t) => !!t.trim() && Buffer.byteLength(t) <= 8192 && !/[\x00-\x08\x0b-\x1f\x7f]|\p{Surrogate}/u.test(t),
  );
const action = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('send'), peer: id, text: input }),
  z.strictObject({ kind: z.literal('receive'), peer: id, code: z.string().regex(/^[a-f0-9]{12}$/) }),
  z.strictObject({ kind: z.literal('status') }),
  z.strictObject({ kind: z.literal('stop'), run: z.uuid() }),
]);
const hello = z.strictObject({
  from: id,
  to: id,
  transfer: z.string(),
  hub: z.uuid(),
  key: id,
  echo: z.union([id, z.literal('')]),
  at: z.number().int(),
});
const domain = 'hive/snippet/hello/v1\n';
const hash = (...fields: (string | number)[]) =>
  createHash('sha256').update(JSON.stringify(fields)).digest('hex').slice(0, 32);
const filename = 'snippet.txt';
const ttl = 180_000;
type Request = Extract<z.infer<typeof action>, { peer: string }>;
type Trust = ReturnType<typeof openTrustStore>;
type Options = {
  identity: DeviceIdentity;
  hub: string;
  trust: Trust;
  joined: (hub: string) => boolean;
  folder: () => string;
  privatePaths: string[];
  blocked: () => boolean;
  now?: () => number;
};
type Lane = 'out' | 'back';
type State = Exclude<SnippetState, { phase: 'idle' }>;
type Mail = ReturnType<typeof openReviewMailbox>;
type Sent = { box: Mail; transfer: string; lane: Lane; index: number; packet: string };
function remove(file: Sent) {
  try {
    file.box.remove(file.transfer, file.lane, file.index, file.packet);
  } catch {
    // A moved folder or changed file is never grounds for broader cleanup.
  }
}

// One in-memory grant, one text file and one lease per machine. A restart
// discards the channel and grant. It cannot restart or redispatch this job.
export function openSnippetService(opts: Options) {
  const { identity, hub, trust, joined, now = Date.now } = opts;
  let current: SnippetState = { phase: 'idle' };
  let active: ReturnType<typeof start> | undefined;
  const delayed = new Map<Sent, ReturnType<typeof setTimeout>>();
  function keepReceipt(file: Sent) {
    // Let a slow sync client deliver the last receipt. Cap pending cleanup even
    // when the user immediately starts more reviews.
    if (delayed.size >= 8) {
      const [old, timer] = delayed.entries().next().value!;
      clearTimeout(timer);
      delayed.delete(old);
      remove(old);
    }
    delayed.set(
      file,
      setTimeout(() => {
        remove(file);
        delayed.delete(file);
      }, 90_000).unref(),
    );
  }
  function start(req: Request) {
    const peer = trust.get(req.peer);
    const folder = opts.folder();
    if (!peer || peer.status !== 'trusted' || !folder || opts.blocked()) throw Error('Unavailable');
    const box = openReviewMailbox(folder, opts.privatePaths);
    const sender = req.kind === 'send';
    const code = sender ? randomBytes(6).toString('hex') : req.code;
    const from = sender ? identity.deviceId : peer.deviceId;
    const to = sender ? peer.deviceId : identity.deviceId;
    const transfer = hash('hive-snippet-v1', from, to, code);
    const projectId = 'snippet-' + transfer;
    const lane = sender ? 'out' : 'back';
    const incoming = sender ? 'back' : 'out';
    const local = generateChannelKey();
    const started = now();
    const sent: Sent[] = [];
    let remote = '',
      remoteHub = '',
      lease = '',
      index = 0;
    let pilot: ReturnType<typeof openReviewPilot> | undefined;
    let worker: ReturnType<typeof createPilotWorker> | undefined;
    let leases: LeaseBook | undefined;
    const status: State = {
      phase: 'waiting',
      role: sender ? 'sender' : 'receiver',
      run: randomUUID(),
      peer: peer.deviceId,
      ...(sender ? { code } : {}),
      message: sender
        ? 'Enter this code on the other machine within 3 minutes.'
        : 'Waiting for the sender through the shared folder…',
    };
    function put(step: number, packet: string) {
      box.put(transfer, lane, step, packet);
      sent.push({ box, transfer, lane, index: step, packet });
    }
    function introduce(echo: string) {
      const payload = JSON.stringify({
        from: identity.deviceId,
        to: peer!.deviceId,
        transfer,
        hub,
        key: local.publicKey,
        echo,
        at: now(),
      });
      put(
        0,
        JSON.stringify({
          payload,
          signature: sign(null, Buffer.from(domain + payload), identity.privateKey).toString('base64url'),
        }),
      );
    }
    function authenticate(packet: string) {
      const { payload, signature } = z
        .strictObject({ payload: z.string().max(1024), signature: z.string().max(128) })
        .parse(JSON.parse(packet));
      const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: peer!.publicKey }, format: 'jwk' });
      if (!verify(null, Buffer.from(domain + payload), key, Buffer.from(signature, 'base64url')))
        throw Error();
      const ad = hello.parse(JSON.parse(payload));
      if (
        ad.from !== peer!.deviceId ||
        ad.to !== identity.deviceId ||
        ad.transfer !== transfer ||
        ad.echo !== (sender ? local.publicKey : '') ||
        !joined(ad.hub) ||
        Math.abs(now() - ad.at) > ttl
      )
        throw Error();
      remote = ad.key;
      remoteHub = ad.hub;
    }
    const send = (step: number, message: SignedEnvelope) =>
      put(step, sealPacket(local.privateKey, remote, hash(transfer, lane, step), message));
    function finish(message: string, success = false, linger = -1) {
      active = undefined;
      delete status.code;
      status.phase = success ? 'done' : 'stopped';
      status.message = message;
      for (const f of sent)
        if (f.index === linger) keepReceipt(f);
        else remove(f);
      try {
        pilot?.close();
      } finally {
        leases?.close();
      }
    }
    function stop(message = 'Check cancelled.') {
      // Before key exchange the peer can only time out. Once authenticated,
      // a signed message in a separate encrypted slot signals cancellation.
      if (remote) {
        try {
          const payload = 'hive/snippet/stop/v1/' + transfer;
          send(63, {
            payload,
            signature: sign(null, Buffer.from(payload), identity.privateKey).toString('base64url'),
          });
        } catch {
          /* The local grant still ends if delivery is unavailable. */
        }
      }
      finish(message, false, 63);
    }
    function connected() {
      return opts.folder() === folder && trust.isTrusted(req.peer) && (!remoteHub || joined(remoteHub));
    }
    function offer(text: string) {
      leases = new LeaseBook({ clock: now, claimTtlMs: 90_000, heartbeatTtlMs: 90_000 });
      leases.setWorker(req.peer, { classes: { review: 1 } });
      pilot = openReviewPilot({
        file: ':memory:',
        identity,
        coordinatorId: from,
        leases,
        clock: now,
        trust: {
          ...trust,
          mayReview: (device, project) => device === req.peer && project === projectId && connected(),
        },
      });
      const offered = pilot.offer({
        projectId,
        jobId: transfer,
        workerId: req.peer,
        files: [{ path: filename, text }],
      });
      if (!offered.ok) return stop('No capacity or fresh machine report. Check sync and retry.');
      lease = offered.leaseId;
      send(1, offered.offer);
    }
    function coordinate(message: SignedEnvelope, text: string) {
      const { decision, reply } = pilot!.receive(message);
      if (!decision.ok || !reply || decision.leaseId !== lease)
        return stop('The worker or its lease could not be verified.');
      if (index < 3) {
        if (decision.state !== 'running') throw Error();
        send(index + 1, reply);
        return;
      }
      if (decision.state !== 'succeeded') throw Error();
      const result = leases!.get(lease)?.result as ReviewResult;
      const expected = simulatedReview({ path: filename, text }).slice(0, 64);
      const findings = result.findings.map(({ line, rule, message }) => ({ line, rule, message }));
      if (JSON.stringify(findings) !== JSON.stringify(expected))
        return stop('Results did not match local verification.');
      send(4, reply);
      status.findings = expected.map(({ line, message }) => ({ line, message }));
      finish('Encrypted review verified.', true, 4);
    }
    function work(message: SignedEnvelope) {
      if (index === 1) {
        const body = JSON.parse(message.payload);
        if (
          body.projectId !== projectId ||
          body.jobId !== transfer ||
          body.files?.length !== 1 ||
          body.files[0].path !== filename ||
          !input.safeParse(body.files[0].text).success ||
          body.expiresAt <= now()
        )
          throw Error();
        worker = createPilotWorker({ identity, coordinatorId: from, coordinatorKey: peer!.publicKey });
        const accepted = worker.accept(message);
        if (!accepted.ok) throw Error();
        lease = accepted.leaseId;
        send(1, accepted.claim);
        return;
      }
      const ack = worker!.receive(message);
      if (!ack.ok) throw Error();
      if (index === 4 && ack.state === 'done') return finish('Review delivered and confirmed.', true);
      if (ack.state !== 'running' || index >= 4) throw Error();
      if (opts.blocked()) return stop('Machine busy. Retry when there is spare capacity.');
      const next = worker!.step(lease);
      if (!next) throw Error();
      send(index, next);
    }
    function tick() {
      if (!connected()) return finish('Pairing or sync changed. Start a new check.');
      if (now() - started > ttl) return stop('Check timed out. Verify both machines are online and synced.');
      if (remote) {
        const cancel = box.get(transfer, incoming, 63);
        if (cancel) {
          const notice = openPacket(local.privateKey, remote, hash(transfer, incoming, 63), cancel);
          if (
            !notice ||
            notice.payload !== 'hive/snippet/stop/v1/' + transfer ||
            !verify(
              null,
              Buffer.from(notice.payload),
              createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: peer!.publicKey }, format: 'jwk' }),
              Buffer.from(notice.signature, 'base64url'),
            )
          )
            throw Error();
          return finish('The other machine stopped the check.');
        }
      }
      const packet = box.get(transfer, incoming, index);
      if (!packet) return;
      if (index === 0) {
        authenticate(packet);
        status.phase = 'checking';
        delete status.code;
        status.message = 'Checking one snippet over an encrypted connection…';
        if (sender) offer(req.text);
        else introduce(remote);
      } else {
        const msg = openPacket(local.privateKey, remote, hash(transfer, incoming, index), packet);
        if (!msg) throw Error();
        if (sender) coordinate(msg, req.text);
        else work(msg);
      }
      index++;
    }
    if (sender) introduce('');
    current = status;
    return { tick, stop, finish };
  }
  return {
    request(raw: unknown): SnippetState {
      const cmd = action.parse(raw);
      if (cmd.kind === 'stop') {
        if (current.phase === 'idle' || current.run !== cmd.run) throw Error('Stale check');
        active?.stop();
        current = { phase: 'idle' };
      } else if (cmd.kind !== 'status') {
        if (active) throw Error('Busy');
        active = start(cmd);
      }
      return structuredClone(current);
    },
    tick() {
      try {
        active?.tick();
      } catch {
        active?.stop('Could not verify the exchange. Check the code and sync folder.');
      }
    },
    reset() {
      active?.finish('Check stopped.');
      current = { phase: 'idle' };
      for (const [file, timer] of delayed) {
        clearTimeout(timer);
        remove(file);
      }
      delayed.clear();
    },
    busy: () => !!active,
  };
}
