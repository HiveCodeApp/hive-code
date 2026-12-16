import { changeSchedule, timing, validTiming, type ScheduleTiming } from './scheduling.ts';
import type { ComputeAssignment, ComputeChoice, HardwareState } from './compute.ts';
import { z } from 'zod';
import { prerequisiteSlots } from './agents.ts';
import { subscriptionOrder } from './account-drainage.ts';
import { invalidTitle, titleLimit } from './thread-title.ts';
import { uploads, type Attachment } from './attachments.ts';
import type { SecretRequest } from './secrets.ts';
import { profileRef, type Recall, type PersonalPolicy, type ProfileCard } from './personal.ts';

export const threadTitle = z
  .string()
  .trim()
  .min(1)
  .max(titleLimit)
  .refine((s) => !invalidTitle.test(s));
export const providers = ['demo', 'codex', 'claude'] as const;
export type Provider = (typeof providers)[number];
export const maxTurns = 32;
export const concurrencySettings = z.strictObject({
  limit: z.number().int().min(1).max(maxTurns),
  shared: z.boolean(),
});
// Zero moves a thread in the same update as its final reply.
export const autoSettleMinutes = [0, 1, 5, 15, 30, 60] as const;
export const autoSettleSettings = z.strictObject({
  enabled: z.boolean(),
  minutes: z.literal(autoSettleMinutes),
});
export type AutoSettleSettings = z.infer<typeof autoSettleSettings>;
const id = z.uuid();
const permissionMode = z.enum(['auto', 'ask']);
export const permissionChange = z.union([
  permissionMode,
  z.strictObject({ mode: permissionMode, thread: id, turn: id }),
]);
const compute = z.enum(['auto', 'cpu', 'gpu']);
const prompt = z.string().trim().min(1).max(32000);
const provider = z.enum(providers);
const model = z
  .string()
  .regex(/^[A-Za-z0-9][.a-zA-Z0-9_:/-]{0,95}$/)
  .optional();
// A provider's reasoning level id, such as `low` or `xhigh`. Absent means the model's own default.
const effort = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,23}$/)
  .optional();
const prerequisiteSlot = z
  .number()
  .int()
  .min(1)
  .max(maxTurns - 1);
