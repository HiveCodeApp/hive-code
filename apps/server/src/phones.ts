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
  phoneAddress,
  type PhoneAccount,
  type PhoneCommand,
  type PhoneDetail,
  type PhoneOwnerState,
  type PhoneProjectRow,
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
  z.strictObject({
    kind: z.enum(['approve', 'reject']),
    id,
    role,
    createdAt: z.number().int().positive(),
    scope: z.enum(['project', 'computer']).optional(),
  }),
  z.strictObject({ kind: z.literal('revoke'), id }),
  z.strictObject({ kind: z.literal('alerts'), id, enabled: z.boolean() }),
  z.strictObject({ kind: z.literal('address'), address: z.string().max(300).nullable() }),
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
/** A project with its agents running here. */
export type PhoneProject = {
  id: string;
  name: string;
  engine: Engine;
  isolable: () => Promise<boolean>;
  view: (t: Thread) => { path: string; base?: string } | undefined;
};
type Options = {
  root?: string;
  /** The only project these phones can use. Without one, they can use all of them. */
  cwd?: string;
  projects: () => PhoneProject[];
  /** Every saved project that can be opened, for phones that can use all of them. */
  saved?: () => { id: string; name: string }[];
  open?: (id: string, guard: () => void) => Promise<unknown>;
  available: Provider[];
  accounts: () => Account[];
  permission: () => 'auto' | 'ask';
  draining: () => boolean;
  isolationEnabled: () => boolean;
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
  const { cwd } = opts;
  const everything = cwd === undefined;
  const scope = everything ? 'computer' : 'project';
  const project = everything ? 'All projects' : label(basename(cwd), 'Project');
  const machine = label(hostname(), 'Computer');
  // Keep the owner app usable even if the optional key store cannot open.
  let store: ReturnType<typeof openPhoneTrust> | undefined;
  let closed = false;
  function trust() {
    if (closed) refuse(503);
    return (store ??= openPhoneTrust(opts.root, cwd));
  }
  // The owner can only offer transcription from the startup project.
  const voicePaused = () => opts.draining() || opts.projects()[0]?.engine.writeFailed !== false;
  const transcription = phoneTranscription((phone) => {
    try {
      return !closed && !voicePaused() && trust().trusted(phone)?.role === 'control';
    } catch {
      return false;
    }
  }, refuse);
  let alerts: ReturnType<typeof openPhoneAlerts> | undefined;
  const approvals = () => opts.projects().flatMap((p) => p.engine.list.flatMap((t) => waiting(t) ?? []));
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
  function owner(path: string, raw?: unknown): PhoneOwnerState {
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
        } else if (req.kind === 'address') {
          const address = req.address === null ? null : phoneAddress(req.address);
          if (address === undefined) refuse(400);
          keys.setAddress(address);
        } else if (req.kind === 'alerts') {
          if (!keys.trusted(req.id)) refuse(409);
          notifications().enable(req.id, req.enabled);
        } else {
          const p = keys.pending();
          if (!p || p.id !== req.id || p.role !== req.role || p.createdAt !== req.createdAt) refuse(409);
          if (req.kind === 'approve') {
            // A tab predating computer-wide access only showed one project.
            if ((req.scope ?? 'project') !== scope) refuse(409);
            keys.approve(p.id);
          } else keys.reject(p.id);
        }
      } catch (error) {
        if (error instanceof PhoneFault) throw error;
        refuse(409);
      }
    }
    if (invite && Date.now() >= invite.expiresAt) invite = null;
    const address = keys.address();
    return {
      scope,
      project,
      machine,
      path: address ? address + '/phone' : path,
      address,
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
  // A moved thread keeps its ID. Always resolve its current home within the
  // pairing's scope and bind the controls to that particular open project.
  function locate(id: string) {
    for (const place of opts.projects()) {
      const t = place.engine.list.find((t) => t.id === id && !t.retired && !t.movingTo);
      if (t) return { t, place };
    }
  }
  const find = (id: string) => locate(id) ?? refuse(404);
  const target = (id?: string) => {
    if (!everything && id !== undefined) refuse(400);
    const open = opts.projects();
    return (everything ? open.find((p) => p.id === id) : open[0]) ?? refuse(everything && !id ? 400 : 423);
  };
  function rows(control: boolean): PhoneProjectRow[] {
    const open = opts.projects().map((p) => {
      const list = p.engine.list.filter((t) => !t.retired && !t.movingTo);
      return {
        id: p.id,
        name: label(p.name, 'Project'),
        open: true,
        ...(p.engine.writeFailed && { writeFailed: true as const }),
        working: list.filter((t) => !t.parent && (t.active || t.queue.length)).length,
        waiting: list.filter((t) => waiting(t)).length,
      };
    });
    const ids = new Set(open.map((p) => p.id));
    const closed = control && opts.open ? (opts.saved?.() ?? []).filter((p) => !ids.has(p.id)) : [];
    return [
      ...open,
      ...closed.map(({ id, name }) => ({
        id,
        name: label(name, 'Project'),
        open: false,
        working: 0,
        waiting: 0,
      })),
    ];
  }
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
  // A project that was closed and opened again starts counting its changes anew.
  const revisions = new WeakMap<Engine, string>();
  function epoch(engine: Engine) {
    let key = revisions.get(engine);
    if (!key) revisions.set(engine, (key = randomUUID()));
    return key;
  }
  function controls(t: Thread, engine: Engine, offered = accounts()) {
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
      epoch(engine),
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
      stop = stamp('stop', epoch(engine), targets);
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
    const permission = opts.permission();
    const offered = control ? accounts() : [];
    const open = opts.projects();
    const found = selected ? locate(selected) : undefined;
    const t = found?.t;
    // A failed project is still readable. Do not stop the computer's other
    // projects or mistake a storage halt for a staged update.
    const writeFailed = (everything ? found?.place : open[0])?.engine.writeFailed;
    const draining = opts.draining() || !!writeFailed;
    const actions = control && !draining && found ? controls(found.t, found.place.engine, offered) : {};
    const projects = everything ? rows(control) : undefined;
    const alertState = settings(device.id);
    const voice = control && !draining ? transcription.offered(device.id) : undefined;
    const cursor = stamp(
      alertState,
      voice,
      device.id,
      device.role,
      open.map(({ engine }) => [epoch(engine), engine.revision, engine.writeFailed]),
      projects,
      offered,
      permission,
      draining,
      selected,
      actions,
    );
    if (previous === cursor) return { unchanged: true };
    const homes = new Map<string, string>();
    const ordered = open
      .flatMap((p) => {
        const list = p.engine.list.filter((t) => !t.retired && !t.movingTo);
        if (everything) for (const item of list) homes.set(item.id, p.id);
        return list;
      })
      .sort((a, b) => Number(!!waiting(b)) - Number(!!waiting(a)) || b.updated - a.updated);
    const brief = (item: Thread): PhoneThread => {
      const project = homes.get(item.id);
      return { ...summary(item), ...(project && { project }) };
    };
    return {
      cursor,
      ...(voice && { voice }),
      permission,
      draining,
      ...(writeFailed && { writeFailed: true }),
      alerts: alertState,
      accounts: offered,
      threads: ordered.slice(0, 160).map(brief),
      total: ordered.length,
      ...(projects && { projects }),
      detail: t
        ? {
            ...brief(t),
            ...history(t),
            ...actions,
            team: t.reviewBatch?.slice(0, 32).flatMap((id) => {
              const member = ordered.find((item) => item.id === id && item.parent === t.id);
              return member ? [brief(member)] : [];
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
      target(c.project);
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
      const { t, place } = find(c.id);
      if (c.kind === 'decide') {
        if (t.approval?.id !== c.approval) refuse(409);
      } else if (controls(t, place.engine)[c.kind === 'send' ? c.mode : 'stop'] !== c.stamp) refuse(409);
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
        return { id, role, fingerprint, name, project, machine, audience: keys.audience, all: everything };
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
      const { t: thread, place } = find(action.id);
      if (action.project !== (everything ? place.id : undefined)) refuse(409);
      const view = place.view(thread);
      if (!view || thread.scratch || thread.pairedRound || thread.handoff === 'sender') refuse(404);
      reading = true;
      try {
        const result = await changes(view.path, action.file, view.base).catch(() => refuse(404));
        recheck(device);
        const now = find(action.id),
          current = now.place.view(now.t);
        if (now.place.engine !== place.engine || current?.path !== view.path || current.base !== view.base)
          refuse(409);
        return result;
      } finally {
        reading = false;
      }
    }
    if (device.role !== 'control') refuse(403);
    if (action.kind === 'open') {
      if (!everything || !opts.open) refuse(404);
      if (opts.draining()) refuse(503);
      if (!rows(true).some((p) => p.id === action.project)) refuse(404);
      // Opening a saved project can restart its queue. Check the grant again
      // when this operation reaches the front of the host's project queue.
      await opts
        .open(action.project, () => {
          recheck(device);
          if (opts.draining()) refuse(503);
          if (signal?.aborted) refuse(409);
        })
        .catch((error) => {
          if (error instanceof PhoneFault) throw error;
          refuse(409);
        });
      return {};
    }
    if (action.kind === 'discardVoice') return transcription.discard(device.id, action.offer);
    if (action.kind === 'voice') {
      if (voicePaused()) refuse(503);
      const reply = await transcription.upload(device.id, action, signal);
      recheck(device);
      return reply;
    }
    const key = 'phone:' + stamp(keys.audience, device.id, action.key);
    if (action.kind === 'receipt') {
      let unavailable = false;
      for (const { engine } of opts.projects()) {
        try {
          const id = engine.commandResult(key);
          if (id) return { id };
        } catch {
          // An unrelated project may have failed. Keep looking for a
          // durable receipt, but never report a failed lookup as a miss.
          unavailable = true;
        }
      }
      if (unavailable) refuse(503);
      return { id: null };
    }
    const { project: wanted, ...req } = { project: undefined, ...action.command };
    const { engine, isolable } = req.kind === 'create' ? target(wanted) : find(req.id).place;
    // Phone envelopes are strict. Restore the owner command shape without the
    // transport stamp, then pass through all normal engine policy checks.
    const c = parse(
      command,
      req.kind === 'create' && req.chatMode === 'swarm'
        ? { ...req, reviewers: swarm(req.provider, req.accountId) }
        : req,
    );
    const isolated =
      c.kind === 'create' && c.provider !== 'demo' && opts.isolationEnabled() && (await isolable());
    recheck(device);
    if (req.kind === 'create' && target(wanted).engine !== engine) refuse(409);
    // A failed write stops the engine. Report storage trouble instead of a
    // stale target, but only after validating the phone and its Control role.
    if (engine.writeFailed) refuse(503);
    try {
      return {
        id: engine.command(key, c, {
          isolated,
          guard: () => validate(action.command),
          target: 'stamp' in req ? req.stamp : undefined,
          requireAsk: opts.permission() === 'ask' ? true : undefined,
        }),
      };
    } catch (error) {
      if (engine.writeFailed) refuse(503);
      if (error instanceof Conflict) refuse(409);
      throw error;
    }
  }
  return {
    owner,
    audience: () => trust().audience,
    trusts: (id: string) => !!trust().trusted(id),
    pending: () => trust().pending()?.id,
    address: () => trust().address(),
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

type Phones = ReturnType<typeof openPhones>;

/**
 * Phones paired with the project Hive started with, and phones for the whole computer.
 * A service that runs several projects pairs new phones with all of them. What was
 * paired before keeps its one project.
 */
export function phoneAccess(one: Phones, all?: Phones) {
  const sides = all ? [all, one] : [one];
  const fresh = sides[0];
  let offering = fresh;
  const named = z.object({ id: z.string() });
  let address: string | null | undefined;
  return {
    owner(path: string, raw?: unknown): PhoneOwnerState {
      const { data: request } = named.extend({ kind: z.string() }).safeParse(raw);
      const side =
        (request &&
          sides.find((s) =>
            request.kind === 'approve' || request.kind === 'reject'
              ? s.pending() === request.id
              : s.trusts(request.id),
          )) ||
        fresh;
      const replies = sides.map((s) => s.owner(path, s === side ? raw : undefined));
      address = undefined;
      const [state, older] = replies;
      if (!older) return state;
      return {
        ...state,
        devices: [...state.devices, ...older.devices.map((d) => ({ ...d, project: older.project }))],
      };
    },
    /** The private HTTPS origin that may show the companion, besides loopback. */
    address() {
      try {
        return (address ??= fresh.address());
      } catch {
        return null;
      }
    },
    async remote(path: string, raw: unknown, signal?: AbortSignal) {
      const audience = z.object({ audience: z.string() }).safeParse(raw).data?.audience;
      const side = (audience && sides.find((s) => s.audience() === audience)) || fresh;
      return side.remote(path, raw, signal);
    },
    voice(raw: unknown) {
      const phone = z.object({ phone: z.string() }).safeParse(raw).data?.phone;
      if (phone !== undefined) offering = sides.find((s) => s.trusts(phone)) ?? fresh;
      return offering.voice(raw);
    },
    stopVoice() {
      for (const s of sides) s.stopVoice();
    },
    update() {
      for (const s of sides) s.update();
    },
    async close() {
      await Promise.all(sides.map((s) => s.close()));
    },
  };
}
