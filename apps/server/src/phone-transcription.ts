import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { phoneAction } from '../../../packages/contracts/src/phone.ts';

const ticket = z.uuid();
const request = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('offer'), phone: z.string().regex(/^[\w-]{43}$/), ticket }),
  z.strictObject({ kind: z.literal('take'), ticket }),
  z.strictObject({ kind: z.literal('cancel'), ticket }),
  z.strictObject({
    kind: z.literal('finish'),
    ticket,
    text: z
      .string()
      .trim()
      .min(1)
      .max(16000)
      .regex(/^[^\p{Cc}\p{Cf}\p{Surrogate}]+$/u),
  }),
]);
type Chunk = Extract<z.infer<typeof phoneAction>, { kind: 'voice' }>;
type Offer = {
  phone: string;
  ticket: string;
  offer: string;
  expires: number;
  lastPoll: number;
  partialUntil?: number;
  parts: Buffer[];
  bytes: number;
  reply?: (text?: string) => void;
  taken?: boolean;
};

// Single-use bridge between a signed control phone and a consenting owner
// tab. Nothing is written to disk, event history, or provider messages.
export function phoneTranscription(
  controls: (phone: string) => boolean,
  refuse: (status: number) => never,
  now: () => number = Date.now,
) {
  let current: Offer | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function discardAudio(item: Offer) {
    for (const part of item.parts) part.fill(0);
    item.parts = [];
  }
  function stop(phone?: string, text?: string) {
    if (!current || (phone && current.phone !== phone)) return;
    const item = current;
    current = undefined;
    clearTimeout(timer);
    discardAudio(item);
    item.reply?.(text);
  }
  function deadline(item: Offer) {
    if (item.taken) return item.expires;
    return Math.min(item.expires, item.lastPoll + 12_000, item.partialUntil ?? Infinity);
  }
  function check() {
    const item = current;
    if (!item) return;
    const at = now();
    if (at < item.lastPoll || at >= deadline(item) || !controls(item.phone)) {
      stop();
      return;
    }
    return item;
  }
  function armTimer() {
    clearTimeout(timer);
    if (!current) return;
    const until = deadline(current);
    timer = setTimeout(
      () => {
        if (check()) armTimer();
      },
      Math.max(1, until - now()),
    );
    timer.unref();
  }
  function owner(raw: unknown) {
    const parsed = request.safeParse(raw);
    if (!parsed.success) return refuse(400);
    const cmd = parsed.data;
    const item = check();
    if (cmd.kind === 'offer') {
      if (item || !controls(cmd.phone)) return refuse(409);
      const offer = randomUUID();
      const at = now();
      current = {
        phone: cmd.phone,
        ticket: cmd.ticket,
        offer,
        parts: [],
        bytes: 0,
        expires: at + 3 * 60_000,
        lastPoll: at,
      };
      armTimer();
      return { offer };
    }
    if (!item || item.ticket !== cmd.ticket) return refuse(409);
    if (cmd.kind === 'cancel') {
      stop();
      return {};
    }
    if (cmd.kind === 'finish') {
      if (!item.taken || !item.reply) return refuse(409);
      stop(item.phone, cmd.text);
      return {};
    }
    if (item.taken) return refuse(409);
    item.lastPoll = now();
    if (!item.reply) return {};
    item.taken = true;
    armTimer();
    const audio = Buffer.concat(item.parts);
    discardAudio(item);
    try {
      return { audio: audio.toString('base64') };
    } finally {
      audio.fill(0);
    }
  }
  function discard(phone: string, offer: string) {
    const item = check();
    // A signed discard can arrive before the first in-flight chunk. It must
    // invalidate that offer, but never a replacement for the same phone.
    if (!item || item.phone !== phone || item.offer !== offer) return refuse(409);
    stop();
    return {};
  }
  async function upload(phone: string, chunk: Chunk, signal?: AbortSignal) {
    const item = check();
    if (
      !item ||
      item.phone !== phone ||
      item.offer !== chunk.offer ||
      item.reply ||
      chunk.index !== item.parts.length
    )
      return refuse(409);
    if (signal?.aborted) {
      stop();
      return refuse(409);
    }
    const bytes = Buffer.from(chunk.audio, 'base64');
    if (
      !bytes.length ||
      bytes.length % 2 ||
      item.bytes + bytes.length > 640000 ||
      bytes.toString('base64') !== chunk.audio ||
      (!chunk.final && chunk.index === 7)
    ) {
      bytes.fill(0);
      return refuse(400);
    }
    item.bytes += bytes.length;
    item.parts.push(bytes);
    if (!chunk.final) {
      // A lost phone cannot sign a discard. Owner polls must not extend
      // the lifetime of an unfinished recording.
      item.partialUntil = now() + 15_000;
      armTimer();
      return {};
    }
    // Complete the last signed request once, with editable text only.
    delete item.partialUntil;
    item.expires = now() + 50_000;
    armTimer();
    const cancel = () => {
      if (current === item) stop();
    };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const text = await new Promise<string | undefined>((resolve) => {
        item.reply = resolve;
      });
      if (!text || !controls(phone)) return refuse(409);
      return { text };
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  }
  function offered(phone: string) {
    const item = current?.phone === phone ? check() : undefined;
    return item && !item.parts.length && !item.reply ? item.offer : undefined;
  }
  return { owner, upload, discard, offered, stop: (phone?: string) => stop(phone) };
}
