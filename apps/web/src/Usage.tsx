import { apiPath } from './api';
import { accountLabel, accountPlan } from './accountLabel';
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ChartColumn, Gauge, RefreshCw, RefreshCcw } from 'lucide-react';
import type { Account, AccountUsage, HiveUsage, UsageWindow } from '../../../packages/contracts/src/index.ts';
import { accountAction, AgentIcon } from './Accounts';
import { accountOption, Dropdown } from './Dropdown';
import { UsageTokens } from './UsageTokens';
import { finishTransition, Modal, useModal } from './Tools';
import './usage.css';

const dayMs = 86400000;
const fmt = (n: number) => n.toLocaleString();
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumSignificantDigits: 3 });
const clock = (ms: number) =>
  new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function change(update: () => void) {
  // Keep the controls interactive while the browser captures the changing data.
  // React's asynchronous transition commit can suspend click handlers during capture.
  if (
    document.visibilityState !== 'visible' ||
    !document.startViewTransition ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  )
    return update();
  // Snapshots paint above the surface while the dialog fades in or out.
  if (document.querySelector('.tool-dialog[open]')?.getAnimations().length) return update();
  const transition = document.startViewTransition(() => flushSync(update));
  // A newer filter or refresh can supersede the snapshot before capture finishes.
  void transition.ready.catch((error) => {
    if (error.name !== 'AbortError') throw error;
  });
}

// Claude's extra usage is billed separately and is not a plan limit.
const paid = /(?:^|[ ._-])(?:overage|paid|credits?)(?:$|[ ._-])/i;

function currentWindows(rows: UsageWindow[], now: number) {
  const sorted = rows.filter((w) => !paid.test(w.label)).sort((a, b) => b.updatedAt - a.updatedAt);
  return sorted
    .filter(
      (w, i) =>
        sorted.findIndex((r) => r.label === w.label) === i &&
        (w.resetsAt ? w.resetsAt > now : now - w.updatedAt < dayMs),
    )
    .map((w) => {
      if (w.usedPercent != null) return w;
      // Claude's turns report only a status. Keep the percentage last read for the same window.
      const read = sorted.find(
        (r) =>
          r.label === w.label &&
          r.usedPercent != null &&
          (!r.resetsAt || !w.resetsAt || r.resetsAt === w.resetsAt) &&
          (r.resetsAt ? r.resetsAt > now : now - r.updatedAt < dayMs),
      );
      return read ? { ...w, usedPercent: read.usedPercent, resetsAt: w.resetsAt ?? read.resetsAt } : w;
    })
    .sort((a, b) => (a.resetsAt ?? Infinity) - (b.resetsAt ?? Infinity));
}

function countdown(ms: number) {
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return Math.floor(hours / 24) + 'd ' + (hours % 24) + 'h';
  if (hours) return hours + 'h ' + (minutes % 60) + 'm';
  return minutes ? minutes + 'm' : '<1m';
}

function windowInfo(label: string) {
  // Some provider buckets name the model before the interval, others after it.
  const match = /\b(\d+)([dhm])\b/.exec(label);
  if (!match) return { title: label };
  const duration = +match[1] * (match[2] === 'd' ? dayMs : match[2] === 'h' ? 3600000 : 60000);
  const interval = duration === 7 * dayMs ? 'Weekly' : duration === 18000000 ? '5 hours' : match[0];
  return { duration, title: [interval, label.replace(match[0], '').trim()].filter(Boolean).join(' · ') };
}

