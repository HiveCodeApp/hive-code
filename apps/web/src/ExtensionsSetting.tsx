import { apiPath } from './api';
import { startTransition, useEffect, useId, useLayoutEffect, useRef, useState, ViewTransition } from 'react';
import {
  ArrowDownToLine,
  Check,
  ChevronDown,
  FileJson2,
  Info,
  Puzzle,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  customManifestSchema,
  extensionBytes,
  type Manifest,
} from '../../../packages/extensions/src/manifest.ts';
import {
  issueReport,
  type ExtensionState,
  type Library,
  type PackageReview,
} from '../../../packages/extensions/src/api.ts';
import { ParallelPlanner } from './ParallelPlanner';
import { gameArt } from './rush/tiles';
import './extensions.css';

type Item = Library['entries'][number];
type Kind = Manifest['kind'];
type Action = 'enable' | 'disable' | 'rollback' | 'uninstall';

async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(apiPath('/api/extensions') + path, {
    ...(body !== undefined && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000),
  });
  const data = await response.json();
  if (!response.ok) throw Error(typeof data === 'string' ? data : 'Could not read the extension library.');
  return data;
}

function Access({ manifest }: { manifest: Manifest }) {
  const fields =
    manifest.kind === 'workload'
      ? ['CPU load', 'Free memory', 'Free disk space', 'Active job count', 'Availability']
      : manifest.permissions.length
        ? ['Agent color', 'Work mode', 'Active job count', 'Power saving']
        : [];
  return (
    <span className="plug-chips">
      {fields.length ? (
        <>
          <span>Can see</span>
          {fields.map((field) => (
            <span className="plug-chip" key={field}>
              {field}
            </span>
          ))}
        </>
      ) : (
        <span className="plug-chip">No activity data</span>
      )}
    </span>
  );
}

function AccessLimit() {
  return (
    <span className="plug-limit">
      <ShieldCheck size={14} aria-hidden />
      No chat or approval access
    </span>
  );
}

function AccessInfo({ manifest }: { manifest: Manifest }) {
  const id = useId();
  const tip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const hide = () => tip.current?.hidePopover();

  useEffect(() => {
    if (!open) return;
    document.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [open]);

  function show(trigger: HTMLButtonElement) {
    const el = tip.current;
    if (!el || el.matches(':popover-open')) return;
    el.showPopover();
    const box = trigger.getBoundingClientRect();
    const x = box.left + (box.width - el.offsetWidth) / 2;
    const top = trigger.closest('.plug-summary')!.getBoundingClientRect().top;
    const y = top - el.offsetHeight;
    el.style.left = Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8)) + 'px';
    el.style.top =
      Math.max(8, Math.min(y < 8 ? box.bottom + 8 : y, innerHeight - el.offsetHeight - 8)) + 'px';
  }

  return (
    <>
      <button
        type="button"
        className="plug-info"
        aria-label={manifest.name + ' access'}
        aria-describedby={id}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'touch') show(e.currentTarget);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'touch' && !e.currentTarget.matches(':focus-visible')) hide();
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget);
        }}
        onBlur={hide}
        onClick={(e) => show(e.currentTarget)}
      >
        <Info size={13} />
      </button>
      <span
        ref={tip}
        id={id}
        role="tooltip"
        popover="auto"
        className="hive-tip plug-tip"
        onToggle={(e) => setOpen(e.currentTarget.matches(':popover-open'))}
      >
        <Access manifest={manifest} />
        <AccessLimit />
      </span>
    </>
  );
}

function settings(m: Manifest) {
  if (m.kind === 'game') {
    const game = m.game;
    return game.template === 'pairs' ? game.pairs + ' pairs · ' + game.palette + ' · Seed ' + game.seed : '';
  }
  const { cores, memoryMiB, diskMiB, limit } = m.workload;
  return (
    cores +
    (cores === 1 ? ' core' : ' cores') +
    ' · ' +
    memoryMiB +
    ' MiB RAM · ' +
    diskMiB +
    ' MiB disk · ' +
    limit +
    ' total jobs'
  );
}

function Identity({ item }: { item: PackageReview }) {
  const { manifest: m, fingerprint, sha256 } = item;
  return (
    <div className="plug-proof">
      <span>
        {m.id} · {fingerprint ? 'Signature checked' : 'Unsigned local file'}
      </span>
      {fingerprint && (
        <span>
          Publisher key <code>{fingerprint}</code>
        </span>
      )}
      <span>
        SHA-256 <code>{sha256}</code>
      </span>
    </div>
  );
}

