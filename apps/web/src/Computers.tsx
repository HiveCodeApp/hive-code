import { addTransitionType, startTransition, useEffect, useRef, useState, ViewTransition } from 'react';
import { createPortal } from 'react-dom';
import { Modal, useModal } from './Tools';
import { Activity, Check, ChevronUp, Monitor, Plus, Server, Settings, WifiOff } from 'lucide-react';
import {
  computerRequest,
  thisComputer,
  type Computer,
  type ComputerRequest,
  type Computers,
} from '../../../packages/contracts/src/computers';
import { apiPath, projectDesktop } from './api';
import { ChatNotice, ConnectionNotice } from './ChatNotice';
import './computers.css';

export const phases = {
  connected: 'Connected',
  connecting: 'Connecting…',
  reconnecting: 'Reconnecting…',
  offline: 'Offline',
  setup: 'Setup needed',
  update: 'Server update needed',
  outdated: 'App update needed',
  working: 'Working…',
};
const phase = (c: Computer) =>
  c.phase === 'connected' && c.updateReady ? 'Update available' : phases[c.phase];
export const computerName = (c: Computer) => (c.id === thisComputer ? 'This PC' : c.name);
function change(update: () => void) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) update();
  else
    startTransition(() => {
      addTransitionType('computers');
      update();
    });
}
export function useComputers() {
  const [list, set] = useState<Computers>();
  useEffect(() => {
    const bridge = window.hiveDesktop?.computers;
    if (!bridge) return;
    let initial = true;
    const unsubscribe = bridge.onChange((value) => {
      initial = false;
      change(() => set(value));
    });
    void bridge
      .list()
      .then((value) => {
        if (initial) change(() => set(value));
      })
      .catch(() => {});
    return () => {
      initial = false;
      unsubscribe();
    };
  }, []);
  return list;
}

async function act(request: ComputerRequest) {
  // For `open`, the desktop holds this page on screen until the next one has loaded.
  const result = await window.hiveDesktop!.computers!.act(request).catch(() => {
    throw Error('Could not reach the desktop app. Try again.');
  });
  if (!result.ok) throw Error(result.reason);
  return result;
}
export function openComputer(id: string, project?: string, thread?: string) {
  return act(project ? { kind: 'open', id, project, thread } : { kind: 'open', id });
}

export function ComputerNotice({
  current,
  online,
  home,
  disabled,
}: {
  current?: Computer;
  online: boolean;
  home: () => void;
  disabled: boolean;
}) {
  const remote = current && current.id !== thisComputer;
  const lost = remote && ['offline', 'connecting', 'reconnecting'].includes(current.phase);
  return (
    <>
      <ConnectionNotice online={online || !!lost} />
      <ChatNotice icon={WifiOff}>
        {lost && (
          <div role="status">
            Reconnecting to {computerName(current)}. Work continues there.{' '}
            <button onClick={home} disabled={disabled}>
              Go to This PC
            </button>
          </div>
        )}
      </ChatNotice>
    </>
  );
}

function ComputerIcon({ computer }: { computer: Computer }) {
  const Icon = computer.id === thisComputer ? Monitor : Server;
  return (
    <span className="machine-icon">
      <Icon size={17} />
      <i
        className={
          computer.phase === 'connected' ? 'running' : computer.phase === 'offline' ? 'failed' : 'waiting'
        }
      />
    </span>
  );
}

type ComputerControl = {
  list: Computers;
  current: Computer;
  open: (id: string) => void;
  disabled: boolean;
};

export function AccountComputers({ list, current, open, disabled }: ComputerControl) {
  const [managing, manage] = useState(false);
  const modal = useModal(() => manage(false));
  return (
    <div className="account-computers">
      <span>Accounts on</span>
      <ComputerSwitcher
        list={list}
        current={current}
        open={open}
        disabled={disabled}
        manage={() => manage(true)}
      />
      {current.id === thisComputer && (
        <button className="add-server" onClick={() => manage(true)}>
          <Plus size={15} /> Add a server
        </button>
      )}
      {managing &&
        createPortal(
          <Modal title="Computers" modal={modal}>
            <ComputerSettings list={list} open={(id) => void modal.dismiss(() => open(id))} />
          </Modal>,
          document.body,
        )}
    </div>
  );
}

