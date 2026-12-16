import { ChevronDown, ChevronUp } from 'lucide-react';
import { useDeferredValue, useMemo, useState, ViewTransition } from 'react';
import {
  drainageProviders,
  type DrainageProvider,
} from '../../../packages/contracts/src/account-drainage.ts';
import type { Snapshot } from '../../../packages/contracts/src/index.ts';
import { AccountIcon } from './AccountIcon';
import { accountPlan } from './accountLabel';
import { AgentIcon, names } from './Accounts';

export function AccountDrainage({
  state,
  online,
  save,
}: {
  state: Pick<Snapshot, 'accounts' | 'drainage'>;
  online: boolean;
  save: (value: Snapshot['drainage']) => Promise<unknown>;
}) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const disabled = saving || !online;
  // Defer only changes to the list, so unrelated host snapshots never restart its transition.
  const snapshot = useMemo(
    () => ({ accounts: state.accounts, order: state.drainage.order }),
    [JSON.stringify([state.accounts, state.drainage.order])],
  );
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const deferred = useDeferredValue(reduced ? null : snapshot);
  const { accounts, order } = reduced ? snapshot : (deferred ?? snapshot);
  const { enabled } = state.drainage;
  async function change(next: Snapshot['drainage']) {
    if (disabled) return;
    setSaving(true);
    setFailed(false);
    try {
      await save(next);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  function move(provider: DrainageProvider, id: string, offset: number) {
    const ids = [...(state.drainage.order[provider] ?? [])];
    const from = ids.indexOf(id);
    const to = from + offset;
    if (!enabled || from < 0 || to < 0 || to >= ids.length) return;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    void change({ enabled, order: { ...state.drainage.order, [provider]: ids } });
  }
  return (
    <div className="setting thread-default account-drainage">
      <div className="setting-line">
        <b>Account drainage</b>
        <div className="segments" role="group" aria-label="Account drainage" aria-describedby="drainage-hint">
          {[true, false].map((on) => (
            <button
              key={String(on)}
              disabled={disabled}
              aria-pressed={enabled === on}
              onClick={() => on !== enabled && void change({ ...state.drainage, enabled: on })}
            >
              {on ? 'On' : 'Off'}
            </button>
          ))}
        </div>
      </div>
      <p id="drainage-hint">
        Use each account until it reaches its usage limit, then continue on the next one. Off keeps each chat
        on the account you pick.
      </p>
      <div className="save-feedback">
        <small role="alert" hidden={!failed}>
          Couldn’t save account drainage settings. Try again.
        </small>
      </div>
      <ViewTransition default="account-panel">
        <div className="drainage-order" inert={!enabled}>
          {drainageProviders.map((provider) => {
            const ids = order[provider];
            if (!ids?.length) return null;
            return (
              <div key={provider}>
                <h4>
                  <AgentIcon provider={provider} />
                  {names[provider]}
                </h4>
                <ol aria-label={names[provider]}>
                  {ids.map((id, index) => {
                    const account = accounts.find((a) => a.id === id);
                    if (!account) return null;
                    const details = [accountPlan(account), account.email].filter(Boolean).join(' · ');
                    return (
                      <ViewTransition key={id} default="account-panel">
                        <li>
                          <span aria-hidden="true">{index + 1}</span>
                          <AccountIcon account={account} />
                          <div>
                            {account.label}
                            {details && <small>{details}</small>}
                          </div>
                          {ids.length > 1 &&
                            ([-1, 1] as const).map((offset) => {
                              const Icon = offset < 0 ? ChevronUp : ChevronDown;
                              return (
                                <button
                                  key={offset}
                                  aria-label={`Move ${account.label} ${offset < 0 ? 'up' : 'down'}`}
                                  disabled={disabled || !ids[index + offset]}
                                  onClick={() => move(provider, id, offset)}
                                >
                                  <Icon size={16} />
                                </button>
                              );
                            })}
                        </li>
                      </ViewTransition>
                    );
                  })}
                </ol>
              </div>
            );
          })}
        </div>
      </ViewTransition>
    </div>
  );
}
