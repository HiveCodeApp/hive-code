import { DraftTextarea } from '../DraftField';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  ViewTransition,
  type ReactNode,
} from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDot,
  FileDiff,
  FileText,
  Fingerprint,
  LockKeyhole,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Square,
  Unplug,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  PhoneAccount,
  PhoneChanges,
  PhoneDetail,
  PhoneSnapshot,
  PhoneThread,
} from '../../../../packages/contracts/src/phone.ts';
import Markdown from 'react-markdown';
import { ProjectFilter, ClosedProject, projectRows, type Projects } from './Projects';
import { Alerts } from './Alerts';
import { ComputerVoice } from './ComputerVoice';
import { ChatActivity } from '../ChatActivity';
import { turnActivity, workspacePreparation } from '../groupToolActivity';
import { Mark } from '../Mark';
import { useDictation } from '../Dictation';
import { forget, invoke, links, pair, PhoneError, type Link } from './keyring';
import { change, useProject, type Send, type Draft } from './useProject';
import '@fontsource-variable/inter/index.css';
import '@fontsource-variable/jetbrains-mono/index.css';
import './phone.css';

const providers = { demo: 'Demo', claude: 'Claude', codex: 'Codex' };
const status: Record<PhoneThread['status'], string> = {
  approval: 'Needs you',
  running: 'Running',
  queued: 'Queued',
  waiting: 'Waiting',
  idle: 'Done',
  interrupted: 'Interrupted',
  failed: 'Failed',
  blocked: 'Paused',
  sleeping: 'Sleeping',
  stopped: 'Stopped',
};
const access = (link: Link) => (link.role === 'control' ? 'Control' : 'Watch');
const fingerprint = (link: Link) => link.fingerprint.match(/.{4}/g)?.join(' ');
const errorText = (e: unknown) => (e instanceof PhoneError ? e.message : 'Couldn’t connect. Try again.');
const time = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
function when(at: number) {
  const day = new Date(at);
  return day.toDateString() === new Date().toDateString()
    ? time(at)
    : day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function Brand() {
  return (
    <span className="brand">
      <Mark />
      Hive
    </span>
  );
}
function Back({ label, go, disabled }: { label: string; go: () => void; disabled?: boolean }) {
  return (
    <button className="icon" aria-label={label} disabled={disabled} onClick={go}>
      <ArrowLeft />
    </button>
  );
}
function ComputerLabel({ link }: { link: Link }) {
  return (
    <span>
      <b>{link.all ? link.machine : link.project}</b>
      <small>
        {link.all ? 'All projects' : link.machine} · {access(link)}
      </small>
    </span>
  );
}
function Pairing({
  items,
  choose,
  remove,
}: {
  items: Link[];
  choose: (link: Link) => void;
  remove: (link: Link) => Promise<void>;
}) {
  const [adding, add] = useState(!items.length);
  const [name, setName] = useState(''),
    [code, setCode] = useState('');
  const [busy, setBusy] = useState(false),
    [error, fail] = useState('');
  const [confirm, setConfirm] = useState<string>();
  const lock = useRef(false);
  async function perform(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    fail('');
    try {
      await fn();
    } catch (e) {
      fail(errorText(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="connect scroll">
      <div className="intro">
        <Brand />
        <ViewTransition>
          <section className="pairing">
            {adding || !items.length ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void perform(async () => {
                    const next = await pair(code, name);
                    setCode('');
                    choose(next);
                  });
                }}
              >
                <div className="wordmark">
                  <Smartphone />
                  <h1>Pair this phone</h1>
                </div>
                <p>
                  On your computer, open <strong>Settings → Machines → Phone access</strong> and choose{' '}
                  <strong>Pair phone</strong>.
                </p>
                <label>
                  Device name
                  <input
                    value={name}
                    autoComplete="off"
                    maxLength={64}
                    placeholder="My phone"
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <label>
                  Pairing code
                  <textarea
                    className="pair-code"
                    value={code}
                    rows={2}
                    spellCheck={false}
                    autoCapitalize="none"
                    autoComplete="off"
                    placeholder="Paste the one-time code"
                    onChange={(event) => setCode(event.target.value)}
                  />
                </label>
                <button type="submit" className="primary" disabled={busy || !name.trim() || !code.trim()}>
                  Request access
                  <ChevronRight />
                </button>
                {!!items.length && (
                  <button type="button" disabled={busy} onClick={() => change(() => add(false))}>
                    Back to computers
                  </button>
                )}
              </form>
            ) : (
              <>
                <h1>Computers</h1>
                <p>Choose a connection.</p>
                <div className="device-list">
                  {items.map((link) => (
                    <article key={link.audience + link.id}>
                      <div className="row">
                        <button className="device" disabled={busy} onClick={() => choose(link)}>
                          <Monitor />
                          <ComputerLabel link={link} />
                          <ChevronRight />
                        </button>
                        <button
                          className="icon"
                          aria-label={'Forget ' + link.name}
                          onClick={() => change(() => setConfirm(link.id))}
                        >
                          <Unplug />
                        </button>
                      </div>
                      {confirm === link.id && (
                        <section className="card">
                          <b>Forget {link.name}?</b>
                          <p>
                            Hive will try to stop alerts and erase this phone’s key. If the computer is
                            offline, alerts may continue. Revoke access on the computer to disconnect it
                            fully.
                          </p>
                          <div className="row">
                            <button onClick={() => change(() => setConfirm(undefined))}>Cancel</button>
                            <button
                              className="negative"
                              disabled={busy}
                              onClick={() => void perform(() => remove(link))}
                            >
                              Forget device
                            </button>
                          </div>
                        </section>
                      )}
                    </article>
                  ))}
                </div>
                <button className="primary" onClick={() => change(() => add(true))}>
                  <Plus />
                  Add a connection
                </button>
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </section>
        </ViewTransition>
        <small className="safe">
          <LockKeyhole />
          Your signing key stays on this device.
        </small>
      </div>
    </div>
  );
}

function teamLabel(t: PhoneThread) {
  const mode = t.chatMode;
  if (!mode || mode === 'normal') return '';
  const title = mode[0].toUpperCase() + mode.slice(1);
  return t.agents ? title + ' · ' + t.agents + (t.agents === 1 ? ' agent' : ' agents') : title;
}
function ThreadRow({
  thread,
  open,
  project,
}: {
  project?: string;
  thread: PhoneThread;
  open: (id: string) => void;
}) {
  const { id, title, model, provider, updated } = thread;
  return (
    <ViewTransition default="move">
      <button className="thread" onClick={() => open(id)}>
        <span className={'dot ' + thread.status} aria-hidden />
        <span className="grow">
          <b>{title}</b>
          <small>
            {project && <span className="thread-project">{project}</span>}
            <span className={'phase ' + thread.status}>{status[thread.status]}</span>
            <span>
              {thread.parent ? 'Agent · ' : ''}
              {teamLabel(thread) || model || providers[provider]}
            </span>
            {!!thread.queued && thread.status !== 'queued' && <span>{thread.queued} queued</span>}
          </small>
        </span>
        <time>{when(updated)}</time>
      </button>
    </ViewTransition>
  );
}

function Threads({
  projects,
  snapshot,
  drafts,
  open,
  start,
  disabled,
}: {
  snapshot: PhoneSnapshot;
  drafts?: () => void;
  open: (id: string) => void;
  projects?: Projects;
  start: () => void;
  disabled: boolean;
}) {
  const [search, searchFor] = useState('');
  const match = search.trim().toLocaleLowerCase();
  const current = projects?.current;
  const names = new Map(projects?.rows.map((p) => [p.id, p.name]));
  const threads = snapshot.threads.filter(
    (t) => (!current || t.project === current.id) && t.title.toLocaleLowerCase().includes(match),
  );
  const limited = snapshot.total > snapshot.threads.length;
  const active = (t: PhoneThread) => ['running', 'waiting', 'queued'].includes(t.status);
  const groups: [string, PhoneThread[]][] = [
    ['Needs you', threads.filter((t) => t.question)],
    ['In progress', threads.filter((t) => !t.question && active(t))],
    ['Recent', threads.filter((t) => !t.question && !active(t))],
  ];
  return (
    <section className="scroll inbox">
      <div className="row heading">
        <h1>Threads</h1>
        {!!snapshot.accounts.length && (
          <button className="primary new" onClick={start} disabled={disabled}>
            <Plus />
            New thread
          </button>
        )}
      </div>
      {drafts && (
        <button className="phone-drafts" onClick={drafts}>
          Unsent drafts <ChevronRight />
        </button>
      )}
      {projects && <ProjectFilter {...projects} />}
      {current?.open !== false && (snapshot.threads.length > 6 || search) && (
        <label className="filter">
          <Search />
          <input
            type="search"
            aria-label="Filter threads"
            value={search}
            onChange={(e) => searchFor(e.target.value)}
            placeholder="Search recent threads"
          />
        </label>
      )}
      {projects && current && !current.open ? (
        <ClosedProject key={current.id} projects={projects} disabled={disabled} />
      ) : !threads.length ? (
        <div className="empty">
          <CircleDot />
          <b>{match ? 'No matching threads' : limited ? 'No recent threads' : 'No threads yet'}</b>
          {!match && (
            <p>
              {snapshot.accounts.length
                ? 'Start a thread here or on your computer.'
                : 'Threads started on your computer will appear here.'}
            </p>
          )}
        </div>
      ) : (
        groups.map(
          ([heading, items]) =>
            !!items.length && (
              <ViewTransition key={heading}>
                <div className={'batch ' + (heading === 'Needs you' ? 'attention' : '')}>
                  <h2>
                    {heading}
                    <span>{items.length}</span>
                  </h2>
                  <div className="rows">
                    {items.map((t) => (
                      <ThreadRow
                        key={t.id}
                        thread={t}
                        open={open}
                        project={t.project && names.get(t.project)}
                      />
                    ))}
                  </div>
                </div>
              </ViewTransition>
            ),
        )
      )}
      {limited && current?.open !== false && (
        <p className="aside">
          {current || match ? 'Filtering' : 'Showing'} {snapshot.threads.length} of {snapshot.total} threads.
        </p>
      )}
    </section>
  );
}

function Patch({
  link,
  id,
  project,
  back,
  online,
  revoked,
}: {
  link: Link;
  id: string;
  project?: string;
  back: () => void;
  online: boolean;
  revoked: () => void;
}) {
  const [file, select] = useState<string>();
  const [attempt, retry] = useState(0);
  const [response, result] = useState<PhoneChanges>(),
    [error, fail] = useState('');
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const { signal } = controller;
    fail('');
    result(undefined);
    void invoke<PhoneChanges>(link, { kind: 'changes', id, project, file }, signal)
      .then((res) => {
        if (!signal.aborted) change(() => result(res));
      })
      .catch((e) => {
        if (signal.aborted) return;
        if (e instanceof PhoneError && e.status === 403) return revoked();
        fail(
          e instanceof PhoneError && e.status === 404
            ? 'No preview available. Check the Git workspace on the computer.'
            : errorText(e),
        );
      });
    return () => controller.abort();
  }, [file, link, id, project, online, attempt, revoked]);
  return (
    <>
      <div className="row titlebar">
        <Back
          label={file ? 'Back to changes' : 'Back to thread'}
          go={file ? () => change(() => select(undefined)) : back}
        />
        <h1>{file ?? 'Changes'}</h1>
        <button
          className="icon"
          aria-label="Refresh changes"
          disabled={!online}
          onClick={() => retry((n) => n + 1)}
        >
          <RefreshCw />
        </button>
      </div>
      <div className="scroll diff">
        {error ? (
          <p role="alert">{error}</p>
        ) : !response ? (
          <p>{online ? 'Checking the workspace…' : 'Reconnect to refresh changes.'}</p>
        ) : file ? (
          <pre>
            {response.patch?.split('\n').map((line, i) => (
              <span
                key={i}
                className={
                  line.startsWith('+')
                    ? 'added'
                    : line.startsWith('-')
                      ? 'removed'
                      : line.startsWith('@@')
                        ? 'hunk'
                        : ''
                }
              >
                {line + '\n'}
              </span>
            ))}
          </pre>
        ) : (
          <>
            <p>
              {response.paths.length
                ? 'Changed files on ' + link.machine
                : 'No visible changes on this computer.'}
            </p>
            {response.paths.map((path) => (
              <button key={path} onClick={() => change(() => select(path))}>
                <FileText />
                <span className="grow">{path}</span>
                <ChevronRight />
              </button>
            ))}
          </>
        )}
      </div>
    </>
  );
}

// A second tap on Finish must not send the transcript. Approvals have the
// same hazard when a new question appears under the previous button.
function useArmed(active: boolean) {
  const [ready, arm] = useState(false);
  useEffect(() => {
    if (!active) {
      arm(false);
      return;
    }
    const timer = setTimeout(() => arm(true), 550);
    return () => clearTimeout(timer);
  }, [active]);
  return ready;
}

const Drafts = createContext(new Map<string, Draft>());
function Composer({
  id,
  projectName,
  target,
  link,
  offer,
  disabled,
  submit,
  steer,
  delivery,
  permission,
  onlySteer,
  destination,
  team,
}: {
  id: string;
  projectName?: string;
  target: string;
  link?: Link;
  offer?: string;
  destination?: string;
  team?: string;
  disabled: boolean;
  submit: (text: string, mode: 'queue' | 'steer') => Promise<boolean>;
  steer?: boolean;
  delivery: number;
  permission: string;
  onlySteer?: boolean;
}) {
  const drafts = useContext(Drafts);
  const [stored, render] = useState(() => drafts.get(id));
  const [computer, selectComputer] = useState<string>();
  const [spent, consume] = useState<string>();
  const draft = stored?.text ?? '';
  const changed = !!stored && stored.destination !== destination;
  function write(text: string, dictated = stored?.dictated) {
    const next = text ? { text, destination, dictated, projectName } : undefined;
    if (next) drafts.set(id, next);
    else drafts.delete(id);
    render(next);
  }
  function append(text: string) {
    const current = drafts.get(id)?.text;
    write(current ? current.trimEnd() + ' ' + text : text, true);
  }
  const locked = disabled || changed;
  const voice = useDictation({
    draftId: destination ?? id,
    hasDraft: !!draft,
    locked: locked || !!computer,
    disabled: locked || !!computer,
    onText: (to, text) => {
      if (to === destination) append(text);
    },
  });
  useEffect(() => {
    if (locked) selectComputer(undefined);
  }, [locked]);
  const dictating = voice.busy || !!computer;
  const canConsent = useArmed(!!computer && !locked);
  const review = !!stored?.dictated && !changed;
  const armed = useArmed(review && !locked && !dictating);
  const ready = !locked && !dictating && (!review || armed) && !!draft.trim() && draft.length <= 16000;
  useEffect(() => render(drafts.get(id)), [delivery, drafts, id]);
  async function send(mode: 'queue' | 'steer') {
    if (!ready || drafts.get(id) !== stored) return;
    if (await submit(draft, mode)) write('');
  }
  return (
    <div className="composer" role="group" aria-label="Message composer">
      {voice.message}
      {changed && (
        <div className="destination" role="status">
          {stored.dictated ? (
            <span>
              The turn or settings changed. Copy any text you want to keep before discarding this draft.
            </span>
          ) : (
            <span>
              The task or settings changed. Check the project, account, mode and permissions before sending
              this draft.
            </span>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() => change(() => write(stored.dictated ? '' : draft))}
          >
            {stored.dictated ? 'Discard draft' : 'Use current settings'}
          </button>
        </div>
      )}
      <small className="voice-review" role="status" aria-hidden={!review}>
        <span>
          Review for <bdi>{target}</bdi>
        </span>
      </small>
      <DraftTextarea
        aria-label="Message"
        readOnly={locked || dictating}
        rows={2}
        maxLength={16000}
        value={draft}
        onValue={write}
        placeholder={id === 'new' ? 'What should Hive work on?' : 'Message this thread…'}
      />
      {computer && link && !locked ? (
        <ComputerVoice
          link={link}
          offer={computer}
          current={offer}
          canConsent={canConsent}
          consumed={() => consume(computer)}
          close={(text) =>
            change(() => {
              if (text) append(text);
              selectComputer(undefined);
            })
          }
        />
      ) : (
        <div className="row controls">
          {voice.controls}
          {!voice.busy && (
            <>
              <small>
                {team ? team + ' · ' : ''}
                {permission}
              </small>
              {steer && (
                <button type="button" disabled={!ready} onClick={() => void send('steer')}>
                  Steer
                </button>
              )}
              <button
                type="button"
                className="primary"
                aria-label={id === 'new' ? 'Start thread' : onlySteer ? 'Steer' : 'Send message'}
                disabled={!ready}
                onClick={() => void send(onlySteer ? 'steer' : 'queue')}
              >
                {id === 'new' ? 'Start thread' : steer ? 'Queue' : onlySteer ? 'Steer' : null}
                <ArrowUp />
              </button>
            </>
          )}
        </div>
      )}
      {link && destination && offer && offer !== spent && !dictating && !voice.message && !changed && (
        <button
          type="button"
          className="computer-mic"
          disabled={locked}
          onClick={() => change(() => selectComputer(offer))}
        >
          <Monitor /> Dictate on computer
        </button>
      )}
    </div>
  );
}

function NewThread({
  projects,
  snapshot,
  send,
  live,
  delivery,
  back,
  busy,
  machine,
}: {
  machine: string;
  projects?: Projects;
  snapshot: PhoneSnapshot;
  send: Send;
  live: boolean;
  delivery: number;
  back: () => void;
  busy: boolean;
}) {
  const [picked, pick] = useState(() => (snapshot.accounts.length === 1 ? snapshot.accounts[0].stamp : ''));
  const [swarm, setSwarm] = useState(false);
  const account = snapshot.accounts.find((a) => a.stamp === picked);
  const stamp = swarm ? account?.swarmStamp : account?.stamp;
  const project = projects?.current;
  const destination = projects ? project && stamp && project.id + '.' + stamp : stamp;
  const available = !projects || (project?.open && !project.writeFailed);
  const show = (a: PhoneAccount) =>
    a.provider === 'demo' ? a.label : providers[a.provider] + ' · ' + a.label;
  return (
    <>
      <div className="row titlebar">
        <Back label="Threads" go={back} disabled={busy} />
        <h1>New thread</h1>
      </div>
      <div className="scroll new-form">
        {projects && (
          <ViewTransition>
            <div className="project-choice">
              <label>
                Project
                <select
                  aria-label="Project"
                  disabled={busy}
                  value={project?.id ?? ''}
                  onChange={(e) => {
                    const id = e.currentTarget.value;
                    change(() => projects.choose(id));
                  }}
                >
                  <option value="" disabled>
                    Choose a project
                  </option>
                  {projects.rows.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                      {!row.open && ' · Closed'}
                      {row.writeFailed && ' · Can’t save'}
                    </option>
                  ))}
                </select>
              </label>
              {project && !project.open && (
                <ClosedProject key={project.id} projects={projects} disabled={!live} />
              )}
            </div>
          </ViewTransition>
        )}
        <label>
          Run with
          <select
            aria-label="Run with"
            disabled={busy}
            value={account ? picked : ''}
            onChange={(e) => pick(e.target.value)}
          >
            <option value="" disabled>
              Choose an account
            </option>
            {snapshot.accounts.map((a) => (
              <option key={a.stamp} value={a.stamp}>
                {show(a)}
              </option>
            ))}
          </select>
        </label>
        <div className="modes" role="group" aria-label="Thread mode">
          <button
            type="button"
            aria-pressed={!swarm}
            disabled={busy}
            onClick={() => change(() => setSwarm(false))}
          >
            Solo
          </button>
          <button
            type="button"
            aria-pressed={swarm}
            disabled={busy || !account?.swarmStamp}
            onClick={() => change(() => setSwarm(true))}
          >
            Swarm
          </button>
        </div>
        <ViewTransition>
          <div className="explain" key={swarm ? 'swarm' : 'solo'}>
            {swarm ? (
              <>
                <b>Coordinator · {machine}</b>
                <p>
                  {account?.provider === 'demo'
                    ? 'Two simulated agents report to one lead. No subscription is used.'
                    : 'Two agents handle implementation and tests, then report to a lead. All three use this account on this computer and can edit files.'}
                </p>
              </>
            ) : account?.provider === 'demo' ? (
              <p>
                For a practice decision, send <code>/approval</code>. The simulation uses no account.
              </p>
            ) : (
              <p>Hive uses this account’s default model and the computer’s project settings.</p>
            )}
          </div>
        </ViewTransition>
      </div>
      <Composer
        key={destination}
        id="new"
        projectName={project?.name}
        target={[project?.name, account ? show(account) : 'New thread'].filter(Boolean).join(' · ')}
        destination={destination}
        disabled={!live || !stamp || !available}
        team={swarm ? 'Swarm' : undefined}
        delivery={delivery}
        permission={snapshot.permission === 'ask' ? 'Ask' : 'Auto'}
        submit={(text) =>
          account && stamp && available
            ? send({
                kind: 'create',
                ...(project && { project: project.id }),
                provider: account.provider,
                accountId: account.id,
                prompt: text,
                stamp,
                ...(swarm && { chatMode: 'swarm' as const }),
              })
            : Promise.resolve(false)
        }
      />
    </>
  );
}

