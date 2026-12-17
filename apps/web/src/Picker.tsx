import { accountLabel, accountPlan } from './accountLabel';
import { accountTarget } from '../../../packages/contracts/src/draft-target.ts';
import { AccountIcon } from './AccountIcon';
import { useEffect, useLayoutEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, Plus, Check, Search, Star, Monitor } from 'lucide-react';
import type { Account, ModelOption, Thread } from '../../../packages/contracts/src/index.ts';
import { names, AgentIcon, accountAction } from './Accounts';
import { byCost, effortLabel, learnModelNames, modelLabel, modelName } from './modelName';
import './picker.css';

const savedFavorites = 'hive.modelFavorites';
function readFavorites(): string[] {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(savedFavorites) || '[]');
    return Array.isArray(values) ? values.filter((key) => typeof key === 'string') : [];
  } catch {
    return [];
  }
}

export function useModelCatalogs(key: string) {
  const [catalogs, setCatalogs] = useState<Record<string, ModelOption[]>>({});
  useEffect(() => {
    if (!key) return;
    let stopped = false;
    const ids = key.split(',');
    async function load() {
      while (!stopped && ids.length) {
        const id = ids.shift()!;
        const data: ModelOption[] = await accountAction({ kind: 'models', id }).catch(() => []);
        learnModelNames(data);
        if (!stopped) setCatalogs((old) => ({ ...old, [id]: data }));
      }
    }
    void load();
    void load();
    return () => {
      stopped = true;
    };
  }, [key]);
  return catalogs;
}

export function selectedModel(list: ModelOption[] | undefined, model: string) {
  if (model) return list?.find((m) => m.id === model);
  const recommended = byCost(list?.filter((m) => m.recommended) ?? []);
  return recommended.find((m) => m.id) ?? recommended[0];
}

const effortKey = (account: Account, id: string) => 'hive.modelEffort.' + account.provider + ':' + id;

export function rememberedEffort(account: Account, option?: ModelOption) {
  if (!option?.efforts?.length) return;
  try {
    const value = localStorage.getItem(effortKey(account, option.id));
    if (value && option.efforts.includes(value)) return value;
  } catch {
    // Storage may be disabled.
  }
}

function useStartingEffort(id: string | undefined, model: string) {
  const [answer, setAnswer] = useState<{ id: string; model: string; level: string | null }>();
  useEffect(() => {
    setAnswer(undefined);
    if (!id) return;
    let stopped = false;
    void accountAction({ kind: 'effort', id, model: model || undefined })
      .then((level) => {
        if (!stopped) setAnswer({ id, model, level });
      })
      .catch(() => {}); // An unavailable provider leaves the name on its own.
    return () => {
      stopped = true;
    };
  }, [id, model]);
  return answer && answer.id === id && answer.model === model ? answer.level : undefined;
}

// Measure the incoming text independently so the tools beside it glide to their new positions.
function ModelText({ className, text }: { className: string; text: string }) {
  const label = useRef<HTMLSpanElement>(null);
  const [current, setCurrent] = useState(text);
  const [previous, setPrevious] = useState('');
  if (current !== text) {
    // A fast answer can arrive while the old level is still fading out.
    setPrevious(current || (previous === text ? '' : previous));
    setCurrent(text);
  }
  useLayoutEffect(() => {
    const node = label.current!;
    const measure = () => {
      node.parentElement!.style.width = node.getBoundingClientRect().width + 'px';
    };
    measure();
    // Hidden and reduced-motion labels never fire animationend.
    const outgoing = node.previousElementSibling;
    if (outgoing && !outgoing.getAnimations().length) setPrevious('');
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text]);
  return (
    <span className={className}>
      {previous && (
        <span key={previous} aria-hidden="true" onAnimationEnd={() => setPrevious('')}>
          {previous}
        </span>
      )}
      <span key={text} ref={label}>
        {text}
      </span>
    </span>
  );
}

