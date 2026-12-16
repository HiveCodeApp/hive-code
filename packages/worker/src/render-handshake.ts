// Authenticated handshake and control channel for one render trial between two paired
// devices. Pure and offline: no sockets, timers or disk. The caller moves the packets
// (mailbox), rechecks trust, enforces the overall TTL, cleans up and asks for consent.
//
// Two packets, no extra round trips: the sender's hello, then the receiver's hello, which
// echoes the sender's fresh channel key. Each hello is Ed25519-signed under its own domain
// and binds both device IDs, the role, the transfer, the signer's hub, a fresh X25519
// channel key, the echo and an expiry. The echo makes a recorded receiver hello useless to
// a later sender. A recorded sender hello can still be accepted by a receiver given the
// same code inside the expiry, but only the holder of that hello's channel private key can
// then seal or open anything, so the replay yields a channel nobody can use.
import { createHash, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import { deviceIdOf, type DeviceIdentity } from './pairing.ts';
import { generateChannelKey, openPacket, sealPacket } from './review-channel.ts';

export type RenderLane = 'out' | 'back';
export interface RenderHandshakeOptions {
  identity: DeviceIdentity;
  /** This device's hub, sent to the peer, which must have joined it too. */
  hub: string;
  /** Whether this device has joined the hub the peer names. */
  joined: (hub: string) => boolean;
  /** The trusted peer: its device ID and Ed25519 public key. */
  peer: { deviceId: string; publicKey: string };
  sender: boolean;
  /** 12 lowercase hex characters, made by the sender's caller and typed in on the receiver. */
  code: string;
  /**
   * Opts in to a one-time batch of `count` trials under one code. Each zero-based `index` is
   * its own fresh handshake. Both devices must name the same count and index.
   */
  batch?: { count: number; index: number };
  now?: () => number;
}

const HELLO_DOMAIN = 'hive/render/hello/v1\n';
const CONTROL_DOMAIN = 'hive/render/control/v1\n';
const PURPOSE = 'render-trial';
const BATCH_PURPOSE = 'render-batch';
const MAX_BATCH = 5;
const TTL = 180_000;
const MAX_BODY = 4096;
const MAX_HELLO = 2048;
const STEPS: ReadonlySet<number> = new Set([1, 61, 62, 63]);

const E_OPTIONS = 'Invalid render handshake options';

/**
 * What separates one use of this handshake from another. Every field is bound into a
 * signature or a key, so no hello or control message crosses between two profiles.
 */
export interface ChannelProfile {
  /** Signed into each hello. At most 32 characters. */
  purpose: string;
  helloDomain: string;
  controlDomain: string;
  /** Hashed into the transfer: the tag, then both device IDs and the code, then `extra`. */
  transferTag: string;
  extra?: (string | number)[];
  controlTag: string;
  /** Whether a control index is allowed. */
  step: (index: number) => boolean;
  /** Largest control body, in UTF-8 bytes of its JSON text. */
  maxBody: number;
  errors: { options: string; handshake: string; ready: string; message: string };
}
export type ChannelOptions = Omit<RenderHandshakeOptions, 'batch'>;

const render = (batch?: { count: number; index: number }): ChannelProfile => ({
  // A batch trial has its own transfer domain and signed purpose, so no hello or control
  // crosses between a single trial and a batch, or between two counts or indexes of a batch.
  purpose: batch ? BATCH_PURPOSE : PURPOSE,
  helloDomain: HELLO_DOMAIN,
  controlDomain: CONTROL_DOMAIN,
  transferTag: batch ? 'hive-render-batch-v1' : 'hive-render-v1',
  extra: batch ? [batch.count, batch.index] : [],
  controlTag: 'hive-render-control-v1',
  step: (index) => STEPS.has(index),
  maxBody: MAX_BODY,
  errors: {
    options: E_OPTIONS,
    handshake: 'Render handshake failed',
    ready: 'Render channel is not ready',
    message: 'Render message rejected',
  },
});

const id = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const hello = z.strictObject({
  purpose: z.string().min(1).max(32),
  role: z.enum(['sender', 'receiver']),
  from: id,
  to: id,
  transfer: z.string().regex(/^[0-9a-f]{32}$/),
  hub: z.uuid(),
  key: id,
  echo: z.union([id, z.literal('')]),
  at: z.number().int(),
  expires: z.number().int(),
});
const batchOf = z
  .strictObject({ count: z.number().int().min(1).max(MAX_BATCH), index: z.number().int().min(0) })
  .refine((b) => b.index < b.count);
const signed = z.strictObject({ payload: z.string().max(1024), signature: z.string().max(128) });
const control = z.strictObject({
  transfer: z.string(),
  lane: z.enum(['out', 'back']),
  index: z.number().int(),
  body: z.string(),
});

const hash = (...fields: (string | number)[]) =>
  createHash('sha256').update(JSON.stringify(fields)).digest('hex').slice(0, 32);

export function renderHandshake(opts: RenderHandshakeOptions) {
  let batch: z.infer<typeof batchOf> | undefined;
  // An absent batch is a single trial; anything else must be a well-formed batch.
  if (opts.batch !== undefined) {
    const parsed = batchOf.safeParse(opts.batch);
    if (!parsed.success) throw Error(E_OPTIONS);
    batch = parsed.data;
  }
  return authenticatedChannel(opts, render(batch));
}

/** The handshake and control channel under one profile. `renderHandshake` is one such use. */
export function authenticatedChannel(opts: ChannelOptions, profile: ChannelProfile) {
  const { purpose, maxBody } = profile;
  const { options: E_OPTIONS, handshake: E_HANDSHAKE, ready: E_READY, message: E_MESSAGE } = profile.errors;
  const HELLO_DOMAIN = profile.helloDomain;
  const CONTROL_DOMAIN = profile.controlDomain;
  const { identity, hub, joined, peer, sender, code, now = Date.now } = opts;
  let peerIdentity: KeyObject;
  try {
    if (
      !/^[0-9a-f]{12}$/.test(code) ||
      !z.uuid().safeParse(hub).success ||
      typeof sender !== 'boolean' ||
      deviceIdOf(peer.publicKey) !== peer.deviceId ||
      deviceIdOf(identity.publicKey) !== identity.deviceId ||
      peer.deviceId === identity.deviceId
    )
      throw Error();
    peerIdentity = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: peer.publicKey }, format: 'jwk' });
  } catch {
    throw Error(E_OPTIONS);
  }
  const from = sender ? identity.deviceId : peer.deviceId;
  const to = sender ? peer.deviceId : identity.deviceId;
  const transfer = hash(profile.transferTag, from, to, code, ...(profile.extra ?? []));
  const own: RenderLane = sender ? 'out' : 'back';
  const local = generateChannelKey();
  let remote = '';
  let said = false;

  const ready = () => !!remote && said;
  // The control slot's own ID: transfer, direction and step, under the control domain.
  const slot = (lane: RenderLane, index: number) => hash(profile.controlTag, transfer, lane, index);

  return {
    transfer,
    privateKey: local.privateKey,
    /** This device's signed hello. The receiver has one only after accepting the sender's. */
    hello(): string {
      if (!sender && !remote) throw Error(E_READY);
      const at = now();
      const payload = JSON.stringify({
        purpose,
        role: sender ? 'sender' : 'receiver',
        from: identity.deviceId,
        to: peer.deviceId,
        transfer,
        hub,
        key: local.publicKey,
        echo: sender ? '' : remote,
        at,
        expires: at + TTL,
      } satisfies z.infer<typeof hello>);
      const signature = sign(null, Buffer.from(HELLO_DOMAIN + payload), identity.privateKey);
      said = true;
      return JSON.stringify({ payload, signature: signature.toString('base64url') });
    },
    /** Verifies the peer's hello and fixes its channel key. Throws once, for any reason. */
    accept(packet: string): void {
      let key: string;
      try {
        // A sender needs its own hello out first: the reply must echo that key.
        if (remote || (sender && !said) || typeof packet !== 'string' || packet.length > MAX_HELLO)
          throw Error();
        const { payload, signature } = signed.parse(JSON.parse(packet));
        if (
          !verify(
            null,
            Buffer.from(HELLO_DOMAIN + payload),
            peerIdentity,
            Buffer.from(signature, 'base64url'),
          )
        )
          throw Error();
        const ad = hello.parse(JSON.parse(payload));
        const time = now();
        if (
          ad.purpose !== purpose ||
          ad.role !== (sender ? 'receiver' : 'sender') ||
          ad.from !== peer.deviceId ||
          ad.to !== identity.deviceId ||
          ad.transfer !== transfer ||
          ad.echo !== (sender ? local.publicKey : '') ||
          ad.key === local.publicKey ||
          ad.expires !== ad.at + TTL ||
          time >= ad.expires ||
          ad.at - time > TTL ||
          joined(ad.hub) !== true
        )
          throw Error();
        key = ad.key;
      } catch {
        throw Error(E_HANDSHAKE);
      }
      remote = key;
    },
    /** The peer's authenticated channel public key. */
    peerKey(): string {
      if (!remote) throw Error(E_READY);
      return remote;
    },
    /** Signs and encrypts one control message for this device's own lane. */
    seal(lane: RenderLane, index: number, body: unknown): string {
      if (!ready()) throw Error(E_READY);
      try {
        if (lane !== own || !profile.step(index)) throw Error();
        const text = JSON.stringify(body);
        if (typeof text !== 'string' || Buffer.byteLength(text) > maxBody) throw Error();
        const payload = JSON.stringify({ transfer, lane, index, body: text } satisfies z.infer<
          typeof control
        >);
        const signature = sign(null, Buffer.from(CONTROL_DOMAIN + payload), identity.privateKey);
        return sealPacket(local.privateKey, remote, slot(lane, index), {
          payload,
          signature: signature.toString('base64url'),
        });
      } catch {
        throw Error(E_MESSAGE);
      }
    },
    /** Decrypts and verifies one control message from the peer's lane. Replays are the caller's. */
    open(lane: RenderLane, index: number, packet: string): unknown {
      if (!ready()) throw Error(E_READY);
      try {
        if (lane === own || (lane !== 'out' && lane !== 'back') || !profile.step(index)) throw Error();
        const message = openPacket(local.privateKey, remote, slot(lane, index), packet);
        if (
          !message ||
          !verify(
            null,
            Buffer.from(CONTROL_DOMAIN + message.payload),
            peerIdentity,
            Buffer.from(message.signature, 'base64url'),
          )
        )
          throw Error();
        const msg = control.parse(JSON.parse(message.payload));
        if (
          msg.transfer !== transfer ||
          msg.lane !== lane ||
          msg.index !== index ||
          Buffer.byteLength(msg.body) > maxBody
        )
          throw Error();
        return JSON.parse(msg.body) as unknown;
      } catch {
        throw Error(E_MESSAGE);
      }
    },
  };
}