function Question({
  question,
  send,
  id,
  disabled,
  control,
}: {
  question: NonNullable<PhoneDetail['approval']>;
  send: Send;
  id: string;
  disabled: boolean;
  control: boolean;
}) {
  const ready = useArmed(true);
  function decide(accept: boolean) {
    if (!disabled && ready) void send({ kind: 'decide', id, approval: question.id, accept });
  }
  return (
    <section className="question card" aria-label="Approval request">
      <b>
        <ShieldCheck />
        Approval requested
      </b>
      <pre>{question.text}</pre>
      {control ? (
        <div className="row">
          <button disabled={disabled || !ready} onClick={() => decide(false)}>
            Deny
          </button>
          <button className="primary" disabled={disabled || !ready} onClick={() => decide(true)}>
            <Check />
            Allow once
          </button>
        </div>
      ) : (
        <small>Answer on the computer. This phone has Watch access.</small>
      )}
    </section>
  );
}
function Conversation({
  thread: t,
  projectName,
  link,
  snapshot,
  back,
  files,
  live,
  send,
  busy,
  delivery,
  control,
  open,
}: {
  open: (id: string) => void;
  thread: PhoneDetail;
  projectName?: string;
  link: Link;
  snapshot: PhoneSnapshot;
  back: () => void;
  files: () => void;
  live: boolean;
  send: Send;
  busy: boolean;
  delivery: number;
  control: boolean;
}) {
  const [stopping, confirm] = useState<string>();
  const [following, follow] = useState(true);
  const log = useRef<HTMLDivElement>(null);
  // A banner can shorten the viewport before new messages arrive. Keep the
  // same reading edge in both snapshots, even on a receipt-only update.
  useLayoutEffect(() => {
    if (log.current && following) log.current.scrollTop = log.current.scrollHeight;
  });
  useLayoutEffect(() => {
    const area = log.current;
    const activity = area?.querySelector('.chat-activity');
    if (!area || !activity || !following) return;
    // The activity row keeps growing after the last snapshot. Follow its
    // actual height until the reader chooses an earlier part of the log.
    const observer = new ResizeObserver(() => {
      area.scrollTop = area.scrollHeight;
    });
    observer.observe(activity);
    return () => observer.disconnect();
  }, [following]);
  const messages = t.messages.filter((message) => !workspacePreparation(message));
  const canRead = t.workspace === 'isolated' || t.workspace === 'project';
  const mode = t.restricted === 'read-only' ? 'Read-only' : t.permission === 'ask' ? 'Ask' : 'Auto';
  const assigned = t.restricted ? mode : snapshot.permission === 'ask' ? 'Ask' : 'Auto';
  return (
    <>
      <ViewTransition default="move">
        <div className="row titlebar">
          <Back label="Threads" go={back} disabled={busy} />
          <div className="grow">
            {projectName && <div className="chat-project">{projectName}</div>}
            <h1>{t.title}</h1>
            <small>
              <span className={'phase ' + t.status}>{status[t.status]}</span> ·{' '}
              {t.model || providers[t.provider]}
              {t.account ? ' · ' + t.account : ''}
            </small>
          </div>
          {canRead && (
            <button className="icon" aria-label="Changes" onClick={files} disabled={busy}>
              <FileDiff />
            </button>
          )}
          {t.stop && (
            <button
              className="icon"
              aria-label="Stop work"
              disabled={!live}
              onClick={() => change(() => confirm(t.stop))}
            >
              <Square size={16} fill="currentColor" />
            </button>
          )}
        </div>
      </ViewTransition>
      <ViewTransition default={following ? 'phone-log-end' : 'phone-log-start'}>
        <div
          className="log scroll"
          ref={log}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow(el.scrollHeight - el.clientHeight - el.scrollTop < 45);
          }}
        >
          {teamLabel(t) && (
            <p className="aside">
              {teamLabel(t)}
              {t.chatMode === 'swarm' || t.chatMode === 'zerg'
                ? ' · This computer coordinates the team.'
                : ''}
            </p>
          )}
          {t.truncated && (
            <p className="aside">
              Showing the latest messages. Open Hive on your computer for the full thread.
            </p>
          )}
          {messages.map((message) => (
            <article key={message.id} className={'message ' + message.role}>
              {message.role !== 'system' && (
                <small>
                  {message.role === 'user'
                    ? 'You'
                    : message.model || (message.provider ? providers[message.provider] : 'Assistant')}
                  <time>{time(message.at)}</time>
                </small>
              )}
              {message.role === 'assistant' ? (
                <div dir="auto" className="reply">
                  <Markdown
                    skipHtml
                    components={{
                      // Do not embed external media, navigate away, or request owner routes.
                      a: ({ children }) => <span>{children}</span>,
                      img: ({ alt }) => <span>{alt || '[Image]'}</span>,
                    }}
                  >
                    {message.text}
                  </Markdown>
                </div>
              ) : (
                <div dir="auto">{message.text}</div>
              )}
            </article>
          ))}
          <ChatActivity
            phase={live && t.status === 'running' ? turnActivity(t.messages.at(-1)) : undefined}
          />
          {t.parent && (
            <button className="lead" disabled={busy} onClick={() => open(t.parent!)}>
              <ArrowLeft />
              Team lead
            </button>
          )}
          {!!t.team?.length && (
            <div className="team" role="group" aria-label="Team members">
              {t.team.map((child, i) => (
                <ViewTransition key={child.id} default="move">
                  <button
                    aria-label={'Open agent ' + (i + 1) + ' · ' + status[child.status]}
                    onClick={() => open(child.id)}
                    disabled={busy}
                  >
                    <span className={'dot ' + child.status} />
                    <span>{child.title}</span>
                    <small className={'phase ' + child.status}>{status[child.status]}</small>
                  </button>
                </ViewTransition>
              ))}
            </div>
          )}
          {t.reason && <p className="aside">{t.reason}</p>}
          {!!t.queued && <p className="aside">{t.queued} queued</p>}
        </div>
      </ViewTransition>
      <ViewTransition>
        <div className="dock">
          {stopping && stopping === t.stop ? (
            <section className="card confirm">
              <b>Stop this thread?</b>
              <p>
                This stops its agents and clears queued work.
                {t.schedule ? ' This also removes its schedule.' : ''} Files already changed will stay on the
                computer.
              </p>
              <div className="row">
                <button onClick={() => change(() => confirm(undefined))}>Cancel</button>
                <button
                  className="negative"
                  disabled={!live}
                  onClick={() => void send({ kind: 'stop', id: t.id, stamp: stopping })}
                >
                  Confirm stop
                </button>
              </div>
            </section>
          ) : t.approval ? (
            <Question
              key={t.approval.id}
              id={t.id}
              question={t.approval}
              disabled={!live}
              control={control}
              send={send}
            />
          ) : t.queue || t.steer ? (
            <Composer
              key={t.destination}
              id={t.id}
              projectName={projectName}
              target={[projectName, t.title].filter(Boolean).join(' · ')}
              link={link}
              offer={control ? snapshot.voice : undefined}
              destination={t.destination}
              team={teamLabel(t)}
              disabled={!live}
              delivery={delivery}
              permission={
                t.steer && mode !== assigned
                  ? 'Live ' + mode + ' · Queue ' + assigned
                  : t.steer
                    ? mode
                    : assigned
              }
              steer={!!t.steer && !!t.queue}
              onlySteer={!t.queue}
              submit={(prompt, mode) => {
                const stamp = t[mode];
                return stamp ? send({ kind: 'send', id: t.id, mode, prompt, stamp }) : Promise.resolve(false);
              }}
            />
          ) : (
            <p className="aside">
              {!control
                ? 'Watch access · Read only'
                : t.pairedAgent
                  ? 'Paired assignment · Files stay on the worker'
                  : t.workspace === 'peer'
                    ? 'Running on a paired computer'
                    : 'Continue this task on the computer.'}
            </p>
          )}
        </div>
      </ViewTransition>
    </>
  );
}