function Share({ item }: { item: Item }) {
  const [view, show] = useState<'package' | 'report'>();
  const text = view === 'package' ? item.manifest : issueReport(item);
  return (
    <>
      <div className="plug-actions">
        <button
          aria-expanded={view === 'package'}
          onClick={() => show(view === 'package' ? undefined : 'package')}
        >
          Share JSON
        </button>
        <button
          aria-expanded={view === 'report'}
          onClick={() => show(view === 'report' ? undefined : 'report')}
        >
          Report issue
        </button>
      </div>
      <div className="plug-fold" data-open={!!view} inert={!view}>
        <div>
          <p>
            {view === 'package'
              ? 'Share this file with someone who uses Hive. They can review it in Settings → Extensions.'
              : 'Send these package details with your description of the issue to the publisher. Hive sends nothing automatically.'}
          </p>
          <textarea
            aria-label={view === 'package' ? 'Package JSON' : 'Issue details'}
            readOnly
            rows={5}
            onFocus={(e) => e.currentTarget.select()}
            value={JSON.stringify(text, null, 2)}
          />
          {view && (
            <a
              className="plug-save"
              download
              href={apiPath('/api/extensions/') + item.sha256 + '/' + view + '.json'}
            >
              <ArrowDownToLine size={14} />
              {view === 'package' ? 'Save package' : 'Save report'}
            </a>
          )}
        </div>
      </div>
    </>
  );
}

function InstallReview({
  item,
  previous,
  confirm,
  cancel,
  busy,
}: {
  item: PackageReview;
  previous?: Item;
  confirm: () => void;
  cancel: () => void;
  busy: boolean;
}) {
  const m = item.manifest;
  const old = previous?.manifest;
  const expansion = !!previous && m.permissions.some((p) => !previous.grants.includes(p));
  const incompatible =
    old &&
    (old.author !== m.author ||
      old.kind !== m.kind ||
      previous?.fingerprint !== item.fingerprint ||
      m.version.localeCompare(old.version, 'en', { numeric: true }) <= 0);
  return (
    <div className="plug-review" role="group" aria-label="Review package">
      <div className="plug-top">
        <b>
          <FileJson2 size={16} /> {old ? 'Review update' : 'Review installation'}
        </b>
        <button aria-label="Cancel installation" onClick={cancel} disabled={busy}>
          <X size={16} />
        </button>
      </div>
      <strong>
        {m.name} · {old && old.version + ' → '}
        {m.version}
      </strong>
      <p>
        {m.author} · {m.kind === 'game' ? 'Game' : 'Workload'} · Compatible with Hive API 1
      </p>
      <p>{m.summary}</p>
      {old && settings(m) !== settings(old) && <p>Previously {settings(old)}</p>}
      <p>{settings(m)}</p>
      <Identity item={item} />
      <p>
        {item.fingerprint
          ? 'Check the key fingerprint with the publisher. Anyone can sign a package under a chosen name.'
          : 'The publisher is unverified. Only install a local file you trust.'}
      </p>
      <div className="plug-grants">
        <Access manifest={m} />
        <AccessLimit />
      </div>
      {incompatible ? (
        <p role="alert">Choose a newer version with the same author, publisher key and extension type.</p>
      ) : (
        <p>
          {previous?.enabled
            ? expansion
              ? 'New access requested. The update will stay off until you grant it.'
              : 'The update will keep its existing access.'
            : 'The extension will stay off until you enable it.'}
        </p>
      )}
      <div className="plug-actions">
        <button onClick={cancel} disabled={busy}>
          Cancel
        </button>
        <button className="gold" disabled={busy || !!incompatible} onClick={confirm}>
          {old ? 'Install update' : 'Install'}
        </button>
      </div>
    </div>
  );
}