export function Picker({
  accounts,
  current,
  list,
  draftEffort,
  needsAccount,
  checkingAccounts,
  model,
  thread,
  choose,
  manage,
}: {
  accounts: Account[];
  current?: Account;
  list?: ModelOption[];
  draftEffort?: string;
  needsAccount: boolean;
  checkingAccounts?: boolean;
  model: string;
  thread?: Thread;
  choose: (a?: Account, m?: string, effort?: string) => Promise<boolean | undefined>;
  manage: (view?: 'add') => void;
}) {
  const [open, toggle] = useState(false),
    [search, filter] = useState(''),
    [expanded, expand] = useState(''),
    [category, select] = useState<Account['provider'] | 'favorites'>(),
    [favorites, setFavorites] = useState(readFavorites),
    [all, showAll] = useState(false),
    [highlight, preview] = useState(''),
    [pending, setPending] = useState<{
      account: Account;
      option: ModelOption;
      model: string;
      level: string;
      saved: boolean;
    }>(),
    [confirm, ask] = useState<{ account: Account; model: string; level?: string; target: string }>();
  // Command receipts and thread snapshots arrive independently. Older snapshots can
  // still describe an earlier stop while the latest change is being saved.
  const saving = useRef<Promise<void> | undefined>(undefined);
  const revision = useRef(0);
  if (
    pending?.saved &&
    (thread?.active ||
      (thread?.accountId === pending.account.id &&
        model === pending.model &&
        thread.effort === pending.level))
  )
    setPending(undefined);
  const ref = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const searchBox = useRef<HTMLInputElement>(null);
  const toggleFavorite = (key: string) => {
    const next = favorites.includes(key) ? favorites.filter((id) => id !== key) : [...favorites, key];
    setFavorites(next);
    try {
      localStorage.setItem(savedFavorites, JSON.stringify(next));
    } catch {
      // Keep favorites usable even when local persistence is disabled.
    }
  };
  const browse = (provider: Account['provider'] | 'favorites') => {
    preview('');
    select(provider);
    filter('');
    showAll(false);
    expand('');
    searchBox.current?.focus();
  };
  const trigger = useRef<HTMLButtonElement>(null);
  const backToModels = () => {
    expand('');
    requestAnimationFrame(() => trigger.current?.focus());
  };
  const choices = accounts.filter(
    (a) =>
      a.connected &&
      !a.mismatch &&
      !a.unconfirmed &&
      (!(thread?.peer || thread?.parent) || a.provider === thread.provider),
  );
  if (
    confirm &&
    (!thread ||
      accountTarget(thread) !== confirm.target ||
      !choices.some(
        (a) =>
          a.id === confirm.account.id &&
          a.provider === confirm.account.provider &&
          a.email === confirm.account.email &&
          a.billing === confirm.account.billing,
      ))
  )
    ask(undefined);
  const providers = [...new Set(choices.map((a) => a.provider))];
  const others = useModelCatalogs(
    open
      ? choices
          .filter((a) => a.id !== current?.id)
          .map((a) => a.id)
          .join(',')
      : '',
  );
  const catalog = (a: Account) => (a.id === current?.id ? list : others[a.id]);
  const explicit = model || thread?.reportedModel;
  const selected = selectedModel(list, explicit || '') ?? selectedModel(list, model);
  const selectedId = pending?.option.id ?? (explicit || selected?.id || '');
  const selectedAccount = pending?.account ?? current;
  const name = pending
    ? modelLabel(pending.option)
    : thread?.reportedModel
      ? modelName(thread.reportedModel)
      : selected
        ? modelLabel(selected)
        : modelName(model);
  const starting = useStartingEffort(
    !checkingAccounts && !needsAccount && !selected?.effort && current?.connected ? current.id : undefined,
    model,
  );
  const chosenEffort = thread ? thread.effort : draftEffort;
  const level =
    !checkingAccounts &&
    current &&
    !needsAccount &&
    name &&
    (pending?.level || thread?.reportedEffort || chosenEffort || selected?.effort || starting);
  const effort = level ? effortLabel(level) : '';
  const close = () => {
    // Outside clicks and Escape can unmount the slider before the browser fires blur.
    ref.current?.querySelector<HTMLElement>('[role=slider]:focus')?.blur();
    preview('');
    toggle(false);
    showAll(false);
    select(undefined);
    filter('');
    expand('');
    ask(undefined);
  };
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirm) ask(undefined);
      else if (expanded) backToModels();
      else {
        close();
        ref.current?.querySelector<HTMLButtonElement>('.model-trigger')?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, expanded, confirm]);
  const apply = (account?: Account, m = '', explicit?: string, stayOpen = false) => {
    const option =
      account &&
      (explicit && account.id === current?.id && m === model ? selected : selectedModel(catalog(account), m));
    const keep = chosenEffort && option?.efforts?.includes(chosenEffort) ? chosenEffort : undefined;
    if (!stayOpen) {
      close();
      ref.current?.querySelector<HTMLButtonElement>('.model-trigger')?.focus();
    }
    const change = ++revision.current;
    setPending(
      thread && explicit && account && option
        ? { account, option, model: m, level: explicit, saved: false }
        : undefined,
    );
    const save = async () => {
      if (change !== revision.current) return;
      const ok = await choose(account, m, explicit ?? keep);
      if (ok !== false && explicit && account && option) {
        try {
          localStorage.setItem(effortKey(account, option.id), explicit);
        } catch {
          // The current choice still works without local storage.
        }
      }
      if (change === revision.current)
        setPending((value) => (ok !== false && value ? { ...value, saved: true } : undefined));
    };
    // The command sender accepts one request at a time. Draft choices are synchronous.
    if (!thread) return void save();
    const request = saving.current ? saving.current.then(save) : save();
    saving.current = request;
    void request.finally(() => {
      if (saving.current === request) saving.current = undefined;
    });
  };
  const pick = (account?: Account, m = '', level?: string) => {
    if (
      thread &&
      account &&
      ((thread.accountId !== account.id &&
        (thread.messages.length || thread.queue.length || thread.lastFailed)) ||
        (thread.schedule && (thread.accountId !== account.id || thread.model !== (m || undefined))))
    ) {
      ask({ account, model: m, level, target: accountTarget(thread) });
      return;
    }
    apply(account, m, level, !!level);
  };
  const rejected =
    thread?.status === 'failed' &&
    thread.messages.at(-1)?.text.match(/['"`]?([a-zA-Z0-9._-]+)['"`]? model is not supported/i)?.[1];
  const models = new Map<string, ModelOption & { key: string; options: Account[] }>();
  for (const a of choices) {
    const list = catalog(a);
    if (!list) continue;
    // A provider's "default" entry is not a model to pick: Settings holds the model a new thread
    // starts with. An account whose list names no model keeps one row, so it can still be chosen.
    const named = list.filter((m) => m.id);
    for (const option of named.length ? named : [{ id: '', name: 'Use CLI default', recommended: false }]) {
      const id = a.provider + ':' + option.id;
      const row = models.get(id) ?? {
        ...option,
        name: modelLabel(option),
        key: id,
        options: [] as Account[],
      };
      if (a.id === current?.id) row.options.unshift(a);
      else row.options.push(a);
      models.set(id, row);
    }
  }
  const query = search.toLowerCase().trim();
  const group =
    category === 'favorites' || (category && providers.includes(category))
      ? category
      : current && providers.includes(current.provider)
        ? current.provider
        : providers[0];
  const rows = byCost(
    [...models.values()].filter((m) => {
      const provider = m.options[0].provider;
      if (query) return (names[provider] + ' ' + m.name + ' ' + m.id).toLowerCase().includes(query);
      return group === 'favorites' ? favorites.includes(m.key) : provider === group;
    }),
    // Favorites and search results span providers: keep each provider's models together.
    (m) => providers.indexOf(m.options[0].provider),
  );
  const visible = all ? rows : rows.slice(0, 7);
  const activeModel = visible.find((m) => m.key === expanded);
  const highlighted = activeModel ?? visible.find((m) => m.key === highlight);
  const target = highlighted?.options[0] ?? selectedAccount;
  const same = target?.id === selectedAccount?.id && (!highlighted || highlighted.id === selectedId);
  const option = same
    ? (pending?.option ?? selected)
    : target && catalog(target)?.find((m) => m.id === highlighted?.id);
  const previewDefault = useStartingEffort(
    open && current && !same && option?.efforts?.length && !option.effort ? target?.id : undefined,
    option?.id ?? '',
  );
  const base = option?.effort ?? (same ? starting : previewDefault);
  const marked = same
    ? level
    : ((chosenEffort && option?.efforts?.includes(chosenEffort)
        ? chosenEffort
        : !thread && target
          ? rememberedEffort(target, option)
          : undefined) ?? base);
  const focusEffort = () =>
    ref.current?.querySelector<HTMLElement>('.reasoning-options:not([aria-hidden]) [role=slider]')?.focus();
  const text = checkingAccounts
    ? 'Checking accounts…'
    : needsAccount
      ? 'Select account'
      : current
        ? name || (list ? 'Model unavailable' : 'Checking model…')
        : 'Local demo';
  const displayName = current?.billing === 'api' ? 'API billing · ' + text : text;
  const description = effort ? displayName + ' ' + effort : displayName;
  const disabled = (a: Account, m: string) => rejected === m && a.id === thread?.accountId;
  const loading = choices.some((a) => !catalog(a));
  return (
    <div ref={ref} className="picker">
      <button
        className="model-trigger"
        disabled={checkingAccounts || !!thread?.active}
        aria-label={'Choose model · ' + description}
        data-tip={
          current
            ? [current.label, description, selectedId || selected?.resolved].filter(Boolean).join(' · ')
            : 'Choose model'
        }
        aria-expanded={open}
        onClick={() => {
          if (open) return close();
          if (!choices.length && thread) return manage();
          toggle(true);
        }}
      >
        {current && <AgentIcon provider={current.provider} />}
        <span className="model-label">
          <ModelText className="model-name" text={displayName} />
          <ModelText className="model-effort" text={effort} />
        </span>
        {current && <AccountIcon account={current} />}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="picker-pop">
          {confirm ? (
            <div className="confirm-switch">
              <b>Use {accountLabel(confirm.account)}?</b>
              <p>
                {thread?.schedule ? (
                  <>
                    Queued and future scheduled prompts and attachments will use{' '}
                    {confirm.account.email || confirm.account.label} with{' '}
                    {confirm.model ? modelName(confirm.model) : 'its default model'}.
                    {thread.accountId !== confirm.account.id &&
                      ' Earlier messages stay here. The new session starts fresh.'}
                  </>
                ) : (
                  <>
                    This starts a new provider session. Previous messages stay in Hive. Queued work and
                    attachments will use {confirm.account.email || confirm.account.label}.
                  </>
                )}
              </p>
              <button onClick={() => ask(undefined)}>Back</button>
              <button
                className="gold"
                onClick={() => {
                  apply(confirm.account, confirm.model, confirm.level);
                }}
              >
                {thread?.schedule && thread.accountId === confirm.account.id
                  ? 'Switch model'
                  : 'Switch account'}
              </button>
            </div>
          ) : (
            <>
              <section className="model-list" aria-label="Models">
                <div className="provider-rail" role="group" aria-label="Model categories">
                  <button
                    aria-label="Favorite models"
                    data-tip="Favorite models"
                    aria-pressed={!query && group === 'favorites'}
                    onClick={() => browse('favorites')}
                  >
                    <Star size={18} fill="currentColor" />
                  </button>
                  {providers.map((provider) => (
                    <button
                      key={provider}
                      aria-label={names[provider] + ' models'}
                      data-tip={names[provider] + ' models'}
                      aria-pressed={!query && group === provider}
                      onClick={() => browse(provider)}
                    >
                      <AgentIcon provider={provider} />
                    </button>
                  ))}
                  <div className="rail-actions">
                    {!thread && (
                      <button aria-label="Local demo" data-tip="Local demo" onClick={() => pick()}>
                        <Monitor size={17} />
                      </button>
                    )}
                    <button
                      aria-label="Add provider"
                      data-tip="Add provider"
                      onClick={() => {
                        close();
                        manage('add');
                      }}
                    >
                      <Plus size={19} />
                    </button>
                  </div>
                </div>
                <div className="model-browser">
                  <label>
                    <Search size={15} />
                    <input
                      autoFocus
                      onFocus={() => preview('')}
                      ref={searchBox}
                      placeholder="Find a model"
                      aria-label="Find a model"
                      value={search}
                      onChange={(e) => {
                        preview('');
                        filter(e.target.value);
                        showAll(false);
                        expand('');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          focusEffort();
                        }
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          ref.current
                            ?.querySelector<HTMLButtonElement>('.pick-model:not(:disabled)')
                            ?.focus();
                        }
                        if (
                          e.key === 'Enter' &&
                          !loading &&
                          rows.length === 1 &&
                          !disabled(rows[0].options[0], rows[0].id)
                        ) {
                          e.preventDefault();
                          pick(rows[0].options[0], rows[0].id);
                        }
                      }}
                    />
                  </label>
                  <div className="catalog" key={query || group}>
                    {visible.map((m) => {
                      const favorite = favorites.includes(m.key),
                        account = m.options[0],
                        selected = selectedAccount?.id === account.id && selectedId === m.id;
                      return (
                        <div key={m.key} className="model-row" data-expanded={expanded === m.key}>
                          <button
                            className="pick-model"
                            aria-pressed={selected}
                            onFocus={(e) => {
                              if (e.currentTarget.matches(':focus-visible')) preview(m.key);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'ArrowLeft') {
                                e.preventDefault();
                                focusEffort();
                              } else if (e.key === 'ArrowRight') {
                                e.currentTarget.parentElement
                                  ?.querySelector<HTMLButtonElement>('.pick-account')
                                  ?.click();
                              } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                                e.preventDefault();
                                const buttons = [
                                  ...ref.current!.querySelectorAll<HTMLButtonElement>(
                                    '.pick-model:not(:disabled)',
                                  ),
                                ];
                                const i = buttons.indexOf(e.currentTarget) + (e.key === 'ArrowUp' ? -1 : 1);
                                if (i < 0) searchBox.current?.focus();
                                else buttons[i]?.focus();
                              }
                            }}
                            data-tip={m.id + ' · ' + account.email}
                            disabled={disabled(account, m.id)}
                            onClick={() => pick(account, m.id)}
                          >
                            <AgentIcon provider={account.provider} />
                            <span>
                              {m.name}
                              {account.billing === 'api' && ' · API billing'}
                            </span>
                            {!selected && disabled(account, m.id) ? (
                              <small>Rejected</small>
                            ) : (
                              <Check size={14} />
                            )}
                          </button>
                          <button
                            className="star-model"
                            aria-label={(favorite ? 'Unfavorite ' : 'Favorite ') + m.name}
                            aria-pressed={favorite}
                            data-tip={favorite ? 'Remove from favorites' : 'Add to favorites'}
                            onClick={() => {
                              toggleFavorite(m.key);
                              if (group === 'favorites' && !query) expand('');
                            }}
                          >
                            <Star size={14} fill={favorite ? 'currentColor' : 'none'} />
                          </button>
                          <button
                            className="pick-account"
                            aria-label={'Choose account for ' + m.name}
                            data-tip={'Using ' + accountLabel(account) + ' · ' + account.email}
                            aria-expanded={expanded === m.key}
                            aria-controls={expanded === m.key ? panelId : undefined}
                            onClick={(e) => {
                              trigger.current = e.currentTarget;
                              expand(expanded === m.key ? '' : m.key);
                            }}
                          >
                            <AccountIcon account={account} />
                            {m.options.length > 1 && <small>+{m.options.length - 1}</small>}
                            <ChevronRight size={13} />
                          </button>
                        </div>
                      );
                    })}
                    {!all && rows.length > 7 && (
                      <button className="more-models" onClick={() => showAll(true)}>
                        Show more
                      </button>
                    )}
                    {loading ? (
                      <p>Checking connected accounts…</p>
                    ) : !rows.length ? (
                      <p>
                        {!choices.length
                          ? 'Connect an account to see available models.'
                          : !query && group === 'favorites'
                            ? 'Star a model to keep it here.'
                            : 'No matching models.'}
                      </p>
                    ) : null}
                    {choices.some((a) => catalog(a)?.length === 0) && (
                      <p>Some model lists are unavailable. CLI defaults are still available.</p>
                    )}
                  </div>
                  <Reasoning
                    option={
                      current && !needsAccount && target && option && !disabled(target, option.id)
                        ? option
                        : undefined
                    }
                    value={marked || undefined}
                    base={base ?? undefined}
                    select={(id) => pick(target, same ? (pending?.model ?? model) : option?.id, id)}
                  />
                </div>
              </section>
              {activeModel && (
                <section
                  key={activeModel.key}
                  className="account-side"
                  aria-label={'Accounts for ' + activeModel.name}
                  id={panelId}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft') backToModels();
                  }}
                >
                  <div className="side-title">
                    <button
                      autoFocus
                      aria-label="Back to models"
                      data-tip="Back to models"
                      onClick={backToModels}
                    >
                      <ArrowLeft size={15} />
                    </button>
                    <strong data-tip={activeModel.name}>{activeModel.name}</strong>
                  </div>
                  <div className="model-accounts">
                    {activeModel.options.map((a) => (
                      <button
                        key={a.id}
                        disabled={disabled(a, activeModel.id)}
                        onClick={() => pick(a, activeModel.id)}
                        data-tip={a.email}
                        aria-pressed={a.id === activeModel.options[0].id}
                      >
                        <AccountIcon account={a} />
                        <span>
                          {a.label}
                          <small>{a.email}</small>
                        </span>
                        {accountPlan(a) && <small className="account-plan">{accountPlan(a)}</small>}
                        {a.id === activeModel.options[0].id && <Check size={15} />}
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

type ReasoningProps = {
  option?: ModelOption;
  value?: string;
  base?: string;
  select: (id: string) => void;
};

function Reasoning(props: ReasoningProps) {
  const { option } = props;
  // A late default must not remount a focused slider.
  const key = option?.efforts?.length ? JSON.stringify([option.id, option.name, option.efforts]) : '';
  const [current, setCurrent] = useState({ key, props });
  const [previous, setPrevious] = useState<typeof current>();
  const exit = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const incoming = useRef<HTMLDivElement>(null);
  if (key !== current.key || props.base !== current.props.base || props.value !== current.props.value) {
    if (key !== current.key) setPrevious(current.key ? current : undefined);
    setCurrent({ key, props });
  }
  useLayoutEffect(() => {
    if (exit.current && !exit.current.getAnimations().length) setPrevious(undefined);
    // Keep the catalogue moving with the footer as levels arrive or disappear.
    const node = incoming.current;
    const measure = () => {
      frame.current!.style.height = (node?.offsetHeight ?? 0) + 'px';
    };
    measure();
    if (!node) return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [key]);
  const content = ({ option, base, value, select }: ReasoningProps) => {
    if (!option?.efforts?.length) return null;
    return (
      <EffortSlider
        model={modelLabel(option)}
        levels={option.efforts}
        base={base}
        value={value}
        select={select}
      />
    );
  };
  return (
    <div className="reasoning" ref={frame}>
      {previous && (
        <div
          className="reasoning-options"
          key={previous.key}
          ref={exit}
          aria-hidden="true"
          inert
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget) setPrevious(undefined);
          }}
        >
          {content(previous.props)}
        </div>
      )}
      {key && (
        <div className="reasoning-options" ref={incoming} key={key}>
          {content(props)}
        </div>
      )}
    </div>
  );
}

function EffortSlider({
  model,
  levels,
  value,
  base,
  select,
}: Omit<ReasoningProps, 'option'> & {
  model: string;
  levels: string[];
}) {
  const [preview, setPreview] = useState<number>();
  const drag = useRef<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const last = levels.length - 1;
  const index = preview ?? (last ? levels.indexOf(value ?? '') : 0);
  const label = index < 0 ? '…' : effortLabel(levels[index]);
  const position = (i: number) => (100 * i) / last + '%';
  const stop = (e: React.PointerEvent<HTMLDivElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(last, Math.round(((e.clientX - left) / width) * last)));
  };
  const cancel = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  useEffect(() => cancel, []);
  const flush = () => {
    if (timer.current === undefined) return;
    cancel();
    setPreview(undefined);
    select(levels[index]);
  };
  return (
    <>
      <div className="reasoning-title">
        <strong>Reasoning</strong>
        <span className="model-label">
          <ModelText className="reasoning-value" text={label} />
        </span>
        <span className="reasoning-model">{model}</span>
      </div>
      {last > 0 && (
        <div
          className="effort-track"
          role="slider"
          tabIndex={0}
          aria-label={'Reasoning for ' + model}
          aria-valuemin={0}
          aria-valuemax={last}
          aria-valuenow={Math.max(0, index)}
          aria-description={base && levels.includes(base) ? 'Default: ' + effortLabel(base) : undefined}
          aria-valuetext={index < 0 ? 'Not set' : label}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            cancel();
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = e.pointerId;
            setPreview(stop(e));
          }}
          onPointerMove={(e) => {
            if (drag.current === e.pointerId) setPreview(stop(e));
          }}
          onPointerUp={(e) => {
            if (drag.current !== e.pointerId) return;
            drag.current = null;
            setPreview(undefined);
            select(levels[stop(e)]);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
            setPreview(undefined);
          }}
          onBlur={flush}
          onKeyDown={(e) => {
            if (drag.current !== null) return;
            let next;
            switch (e.key) {
              case 'Home':
                next = 0;
                break;
              case 'End':
                next = last;
                break;
              case 'ArrowLeft':
              case 'ArrowDown':
                next = Math.max(0, index - 1);
                break;
              case 'ArrowRight':
              case 'ArrowUp':
                next = Math.min(last, index + 1);
                break;
              default:
                return;
            }
            e.preventDefault();
            setPreview(next);
            cancel();
            timer.current = window.setTimeout(() => {
              timer.current = undefined;
              setPreview(undefined);
              select(levels[next]);
            }, 350);
          }}
        >
          <div className="effort-fill" style={{ width: position(Math.max(0, index)) }} />
          {levels.map((id, i) => (
            <span className="effort-tick" key={id} style={{ left: position(i) }} data-default={id === base}>
              <small
                hidden={id !== base}
                style={{ translate: i === 0 ? '0' : i === last ? '-100%' : '-50%' }}
              >
                Default
              </small>
            </span>
          ))}
          <span className="effort-thumb" hidden={index < 0} style={{ left: position(Math.max(0, index)) }} />
        </div>
      )}
    </>
  );
}