function UnsentDrafts({
  threads,
  back,
  leave,
}: {
  threads?: PhoneThread[];
  back: () => void;
  leave?: () => void;
}) {
  const drafts = useContext(Drafts);
  return (
    <>
      <div className="row titlebar">
        <Back label="Back from drafts" go={back} />
        <h1>Unsent drafts</h1>
      </div>
      <section className="scroll saved-input">
        {leave ? (
          <section className="card confirm">
            <b>Leave this computer?</b>
            <p>Leaving clears the drafts below from this phone. Copy any text you want to keep.</p>
            <div className="row">
              <button onClick={back}>Stay</button>
              <button className="negative" onClick={leave}>
                Discard and leave
              </button>
            </div>
          </section>
        ) : (
          <p>Copy any text you need before you leave this computer or reload the page.</p>
        )}
        {[...drafts].map(([id, draft]) => (
          <label key={id}>
            <bdi>
              {draft.projectName && draft.projectName + ' · '}
              {id === 'new' ? 'New thread' : threads?.find((t) => t.id === id)?.title || 'Thread'}
            </bdi>
            <textarea
              readOnly
              rows={4}
              value={draft.text}
              onFocus={(event) => event.currentTarget.select()}
            />
          </label>
        ))}
      </section>
    </>
  );
}

