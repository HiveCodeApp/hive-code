import { existsSync } from 'node:fs';
import { join as resolveFile } from 'node:path';
import { openPhoneAlerts } from './phone-alerts.ts';
import { phoneTranscription } from './phone-transcription.ts';
import { restrictedAccess } from '../../../packages/contracts/src/personal.ts';
import { createHash, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { basename } from 'node:path';
import { z } from 'zod';
import { command, type Account, type Provider, type Thread } from '../../../packages/contracts/src/index.ts';
import {
  phoneAction,
  type PhoneAccount,
  type PhoneCommand,
  type PhoneDetail,
  type PhoneSnapshot,
  type PhoneThread,
} from '../../../packages/contracts/src/phone.ts';
import { type Engine, Conflict, redact } from '../../../packages/core/src/engine.ts';
import { changes } from './changes.ts';
import { openPhoneTrust, type PhoneDevice, type PhoneRole } from './phone-trust.ts';

const id = z.string().regex(/^[\w-]{43}$/);
const role = z.enum(['watch', 'control']);
const ownerRequest = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('invite'), role }),
  z.strictObject({ kind: z.literal('cancel') }),
  z.strictObject({ kind: z.enum(['approve', 'reject']), id, role, createdAt: z.number().int().positive() }),
  z.strictObject({ kind: z.literal('revoke'), id }),
  z.strictObject({ kind: z.literal('alerts'), id, enabled: z.boolean() }),
]);
const join = z.strictObject({
  code: z.string().regex(/^[a-f0-9]{32}$/),
  name: z.string().max(64),
  publicKey: z.string().length(87),
});
const challenge = z.strictObject({ id, audience: z.uuid() });
const signed = challenge.extend({
  nonce: z.string().length(32),
  signature: z.string().length(86),
  body: z.string().min(1).max(160000),
});

export class PhoneFault extends Error {
  constructor(readonly status: number) {
    super('Phone request unavailable.');
  }
}
function refuse(status: number): never {
  throw new PhoneFault(status);
}
function parse<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const result = schema.safeParse(body);
  return result.success ? result.data : refuse(400);
}
const stamp = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('base64url');
function label(input: string, fallback: string) {
  return (
    redact(input)
      .replace(/[\p{Cc}\p{Cf}\p{Surrogate}\u2028\u2029]/gu, '')
      .trim()
      .slice(0, 120) || fallback
  );
}
type Options = {
  root?: string;
  cwd: string;
  engine: Engine;
  available: Provider[];
  accounts: () => Account[];
  permission: () => 'auto' | 'ask';
  draining: () => boolean;
  isolationEnabled: () => boolean;
  isolable: () => Promise<boolean>;
  view: (t: Thread) => { path: string; base?: string } | undefined;
};

// What the owner has to answer, of either kind.
const waiting = (t: Thread) => t.approval?.id ?? t.secretRequest?.id;

function summary(t: Thread): PhoneThread {
  return {
    id: t.id,
    status: t.status,
    provider: t.provider,
    parent: t.parent,
    updated: t.updated,
    title: label(t.title, 'Untitled thread'),
    model: t.reportedModel || t.model,
    pairedAgent: !!t.pairedRound || undefined,
    chatMode: t.chatMode ?? (t.peer ? 'review' : undefined),
    agents: t.reviewBatch?.length ?? t.reviewers?.length ?? (t.peer ? 1 : undefined),
    queued: t.queue.length,
    question: !!waiting(t),
  };
}
function history(t: Thread) {
  const messages: PhoneDetail['messages'] = [];
  let left = 64000,
    truncated = false;
  for (let i = t.messages.length - 1; i >= 0; i--) {
    if (!left || messages.length === 80) {
      truncated = true;
      break;
    }
    const { id, text, role, at, attachments, provider, model } = t.messages[i];
    const full =
      redact(text) + (attachments?.length ? '\n[' + attachments.length + ' attachments on computer]' : '');
    if (full.length > left) truncated = true;
    messages.unshift({ id, role, at, provider, model: model && label(model, ''), text: full.slice(-left) });
    left -= Math.min(full.length, left);
  }
  return { messages, truncated };
}

