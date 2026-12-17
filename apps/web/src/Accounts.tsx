import { apiPath } from './api';
import { accountPlan } from './accountLabel';
import { RuntimeText } from './RuntimeCheck';
import { finishTransition } from './Tools';
import { AccountIcon } from './AccountIcon';
import {
  startTransition,
  useDeferredValue,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  ViewTransition,
  type Ref,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  CircleCheck,
  Copy,
  ExternalLink,
  Plus,
  Trash2,
  UserRound,
} from 'lucide-react';
import type { Account, Snapshot, Provider } from '../../../packages/contracts/src/index.ts';
export const names: Record<Provider, string> = { codex: 'ChatGPT', claude: 'Claude', demo: 'Local demo' };
export async function accountAction(body: unknown) {
  const r = await fetch(apiPath('/api/accounts'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await r.json();
  if (!r.ok) throw Error(result);
  return result;
}
export function AgentIcon({ provider }: { provider: Provider }) {
  return (
    <span className={'provider-icon ' + provider} aria-hidden="true" data-tip={names[provider]}>
      {provider === 'demo' && <UserRound size={16} />}
    </span>
  );
}
export function changePanel(update: () => void) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) update();
  else {
    finishTransition();
    startTransition(update);
  }
}

function defaultLabel(provider: Account['provider'], accounts: Account[]) {
  const used = new Set(accounts.filter((a) => a.provider === provider).map((a) => a.label.toLowerCase()));
  let number = used.size + 1;
  while (used.has((names[provider] + ' ' + number).toLowerCase())) number++;
  return names[provider] + ' ' + number;
}

function RenameAccount({
  account,
  busy,
  save,
}: {
  account: Account;
  busy: boolean;
  save: (label: string) => void;
}) {
  const [draft, setDraft] = useState(account.label);
  const label = draft.trim();
  return (
    <form
      className="rename-account"
      onSubmit={(event) => {
        event.preventDefault();
        if (label && label !== account.label) save(label);
      }}
    >
      <label>
        Account name
        <input value={draft} maxLength={48} readOnly={busy} onChange={(e) => setDraft(e.target.value)} />
      </label>
      <button className="gold" disabled={busy || !label || label === account.label}>
        Save name
      </button>
    </form>
  );
}

