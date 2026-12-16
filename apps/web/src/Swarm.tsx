import { apiPath } from './api';
import { alignTeam } from './teamAccounts';
import { accountLabel } from './accountLabel';
import { DraftInput } from './DraftField';
import { specialistOptions } from './personal';
import type { ProfileCard, ProfileRef } from '../../../packages/contracts/src/personal.ts';
import type { AgentLibrary } from '../../../packages/contracts/src/agent-library.ts';
import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  GitFork,
  Library,
  Network,
  Plus,
  Send,
  Square,
  X,
} from 'lucide-react';
import { Dropdown, accountOption } from './Dropdown';
import { RuntimeText } from './RuntimeCheck';
import type {
  Account,
  Command,
  ModelOption,
  Reviewer,
  Snapshot,
  Thread,
} from '../../../packages/contracts/src/index.ts';
import { maxTurns } from '../../../packages/contracts/src/index.ts';
import { recipientTarget } from '../../../packages/contracts/src/draft-target.ts';
import { prerequisiteSlots } from '../../../packages/contracts/src/agents.ts';
import { SwarmPeer } from './SwarmPeer';
import { StartOrder } from './StartOrder';
import { accountAction, AgentIcon, names } from './Accounts';
import { byCost, learnModelNames, modelLabel, modelName } from './modelName';
import { latestReviews } from './threadAgents';
import { AgentName, AgentReplies } from './AgentReplies';
import { computerName } from './Computers';
import { ownerOf } from './computerProjects';
import type { Computers } from '../../../packages/contracts/src/computers';
import { Elapsed } from './ThreadStatus';
import './swarm.css';

const assignments = [
  'Core implementation',
  'User interface',
  'Data and storage',
  'APIs and integrations',
  'Unit tests',
  'End-to-end tests',
  'Documentation',
  'Build and tooling',
  'Accessibility',
  'Performance',
  'Error recovery',
  'Validation',
  'Configuration',
  'Cross-platform support',
  'Telemetry',
  'Localization',
  'Styles and responsive layout',
  'Keyboard navigation',
  'State management',
  'Data migrations',
  'Serialization',
  'Caching',
  'Background jobs',
  'Concurrency',
  'Fixtures',
  'Integration tests',
  'Regression tests',
  'Compatibility',
  'Deployment configuration',
  'Packaging',
  'Examples',
  'Type definitions',
];

export function defaultSwarm(lead: Omit<Reviewer, 'focus'>, limit: number): Reviewer[] {
  return assignments.slice(0, Math.max(8, limit)).map((focus) => ({ ...lead, focus }));
}

// Keep the original choice with this assignment across edits and renumbering.
// Symbol keys stay out of the command JSON, including when the choice was unset.
const priorModel = Symbol('model before specialist');
type DraftProfile = ProfileRef & { [priorModel]?: string };

function SlotComputer({
  label,
  options,
  host,
  savedName,
  disabledReason,
  change,
}: {
  label: string;
  options: { value: string; label: string }[];
  host?: string;
  savedName?: string;
  disabledReason?: string;
  change: (host?: string) => void;
}) {
  const [last, remember] = useState({ host, name: savedName });
  if (host !== last.host || (savedName && last.name !== savedName)) remember({ host, name: savedName });
  const offline = host && !options.some((option) => option.value === host);
  // Keep the saved choice editable even if the last other computer disconnects.
  const hidden = !host && !options.length;
  const name = offline ? (last.name ?? 'Saved computer') + ' (offline)' : (savedName ?? 'This computer');
  return (
    <div className="slot-placement team-collapse" hidden={hidden} inert={hidden}>
      <div className="slot-computer">
        <span>Runs on</span>
        <Dropdown
          aria-label={label + ' runs on'}
          value={host ?? ''}
          disabled={hidden || !!disabledReason}
          tip={disabledReason ?? 'Runs on ' + name}
          options={[
            { value: '', label: 'This computer' },
            ...options,
            ...(offline ? [{ value: host, label: name, disabled: true }] : []),
          ]}
          onChange={(value) => change(value || undefined)}
        />
      </div>
    </div>
  );
}