function ExtensionItem({
  item,
  revision,
  expanded,
  toggle,
  run,
  locked,
  sample,
  visible,
}: {
  item: Item;
  revision: number;
  expanded: boolean;
  toggle: () => void;
  run: (kind: Action) => void;
  locked: boolean;
  sample: ExtensionState['sample'];
  visible: boolean;
}) {
  const { manifest: m, enabled, bundled, previous } = item;
  const [decision, setDecision] = useState<{ kind: 'uninstall' | 'rollback'; revision: number }>();
  const confirm = decision?.revision === revision ? decision.kind : undefined;
  const ask = (kind?: 'uninstall' | 'rollback') => setDecision(kind && { kind, revision });
  const Icon = bundled ? SlidersHorizontal : Puzzle;
  const shown = expanded && visible;
  const row = useRef<HTMLDivElement>(null);
  const grant = useRef<HTMLButtonElement>(null);
  // The final rows can expand below the settings viewport. Reveal their
  // actions as soon as the list finishes moving, unless the user reverses.
  useLayoutEffect(() => {
    if (!shown || !row.current) return;
    const element = row.current;
    const fold = element.querySelector('.plug-fold');
    let current = true;
    void Promise.allSettled(fold?.getAnimations().map((a) => a.finished) ?? []).then(() => {
      if (current)
        element.scrollIntoView({
          block: 'nearest',
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        });
    });
    return () => {
      current = false;
    };
  }, [shown, m.version, enabled]);
  return (
    <div ref={row} className="plug-item" data-open={expanded} role="group" aria-label={m.name}>
      <div className="plug-row">
        <div className="plug-summary">
          {bundled && m.kind === 'game' ? (
            <i {...gameArt(m.game)} aria-hidden />
          ) : (
            <i>
              <Icon size={19} />
            </i>
          )}
          <span>
            <button
              type="button"
              className="plug-toggle"
              aria-expanded={expanded}
              onClick={() => {
                ask(undefined);
                toggle();
              }}
            >
              {m.name}
            </button>
            <small>
              <span>
                {bundled ? 'Built in' : m.author + (item.fingerprint ? ' · Signed' : ' · Unsigned')} · v
                {m.version}
              </span>
              <AccessInfo manifest={m} />
            </small>
          </span>
          <ChevronDown className="plug-arrow" size={16} />
        </div>
        <button
          className="plug-switch"
          role="switch"
          aria-label={m.name}
          aria-checked={enabled}
          disabled={locked}
          onClick={() => {
            if (enabled) run('disable');
            else if (!m.permissions.length) run('enable');
            else {
              ask(undefined);
              if (!expanded) toggle();
              else grant.current?.focus();
            }
          }}
        >
          <i />
        </button>
      </div>
      <div className="plug-fold" data-open={expanded} inert={!expanded}>
        <div>
          <div className="plug-description">
            <p>{m.summary}</p>
            {!enabled && (
              <div className="plug-actions plug-permission">
                <AccessLimit />
                <button ref={grant} disabled={locked} className="gold" onClick={() => run('enable')}>
                  <Check size={15} />
                  {m.permissions.length ? 'Allow and enable' : 'Enable'}
                </button>
              </div>
            )}
            {!bundled && <Identity item={item} />}
            {shown && enabled && m.kind === 'workload' && item.grants.includes('hardware') && sample && (
              <ParallelPlanner key={m.version} config={m.workload} sample={sample} />
            )}
            {!bundled && (
              <>
                <Share item={item} />
                <div className="plug-actions">
                  {previous && (
                    <button disabled={locked} onClick={() => ask('rollback')}>
                      <RotateCcw size={14} /> Roll back to {previous.version}
                    </button>
                  )}
                  <button disabled={locked} onClick={() => ask('uninstall')}>
                    Uninstall
                  </button>
                </div>
                <div className="plug-fold" data-open={!!confirm} inert={!confirm}>
                  <div>
                    <p>
                      {confirm === 'rollback'
                        ? 'Restore the previous package? Any additional access will need approval again.'
                        : 'Remove this package and its previous version? Running tasks will continue.'}
                    </p>
                    <div className="plug-actions">
                      <button onClick={() => ask(undefined)}>Cancel</button>
                      <button className="gold" disabled={locked} onClick={() => confirm && run(confirm)}>
                        {confirm === 'rollback' ? 'Confirm rollback' : 'Confirm uninstall'}
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ExtensionsSetting({
  state,
  online,
  visible,
  search,
}: {
  state?: ExtensionState;
  online: boolean;
  visible: boolean;
  play: (id: string) => void;
  search: string;
}) {
  const [library, setLibrary] = useState<Library>();
  const [category, setCategory] = useState<Kind>('game');
  const [open, expand] = useState('');
  const [busy, lock] = useState(false);
  const [message, report] = useState('');
  const [pending, review] = useState<PackageReview & { revision: number }>();
  const [attempt, retry] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  const revision = state?.revision;
  useEffect(() => {
    if (!visible || !search) return;
    if (/\b(parallel|planner|hardware|capacity|workloads?)\b/i.test(search)) setCategory('workload');
    else if (/\b(arcade|games?|pulse|pairs|roll|relay|swarm|magic|lock|signal)\b/i.test(search))
      setCategory('game');
  }, [search, visible]);
  useEffect(() => {
    if (online && revision !== undefined) return;
    setLibrary(undefined);
    expand('');
    review(undefined);
  }, [online, revision]);
  useEffect(() => {
    if (!online || !visible || revision === undefined || busy || (library && library.revision >= revision))
      return;
    const controller = new AbortController();
    void request<Library>('', undefined, controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        if (library && library.revision !== data.revision) expand('');
        setLibrary(data);
        report('');
      },
      () => {
        if (!controller.signal.aborted) report('Could not load the extension library.');
      },
    );
    return () => controller.abort();
  }, [attempt, online, revision, library, busy, visible]);
  const entries = library?.entries ?? [];
  const old = entries.find((e) => e.manifest.id === pending?.manifest.id);
  const locked = busy || !library || revision !== library.revision || !online;
  async function read(source?: File) {
    if (!source || locked) return;
    lock(true);
    review(undefined);
    report('');
    try {
      if (!source.size || source.size > extensionBytes) throw Error();
      const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await source.arrayBuffer()));
      if (!customManifestSchema.safeParse(parsed).success) throw Error();
      const data = await request<PackageReview>('/inspect', parsed);
      startTransition(() => {
        review({ ...data, revision: library.revision });
        expand('');
        setCategory(data.manifest.kind);
      });
    } catch {
      report('Choose a compatible Hive API 1 JSON package up to 16 KiB. Check its contents and signature.');
    } finally {
      lock(false);
    }
  }
  async function apply(item: PackageReview, kind: Action | 'install' | 'update') {
    if (locked) return;
    const { id, permissions } = item.manifest;
    const change =
      kind === 'install' || kind === 'update'
        ? { manifest: item.manifest, sha256: item.sha256 }
        : kind === 'enable'
          ? { id, grants: permissions }
          : { id };
    lock(true);
    report('');
    try {
      const data = await request<Library>('', { revision: library.revision, kind, ...change });
      startTransition(() => {
        // Unlock with the new revision. Otherwise a refresh can interpret our
        // own update as an external edit and collapse the expanded row.
        setLibrary(data);
        lock(false);
        review(undefined);
        if (kind === 'uninstall') expand('');
        else if (kind !== 'disable') {
          setCategory(item.manifest.kind);
          expand(id);
        }
      });
    } catch (error) {
      lock(false);
      report(error instanceof Error ? error.message : 'Could not save the extension.');
    }
  }
  if (!online || !state)
    return (
      <p role="status">
        {!online
          ? 'Reconnect to manage extensions.'
          : 'Cannot open the local extension library. Your tasks are unaffected.'}
      </p>
    );
  if (!library && !message) return <p role="status">Loading extensions…</p>;
  const list = entries.filter((item) => item.manifest.kind === category);
  const stale = pending && pending.revision !== library?.revision;
  return (
    <div className="plug-library">
      <div className="plug-top">
        <div className="segments" role="group" aria-label="Extension type">
          {(['game', 'workload'] as const).map((type) => (
            <button
              key={type}
              aria-pressed={category === type}
              onClick={() =>
                startTransition(() => {
                  setCategory(type);
                  expand('');
                })
              }
            >
              {type === 'game' ? 'Games' : 'Workloads'}
            </button>
          ))}
        </div>
        <input
          type="file"
          hidden
          ref={file}
          aria-label="Choose extension file"
          accept="application/json,.json"
          onChange={(e) => {
            void read(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button className="plug-import" disabled={locked} onClick={() => file.current?.click()}>
          <ArrowDownToLine size={15} /> Install file
        </button>
      </div>
      {message && (
        <p role="alert">
          {message}{' '}
          <button
            onClick={() => {
              setLibrary(undefined);
              retry(attempt + 1);
            }}
          >
            Reload
          </button>
        </p>
      )}
      <ViewTransition default="plug-change">
        <div>
          {pending &&
            (stale ? (
              <p role="status">
                Extensions changed. <button onClick={() => review(undefined)}>Dismiss review</button>
              </p>
            ) : (
              <InstallReview
                item={pending}
                previous={old}
                busy={locked}
                cancel={() => startTransition(() => review(undefined))}
                confirm={() => void apply(pending, old ? 'update' : 'install')}
              />
            ))}
        </div>
      </ViewTransition>
      <ViewTransition default="plug-change">
        <div key={category} aria-busy={busy}>
          {list.map((item) => (
            <ViewTransition key={item.manifest.id} default="plug-change">
              <ExtensionItem
                item={item}
                revision={library!.revision}
                expanded={open === item.manifest.id}
                locked={locked || !!pending}
                visible={visible}
                sample={locked ? undefined : state.sample}
                toggle={() => expand(open === item.manifest.id ? '' : item.manifest.id)}
                run={(kind) => void apply(item, kind)}
              />
            </ViewTransition>
          ))}
        </div>
      </ViewTransition>
    </div>
  );
}