function Quota({ window: w, now }: { window: UsageWindow; now: number }) {
  const { title, duration } = windowInfo(w.label);
  const left = w.usedPercent == null ? undefined : +(100 - w.usedPercent).toFixed(2);
  const status =
    w.status === 'rejected'
      ? 'Limit reached'
      : w.status === 'allowed_warning'
        ? 'Near limit'
        : w.status === 'allowed'
          ? 'Available'
          : 'Unavailable';
  const remaining = w.resetsAt ? w.resetsAt - now : 0;
  const pace = duration && remaining > 0 && remaining <= duration ? (100 * remaining) / duration : undefined;
  const tip = [
    w.usedPercent == null ? status : fmt(w.usedPercent) + '% used',
    w.resetsAt ? 'Resets ' + clock(w.resetsAt) : 'Reported ' + clock(w.updatedAt),
    pace == null ? '' : Math.round(pace) + '% of time left',
  ]
    .filter(Boolean)
    .join(' · ');
  const reset = w.resetsAt && (
    <span className="quota-reset" aria-label={'Resets ' + clock(w.resetsAt)}>
      <RefreshCcw size={12} />
      {countdown(remaining)}
    </span>
  );
  return (
    <div className="quota-line" data-tip={tip}>
      <div>
        <b>{title}</b>
        {left == null ? (
          <div className="quota-status">{status}</div>
        ) : (
          <div className="quota-left">
            <strong>{fmt(left)}%</strong> left <Gauge size={14} />
          </div>
        )}
      </div>
      {left == null ? (
        reset
      ) : (
        <div
          className="quota-bar"
          role="meter"
          aria-label={title + ' left'}
          aria-valuenow={left}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={fmt(left) + '% left · ' + tip}
        >
          <span className="quota-fill" style={{ width: left + '%' }} />
          {pace !== undefined && <i style={{ left: pace + '%' }} />}
          {reset}
        </div>
      )}
    </div>
  );
}

function AccountLimits({
  account,
  windows,
  now,
  hive,
  project,
  projectName,
}: {
  account: Account;
  windows: UsageWindow[];
  now: number;
  hive?: number;
  project: number;
  projectName?: string;
}) {
  return (
    <section className="usage-limits" aria-label={account.label} data-provider={account.provider}>
      <div className="usage-account-heading">
        <h3>
          <AgentIcon provider={account.provider} />
          {account.provider === 'codex' ? 'Codex' : 'Claude'}
        </h3>
        <span data-tip={[account.email, accountPlan(account)].filter(Boolean).join(' · ')}>
          {accountLabel(account)}
        </span>
        <div className="usage-account-tokens">
          <span data-tip={hive == null ? 'Unavailable' : fmt(hive) + ' tokens through Hive'}>
            Through Hive <b>{hive == null ? '—' : compact.format(hive)}</b>
          </span>
          <span data-tip={fmt(project) + ' tokens · ' + (projectName || 'This project')}>
            This project <b>{compact.format(project)}</b>
          </span>
        </div>
      </div>
      {windows.map((w) => (
        <Quota key={w.label} window={w} now={now} />
      ))}
      {account.billing === 'api' ? (
        <small>Your Console organization pays per token.</small>
      ) : (
        !windows.length && <small>No current limits</small>
      )}
    </section>
  );
}

