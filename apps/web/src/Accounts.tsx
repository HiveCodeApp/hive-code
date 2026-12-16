import { apiPath } from './api';
import { accountPlan } from './accountLabel';
import { RuntimeText } from './RuntimeCheck';
import { AccountIcon } from './AccountIcon';
import { useState, useEffect } from 'react';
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
export function Accounts({
  state,
  done,
  first,
}: {
  state: Snapshot;
  done: (account?: Account) => void;
  first: boolean;
}) {
  const [selected, select] = useState(''),
    [provider, choose] = useState<Account['provider']>(),
    [api, setApi] = useState(false),
    [label, name] = useState(''),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [command, show] = useState(''),
    [remove, check] = useState(false),
    [signing, sign] = useState(false);
  const desktop = window.hiveDesktop;
  const remote =
    desktop?.computers && desktop.computer && desktop.computer !== 'local' ? desktop.computer : undefined;
  const item = state.accounts.find((a) => a.id === selected);
  const connected = state.accounts.filter((a) => a.connected);
  const back = () => {
    select('');
    choose(undefined);
    setApi(false);
    name('');
    show('');
    sign(false);
    check(false);
    fail('');
  };
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    wait(true);
    fail('');
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  };
  const start = async (id: string) => {
    if (remote) {
      const result = await desktop!.computers!.act({ kind: 'sign-in', id: remote, account: id });
      if (!result.ok) throw Error(result.reason);
      sign(true);
      return;
    }
    if (state.desktopLogin) {
      try {
        await accountAction({ kind: 'login', id });
        sign(true);
        return;
      } catch {
        /* Offer the terminal route. */
      }
    }
    show(await accountAction({ kind: 'instructions', id }));
  };
  useEffect(() => {
    if (!signing || !selected || item?.verified || item?.mismatch || item?.unconfirmed) return;
    const timer = setTimeout(
      () =>
        void run(async () => {
          await accountAction({ kind: 'verify', id: selected });
        }),
      4000,
    );
    return () => clearTimeout(timer);
  }, [signing, selected, item?.verified, item?.mismatch, item?.unconfirmed, busy]);
  const submit = () =>
    void run(async () => {
      if (!provider) return;
      const id = await accountAction({
        kind: 'add',
        ...(provider === 'claude' && api && { billing: 'api' }),
        provider,
        label:
          label.trim() ||
          names[provider] + ' ' + (state.accounts.filter((a) => a.provider === provider).length + 1),
      });
      select(id);
      choose(undefined);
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
          : first
            ? 'Connect your first account'
            : 'Accounts';
  return (
    <main className="account-screen">
      <div className="account-body">
        {item || provider ? (
          <button className="previous" onClick={back} disabled={busy}>
            <ArrowLeft size={15} /> Accounts
          </button>
        ) : (
          <div className="setup-mark">
            <span />
            Account setup
          </div>
        )}
        <h1>{title}</h1>
        {item ? (
          <>
            <div className="profile-summary">
              <AccountIcon account={item} />
              <div>
                <b>{item.label}</b>
                <small>{item.email || names[item.provider]}</small>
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
                      done({ ...item, connected: true });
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
                        sign(true);
                      })
                    }
                  >
                    {busy ? 'Checking…' : 'Check sign-in'}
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
                      void run(async () => show(await accountAction({ kind: 'instructions', id: item.id })))
                    }
                  >
                    {state.desktopLogin ? 'Show manual command' : 'Use terminal'}
                  </button>
                )}
              </>
            )}
            {remove ? (
              <div className="remove-account">
                Threads using this account will pause. CLI files stay on this machine.
                <button onClick={() => check(false)}>Keep</button>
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
              <button className="subtle" onClick={() => check(true)}>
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
                  <RuntimeText text={busy ? 'Preparing sign-in…' : 'Sign in with ' + signInTarget} />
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
        ) : (
          <>
            {state.accounts.map((a) => (
              <button key={a.id} className="connect-row" onClick={() => select(a.id)}>
                <AccountIcon account={a} />
                <span>
                  {a.label}
                  <small>
                    {names[a.provider]} · {a.billing === 'api' && 'API billing · '}
                    {a.email || 'Finish setup'}
                  </small>
                </span>
                <AgentIcon provider={a.provider} />
                {a.connected ? <CircleCheck size={16} color="#397957" /> : <ChevronRight size={16} />}
              </button>
            ))}
            {(['codex', 'claude'] as const).map((p) => (
              <button className="connect-row" key={p} onClick={() => choose(p)}>
                <AgentIcon provider={p} />
                <span>
                  {state.accounts.length ? 'Add ' : ''}
                  {names[p]}
                  <small>{p === 'codex' ? 'via Codex CLI' : 'via Claude Code'}</small>
                </span>
                {state.accounts.length ? <Plus size={17} /> : <ChevronRight size={17} />}
              </button>
            ))}
            <button className="skip" onClick={() => done()}>
              {first && !connected.length ? 'Try the local demo' : 'Back to workspace'}{' '}
              <ArrowRight size={15} />
            </button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </main>
  );
}