export function ComputerSwitcher({
  list,
  current,
  manage,
  activity,
  open,
  disabled,
}: ComputerControl & {
  manage: () => void;
  activity?: () => void;
}) {
  const [expanded, set] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => change(() => set(false));
  useEffect(() => {
    if (!expanded) return;
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [expanded]);
  return (
    <div
      className="machine-control"
      ref={root}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && expanded) {
          close();
          trigger.current?.focus();
        }
      }}
    >
      <ViewTransition default="thread-heading">
        <button
          ref={trigger}
          className="machine computer-toggle"
          aria-expanded={expanded}
          aria-label={'Switch computer · ' + computerName(current)}
          onClick={() => change(() => set((v) => !v))}
        >
          <ComputerIcon computer={current} />
          <div>
            <strong>{computerName(current)}</strong>
            <small>{phase(current)}</small>
          </div>
          <ChevronUp size={14} />
        </button>
      </ViewTransition>
      {expanded && (
        <ViewTransition default="thread-heading">
          <section className="pool-list computer-list" aria-label="Computers">
            {list.computers.map((c) => (
              <button
                key={c.id}
                aria-current={c.current || undefined}
                disabled={disabled && c.phase === 'connected' && !c.current}
                onClick={() => {
                  close();
                  if (c.phase !== 'connected') manage();
                  else if (!c.current) open(c.id);
                  else trigger.current?.focus();
                }}
              >
                <ComputerIcon computer={c} />
                <div>
                  <strong>{computerName(c)}</strong>
                  {list.preferred === c.id && <em>Preferred</em>}
                  <small>{phase(c)}</small>
                  <small>
                    {c.working} working · {c.waiting} waiting
                  </small>
                </div>
                {c.current && <Check size={15} />}
              </button>
            ))}
            {activity && (
              <button
                onClick={() => {
                  close();
                  activity();
                }}
              >
                <Activity size={16} />
                Machine activity
              </button>
            )}
            <button
              onClick={() => {
                close();
                manage();
              }}
            >
              <Settings size={16} />
              Manage computers
            </button>
          </section>
        </ViewTransition>
      )}
    </div>
  );
}

function AddServer() {
  const [address, setAddress] = useState('');
  const [fingerprint, setFingerprint] = useState('');
  const [pending, setPending] = useState(false);
  const [error, fail] = useState('');
  async function submit(data: FormData) {
    const request = computerRequest.safeParse(
      fingerprint
        ? { kind: 'add', address, name: data.get('name'), fingerprint }
        : { kind: 'check', address },
    );
    if (!request.success)
      return change(() =>
        fail(fingerprint ? 'Enter a computer name.' : 'Enter user@server or a name from your SSH config.'),
      );
    setPending(true);
    try {
      const result = await act(request.data);
      if (!fingerprint && !result.fingerprint) throw Error('Hive could not read the server fingerprint.');
      change(() => {
        if (fingerprint) setAddress('');
        setFingerprint(fingerprint ? '' : result.fingerprint!);
        fail('');
      });
    } catch (e) {
      change(() => fail((e as Error).message));
    } finally {
      change(() => setPending(false));
    }
  }
  return (
    <ViewTransition default="thread-heading">
      <form
        className="computer-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(new FormData(e.currentTarget));
        }}
      >
        {fingerprint ? (
          <>
            <b>Is this {address.trim()}?</b>
            <span>Compare this fingerprint with the one from your server or its administrator.</span>
            <code>{fingerprint}</code>
            <label>
              <input required type="checkbox" /> The fingerprints match
            </label>
            <label>
              Computer name
              <input
                autoFocus
                required
                name="name"
                maxLength={64}
                defaultValue={address.split('@').at(-1)?.slice(0, 64)}
              />
            </label>
          </>
        ) : (
          <label>
            SSH destination
            <input
              required
              value={address}
              maxLength={255}
              placeholder="user@server or SSH config name"
              autoComplete="off"
              spellCheck={false}
              disabled={pending}
              onChange={(e) => setAddress(e.target.value)}
            />
          </label>
        )}
        {error && <div role="alert">{error}</div>}
        <div className="computer-actions">
          <button className="gold" disabled={pending}>
            {pending ? (fingerprint ? 'Adding…' : 'Checking…') : fingerprint ? 'Add server' : 'Check'}
          </button>
          {fingerprint ? (
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                change(() => {
                  setFingerprint('');
                  fail('');
                })
              }
            >
              Back
            </button>
          ) : (
            <span>Hive uses your SSH keys.</span>
          )}
        </div>
      </form>
    </ViewTransition>
  );
}

