import type { AccountUsage, Thread, UsageCounts, UsageDay, UsageWindow } from '../../contracts/src/index.ts';
import type { ProviderEvent } from '../../providers/src/index.ts';
import { redact } from '../../providers/src/types.ts';

type Reading = Extract<ProviderEvent, { type: 'usage' }>;
const day = (time: number) => new Date(time).toISOString().slice(0, 10);
const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// Each project has a separate database. Keep one compact rolling record per
// profile. Never put raw provider messages, model replies or credentials here.
export function recentUsage(account: AccountUsage, now: number): AccountUsage {
  const from = day(now - 29 * 86400000),
    today = day(now);
  return {
    ...account,
    days: account.days.filter((d) => d.date >= from && d.date <= today),
    windows: account.windows.filter((w) => day(w.updatedAt) >= from && w.updatedAt <= now),
  };
}

export function windowReading(window: Omit<UsageWindow, 'updatedAt'>, now: number) {
  const { label, usedPercent, resetsAt, status } = window;
  if (
    !/^[a-z0-9][a-z0-9 ._-]{0,63}$/i.test(label) ||
    /(?:^| )(?:sk-|gh[pousr]_|github_pat_|bearer |eyJ)/i.test(label)
  )
    return;
  const result: UsageWindow = { label, updatedAt: now };
  if (typeof usedPercent === 'number' && usedPercent >= 0 && usedPercent <= 100)
    result.usedPercent = usedPercent;
  if (count(resetsAt) && resetsAt > 0 && resetsAt <= 8640000000000000) result.resetsAt = resetsAt;
  if (status === 'allowed' || status === 'allowed_warning' || status === 'rejected') result.status = status;
  if (result.usedPercent !== undefined || result.resetsAt || result.status) return result;
}

export function validUsageModel(model: string) {
  return (
    /^[a-z0-9][a-z0-9._:@/\[\]-]{0,199}$/i.test(model) &&
    !/^(?:sk-|gh[pousr]_|github_pat_|eyJ)/i.test(model) &&
    redact(model) === model
  );
}

function addCounts(target: UsageCounts, delta: UsageCounts) {
  target.input += delta.input;
  target.output += delta.output;
  target.cached += delta.cached;
  if (delta.cacheWrite !== undefined) target.cacheWrite = (target.cacheWrite ?? 0) + delta.cacheWrite;
  if (delta.cacheWrite1h !== undefined) target.cacheWrite1h = (target.cacheWrite1h ?? 0) + delta.cacheWrite1h;
  target.turns += delta.turns;
}

function addModel(daily: UsageDay, model: string, delta: UsageCounts) {
  const models = (daily.models ??= []);
  const existing = models.find((m) => m.model === model);
  if (existing) addCounts(existing, delta);
  else models.push({ model, ...delta });
}

// Project counters are disjoint. Quota windows span the whole account, so
// only the newest reading for each label applies, even if it has just reset.
export function combineUsage(records: AccountUsage[], now: number) {
  const accounts = new Map<string, AccountUsage>();
  for (const record of records) {
    const { provider, accountId, days, windows } = recentUsage(record, now);
    if (!days.length && !windows.length) continue;
    const key = provider + ':' + accountId;
    let account = accounts.get(key);
    if (!account) {
      account = { provider, accountId, days: [], windows: [] };
      accounts.set(key, account);
    }
    for (const source of days) {
      let daily = account.days.find((d) => d.date === source.date);
      if (!daily) {
        daily = { date: source.date, input: 0, output: 0, cached: 0, turns: 0 };
        account.days.push(daily);
      }
      addCounts(daily, source);
      for (const model of source.models ?? []) addModel(daily, model.model, model);
    }
    for (const window of windows) {
      const index = account.windows.findIndex((w) => w.label === window.label);
      if (index === -1) account.windows.push(window);
      else if (account.windows[index].updatedAt < window.updatedAt) account.windows[index] = window;
    }
  }
  return [...accounts.values()];
}

// An invocation is a billable attempt, even when quota exhaustion later puts
// its work item back on the queue. Counters within an invocation are cumulative.
export function trackTurn(thread: Thread) {
  const { provider, accountId } = thread;
  if (provider === 'demo' || !accountId) return;
  let firstDate: string | undefined;
  const previous = { input: 0, output: 0, cached: 0, cacheWrite: 0, cacheWrite1h: 0 };
  return (event: Reading, now: number, saved?: AccountUsage): AccountUsage | undefined => {
    const usage: AccountUsage = saved
      ? recentUsage(saved, now)
      : { accountId, provider, days: [], windows: [] };
    let changed = false;
    for (const raw of (event.windows ?? []).slice(0, 16)) {
      const next = windowReading(raw, now);
      if (!next) continue;
      usage.windows = [next, ...usage.windows.filter((w) => w.label !== next.label)].slice(0, 16);
      changed = true;
    }

    if (count(event.input) || count(event.output) || (firstDate && count(event.cached))) {
      const input = Math.max(previous.input, count(event.input) ? event.input : 0);
      const output = Math.max(previous.output, count(event.output) ? event.output : 0);
      // Cache categories are disjoint subsets of the cumulative input.
      const cached = Math.max(
        previous.cached,
        count(event.cached) && event.cached <= input - previous.cacheWrite ? event.cached : 0,
      );
      const cacheWrite = Math.max(
        previous.cacheWrite,
        count(event.cacheWrite) && event.cacheWrite <= input - cached ? event.cacheWrite : 0,
      );
      const cacheWrite1h = Math.max(
        previous.cacheWrite1h,
        count(event.cacheWrite1h) && event.cacheWrite1h <= cacheWrite ? event.cacheWrite1h : 0,
      );
      if (
        !firstDate ||
        input > previous.input ||
        output > previous.output ||
        cached > previous.cached ||
        cacheWrite > previous.cacheWrite ||
        cacheWrite1h > previous.cacheWrite1h
      ) {
        const date = firstDate ?? day(now);
        let daily = usage.days.find((d) => d.date === date);
        if (!daily) {
          daily = { date, input: 0, output: 0, cached: 0, turns: 0 };
          usage.days.push(daily);
        }
        const delta = {
          turns: firstDate ? 0 : 1,
          input: input - previous.input,
          output: output - previous.output,
          cached: cached - previous.cached,
          ...(cacheWrite > previous.cacheWrite ? { cacheWrite: cacheWrite - previous.cacheWrite } : {}),
          ...(cacheWrite1h > previous.cacheWrite1h
            ? { cacheWrite1h: cacheWrite1h - previous.cacheWrite1h }
            : {}),
        };
        addCounts(daily, delta);
        // Credit the turn once, and only the new tokens after a reroute.
        // Never infer missing history from the thread's current selection.
        const model = event.model ?? thread.model;
        if (
          model &&
          validUsageModel(model) &&
          ((daily.models?.length ?? 0) < 64 || daily.models?.some((m) => m.model === model))
        ) {
          addModel(daily, model, delta);
        }
        firstDate = date;
        Object.assign(previous, { input, output, cached, cacheWrite, cacheWrite1h });
        changed = true;
      }
    }
    return changed ? recentUsage(usage, now) : undefined;
  };
}