export function SwarmSetup({
  computers,
  profiles = [],
  manageRoles,
  delegate,
  onDelegate,
  separate = false,
  onSeparate,
  accounts,
  lead,
  reviewers: roster,
  change,
  live,
  single,
  autoReviewer,
  reviewIssue,
}: {
  computers?: Computers;
  manageRoles?: () => void;
  profiles?: ProfileCard[];
  separate?: boolean;
  onSeparate?: (value: boolean) => void;
  delegate: boolean;
  onDelegate: (enabled: boolean) => void;
  single: boolean;
  autoReviewer: boolean;
  reviewIssue: string;
  accounts: Account[];
  lead: Pick<Reviewer, 'provider' | 'accountId'>;
  reviewers: Reviewer[];
  change: (value: Reviewer[]) => void;
  live: boolean;
}) {
  const here = window.hiveDesktop?.computer ?? 'local';
  const host = computers?.computers.find((c) => c.id === here)?.host;
  // A chat can move onto one of its agents’ computers. Clear that local
  // host when editing, so start orders never reference a named computer.
  const reviewers = host
    ? roster.map((r) => (r.computer === host ? { ...r, computer: undefined } : r))
    : roster;
  const destinations = computers?.computers.flatMap((c) =>
    c.id !== here && c.host && c.host !== host && c.phase === 'connected'
      ? [{ value: c.host, label: computerName(c), description: 'Only the report comes back.' }]
      : [],
  );
  const worktreeHint = useId();
  const editor = useRef<HTMLDivElement>(null);
  const [expanded, expand] = useState(false);
  const [roles, setRoles] = useState<AgentLibrary['roles']>();
  const hasLibrary = !!manageRoles;
  useEffect(() => {
    if (!expanded || !hasLibrary) return;
    let current: AbortController | undefined;
    async function load() {
      current?.abort();
      current = new AbortController();
      const { signal } = current;
      try {
        const response = await fetch(apiPath('/api/agent-library'), { signal });
        if (!response.ok) throw Error();
        const library: AgentLibrary = await response.json();
        if (!signal.aborted) setRoles(library.roles);
      } catch {
        if (!signal.aborted) setRoles(undefined);
      }
    }
    function updated(event: Event) {
      current?.abort();
      setRoles((event as CustomEvent<AgentLibrary['roles']>).detail);
    }
    void load();
    window.addEventListener('hive:agent-library', updated);
    window.addEventListener('focus', load);
    return () => {
      current?.abort();
      window.removeEventListener('hive:agent-library', updated);
      window.removeEventListener('focus', load);
    };
  }, [expanded, hasLibrary]);
  const [catalogs, setCatalogs] = useState<Record<string, ModelOption[]>>({});
  const available = accounts.filter(
    (a) => a.connected && !a.mismatch && (a.provider !== lead.provider || a.id === lead.accountId),
  );
  const accountFor = (r: Reviewer) =>
    available.find((a) => a.id === r.accountId && a.provider === r.provider);
  const profileFor = (r: Reviewer) =>
    profiles.find((p) => p.id === r.profile?.id && p.revision === r.profile.revision);
  const underlyingModel = (r: Reviewer) => {
    const ref: DraftProfile | undefined = r.profile;
    if (ref && priorModel in ref) return ref[priorModel];
    // An already launched team has only its effective model in the snapshot.
    return profileFor(r)?.preference?.model ? undefined : r.model;
  };
  const withProfile = (r: Reviewer, picked?: ProfileCard): Reviewer => {
    const model = underlyingModel(r);
    if (!picked) return { ...r, profile: undefined, model };
    const profile: DraftProfile = { id: picked.id, revision: picked.revision };
    if (picked.preference?.model) profile[priorModel] = model;
    return { ...r, profile, model: picked.preference?.model ?? model };
  };
  const ids = [...new Set(reviewers.map((r) => accountFor(r)?.id).filter(Boolean))].join(',');
  useEffect(() => {
    if (!live || !expanded || !ids) return;
    let cancelled = false;
    for (const id of ids.split(',')) {
      if (catalogs[id]?.length) continue;
      void accountAction({ kind: 'models', id })
        .catch(() => [])
        .then((list: ModelOption[]) => {
          learnModelNames(list);
          if (!cancelled) setCatalogs((old) => ({ ...old, [id]: list }));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [live, expanded, ids]);
  const replace = (index: number, reviewer: Reviewer) =>
    change(reviewers.map((r, i) => (i === index ? reviewer : r)));
  // A slot number identifies an assignment, not its current place after a removal.
  const remove = (slot: number) => {
    if (reviewers.some((r) => prerequisiteSlots(r.after).includes(slot))) return;
    change(
      reviewers
        .filter((_, i) => i + 1 !== slot)
        .map((r) => {
          const slots = prerequisiteSlots(r.after);
          if (!slots.some((n) => n > slot)) return r;
          const after = slots.map((n) => (n > slot ? n - 1 : n));
          return { ...r, after: after.length === 1 ? after[0] : after };
        }),
    );
  };
  const add = () => {
    const focus = assignments.find((f) => !reviewers.some((r) => r.focus === f)) ?? '';
    // Adding a slot must not share the prompt with a different account implicitly.
    const { provider, accountId } = reviewers[0];
    change([...reviewers, { provider, accountId, model: underlyingModel(reviewers[0]), focus }]);
    requestAnimationFrame(() => {
      const list = editor.current;
      if (list)
        list.scrollTo({
          top: list.scrollHeight,
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        });
    });
  };
  const sharing = live
    ? (single ? 'Task and result shared with ' : 'Team accounts · ') +
      [
        ...new Set(
          reviewers.map((r) => {
            const a = accountFor(r);
            return a && accountLabel(a);
          }),
        ),
      ].join(', ')
    : 'Local demo';
  const issue =
    reviewIssue ||
    (reviewers.some((r) => live && !accountFor(r))
      ? 'Choose a connected account.'
      : reviewers.some((r) => !r.focus.trim())
        ? 'Enter each assignment.'
        : '');
  return (
    <div className="swarm-setup" data-delegate={delegate}>
      <button
        className="swarm-summary"
        aria-label={single ? 'Edit reviewer' : 'Edit agents'}
        aria-expanded={expanded}
        onClick={() => expand(!expanded)}
      >
        <Network size={15} />
        <b>
          {single ? (
            autoReviewer ? (
              'Reviewer · Opus 5.5'
            ) : (
              'Reviewer' + (reviewers[0].model ? ' · ' + modelName(reviewers[0].model) : '')
            )
          ) : (
            <span className="dispatch-caption">
              <span aria-hidden={delegate}>
                {reviewers.length + (reviewers.length === 1 ? ' agent' : ' agents') + ' · Can edit'}
              </span>
              <span aria-hidden={!delegate}>Lead decides · Can edit</span>
            </span>
          )}
        </b>
        {live &&
          [...new Set(reviewers.map((r) => r.provider))].map((provider) => (
            <AgentIcon key={provider} provider={provider} />
          ))}
        <span data-tip={issue || sharing}>
          <RuntimeText text={issue || sharing} />
        </span>
        <ChevronDown size={14} />
      </button>
      <div className="team-collapse" hidden={!expanded} inert={!expanded}>
        {!single && (
          <div className="dispatch-choice">
            <div role="group" aria-label="Who starts">
              <button type="button" aria-pressed={!delegate} onClick={() => onDelegate(false)}>
                All agents
              </button>
              <button type="button" aria-pressed={delegate} onClick={() => onDelegate(true)}>
                Lead decides
              </button>
            </div>
            <div className="dispatch-caption" aria-live="polite">
              <span aria-hidden={delegate}>Every agent gets the task and files.</span>
              <span aria-hidden={!delegate}>
                The lead can work solo or share the task and files with selected agents.
              </span>
            </div>
          </div>
        )}
        <div ref={editor} className="swarm-editor">
          <div className="team-collapse" hidden={single || !live || (!onSeparate && !separate)}>
            <div className="swarm-worktrees">
              <label>
                <input
                  type="checkbox"
                  checked={separate}
                  disabled={!onSeparate}
                  aria-describedby={worktreeHint}
                  onChange={(event) => onSeparate?.(event.target.checked)}
                />
                <Check size={12} strokeWidth={3} aria-hidden />
                Separate Git worktrees
              </label>
              <span id={worktreeHint}>
                When enabled, agents start from the lead’s original commit. Waiting agents receive only
                reports. The lead summarizes the work. Review edits in Project changes.
              </span>
            </div>
          </div>
          {reviewers.map((r, i) => {
            const account = accountFor(r);
            const id = account?.id;
            const models = id ? catalogs[id] : undefined;
            const profile = profileFor(r);
            const label = (single ? 'Reviewer ' : 'Agent ') + (i + 1);
            const requiredBy = reviewers.findIndex((member) =>
              prerequisiteSlots(member.after).includes(i + 1),
            );
            const saved = r.computer && ownerOf(computers, r.computer);
            const removeHint =
              requiredBy < 0
                ? 'Remove agent'
                : 'Remove agent ' + (i + 1) + ' from agent ' + (requiredBy + 1) + '’s start order first';
            return (
              <div key={i} className="swarm-slot" data-live={live} role="group" aria-label={label}>
                <span className="slot-number">{i + 1}</span>
                <div className="swarm-focus">
                  <span className="swarm-specialist" hidden={!r.profile} aria-hidden={!r.profile}>
                    <RuntimeText text={profile?.name ?? (r.profile ? 'Reselect specialist' : '')} />
                  </span>
                  <input
                    aria-label={label + ' focus'}
                    value={r.focus}
                    maxLength={160}
                    placeholder={single ? 'Review focus' : 'Assignment'}
                    aria-invalid={!r.focus.trim()}
                    onChange={(e) =>
                      replace(i, { ...r, focus: e.target.value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ') })
                    }
                  />
                  {manageRoles && (
                    <Dropdown
                      aria-label={label + ' saved role'}
                      className={'role-picker' + (r.profile ? ' lit' : '')}
                      tip={r.profile ? (profile?.name ?? 'Reselect the specialist') : 'Use a saved role'}
                      value={profile?.id ?? ''}
                      options={[
                        ...(!single && live
                          ? [
                              {
                                heading: 'Specialist',
                                options: [
                                  ...(r.profile ? [{ value: 'clear', label: 'Remove specialist' }] : []),
                                  ...specialistOptions(profiles, id, models),
                                ],
                              },
                            ]
                          : []),
                        ...(roles ?? []).map((role) => ({
                          value: 'role:' + role.name,
                          label: role.name,
                          description: role.focus,
                        })),
                        {
                          value: 'manage',
                          label: roles?.length ? 'Manage roles…' : 'Create a role…',
                          description: 'Open the agent library in Settings.',
                        },
                      ]}
                      onChange={(value) => {
                        if (value === 'manage') return manageRoles();
                        if (value === 'clear') return replace(i, withProfile(r));
                        const picked = profiles.find((p) => p.id === value);
                        if (picked) return replace(i, withProfile(r, picked));
                        const role = roles?.find((entry) => 'role:' + entry.name === value);
                        if (role) replace(i, { ...r, focus: role.focus });
                      }}
                    >
                      <Library size={14} aria-hidden />
                    </Dropdown>
                  )}
                </div>
                {live && (
                  <>
                    <Dropdown
                      aria-label={label + ' account'}
                      value={id ?? ''}
                      disabled={!!r.profile}
                      tip={r.profile ? 'Remove this specialist before switching accounts' : undefined}
                      aria-invalid={!id}
                      onChange={(value) => {
                        const a = available.find((x) => x.id === value);
                        if (a)
                          change(
                            alignTeam(reviewers, lead, profiles, {
                              index: i,
                              provider: a.provider,
                              accountId: a.id,
                            }),
                          );
                      }}
                      options={[
                        ...(!id
                          ? [
                              {
                                disabled: true,
                                value: '',
                                label: reviewIssue ? 'Choose account' : 'Account unavailable',
                              },
                            ]
                          : []),
                        ...available.map(accountOption),
                      ]}
                    />
                    <Dropdown
                      aria-label={label + ' model'}
                      value={r.model ?? ''}
                      disabled={!id || !models || (!!r.profile && (!profile || !!profile.preference?.model))}
                      onChange={(value) => replace(i, { ...r, model: value || undefined })}
                      options={[
                        { value: '', label: id && !models ? 'Loading…' : 'Provider default' },
                        ...(r.model && !models?.some((m) => m.id === r.model)
                          ? [{ value: r.model, label: modelName(r.model) + ' · unavailable' }]
                          : []),
                        ...byCost(models?.filter((m) => m.id) ?? []).map((m) => ({
                          value: m.id,
                          label: modelLabel(m),
                        })),
                      ]}
                    />
                  </>
                )}
                {!single && i === 0 && <span className="swarm-order">Parallel</span>}
                {!single && i > 0 && (
                  <StartOrder
                    earlier={reviewers.slice(0, i)}
                    elsewhere={!!r.computer}
                    after={r.after}
                    change={(after) => replace(i, { ...r, after })}
                  />
                )}
                {reviewers.length > 1 && (
                  <button
                    aria-label={'Remove agent ' + (i + 1)}
                    aria-disabled={requiredBy >= 0}
                    title={removeHint}
                    data-tip={removeHint}
                    onClick={() => remove(i + 1)}
                  >
                    <X size={14} />
                  </button>
                )}
                {destinations && (
                  <SlotComputer
                    label={label}
                    options={destinations}
                    host={r.computer}
                    savedName={saved ? computerName(saved) : undefined}
                    disabledReason={
                      r.after
                        ? 'Choose Parallel before switching computers.'
                        : requiredBy >= 0
                          ? 'Agent ' + (requiredBy + 1) + ' waits for this agent.'
                          : undefined
                    }
                    change={(computer) => replace(i, { ...r, computer })}
                  />
                )}
              </div>
            );
          })}
        </div>
        <div className="swarm-edit-actions">
          {!single && reviewers.length < maxTurns && (
            <button onClick={add}>
              <Plus size={14} />
              Add agent
            </button>
          )}
          {live && ids.split(',').some((id) => id && catalogs[id]?.length === 0) && (
            <small>Some model lists are unavailable.</small>
          )}
          {!single && (
            <small className="swarm-order-hint">
              Choose who to wait for. Each agent reads all selected reports.
            </small>
          )}
          <button className="gold" onClick={() => expand(false)}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

const receipts = new Map([
  ['Team message queued.', 'Queued for follow-up'],
  ['Team message sent. Waiting for confirmation.', 'Awaiting confirmation'],
  ['Team message accepted.', 'Message accepted'],
  ['Team message unconfirmed. Check before resending.', 'Unconfirmed · check before resending'],
]);

type BoardProps = {
  computers?: Computers;
  state: Snapshot;
  reveal: number;
  thread: Thread;
  threads: Thread[];
  navigate: (id: string) => void;
  send: (command: Command) => Promise<unknown>;
  pending: boolean;
  draft: string;
  reviewDraft?: boolean;
  write: (text: string) => void;
};

export function SwarmBoard(props: BoardProps) {
  if (!props.thread.children.length && !props.draft) return null;
  return <Reviews key={props.thread.id} {...props} />;
}

function Reviews({
  computers,
  state,
  thread,
  threads,
  navigate,
  send,
  pending,
  reviewDraft,
  draft,
  write,
  reveal,
}: BoardProps) {
  const [chosen, setChosen] = useState<string[]>([]);
  const byId = new Map(threads.map((t) => [t.id, t]));
  const batch = thread.reviewBatch ?? [];
  const visible = latestReviews(thread);
  const reviewers = visible.flatMap((id) => byId.get(id) ?? []);
  const working = reviewers.some((t) => t.swarmWorker);
  const recipients = working ? 'agents' : 'reviewers';
  const earlier = thread.children.filter((id) => !visible.includes(id));
  const waiting = thread.status === 'waiting' && !thread.retired;
  const eligible = waiting
    ? batch.filter((id) => {
        const child = byId.get(id);
        return (
          child &&
          !child.retired &&
          !child.pairedRound &&
          ['queued', 'running', 'approval'].includes(child.status)
        );
      })
    : [];
  // A queued worker can change accounts without changing its id. Turning
  // that row into a new recipient must require selecting it again.
  const recipient = (id: string) => recipientTarget(byId.get(id)!);
  const targets = eligible.filter((id) => chosen.includes(recipient(id)));
  // Forget the old choice even if the account comes back before the user
  // reviews the change. Other selected workers can keep their check marks.
  if (targets.length !== chosen.length) setChosen(targets.map(recipient));
  const canSend = !pending && !reviewDraft && !!draft.trim() && targets.length > 0;
  async function broadcast() {
    if (!canSend) return;
    if (await send({ kind: 'broadcast', id: thread.id, targets, prompt: draft.trim() })) write('');
  }
  const row = (id: string, index: number) => {
    const child = byId.get(id);
    if (!child) return <small key={id}>Agent unavailable</small>;
    const slot = index + 1;
    const who = (child.swarmWorker || child.pairedRound ? 'agent ' : 'reviewer ') + slot;
    const focus = child.focus || child.title;
    const selectable = eligible.includes(id);
    const account =
      child.accountId &&
      state.accounts.find((a) => a.id === child.accountId && a.provider === child.provider);
    const current = waiting && batch.includes(id) && !child.retired;
    const interrupted = current && !child.pairedRound && child.status === 'interrupted';
    const stoppable =
      current &&
      (!child.pairedRound || !!child.handoff) &&
      !['idle', 'failed', 'stopped'].includes(child.status);
    const receipt = child.messages.findLast((m) => m.role === 'system' && receipts.has(m.text));
    const result =
      child.reviewResult ||
      (child.status === 'idle' && child.messages.some((m) => m.role === 'assistant' && m.text.trim()));
    return (
      <div key={id} className="swarm-member">
        {selectable && (
          <input
            type="checkbox"
            aria-label={'Select ' + who}
            checked={targets.includes(id)}
            disabled={pending}
            onChange={(e) =>
              setChosen(
                (e.target.checked ? [...targets, id] : targets.filter((x) => x !== id)).map(recipient),
              )
            }
          />
        )}
        <button
          className="review-link"
          aria-label={'Open ' + who + ' · ' + focus}
          data-tip={focus}
          onClick={() => navigate(id)}
        >
          <AgentIcon provider={child.provider} />
          <span>
            <AgentName name={focus} elsewhere={child.elsewhere} computers={computers} />
            <small>
              {names[child.provider]}
              {child.accountId && (
                <RuntimeText text={' · ' + (account ? accountLabel(account) : 'Account unavailable')} />
              )}
              {child.model && ' · ' + modelName(child.model)} ·{' '}
              {child.status === 'idle'
                ? 'Finished'
                : child.prerequisite && child.status === 'queued'
                  ? (child.reason ?? 'queued')
                  : child.status}
              {child.active && (
                <>
                  {' '}
                  · <Elapsed start={child.active.startedAt} />
                </>
              )}
              {child.status === 'idle' && child.messages.length > 0 && (
                <>
                  {' '}
                  · <Elapsed start={child.messages[0].at} end={child.updated} />
                </>
              )}
              {child.approval && ' · Awaiting your decision'}
              {result && ' · Result ready'}
              {selectable &&
                (child.canSteer && child.status === 'running' ? ' · Live steering' : ' · Follow-up queue')}
              {interrupted && ' · Retry or stop to continue'}
            </small>
            {receipt && (
              <small className="swarm-receipt" role="status" data-tip={receipt.text}>
                {receipt.text === 'Team message queued.' && !child.queue.length
                  ? 'Message was queued'
                  : receipts.get(receipt.text)}
              </small>
            )}
          </span>
          <ArrowUpRight size={14} />
        </button>
        {interrupted && child.lastFailed && (
          <button
            disabled={pending}
            aria-label={'Retry ' + who}
            onClick={() => void send({ kind: 'retry', id })}
          >
            Retry
          </button>
        )}
        {stoppable && (
          <button
            disabled={pending}
            data-tip={child.swarmWorker || child.pairedRound ? 'Stop agent' : 'Stop review'}
            aria-label={'Stop ' + who}
            onClick={() => void send({ kind: 'stop', id })}
          >
            <Square size={11} fill="currentColor" />
          </button>
        )}
      </div>
    );
  };
  return (
    <section className="swarm-board" aria-label={working ? 'Swarm agents' : 'Swarm reviews'}>
      {thread.separateWorkers && working && (
        <div className="swarm-worktree-note">
          <GitFork size={15} aria-hidden />
          <span>
            {reviewers.some((agent) => agent.pairedRound)
              ? 'Each local agent has its own worktree. Review integration combines local edits only. Review paired changes on the worker.'
              : 'Each agent has its own worktree. Open an agent and select Project changes to review files. Choose Review integration to combine edits.'}
          </span>
        </div>
      )}
      <AgentReplies
        computers={computers}
        agents={reviewers}
        label={
          working
            ? thread.chatMode === 'zerg'
              ? 'Zerg agents'
              : 'Swarm agents'
            : reviewers.length === 1
              ? 'Review'
              : 'Swarm reviews'
        }
        reveal={reveal}
        open={navigate}
        controls={(child) =>
          waiting && child.status !== 'idle' ? row(child.id, visible.indexOf(child.id)) : null
        }
      >
        {reviewers.length < visible.length && <small>Agent unavailable</small>}
        {eligible.length > 0 && (
          <small>
            {targets.length ? targets.length + ' selected' : 'Select ' + recipients + ' to message'}
          </small>
        )}
        {(!!eligible.length || !!draft) && (
          <form
            className="review-message"
            onSubmit={(e) => {
              e.preventDefault();
              void broadcast();
            }}
          >
            <DraftInput
              aria-label={'Message ' + recipients}
              placeholder={eligible.length ? 'Message selected ' + recipients + '…' : 'Team finished'}
              value={draft}
              readOnly={pending}
              maxLength={4000}
              onValue={write}
            />
            {!eligible.length && (
              <button type="button" disabled={pending} onClick={() => write('')}>
                Clear
              </button>
            )}
            {!!eligible.length && (
              <button
                aria-label={'Send to ' + recipients}
                data-tip={'Send to selected ' + recipients}
                className="gold"
                disabled={!canSend}
              >
                <Send size={14} />
              </button>
            )}
          </form>
        )}
        {earlier.length > 0 && (
          <details>
            <summary>Earlier rounds ({earlier.length})</summary>
            {earlier.map(row)}
          </details>
        )}
      </AgentReplies>
      {working && <SwarmPeer state={state} thread={thread} pending={pending} />}
    </section>
  );
}