function ComputerRow({
  computer: c,
  preferred,
  open,
}: {
  computer: Computer;
  preferred: boolean;
  open?: ComputerControl['open'];
}) {
  const [edit, setEdit] = useState<'rename' | 'remove'>();
  const [pending, setPending] = useState(false);
  const [error, fail] = useState('');
  const local = c.id === thisComputer;
  const name = computerName(c);
  function show(next?: typeof edit) {
    change(() => {
      setEdit(next);
      fail('');
    });
  }
  async function run(request: ComputerRequest) {
    setPending(true);
    try {
      await act(request);
      show();
    } catch (e) {
      change(() => fail((e as Error).message));
    } finally {
      change(() => setPending(false));
    }
  }
  return (
    <ViewTransition default="thread-move">
      <div className="computer-entry">
        <div className="computer-heading">
          <ComputerIcon computer={c} />
          <b>{name}</b>
          {preferred && <em>Preferred</em>}
          <span>{phase(c)}</span>
        </div>
        {c.address && <small>{c.address}</small>}
        {c.detail && <div role="status">{c.detail}</div>}
        {c.phase === 'outdated' && <span>Use the update button next to Settings to update this app.</span>}
        {error && <div role="alert">{error}</div>}
        <fieldset disabled={pending || c.phase === 'working'}>
          {edit === 'rename' ? (
            <form
              className="computer-form"
              onSubmit={(e) => {
                e.preventDefault();
                const value = String(new FormData(e.currentTarget).get('name')).trim();
                if (!value) return change(() => fail('Enter a computer name.'));
                void run({ kind: 'rename', id: c.id, name: value });
              }}
            >
              <label>
                Computer name
                <input autoFocus required maxLength={64} defaultValue={name} name="name" />
              </label>
              <div className="computer-actions">
                <button className="gold">Save</button>
                <button type="button" onClick={() => show()}>
                  Cancel
                </button>
              </div>
            </form>
          ) : edit === 'remove' ? (
            <>
              <p>Remove {name} from Hive? Nothing on the server is deleted.</p>
              <div className="computer-actions">
                <button onClick={() => run({ kind: 'remove', id: c.id })}>Remove computer</button>
                <button onClick={() => show()}>Cancel</button>
              </div>
            </>
          ) : (
            <div className="computer-actions">
              {open && !c.current && c.phase === 'connected' && (
                <button className="gold" onClick={() => open(c.id)}>
                  Open {name}
                </button>
              )}
              {(c.phase === 'setup' ||
                c.phase === 'update' ||
                (c.phase === 'connected' && c.updateReady)) && (
                <button className="gold" onClick={() => run({ kind: 'install', id: c.id })}>
                  {c.phase === 'setup' ? 'Install Hive' : 'Update Hive'}
                </button>
              )}
              {['offline', 'reconnecting'].includes(c.phase) && (
                <button onClick={() => run({ kind: 'retry', id: c.id })}>Retry</button>
              )}
              {!preferred && (
                <button onClick={() => run({ kind: 'prefer', id: c.id })}>Make preferred</button>
              )}
              {!local && (
                <>
                  <button onClick={() => show('rename')}>Rename</button>
                  <button onClick={() => show('remove')}>Remove</button>
                </>
              )}
            </div>
          )}
        </fieldset>
      </div>
    </ViewTransition>
  );
}
export function ComputerSettings({ list, open }: { list: Computers; open?: ComputerControl['open'] }) {
  return (
    <div className="computer-settings">
      <p>Hive opens on your preferred computer. New chats run there.</p>
      {list.autoUpdate !== undefined && <AutoUpdate on={list.autoUpdate} />}
      {list.computers.map((c) => (
        <ComputerRow key={c.id} computer={c} preferred={list.preferred === c.id} open={open} />
      ))}
      <ViewTransition default="thread-move">
        <div className="computer-entry">
          <b className="computer-heading">
            <Plus size={16} />
            Add a server
          </b>
          <AddServer />
        </div>
      </ViewTransition>
    </div>
  );
}

function AutoUpdate({ on }: { on: boolean }) {
  const [pending, setPending] = useState(false);
  const [error, fail] = useState('');
  async function save(value: boolean) {
    setPending(true);
    try {
      await act({ kind: 'auto-update', on: value });
      change(() => fail(''));
    } catch (e) {
      change(() => fail((e as Error).message));
    } finally {
      change(() => setPending(false));
    }
  }
  return (
    <div className="computer-form computer-auto-update">
      <label>
        <input type="checkbox" role="switch" disabled={pending} checked={on} onChange={() => save(!on)} />{' '}
        Update servers with this app
      </label>
      <span>
        After this app updates, each connected server it installed gets the same version once nothing is
        running there.
      </span>
      {error && <div role="alert">{error}</div>}
    </div>
  );
}

export function ProjectSharing() {
  const [shared, set] = useState<boolean>();
  const [pending, busy] = useState(false);
  const [error, fail] = useState('');
  async function load(value?: boolean, signal?: AbortSignal) {
    busy(true);
    try {
      const response = await fetch(apiPath('/api/library/share'), {
        signal,
        ...(value === undefined
          ? {}
          : {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ shared: value }),
            }),
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (typeof result.shared !== 'boolean') throw Error();
      change(() => {
        set(result.shared);
        fail('');
      });
    } catch {
      if (!signal?.aborted)
        change(() => fail('Could not ' + (value === undefined ? 'load' : 'save') + ' chat sharing.'));
    } finally {
      if (!signal?.aborted) change(() => busy(false));
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(undefined, controller.signal);
    return () => controller.abort();
  }, []);
  return (
    <ViewTransition default="thread-heading">
      <div className="computer-form">
        <label>
          <input
            type="checkbox"
            disabled={pending || shared === undefined}
            checked={shared === false}
            onChange={() => load(!shared)}
          />{' '}
          {projectDesktop ? 'Keep on this PC' : 'Keep on this computer'}
        </label>
        <span>This stops sharing this project’s chats and removes their copies from other computers.</span>
        {error && (
          <div role="alert">
            {error} <button onClick={() => load()}>Reload</button>
          </div>
        )}
      </div>
    </ViewTransition>
  );
}