// The snapshot is project-local. Read the other projects only while Usage is open,
// and ignore snapshot updates that don't change the measured totals.
function useHiveUsage(open: boolean, project: AccountUsage[], accounts: Account[]) {
  const [data, setData] = useState<HiveUsage | null>();
  const [reports, setReports] = useState<Record<string, UsageWindow[]>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  const [stale, setStale] = useState(false);
  const request = useRef<AbortController | null>(null);
  const pending = useRef(false);
  // Project quota windows feed Limits directly, independently of token history.
  const revision = open
    ? JSON.stringify(
        project
          .filter((a) => a.days.length)
          .map(({ accountId, provider, days }) => [accountId, provider, days]),
      )
    : '';
  const lastResponse = useRef<string | undefined>(undefined);
  const read = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    let result: HiveUsage | null = null;
    try {
      const response = await fetch(apiPath('/api/usage'), { signal: controller.signal });
      if (response.ok) result = await response.json();
    } catch {
      // Keep the last successful aggregate, or fall back to the project snapshot on first load.
    }
    if (controller.signal.aborted) return;
    const signature = JSON.stringify(result);
    if (signature === lastResponse.current) return;
    change(() => {
      if (controller.signal.aborted) return;
      lastResponse.current = signature;
      setStale(!result);
      setData((previous) => result ?? previous ?? null);
    });
  }, []);
  useEffect(() => {
    if (!revision) {
      lastResponse.current = undefined;
      setData(undefined);
      setStale(false);
      setFailed([]);
      return;
    }
    void read();
    return () => request.current?.abort();
  }, [revision, read]);

  async function refresh() {
    if (pending.current) return;
    pending.current = true;
    setRefreshing(true);
    const queue = accounts.filter((a) => a.connected && a.verified && !a.mismatch && a.billing !== 'api');
    const updates: Record<string, UsageWindow[]> = {};
    const errors: string[] = [];
    // One CLI per profile. Keep at most two running even with many connected accounts.
    async function readLimits() {
      while (queue.length) {
        const account = queue.shift()!;
        try {
          const windows: Omit<UsageWindow, 'updatedAt'>[] = await accountAction({
            kind: 'limits',
            id: account.id,
          });
          if (!windows.length) throw Error('No current limits');
          const updatedAt = Date.now();
          updates[account.id] = windows.map((w) => ({ ...w, updatedAt }));
        } catch {
          errors.push(account.label);
        }
      }
    }
    try {
      await Promise.all([read(), readLimits(), readLimits()]);
      change(() => {
        setReports((previous) => ({ ...previous, ...updates }));
        setFailed(errors);
      });
    } finally {
      pending.current = false;
      setRefreshing(false);
    }
  }
  return { data, reports, refresh, refreshing, failed, stale };
}