const reviewer = z.strictObject({
  profile: profileRef.optional(),
  // One-based slots. The engine also enforces ordering against the current position.
  after: z
    .union([
      prerequisiteSlot,
      z
        .array(prerequisiteSlot)
        .min(2)
        .max(maxTurns - 1)
        .refine((slots) => new Set(slots).size === slots.length),
    ])
    .optional(),
  provider,
  accountId: id.optional(),
  model,
  /** The host that runs this agent, when it isn't the lead's own computer. */
  computer: z.uuid().lowercase().optional(),
  focus: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[^\p{Cc}\p{Cf}\u2028\u2029]+$/u),
});
export type Reviewer = z.infer<typeof reviewer>;
const chatMode = z.enum(['normal', 'review', 'swarm', 'zerg', 'persistent']);
export type ChatMode = z.infer<typeof chatMode>;
const team = {
  delegate: z.boolean().optional(),
  chatMode: chatMode.optional(),
  reviewers: z
    .array(reviewer)
    .min(1)
    .max(maxTurns)
    // An agent on another computer works from the lead's files and reports back. It can't
    // wait for another agent's report, and none waits for its own.
    .refine(
      (list) =>
        list.every(
          (r) =>
            !(r.computer && r.after) &&
            prerequisiteSlots(r.after ?? []).every((slot) => !list[slot - 1]?.computer),
        ),
      'An agent on another computer can’t wait for another agent, and none can wait for it.',
    )
    .optional(),
};
/** The longest a thread can stay snoozed. */
export const snoozeLimit = 366 * 86400000;
const time = z.number().int().positive().max(8640000000000000);
export const command = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('create'),
      profile: profileRef.optional(),
      attachments: uploads,
      compute: compute.optional(),
      // Omit to inherit the project defaults. These choices can only remove context.
      contextChoice: z.enum(['none', 'notes']).optional(),
      provider,
      model,
      effort,
      accountId: id.optional(),
      // Only an automatic new chat may ask for the reviewed subscription order.
      drainOrder: subscriptionOrder.optional(),
      reviewAccountId: id.optional(),
      ...team,
      prompt,
      peer: provider.optional(),
      isolated: z.boolean().optional(),
      separateWorkers: z.boolean().optional(),
      ...timing.shape,
    })
    .refine(validTiming),
  changeSchedule,
  z.strictObject({
    kind: z.literal('broadcast'),
    id,
    targets: z
      .array(id)
      .min(1)
      .max(maxTurns)
      .refine((values) => new Set(values).size === values.length),
    prompt: z.string().trim().min(1).max(4000),
  }),
  z.strictObject({ kind: z.literal('rename'), id, title: threadTitle }),
  z.strictObject({ kind: z.literal('settle'), id, settled: z.boolean() }),
  z.strictObject({ kind: z.literal('pin'), id, pinned: z.boolean() }),
  // Hides a thread until a time, or brings it back with null. Its work is unaffected.
  z.strictObject({ kind: z.literal('snooze'), id, until: time.nullable() }),
  z.strictObject({ kind: z.literal('boost'), id, enabled: z.boolean() }),
  z.strictObject({ kind: z.literal('setCompute'), id, item: id, compute }),
  z.object({
    kind: z.literal('send'),
    ...team,
    attachments: uploads,
    id,
    prompt,
    compute: compute.optional(),
    mode: z.enum(['queue', 'steer']),
  }),
  z.strictObject({ kind: z.literal('steerQueued'), id, item: id, turn: id }),
  z.strictObject({ kind: z.literal('steerWaiting'), id, item: id, waitFor: id }),
  z.object({ kind: z.literal('decide'), id, approval: id, accept: z.boolean() }),
  z.strictObject({ kind: z.literal('sleepUntilReset'), id, item: id, at: time }),
  z.object({ kind: z.literal('sleep'), id, at: time.optional() }),
  z.object({
    kind: z.literal('resume'),
    id,
    scheduleRevision: z.uuid().nullable().optional(),
    provider: provider.optional(),
    model,
    accountId: id.optional(),
  }),
  z.object({
    kind: z.literal('configure'),
    id,
    scheduleRevision: z.uuid().nullable().optional(),
    accountId: id,
    model,
    effort,
    provider: z.enum(['codex', 'claude']).optional(),
  }),
  z.object({ kind: z.literal('deleteQueued'), id, item: id }),
  z.object({ kind: z.enum(['stop', 'cancelSchedule', 'retry']), id }),
  z.object({ kind: z.literal('stopAll') }),
]);
export const request = z.object({ key: id, command });
export type Command = z.infer<typeof command>;
export type AgentActivity = {
  id: string;
  name?: string;
  // Displayed only in the child's conversation. Keep the parent role as
  // system so the child's output never becomes the lead's reply or report.
  role?: 'user' | 'assistant';
  item?: string;
  state?: 'running' | 'finished' | 'failed' | 'stopped';
};
export type Message = {
  verdict?: true;
  /** On the line about a move: marks of the work the chat arrived with. */
  took?: string[];
  attachments?: Attachment[];
  agent?: AgentActivity & { turn: string };
  provider?: Provider;
  model?: string;
  commandId?: string;
  id: string;
  at: number;
  role: 'user' | 'assistant' | 'system';
  text: string;
};
export type PrerequisiteReport = { slot: number; text: string };
export type Work = {
  // Scoped to this fresh request. Never inherited by a follow-up or checkpoint.
  drainOrder?: string[];
  // Snapshot-only prediction for masked prompts and automatic continuations.
  displayIntent?: ComputeAssignment['intent'];
  recall?: Recall;
  // Set only by the scheduler. Never inferred from user or provider text.
  settleIfEmpty?: true;
  specialistVersion?: number;
  teamReports?: string;
  // This round was authorized for one account. Keep that scope through
  // quota pauses, failed lead work and desktop update checkpoints.
  pairedReports?: true;
  requireAsk?: true;
  // Captured at dispatch so retry and update never substitute a later reply.
  prerequisiteReport?: PrerequisiteReport | PrerequisiteReport[];
  progress?: { iteration: number; last: string; repeats: number; unclear: number };
  attachments?: Attachment[];
  priority?: true;
  compute?: ComputeChoice;
  automaticHandoff?: true;
  handoffRoute?: import('../../worker/src/task-proof.ts').TaskRoute;
  /** Bound to the signed offer. Never accepted from an owner command. */
  handoffBase?: string;
  id: string;
  prompt: string;
  kind: 'chat' | 'plan' | 'summary' | 'review';
  at: number;
  suggestTitle?: true;
  // Queued by Hive when the thread this one waited for finished. The chat
  // shows this line. The prompt itself is never displayed as a user message.
  wake?: string;
  // A user-selected follow-up takes the place of the automatic wake. Resume
  // the same agent, including on retry, without starting a second team.
  steerAfterWait?: true;
  // Only a first turn rejected before session creation may retry the same notes.
  quotaRetry?: {
    accountId?: string;
    provider?: Provider;
    context?: { provider: Provider; accountId?: string; version: number };
  };
  // An update resumes this turn before later messages. History stays in the thread.
  continuation?: {
    from: number;
    // First dispatch, including time across updates. Absent in older checkpoints.
    startedAt?: number;
    permission?: 'auto' | 'ask';
    pendingApproval: boolean;
    accountId?: string;
    provider: Provider;
    /** It began on another computer. No session and no process came along. */
    moved?: true;
  };
};
export type Thread = {
  personal?: PersonalPolicy;
  specialistVersion?: number;
  chatMode?: ChatMode;
  goalPaused?: true;
  // Older saved Swarms and their pending jobs keep read-only permissions.
  workingSwarm?: true;
  delegate?: true;
  delegatedBrief?: string;
  /** Selected roster slots, one-based, in live batch order. */
  delegatedSlots?: number[];
  swarmWorker?: true;
  // Sibling thread IDs in roster order until the first dispatch.
  prerequisite?: string | string[];
  preparing?: Work;
  lastReviewBatch?: string[];
  handoff?: 'sender' | 'worker';
  // A supplemental remote agent is always a receipt on the coordinator.
  // Its assignment has no local queue, workspace or writable continuation.
  pairedRound?: string;
  // Historical authority survives an interrupted process. No secret channel
  // keys, invitation codes, provider credentials or remote paths are stored.
  paired?: {
    role: 'sender' | 'worker';
    proof: import('../../worker/src/task-proof.ts').TaskProof;
    digest?: string;
    use?: 'cpu' | 'gpu';
    delivered?: true;
    responseEnd?: string;
    reconciled?: true;
    // A reply stored outside the conversation is inspection-only. Never used
    // as continuation context, proof of completion, or permission to retry.
    recovered?: { text: string; digest: string; use: 'cpu' | 'gpu' };
    pendingReceipt?: { text: string; digest: string; use: 'cpu' | 'gpu' };
  };
  transferId?: string;
  lastCompute?: ComputeAssignment;
  id: string;
  title: string;
  contextPending?: true;
  /**
   * What Hive tells the first new session after a move to this computer. It goes
   * when a session starts. Never shown or copied to another computer.
   */
  arrivalBrief?: string;
  /**
   * This agent runs on another computer, named by its host ID. `there` is its chat
   * on that computer, once it has one. `done` means its report, or its end, came back.
   */
  elsewhere?: { host: string; there?: string; done?: true };
  scratchHistory?: {
    accountId?: string;
    provider: Provider;
    count: number;
    /** It came from another computer, with every message. */
    computer?: true;
  };
  // Legacy marker. Earlier accounts’ messages must never be forwarded.
  drainHistory?: { accountId: string; provider: Provider; count: number };
  provider: Provider;
  model?: string;
  // The reasoning level the owner chose for the lead. Sent to the provider with
  // every turn. Absent means the model's own default, which reportedEffort or
  // the accounts service names. Cleared when the provider or model changes
  // without a new choice, since levels differ between models.
  effort?: string;
  // The lead model the provider last reported in the current session. Display
  // only: never a secret, never sent back to a provider and never inferred
  // from earlier messages. Absent until the session reports one.
  reportedModel?: string;
  /** Latest lead model call, independent of cumulative account usage. */
  contextUsage?: { used: number; limit?: number; model?: string };
  compactedAt?: number;
  // The reasoning level the provider reported for the same session, such as
  // `medium` or `xhigh`. Display only, with the lifetime of reportedModel.
  // Absent until the session reports one, and for a model that has no levels.
  reportedEffort?: string;
  accountId?: string;
  reviewAccountId?: string;
  reviewers?: Reviewer[];
  reviewBatch?: string[];
  focus?: string;
  reviewResult?: string;
  reviewResultAccountId?: string;
  session?: string;
  peer?: Provider;
  isolated?: boolean;
  // A lead opts in at creation. Only its writable workers own independent checkouts.
  separateWorkers?: true;
  // Earlier worker checkout IDs, including indirect dependencies, for integration order.
  workspaceInputs?: string[];
  scratch?: true;
  retired?: boolean;
  settled?: boolean;
  // Kept first in Working. A pinned thread is never settled.
  pinned?: true;
  // Out of the way until this time, or until it needs the owner.
  snoozedUntil?: number;
  // The database a move between projects is copying to. Set only until it commits.
  movingTo?: string;
  // Time of a successful finish awaiting a delayed move, preserved across restarts.
  autoSettleFrom?: number;
  parent?: string;
  children: string[];
  created: number;
  updated: number;
  // Last request, end of work, or explicit move between sidebar groups.
  activityAt?: number;
  status:
    | 'queued'
    | 'running'
    | 'approval'
    | 'sleeping'
    | 'idle'
    | 'stopped'
    | 'blocked'
    | 'waiting'
    | 'failed'
    | 'interrupted';
  messages: Message[];
  queue: Work[];
  active?: Work & { compacting?: true; startedAt: number; permission?: 'auto' | 'ask' };
  approval?: { id: string; text: string };
  // Keys an agent asked for, while `status` is `approval`. Names and reasons only.
  secretRequest?: SecretRequest;
  canSteer?: boolean;
  reason?: string;
  wakeAt?: number;
  resetItem?: string;
  // Sleeping until this thread finishes. Set only at the thread's own request.
  waitFor?: string;
  // Preserve an Ask restriction across automatic waits and review summaries.
  continueAsk?: true;
  // Automatic continuations since the last user message. Bounds a wait loop.
  waits?: number;
  schedule?: ScheduleTiming & {
    attachments?: Attachment[];
    compute?: ComputeChoice;
    prompt: string;
    suggestTitle?: true;
  };
  lastFailed?: Work;
};
export type Account = {
  id: string;
  label: string;
  provider: 'claude' | 'codex';
  email?: string;
  plan?: string;
  /** Anthropic Console sign-in. Turns are billed per token instead of using a plan. */
  billing?: 'api';
  /** Signed in with a Console method that reports no email, so Hive cannot confirm whose it is. */
  unconfirmed?: true;
  verified: boolean;
  mismatch?: boolean;
  connected: boolean;
};
export type ModelOption = {
  id: string;
  name: string;
  recommended: boolean;
  /** The model an alias such as `fable` runs today, in the form replies report it. */
  resolved?: string;
  /** The reasoning level this model starts at, when the provider's catalogue says. */
  effort?: string;
  /** The levels this model accepts, lightest first as the provider lists them. Absent: none. */
  efforts?: string[];
};
export type UsageCounts = {
  /** Includes cached reads and cache writes exactly once. */
  input: number;
  output: number;
  cached: number;
  /** Cache creation is part of input. Older records do not isolate it. */
  cacheWrite?: number;
  /** The subset of cacheWrite created at Claude's longer retention rate. */
  cacheWrite1h?: number;
  turns: number;
};
export type UsageDay = UsageCounts & {
  /** UTC date of each turn's first measured tokens. */
  date: string;
  /** A subset of this day's totals. Older or unidentified readings have no model. */
  models?: (UsageCounts & { model: string })[];
};
export type UsageWindow = {
  label: string;
  usedPercent?: number;
  resetsAt?: number;
  status?: string;
  updatedAt: number;
};
export type AccountUsage = {
  accountId: string;
  provider: Account['provider'];
  days: UsageDay[];
  windows: UsageWindow[];
};
export type HiveUsage = {
  usage: AccountUsage[];
  /** At least one project could not be read. */
  partial: boolean;
};
export type RenderState = {
  status:
    | 'idle'
    | 'probing'
    | 'encoding'
    | 'stopping'
    | import('../../worker/src/render-benchmark.ts').RenderBench['status'];
  latest: import('../../worker/src/render-history.ts').RenderEvidence | null;
  now: number;
  blocked: string | null;
};