function Workspace({ link, leave }: { link: Link; leave: () => void }) {
  const {
    drafts,
    project,
    remember,
    selected,
    open,
    connection,
    snapshot,
    live,
    busy,
    send,
    check,
    notice,
    unknown,
    dismiss,
    delivered,
    revoked: lostAccess,
  } = useProject(link);
  const [newChat, create] = useState(false);
  // An update or a write failure removes action stamps, including the one
  // that renders a thread's composer. Keep the local text within reach.
  const [review, showDrafts] = useState<'copy' | 'leave'>();
  const canRecover = link.role === 'control' && drafts.size > 0 && connection !== 'revoked';
  useEffect(() => {
    if (!canRecover) showDrafts(undefined);
  }, [canRecover]);
  const computers = () => {
    // Typing updates the local map without having to rerender the project.
    if (drafts.size) change(() => showDrafts('leave'));
    else leave();
  };
  const [diff, files] = useState(false);
  const [filter, filterBy] = useState('');
  const rows = projectRows(snapshot?.projects ?? []);
  const filtered = rows.find((p) => p.id === filter);
  const projects: Projects | undefined = link.all
    ? {
        link,
        rows,
        refresh: check,
        revoked: lostAccess,
        current: newChat ? rows.find((p) => p.id === project) : filtered,
        choose: newChat ? remember : filterBy,
      }
    : undefined;
  const writeFailed = snapshot?.writeFailed || (!selected && projects?.current?.writeFailed);
  function start() {
    change(() => {
      if (projects && filtered) remember(filtered.id);
      else if (projects && !rows.some((p) => p.id === project) && rows.length === 1) remember(rows[0].id);
      create(true);
    });
  }
  useEffect(() => {
    if (selected) create(false);
    else files(false);
  }, [selected]);
  const offline = connection === 'offline',
    revoked = connection === 'revoked';
  const back = () => {
    open();
    change(() => {
      create(false);
      files(false);
    });
  };
  const detail = snapshot?.detail?.id === selected ? snapshot?.detail : undefined;
  const canWrite = link.role === 'control';
  const header = (
    <header>
      <button className="computer" disabled={busy} onClick={computers} aria-label="Computers">
        <Mark />
        <ComputerLabel link={link} />
        <ChevronDown size={16} />
      </button>
      {snapshot?.alerts.enabled && (
        <Alerts link={link} active={snapshot.alerts.subscribed} online={live} refresh={check} />
      )}
      <span className={'connection ' + connection} role="status">
        {connection === 'live' ? (
          <>
            <span className="dot idle" />
            Live
          </>
        ) : offline ? (
          <>
            <WifiOff />
            Offline
          </>
        ) : connection === 'waiting' ? (
          'Pairing'
        ) : connection === 'checking' ? (
          'Connecting'
        ) : revoked ? (
          'Unpaired'
        ) : (
          'Away'
        )}
      </span>
    </header>
  );
  function center(icon: ReactNode, title: string, help: ReactNode) {
    return (
      <div className="scroll empty">
        {icon}
        <h1>{title}</h1>
        {help}
        <button onClick={computers} disabled={busy}>
          Computers
        </button>
      </div>
    );
  }
  function view() {
    if (revoked)
      return center(
        <Unplug />,
        'Access revoked',
        <p>This key no longer has access. Pair again on your computer to reconnect.</p>,
      );
    if (review && canRecover)
      return (
        <UnsentDrafts
          threads={snapshot?.threads}
          back={() => change(() => showDrafts(undefined))}
          leave={review === 'leave' && !busy ? leave : undefined}
        />
      );
    if (connection === 'away')
      return center(
        <Monitor />,
        link.all ? 'Computer unavailable' : 'Open this project',
        <p>
          {link.all ? (
            <>Check your connection to {link.machine}.</>
          ) : (
            <>
              Switch to {link.project} on {link.machine} to reconnect.
            </>
          )}
        </p>,
      );
    if (connection === 'waiting')
      return center(
        <Fingerprint />,
        'Check your fingerprint',
        <>
          <p>
            Match these groups in Hive on {link.machine} and approve <b>{link.name}</b>.
          </p>
          <code className="fingerprint" aria-label="Phone fingerprint">
            {fingerprint(link)}
          </code>
          <p>
            {access(link)} access to {link.all ? 'every project on this computer' : link.project}
          </p>
        </>,
      );
    if (!snapshot)
      return offline ? (
        center(
          <WifiOff />,
          'Computer offline',
          <p>Check that Hive is running and your private connection is active.</p>,
        )
      ) : (
        <div className="empty">
          <Activity />
          Connecting to Hive…
        </div>
      );
    if (selected) {
      if (!detail)
        return (
          <div className="empty">
            <Back label="Threads" go={back} />
            <ChatActivity phase="Loading" />
          </div>
        );
      if (diff)
        return (
          <Patch
            key={detail.project}
            link={link}
            id={selected}
            project={detail.project}
            back={() => change(() => files(false))}
            online={connection === 'live'}
            revoked={lostAccess}
          />
        );
      return (
        <Conversation
          open={open}
          key={selected}
          link={link}
          thread={detail}
          projectName={detail.project && rows.find((p) => p.id === detail.project)?.name}
          snapshot={snapshot}
          live={live}
          busy={busy}
          send={send}
          back={back}
          delivery={delivered}
          control={canWrite}
          files={() => change(() => files(true))}
        />
      );
    }
    if (newChat)
      return (
        <NewThread
          machine={link.machine}
          projects={projects}
          snapshot={snapshot}
          send={send}
          live={live}
          busy={busy}
          back={back}
          delivery={delivered}
        />
      );
    return (
      <Threads
        snapshot={snapshot}
        open={open}
        projects={projects}
        start={start}
        disabled={!live}
        drafts={
          canRecover && !snapshot.draining && !writeFailed
            ? () => change(() => showDrafts('copy'))
            : undefined
        }
      />
    );
  }
  return (
    <>
      {header}
      <ViewTransition>
        <div className="banners">
          {offline && (
            <ViewTransition default="move">
              <div className="banner">
                Actions paused until Hive reconnects.
                <button aria-label="Retry connection" onClick={check}>
                  <RefreshCw />
                </button>
              </div>
            </ViewTransition>
          )}
          {(snapshot?.draining || writeFailed) && (
            <ViewTransition default="move">
              <div className="banner" role={writeFailed ? 'alert' : 'status'}>
                <span>
                  {writeFailed
                    ? 'Hive couldn’t save. Work stopped in this project. Check storage on the computer.'
                    : 'Hive is preparing an update.'}
                </span>
                {canRecover && !review && (
                  <button onClick={() => change(() => showDrafts('copy'))}>Drafts</button>
                )}
              </div>
            </ViewTransition>
          )}
          {(notice || unknown) && !revoked && (
            <ViewTransition default="move">
              <div
                className="banner"
                role={notice === 'Delivery confirmed.' && !unknown ? 'status' : 'alert'}
              >
                {unknown ? 'Delivery unconfirmed. Check the thread before sending again.' : notice}
                <button aria-label="Dismiss message" onClick={dismiss}>
                  <X />
                </button>
              </div>
            </ViewTransition>
          )}
        </div>
      </ViewTransition>
      <Drafts value={drafts}>
        <ViewTransition>
          <div className="page">{view()}</div>
        </ViewTransition>
      </Drafts>
    </>
  );
}
function App() {
  const [items, setItems] = useState<Link[]>();
  const [selected, choose] = useState<Link>();
  const [error, fail] = useState('');
  useEffect(() => {
    void links()
      .then((saved) => {
        setItems(saved);
        if (saved.length === 1) choose(saved[0]);
      })
      .catch((e) => fail(errorText(e)));
  }, []);
  async function remove(link: Link) {
    // Keep local erasure possible even when the computer is unreachable,
    // already revoked the phone, or never allowed notifications.
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);
    try {
      await invoke(link, { kind: 'alerts', token: null }, controller.signal);
    } catch {
      /* The confirmation explains the offline case. */
    } finally {
      clearTimeout(timer);
    }
    await forget(link);
    change(() =>
      setItems((previous) =>
        previous?.filter((item) => item.id !== link.id || item.audience !== link.audience),
      ),
    );
  }
  function open(link: Link) {
    change(() => {
      setItems((prev) => [
        link,
        ...(prev?.filter((x) => x.id !== link.id || x.audience !== link.audience) ?? []),
      ]);
      choose(link);
    });
  }
  return (
    <ViewTransition>
      <main>
        {error ? (
          <p role="alert">{error}</p>
        ) : !items ? (
          <div className="empty">
            <Brand />
          </div>
        ) : selected ? (
          <Workspace
            key={selected.audience + selected.id}
            link={selected}
            leave={() => change(() => choose(undefined))}
          />
        ) : (
          <Pairing items={items} choose={open} remove={remove} />
        )}
      </main>
    </ViewTransition>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