export function Accounts({
  state,
  selectAccount,
  done,
  adding,
  first,
  computer,
  offline = false,
  settings,
}: {
  state: Snapshot;
  selectAccount: (account: Account) => void;
  done?: () => void;
  adding?: boolean;
  first: boolean;
  computer?: ReactNode;
  offline?: boolean;
  settings?: { back: Ref<() => boolean>; searching: boolean };
}) {
  const [selected, select] = useState(''),
    [added, remember] = useState<Account>(),
    [step, setStep] = useState<Account['provider'] | 'providers' | undefined>(
      adding ? 'providers' : undefined,
    ),
    [api, setApi] = useState(false),
    [label, name] = useState(''),
    [pending, wait] = useState(false),
    [error, fail] = useState(''),
    [command, show] = useState(''),
    [remove, check] = useState(false),
    [signing, sign] = useState(false);
  const provider = step === 'providers' ? undefined : step;
  const busy = pending || offline;
  const desktop = window.hiveDesktop;
  const remote =
    desktop?.computers && desktop.computer && desktop.computer !== 'local' ? desktop.computer : undefined;
  const embedded = !!settings;
  const body = useRef<HTMLDivElement>(null);
  const returnTo = useRef('');
  // Each host refresh allocates a new array. Only defer actual account changes
  // so unrelated snapshots cannot interrupt navigation with another transition.
  const snapshot = useMemo(() => state.accounts, [JSON.stringify(state.accounts)]);
  const deferred = useDeferredValue(snapshot);
  const accounts = matchMedia('(prefers-reduced-motion: reduce)').matches ? state.accounts : deferred;
  // The add response can precede the account snapshot. Keep the sign-in screen
  // mounted until the host publishes the new profile.
  const current = accounts.find((a) => a.id === selected);
  const item = current ?? added;
  useEffect(() => {
    if (current && added) remember(undefined);
  }, [current, added]);
  const connected = accounts.some((a) => a.connected);
  const back = () =>
    changePanel(() => {
      select('');
      remember(undefined);
      setStep(provider ? 'providers' : undefined);
      setApi(false);
      name('');
      show('');
      sign(false);
      check(false);
      fail('');
    });
  const goBack = () => {
    if (!(item || step)) return false;
    if (!pending) {
      if (remove) changePanel(() => check(false));
      else back();
    }
    return true;
  };
  // Native close requests can also arrive without a key press.
  useImperativeHandle(settings?.back, () => goBack, [item?.id, step, pending, remove]);
  useLayoutEffect(() => {
    const root = body.current;
    if (!root?.getClientRects().length) return;
    if (provider && state.installed.includes(provider)) return; // Account name receives autofocus.
    if (item || provider) {
      root.querySelector<HTMLElement>('h1, h3')?.focus();
    } else if (step || returnTo.current) {
      const rows = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-target]'));
      const target = rows.find((row) => row.dataset.target === returnTo.current);
      (
        target ?? root.querySelector<HTMLButtonElement>(step ? '.connect-row' : '[data-target="add"]')
      )?.focus();
      returnTo.current = step ? 'add' : '';
    }
  }, [item?.id, step]);
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    wait(true);
    if (error) changePanel(() => fail(''));
    try {
      await fn();
    } catch (e) {
      changePanel(() => fail((e as Error).message));
    } finally {
      wait(false);
    }
  };
  const start = async (id: string) => {
    if (remote) {
      const result = await desktop!.computers!.act({ kind: 'sign-in', id: remote, account: id });
      if (!result.ok) throw Error(result.reason);
      changePanel(() => sign(true));
      return;
    }
    if (state.desktopLogin) {
      try {
        await accountAction({ kind: 'login', id });
        changePanel(() => sign(true));
        return;
      } catch {
        /* Offer the terminal route. */
      }
    }
    const instruction = await accountAction({ kind: 'instructions', id });
    changePanel(() => show(instruction));
  };
  const submit = () =>
    void run(async () => {
      if (!provider) return;
      const profile = {
        ...(provider === 'claude' && api && { billing: 'api' as const }),
        provider,
        label: label.trim() || defaultLabel(provider, state.accounts),
      };
      const id = await accountAction({ kind: 'add', ...profile });
      returnTo.current = id;
      changePanel(() => {
        remember({ ...profile, id, connected: false, verified: false });
        select(id);
        setStep(undefined);
      });
      await start(id);
    });
  const signInTarget =
    provider === 'claude' ? (api ? 'Anthropic Console' : 'Claude subscription') : provider && names[provider];
  const title = item?.connected
    ? 'Account details'
    : item?.verified
      ? 'Is this the right account?'
      : item
        ? 'Finish signing in'
        : provider
          ? 'Connect ' + names[provider]
          : step === 'providers'
            ? 'Choose a provider'
            : first && !connected
              ? 'Connect your first account'
              : 'Accounts';
  const Heading = embedded ? 'h3' : 'h1';
  return (
    <ViewTransition default="account-panel">
      <div
        ref={body}
        className={embedded ? 'account-body provider-settings' : 'account-body'}
        onKeyDown={(event) => {
          // Chromium may make repeated dialog cancel events non-cancelable.
          // Consume Escape here while it still belongs to a nested account view.
          if (
            event.key !== 'Escape' ||
            event.nativeEvent.isComposing ||
            !event.currentTarget.contains(event.target as Node) ||
            !goBack()
          )
            return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {item || step ? (
          <button className="previous" onClick={back} disabled={pending}>
            <ArrowLeft size={15} /> {provider ? 'Providers' : 'Accounts'}
          </button>
        ) : (
          !embedded && (
            <div className="setup-mark">
              <span />
              Account setup
            </div>
          )
        )}
        <Heading tabIndex={-1}>
          {settings?.searching && <span>Providers / </span>}
          {title}
        </Heading>
        {computer}
        {item ? (
          <>
            <div className="profile-summary">
              <AccountIcon account={item} />
              <div>
                <b>{item.label}</b>
                <small>{[names[item.provider], item.email].filter(Boolean).join(' · ')}</small>
              </div>
              {accountPlan(item) && <strong data-billing={item.billing}>{accountPlan(item)}</strong>}
            </div>
            {item.mismatch ? (
              <p role="alert">
                The email or billing type doesn’t match. Sign in with the original email and{' '}
                {item.billing === 'api' ? 'Anthropic Console' : 'your subscription'}, or add another account.
              </p>
            ) : item.unconfirmed ? (
              <p role="alert">
                Claude Code didn’t report an email. Hive can’t verify or use this account. Try signing in
                again or use a Claude subscription.
              </p>
            ) : item.connected ? (
              <p>Connected on this machine. Select this account in the model picker.</p>
            ) : item.verified ? (
              <>
                <p>
                  {item.billing === 'api'
                    ? 'Check the email. Using this account costs money per token, billed to your Console organization.'
                    : 'Check the email and any listed plan before confirming.'}
                </p>
                <button
                  className="gold primary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await accountAction({ kind: 'confirm', id: item.id });
                      back();
                      selectAccount({ ...item, connected: true });
                    })
                  }
                >
                  <Check size={17} /> Use this account
                </button>
              </>
            ) : (
              <p>
                {signing
                  ? 'Follow the terminal and browser prompts. Hive checks your sign-in automatically.'
                  : remote
                    ? 'Open a terminal to sign in on this computer.'
                    : 'Sign in with the official CLI on this machine. Your password stays with the provider.'}
              </p>
            )}
            {!item.connected && (
              <>
                {command && (
                  <div className="command">
                    <code>{command}</code>
                    <button
                      aria-label="Copy sign-in command"
                      onClick={() => void navigator.clipboard.writeText(command)}
                    >
                      <Copy size={16} />
                    </button>
                  </div>
                )}
                {remote && !item.verified && (
                  <button
                    className="gold primary"
                    disabled={busy}
                    onClick={() => void run(() => start(item.id))}
                  >
                    Sign in
                  </button>
                )}
                {!item.verified && (
                  <button
                    className={remote ? undefined : 'gold primary'}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await accountAction({ kind: 'verify', id: item.id });
                        changePanel(() => sign(true));
                      })
                    }
                  >
                    <RuntimeText text={pending ? 'Checking…' : 'Check sign-in'} />
                  </button>
                )}
                {(!remote || item.verified) && (
                  <button disabled={busy} onClick={() => void run(() => start(item.id))}>
                    {item.verified ? 'Use another login' : 'Start sign-in again'}
                    <ExternalLink size={14} />
                  </button>
                )}
                {!remote && !command && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const text = await accountAction({ kind: 'instructions', id: item.id });
                        changePanel(() => show(text));
                      })
                    }
                  >
                    {state.desktopLogin ? 'Show manual command' : 'Use terminal'}
                  </button>
                )}
              </>
            )}
            <RenameAccount
              key={item.id}
              account={item}
              busy={busy}
              save={(label) =>
                void run(async () => {
                  await accountAction({ kind: 'rename', id: item.id, label });
                  back();
                })
              }
            />
            {remove ? (
              <div className="remove-account">
                Threads using this account will pause. CLI files stay on this machine.
                <button autoFocus onClick={() => changePanel(() => check(false))}>
                  Keep
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await accountAction({ kind: 'remove', id: item.id });
                      back();
                    })
                  }
                >
                  Disconnect
                </button>
              </div>
            ) : (
              <button className="subtle" onClick={() => changePanel(() => check(true))}>
                <Trash2 size={14} />
                Remove from Hive
              </button>
            )}
          </>
        ) : provider ? (
          <>
            {provider === 'claude' && state.installed.includes(provider) ? (
              <>
                <div className="billing-choice" role="group" aria-label="Claude billing">
                  <button disabled={busy} aria-pressed={!api} onClick={() => setApi(false)}>
                    Claude subscription
                  </button>
                  <button disabled={busy} aria-pressed={api} onClick={() => setApi(true)}>
                    Anthropic Console
                  </button>
                </div>
                <p className="billing-copy" aria-live="polite">
                  <span aria-hidden={api}>
                    Use your Claude subscription. Your terminal login stays separate.
                  </span>
                  <span aria-hidden={!api}>
                    Anthropic bills your Console organization per token, separately from any subscription.
                  </span>
                </p>
              </>
            ) : (
              <p>Use your {names[provider]} subscription account. Your terminal login stays separate.</p>
            )}
            {state.installed.includes(provider) ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
              >
                <label>
                  Account name <small>Optional</small>
                  <input
                    autoFocus
                    value={label}
                    maxLength={48}
                    placeholder="Personal or Work"
                    onChange={(e) => name(e.target.value)}
                  />
                </label>
                <button className="gold primary" disabled={busy} type="submit">
                  <RuntimeText text={pending ? 'Preparing sign-in…' : 'Sign in with ' + signInTarget} />
                  <ArrowRight size={16} />
                </button>
              </form>
            ) : (
              <>
                <p>
                  Install {provider === 'codex' ? 'Codex CLI' : 'Claude Code'} on {state.machine}, then reopen
                  Hive.
                </p>
                <code>
                  {provider === 'codex'
                    ? 'npm install -g @openai/codex'
                    : 'npm install -g @anthropic-ai/claude-code'}
                </code>
              </>
            )}
          </>
        ) : step === 'providers' ? (
          <>
            <p>You can connect more than one account from the same provider.</p>
            <div className="add-providers">
              {(['codex', 'claude'] as const).map((p) => (
                <button
                  className="connect-row"
                  key={p}
                  data-target={p}
                  onClick={() => {
                    returnTo.current = p;
                    changePanel(() => setStep(p));
                  }}
                >
                  <AgentIcon provider={p} />
                  <span>
                    {names[p]}
                    <small>{p === 'codex' ? 'via Codex CLI' : 'via Claude Code'}</small>
                  </span>
                  <ChevronRight size={17} />
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            {!accounts.length && <p>Sign in with ChatGPT or Claude. You can add multiple accounts.</p>}
            {accounts.map((a) => (
              <button
                key={a.id}
                className="connect-row"
                data-target={a.id}
                onClick={() => {
                  returnTo.current = a.id;
                  changePanel(() => select(a.id));
                }}
              >
                <AccountIcon account={a} />
                <span>
                  {a.label}
                  <small>
                    {[names[a.provider], accountPlan(a), a.email, a.connected ? 'Connected' : 'Finish setup']
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </span>
                <AgentIcon provider={a.provider} />
                {embedded ? (
                  <>
                    <span className="manage-label">{a.connected ? 'Manage' : 'Continue'}</span>
                    <ChevronRight size={16} />
                  </>
                ) : a.connected ? (
                  <CircleCheck size={16} color="#397957" />
                ) : (
                  <ChevronRight size={16} />
                )}
              </button>
            ))}
            <button
              className={connected ? 'connect-row add-provider' : 'gold primary'}
              data-target="add"
              onClick={() => changePanel(() => setStep('providers'))}
            >
              <Plus size={17} /> Add provider
            </button>
            {done && (
              <button
                className={first && connected ? 'gold primary' : 'skip'}
                onClick={() => changePanel(done)}
              >
                {first ? (connected ? 'Continue to workspace' : 'Try the local demo') : 'Back to workspace'}
                <ArrowRight size={15} />
              </button>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </ViewTransition>
  );
}