export function UsageButton({
  accounts,
  chosen,
  usage,
  limits: hostLimits,
  manage,
  project,
}: {
  accounts: Account[];
  chosen?: Account;
  usage: AccountUsage[];
  limits?: Record<string, UsageWindow[]>;
  manage: () => void;
  project?: string;
}) {
  const [open, show] = useState(false);
  const [id, select] = useState('');
  const [scope, setScope] = useState('all');
  const [range, setRange] = useState(7);
  const [tab, setTab] = useState('Limits');
  const modal = useModal(() => show(false));
  const { data, reports, refresh, refreshing, failed, stale } = useHiveUsage(open, usage, accounts);
  const primary = chosen ?? accounts[0];
  const selected = accounts.find((a) => a.id === id);
  const rows = selected ? [selected] : accounts;
  const [, tick] = useState(0);
  const now = Date.now();
  const limits = tab === 'Limits';
  function chooseTab(name: string) {
    // A previous filter or refresh must not paint over the incoming tab.
    finishTransition();
    setTab(name);
  }
  useEffect(() => {
    if (!open || !limits) return;
    const timer = setInterval(() => change(() => tick((t) => t + 1)), 15000);
    return () => clearInterval(timer);
  }, [open, limits]);
  function windowsFor(account: Account) {
    if (account.billing === 'api') return [];
    const windows = (list?: AccountUsage[]) => list?.find((u) => u.accountId === account.id)?.windows ?? [];
    return currentWindows(
      [
        ...windows(usage),
        ...windows(data?.usage),
        ...(hostLimits?.[account.id] ?? []),
        ...(reports[account.id] ?? []),
      ],
      now,
    );
  }
  const used = primary && windowsFor(primary).find((w) => w.usedPercent != null);
  const report = scope === 'all' && data ? data.usage : usage;
  const start = new Date(now - (range - 1) * dayMs).toISOString().slice(0, 10);
  const today = new Date(now).toISOString().slice(0, 10);
  function accountTokens(list: AccountUsage[], account: Account) {
    return (
      list
        .find((a) => a.accountId === account.id)
        ?.days.reduce((sum, d) => (d.date >= start && d.date <= today ? sum + d.input + d.output : sum), 0) ??
      0
    );
  }
  const dashboard = !!(accounts.length || usage.length || data?.usage.length);
  return (
    <>
      <button
        className="utility usage-button"
        data-tip="Usage"
        aria-label="Usage"
        aria-haspopup="dialog"
        onClick={() => {
          select('');
          setScope('all');
          setRange(7);
          setTab('Limits');
          show(true);
        }}
      >
        <ChartColumn size={16} />
        <span className="mini-limit" data-empty={!used}>
          <span style={{ width: (used?.usedPercent ?? 0) + '%' }} />
        </span>
      </button>
      {open && (
        <Modal
          title="Usage"
          modal={modal}
          actions={
            dashboard && (
              <>
                <div
                  role="tablist"
                  aria-label="Usage view"
                  className="usage-tabs"
                  onKeyDown={(e) => {
                    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                    e.preventDefault();
                    e.currentTarget.querySelector<HTMLButtonElement>('[aria-selected="false"]')?.focus();
                    chooseTab(limits ? 'Tokens' : 'Limits');
                  }}
                >
                  {['Limits', 'Tokens'].map((name) => (
                    <button
                      key={name}
                      role="tab"
                      aria-selected={tab === name}
                      tabIndex={tab === name ? 0 : -1}
                      onClick={() => chooseTab(name)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
                <div className="usage-filters">
                  {data ? (
                    <Dropdown
                      className="usage-project"
                      disabled={limits}
                      aria-label="Usage projects"
                      value={scope}
                      onChange={(value) => change(() => setScope(value))}
                      options={[
                        {
                          value: 'all',
                          label: data.partial ? 'Available projects' : 'All projects',
                          description: 'On this machine',
                        },
                        { value: 'project', label: 'This project', description: project },
                      ]}
                    />
                  ) : (
                    <small role="status">{data === undefined ? 'Loading…' : 'This project only'}</small>
                  )}
                  {accounts.length > 1 && (
                    <Dropdown
                      className="usage-account"
                      aria-label="Usage account"
                      value={selected?.id ?? ''}
                      onChange={(value) => change(() => select(value))}
                      options={[{ value: '', label: 'All accounts' }, ...accounts.map(accountOption)]}
                    />
                  )}
                  <div className="segments" role="group" aria-label="Usage period">
                    {[7, 30].map((n) => (
                      <button key={n} aria-pressed={range === n} onClick={() => change(() => setRange(n))}>
                        {n} days
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  className="usage-refresh"
                  aria-label="Refresh all accounts"
                  data-tip="Refresh all accounts"
                  aria-busy={refreshing}
                  disabled={refreshing}
                  onClick={() => void refresh()}
                >
                  <RefreshCw className={refreshing ? 'spinning' : ''} size={15} />
                </button>
              </>
            )
          }
        >
          {dashboard ? (
            <div className="usage-dashboard" data-transition-clip>
              {(failed.length > 0 || (stale && data) || data?.partial) && (
                <div
                  className="usage-notice"
                  role={failed.length || stale ? 'alert' : 'status'}
                  data-tip={[
                    ...failed,
                    stale && 'Token totals unavailable',
                    data?.partial && 'Some projects unavailable',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                >
                  {[
                    failed.length > 0 &&
                      (failed.length === 1
                        ? failed[0] + ' refresh failed'
                        : failed.length + ' accounts failed'),
                    stale && data && 'Totals not refreshed',
                    data?.partial && 'Partial totals',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              )}
              <div
                role="tabpanel"
                className="usage-panel"
                aria-label="Limits"
                inert={!limits}
                aria-hidden={!limits}
              >
                {rows.length ? (
                  rows.map((account) => (
                    <AccountLimits
                      key={account.id}
                      account={account}
                      now={now}
                      windows={windowsFor(account)}
                      hive={data ? accountTokens(data.usage, account) : undefined}
                      project={accountTokens(usage, account)}
                      projectName={project}
                    />
                  ))
                ) : (
                  <small>No connected accounts</small>
                )}
              </div>
              <div
                role="tabpanel"
                className="usage-panel"
                aria-label="Tokens"
                inert={limits}
                aria-hidden={limits}
              >
                <UsageTokens
                  usage={selected ? report.filter((u) => u.accountId === selected.id) : report}
                  range={range}
                  now={now}
                  change={change}
                />
              </div>
            </div>
          ) : (
            <div className="usage-empty">
              <p>No connected accounts</p>
              <button className="gold" onClick={() => void modal.dismiss(manage)}>
                Connect account
              </button>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