export function openPhones(opts: Options) {
  const { cwd, engine } = opts;
  const project = label(basename(cwd), 'Project');
  const machine = label(hostname(), 'Computer');
  // Keep the owner app usable even if the optional key store cannot open.
  let store: ReturnType<typeof openPhoneTrust> | undefined;
  let closed = false;
  function trust() {
    if (closed) refuse(503);
    return (store ??= openPhoneTrust(opts.root, cwd));
  }
  const transcription = phoneTranscription((phone) => {
    try {
      return !closed && !opts.draining() && trust().trusted(phone)?.role === 'control';
    } catch {
      return false;
    }
  }, refuse);
  let alerts: ReturnType<typeof openPhoneAlerts> | undefined;
  const approvals = () => engine.list.flatMap((t) => waiting(t) ?? []);
  function notifications() {
    if (!alerts) {
      const store = trust();
      alerts = openPhoneAlerts(opts.root, store.audience, (id) => !!store.trusted(id));
      alerts.update(approvals());
    }
    return alerts;
  }
  // A notification failure must never block local work, sign-in or revocation.
  if (opts.root && existsSync(resolveFile(opts.root, 'phone-alerts.sqlite'))) {
    try {
      notifications();
    } catch {
      /* retry on an explicit change */
    }
  }
  let lastApprovals = '';
  function update() {
    if (!alerts || closed) return;
    try {
      const ids = approvals();
      const next = ids.join(',');
      if (next !== lastApprovals) {
        alerts.update(ids);
        lastApprovals = next;
      }
    } catch {
      /* notifications are best effort */
    }
  }
  function settings(id: string) {
    try {
      if (alerts) return alerts.settings(id);
    } catch {
      /* Access and revocation work even if alerts are unavailable. */
    }
    return { enabled: false, subscribed: false };
  }
  let invite: { role: PhoneRole; code: string; expiresAt: number } | null = null;
  function owner(path: string, raw?: unknown) {
    const keys = trust();
    if (raw !== undefined) {
      const req = parse(ownerRequest, raw);
      try {
        if (req.kind === 'invite') invite = { role: req.role, ...keys.invite(req.role) };
        else if (req.kind === 'cancel') {
          keys.cancel();
          invite = null;
        } else if (req.kind === 'revoke') {
          keys.revoke(req.id);
          transcription.stop(req.id);
          try {
            alerts?.revoke(req.id);
          } catch {
            /* Trust is already revoked. Push delivery also checks the trust store. */
          }
        } else if (req.kind === 'alerts') {
          if (!keys.trusted(req.id)) refuse(409);
          notifications().enable(req.id, req.enabled);
        } else {
          const p = keys.pending();
          if (!p || p.id !== req.id || p.role !== req.role || p.createdAt !== req.createdAt) refuse(409);
          if (req.kind === 'approve') keys.approve(p.id);
          else keys.reject(p.id);
        }
      } catch {
        refuse(409);
      }
    }
    if (invite && Date.now() >= invite.expiresAt) invite = null;
    return {
      project,
      machine,
      path,
      invite,
      pending: keys.pending(),
      devices: keys.list().map((d) => ({ ...d, alerts: settings(d.id) })),
    };
  }
  // A phone can select the computer and one connected account. It cannot
  // supply a roster, inject assignments, grant access to a peer or raise limits.
  function swarm(provider: Provider, accountId?: string) {
    return [
      {
        provider,
        accountId,
        focus:
          'Implementation · Handle the requested work. Leave tests and test fixtures to the other agent.',
      },
      {
        provider,
        accountId,
        focus:
          'Verification · Review risks and add focused tests if applicable. Edit only tests and test fixtures.',
      },
    ];
  }
  function accounts(): PhoneAccount[] {
    const result: PhoneAccount[] = [];
    const offer = (provider: Provider, label: string, id?: string) => {
      const target = [trust().audience, provider, id, label, opts.permission(), opts.isolationEnabled()];
      result.push({
        provider,
        label,
        id,
        stamp: stamp('create', target),
        swarmStamp: stamp('swarm', target, swarm(provider, id)),
      });
    };
    for (const a of opts.accounts()) {
      if (opts.available.includes(a.provider) && a.connected && !a.mismatch) {
        // A phone shows only this label, so it must say when a turn costs money.
        const name = label(a.label, 'Account');
        offer(a.provider, a.billing === 'api' ? name + ' · API billing' : name, a.id);
      }
    }
    if (opts.available.includes('demo')) offer('demo', 'Local simulation');
    return result;
  }
  const find = (id: string) => engine.list.find((t) => t.id === id && !t.retired) ?? refuse(404);
  // Quota and update retries reuse a queue ID. Bind live commands to the
  // actual attempt so that a late tap can never reach its replacement.
  const attempts = new WeakMap<object, string>();
  function attempt(t: Thread) {
    if (!t.active) return;
    let key = attempts.get(t.active);
    if (!key) {
      key = randomUUID();
      attempts.set(t.active, key);
    }
    return key;
  }
  const epoch = randomUUID();
  function controls(t: Thread, offered = accounts()) {
    const mode = opts.permission();
    const account = (provider: Provider, id?: string) =>
      offered.find((a) => a.provider === provider && a.id === id);
    const lead = account(t.provider, t.accountId);
    const reviewers = t.reviewers
      ? t.reviewers.map((r) => account(r.provider, r.accountId))
      : t.peer
        ? [account(t.peer, t.reviewAccountId)]
        : [];
    // Bind the operation to what was on screen, including descendants a Stop
    // would cancel, but not to every streaming token.
    const config = stamp(
      'destination',
      t.id,
      t.provider,
      t.accountId,
      // Labels include the API billing warning. A changed offer needs fresh review.
      lead?.label,
      reviewers.map((r) => r?.label),
      t.model,
      t.effort,
      t.chatMode,
      t.reviewers,
      t.peer,
      t.reviewAccountId,
      t.delegate,
      t.isolated,
      t.scratch,
      t.separateWorkers,
      t.handoff,
      t.personal?.profile?.id,
      t.personal?.profile?.revision,
      restrictedAccess(t.personal),
      mode,
    );
    const destination = [config, attempt(t), t.active?.permission, waiting(t)];
    // Keep text input out of the private key flow. Only the computer can answer it.
    const writable = !!lead && !t.secretRequest && !t.pairedRound && !t.handoff && (!t.parent || !!t.active);
    const canQueue =
      writable &&
      reviewers.every(Boolean) &&
      !t.parent &&
      !['blocked', 'sleeping', 'interrupted', 'failed'].includes(t.status);
    const canStop = !!(
      t.active ||
      t.schedule ||
      t.queue.length ||
      (t.handoff && t.status === 'running') ||
      t.status === 'waiting' ||
      t.status === 'sleeping'
    );
    let stop: string | undefined;
    if (canStop) {
      const byId = new Map(engine.list.map((thread) => [thread.id, thread]));
      const family = new Set([t.id]);
      const targets: unknown[] = [];
      for (const id of family) {
        const item = byId.get(id);
        if (!item) continue;
        for (const child of item.children) family.add(child);
        targets.push([
          id,
          attempt(item),
          waiting(item),
          item.queue.map((q) => q.id),
          item.reviewBatch,
          item.schedule?.revision,
          item.wakeAt,
          item.status,
        ]);
      }
      stop = stamp('stop', targets);
    }
    return {
      destination: stamp('draft', config, attempt(t), t.active?.permission),
      queue: canQueue ? stamp('queue', destination) : undefined,
      steer: writable && t.canSteer && t.active ? stamp('steer', destination) : undefined,
      stop,
    };
  }
  function snapshot(
    device: PhoneDevice,
    selected?: string,
    previous?: string,
  ): PhoneSnapshot | { unchanged: true } {
    const control = device.role === 'control';
    const permission = opts.permission(),
      draining = opts.draining();
    const offered = control ? accounts() : [];
    const t = selected ? engine.list.find((t) => t.id === selected && !t.retired) : undefined;
    const actions = control && !draining && t ? controls(t, offered) : {};
    const alertState = settings(device.id);
    const voice = control && !draining ? transcription.offered(device.id) : undefined;
    const cursor = stamp(
      alertState,
      voice,
      epoch,
      device.id,
      device.role,
      engine.revision,
      offered,
      permission,
      draining,
      engine.writeFailed,
      selected,
      actions,
    );
    if (previous === cursor) return { unchanged: true };
    const ordered = engine.list
      .filter((t) => !t.retired)
      .sort((a, b) => Number(!!waiting(b)) - Number(!!waiting(a)) || b.updated - a.updated);
    return {
      cursor,
      ...(voice && { voice }),
      permission,
      draining,
      ...(engine.writeFailed && { writeFailed: true }),
      alerts: alertState,
      accounts: offered,
      threads: ordered.slice(0, 160).map(summary),
      total: ordered.length,
      detail: t
        ? {
            ...summary(t),
            ...history(t),
            ...actions,
            team: t.reviewBatch?.slice(0, 32).flatMap((id) => {
              const member = ordered.find((item) => item.id === id && item.parent === t.id);
              return member ? [summary(member)] : [];
            }),
            approval: t.approval && { id: t.approval.id, text: redact(t.approval.text) },
            // A key is typed on the owner's computer only. A phone never sees what was asked.
            reason: t.secretRequest ? 'Enter the key on your computer.' : t.reason && redact(t.reason),
            account: t.accountId ? offered.find((a) => a.id === t.accountId)?.label : undefined,
            schedule: !!t.schedule,
            permission: t.active?.permission ?? (restrictedAccess(t.personal) ? 'ask' : permission),
            restricted: restrictedAccess(t.personal),
            workspace:
              t.handoff === 'sender' || t.pairedRound
                ? 'peer'
                : t.isolated
                  ? 'isolated'
                  : t.scratch
                    ? 'scratch'
                    : 'project',
          }
        : undefined,
    };
  }
  function recheck(device: PhoneDevice) {
    if (trust().trusted(device.id)?.role !== device.role) refuse(403);
  }
  function validate(c: PhoneCommand) {
    if (opts.draining()) refuse(503);
    if (c.kind === 'create') {
      if (
        !accounts().some(
          (a) =>
            a.provider === c.provider &&
            a.id === c.accountId &&
            (c.chatMode === 'swarm' ? a.swarmStamp : a.stamp) === c.stamp,
        )
      )
        refuse(409);
    } else {
      const t = find(c.id);
      if (c.kind === 'decide') {
        if (t.approval?.id !== c.approval) refuse(409);
      } else if (controls(t)[c.kind === 'send' ? c.mode : 'stop'] !== c.stamp) refuse(409);
    }
  }
  let reading = false;
  async function remote(path: string, raw: unknown, signal?: AbortSignal) {
    const keys = trust();
    if (path === '/api/phone/join') {
      const data = parse(join, raw);
      try {
        const { id, role, fingerprint, name } = keys.join(data.code, data.name, data.publicKey);
        invite = null;
        return { id, role, fingerprint, name, project, machine, audience: keys.audience };
      } catch {
        refuse(410);
      }
    }
    if (path === '/api/phone/challenge') {
      const data = parse(challenge, raw);
      if (data.audience !== keys.audience) refuse(423);
      if (data.id === keys.pending()?.id) refuse(425);
      if (!keys.trusted(data.id)) refuse(403);
      try {
        return keys.challenge(data.id);
      } catch {
        refuse(429);
      }
    }
    if (path !== '/api/phone/request') refuse(404);
    const packet = parse(signed, raw);
    if (packet.audience !== keys.audience) refuse(423);
    let device: PhoneDevice;
    try {
      device = keys.authenticate(packet.id, packet.nonce, packet.body, packet.signature);
    } catch {
      refuse(keys.trusted(packet.id) ? 401 : 403);
    }
    let body: unknown;
    try {
      body = JSON.parse(packet.body);
    } catch {
      refuse(400);
    }
    const action = parse(phoneAction, body);
    if (action.kind === 'state') return snapshot(device, action.selected, action.cursor);
    if (action.kind === 'alerts') {
      if (!settings(device.id).enabled) refuse(403);
      try {
        notifications().subscribe(device.id, action.token);
      } catch {
        refuse(400);
      }
      return settings(device.id);
    }
    if (action.kind === 'changes') {
      if (reading) refuse(429);
      const thread = find(action.id),
        view = opts.view(thread);
      if (!view || thread.scratch || thread.pairedRound || thread.handoff === 'sender') refuse(404);
      reading = true;
      try {
        const result = await changes(view.path, action.file, view.base).catch(() => refuse(404));
        recheck(device);
        const current = opts.view(find(action.id));
        if (current?.path !== view.path || current.base !== view.base) refuse(409);
        return result;
      } finally {
        reading = false;
      }
    }
    if (device.role !== 'control') refuse(403);
    if (action.kind === 'discardVoice') return transcription.discard(device.id, action.offer);
    if (action.kind === 'voice') {
      if (opts.draining()) refuse(503);
      const reply = await transcription.upload(device.id, action, signal);
      recheck(device);
      return reply;
    }
    const key = 'phone:' + stamp(keys.audience, device.id, action.key);
    if (action.kind === 'receipt') return { id: engine.commandResult(key) };
    const req = action.command;
    // Phone envelopes are strict. Restore the owner command shape without the
    // transport stamp, then pass through all normal engine policy checks.
    const c = parse(
      command,
      req.kind === 'create' && req.chatMode === 'swarm'
        ? { ...req, reviewers: swarm(req.provider, req.accountId) }
        : req,
    );
    const isolated =
      c.kind === 'create' && c.provider !== 'demo' && opts.isolationEnabled() && (await opts.isolable());
    recheck(device);
    // A failed write stops the engine. Report storage trouble instead of a
    // stale target, but only after validating the phone and its Control role.
    if (engine.writeFailed) refuse(503);
    try {
      return {
        id: engine.command(key, c, {
          isolated,
          guard: () => validate(req),
          target: 'stamp' in req ? req.stamp : undefined,
          requireAsk: opts.permission() === 'ask' ? true : undefined,
        }),
      };
    } catch (error) {
      if (error instanceof Conflict) refuse(409);
      throw error;
    }
  }
  return {
    owner,
    voice: transcription.owner,
    stopVoice: transcription.stop,
    remote,
    update,
    async close() {
      closed = true;
      transcription.stop();
      invite = null;
      try {
        await alerts?.close();
      } finally {
        store?.close();
      }
    },
  };
}