export type PoolMachine = {
  id: string;
  name: string;
  lastReportAt: number | null;
  capabilities: import('../../worker/src/pairing.ts').Capabilities | null;
  activity: Omit<import('../../worker/src/pairing.ts').MachineActivity, 'sampledAt'> | null;
};
// The owner may receive the failed request before the project status event.
// Show both as one persistent notice until the service restarts.
export const projectStorageError =
  'Hive could not save changes. Copy your drafts and check project storage before reopening.';

export interface Snapshot {
  // A catalog identifies the same project on both the default and named route.
  hostProjectId?: string;
  // Paired phones belong to the project that started this service.
  secondaryProject?: true;
  // Older hosts don't report these. Count slots until the adapter actually
  // exits, even if Stop already cleared the turn on the thread.
  service?: {
    live: number;
    writeFailed?: true;
    update?: 'paired' | 'workspace' | 'hardware' | 'ready';
  };
  // Changes when the project service is replaced, even on the same port.
  workspaceScope?: string;
  extensions?: import('../../extensions/src/api.ts').ExtensionState;
  personal?: {
    profiles: ProfileCard[];
    memoryVersion: number;
    globalVersion?: number;
    modelsVersion: number;
    dictionaryVersion: number;
    context: boolean;
    global: boolean;
  };
  scratchWorkspace?: boolean;
  handoff?: {
    deviceId: string;
    placement?: {
      allowed: string[];
      scopes?: Record<string, import('./task-placement.ts').RoutingScope>;
      costs: Record<string, import('./task-placement.ts').LinkCost>;
      durations?: import('./task-placement.ts').TaskDurations;
      separatePython?: true;
    };
    state: import('./task-handoff.ts').TaskState | null;
    uncertain?: import('./task-handoff.ts').UncertainTask[];
    receiptOnly?: string[];
  };
  hardware?: HardwareState;
  wakeConfigured?: string[];
  machines: PoolMachine[];
  usage: AccountUsage[];
  permission: 'auto' | 'ask';
  autoTitles: boolean;
  autoSettle: AutoSettleSettings;
  // Account drainage, with eligible verified subscriptions in the displayed order.
  drainage: { enabled: boolean; order: import('./account-drainage.ts').DrainageOrder };
  accounts: Account[];
  checkingAccounts: boolean;
  installed: Provider[];
  desktopLogin: boolean;
  render?: RenderState;
  trial?: import('./render-trial.ts').TrialState | null;
  trialReady?: boolean;
  batch?: import('./render-trial.ts').BatchState;
  encoder: import('../../worker/src/encoder.ts').EncodeResult | 'testing' | null;
  specs: import('../../worker/src/inventory.ts').Inventory | null;
  inventoryStatus: 'collecting' | 'ready' | 'unavailable';
  revision: number;
  threads: Thread[];
  project: string;
  machine: string;
  limit: number;
  sharedTurns?: boolean;
  coordination?: import('./coordination.ts').CoordinationSettings & {
    /** This project can give a thread its own Git worktree. */
    isolation: boolean;
  };
  limitLocked?: boolean;
  host: {
    sampledAt: number;
    cpuPercent: number;
    memoryAvailable: number;
    memoryTotal: number;
    diskAvailable: number;
    diskTotal: number;
    gpu: boolean;
  };
  available: Provider[];
}
