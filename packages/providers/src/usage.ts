import { dict, list, redact, str, type ProviderUsage } from './types.ts';

type Windows = NonNullable<ProviderUsage['windows']>;
type Counts = { input: number; output: number; cached?: number; cacheWrite?: number; cacheWrite1h?: number };
const count = (x: unknown): x is number => Number.isSafeInteger(x) && Number(x) >= 0;
const percent = (x: unknown): x is number => typeof x === 'number' && x >= 0 && x <= 100;

function reset(seconds: unknown) {
  if (!count(seconds) || seconds === 0 || seconds > 253402300799) return {};
  return { resetsAt: seconds * 1000 };
}

function duration(minutes: unknown, fallback: string) {
  if (!count(minutes) || !minutes || minutes > 525600) return fallback;
  if (minutes % 1440 === 0) return minutes / 1440 + 'd';
  if (minutes % 60 === 0) return minutes / 60 + 'h';
  return minutes + 'm';
}

/** Accept both account/rateLimits/read results and sparse account/rateLimits/updated params. */
export function codexWindows(response: unknown): Windows {
  const body = dict(response);
  const buckets = dict(body?.rateLimitsByLimitId);
  const windows = new Map<string, Windows[number]>();
  function add(bucket: unknown, id = 'codex') {
    const snapshot = dict(bucket);
    if (!snapshot) return;
    const key = str(snapshot.limitId) || id;
    if (
      !/^[a-z0-9][a-z0-9._-]{0,31}$/i.test(key) ||
      redact(key) !== key ||
      /^(?:sk-|gh[pousr]_|github_pat_|eyJ)/i.test(key)
    )
      return;
    const prefix = key === 'codex' ? '' : key + ' ';
    for (const slot of ['primary', 'secondary'] as const) {
      const window = dict(snapshot[slot]);
      if (!window || !percent(window.usedPercent)) continue;
      const label =
        prefix + duration(window.windowDurationMins, slot === 'primary' ? 'Primary' : 'Secondary');
      windows.set(label, { label, usedPercent: window.usedPercent, ...reset(window.resetsAt) });
    }
  }
  add(body?.rateLimits);
  for (const [key, value] of Object.entries(buckets ?? {}).slice(0, 16)) add(value, key);
  return [...windows.values()];
}

const labels = new Map([
  ['five_hour', '5h'],
  ['seven_day', '7d'],
  ['seven_day_fable', '7d Fable'],
  ['seven_day_haiku', '7d Haiku'],
  ['seven_day_opus', '7d Opus'],
  ['seven_day_sonnet', '7d Sonnet'],
  ['seven_day_overage_included', '7d Overage'],
  ['overage', 'Overage'],
]);

// get_usage reports percentages and ISO reset times. Turn events below use fractions and seconds.
export function claudeUsageWindows(raw: unknown): Windows {
  const data = dict(raw);
  if (!data) return [];
  const windows = new Map<string, Windows[number]>();
  function add(key: string, raw: unknown) {
    const row = dict(raw);
    const label = labels.get(key);
    if (!row || !label) return;
    const rounded = row.utilization ?? row.percent;
    // A blocked account can still report a precise reading just under 100%.
    const usedPercent =
      rounded !== 100 && percent(row.utilization_precise) ? row.utilization_precise : rounded;
    if (!percent(usedPercent)) return;
    const at = str(row.resets_at);
    const resetTime = at && /^\d{4}-\d\d-\d\dT/.test(at) ? reset(Math.floor(Date.parse(at) / 1000)) : {};
    windows.set(label, { label, usedPercent, ...resetTime });
  }
  for (const entry of list(data.limits).slice(0, 32)) {
    const row = dict(entry);
    if (row?.kind === 'session') add('five_hour', row);
    if (row?.kind === 'weekly_all') add('seven_day', row);
    if (row?.kind === 'weekly_scoped') {
      const model = dict(dict(row.scope)?.model);
      add('seven_day_' + str(model?.display_name)?.toLowerCase(), row);
    }
  }
  for (const key of labels.keys()) add(key, data[key]);
  for (const entry of list(data.model_scoped).slice(0, 32))
    add('seven_day_' + str(dict(entry)?.display_name)?.toLowerCase(), entry);
  return [...windows.values()];
}

export function claudeWindows(info: unknown): Windows {
  const limit = dict(info);
  if (!limit) return [];
  const windows: Windows = [];
  const label = labels.get(str(limit.rateLimitType) ?? '') ?? 'Account';
  const add = (name: string, status: unknown, at: unknown, utilization?: unknown) => {
    if (status !== 'allowed' && status !== 'allowed_warning' && status !== 'rejected') return;
    // A status by itself never implies a numerical balance.
    const used =
      percent(utilization) && utilization <= 1 ? { usedPercent: Math.round(utilization * 10000) / 100 } : {};
    windows.push({ label: name, status, ...reset(at), ...used });
  };
  add(label, limit.status, limit.resetsAt, limit.utilization);
  if (label !== 'Overage') add('Overage', limit.overageStatus, limit.overageResetsAt);
  return windows;
}

function codexCounts(raw: unknown): Counts | undefined {
  const value = dict(raw);
  if (!value || !count(value.inputTokens) || !count(value.outputTokens)) return;
  const cached = value.cachedInputTokens;
  if (cached != null && (!count(cached) || cached > value.inputTokens)) return;
  // Both cached input and reasoning output are already included in the respective counts.
  return { input: value.inputTokens, output: value.outputTokens, ...(count(cached) ? { cached } : {}) };
}

function addCounts(previous: Counts | undefined, next: Counts): Counts | undefined {
  if (!previous) return next;
  const input = previous.input + next.input,
    output = previous.output + next.output;
  if (!count(input) || !count(output)) return;
  const result: Counts = { input, output };
  // A sparse result must not erase cache readings from the rest of the turn.
  for (const key of ['cached', 'cacheWrite', 'cacheWrite1h'] as const) {
    if (previous[key] !== undefined || next[key] !== undefined)
      result[key] = (previous[key] ?? 0) + (next[key] ?? 0);
  }
  return result;
}

export function codexContext(raw: unknown): ProviderUsage | undefined {
  const usage = dict(raw);
  const last = dict(usage?.last);
  const counts = codexCounts(last);
  const used = last?.totalTokens ?? (counts && counts.input + counts.output);
  const limit = usage?.modelContextWindow;
  if (count(used) && count(limit) && limit > 0) return { type: 'usage', context: { used, limit } };
}

/** A Claude result sums multiple calls. Only the latest assistant message
 * measures the current context. Match its model to the result for capacity. */
export function claudeContext(
  raw: unknown,
  model: string | undefined,
  models?: unknown,
): ProviderUsage | undefined {
  const usage = dict(raw);
  if (!usage || !model || !count(usage.input_tokens)) return;
  const parts = [
    usage.input_tokens,
    usage.cache_read_input_tokens ?? 0,
    usage.cache_creation_input_tokens ?? 0,
    usage.output_tokens ?? 0,
  ];
  if (!parts.every(count)) return;
  const used = parts.reduce((a, b) => a + b, 0);
  const limit = dict(dict(models)?.[model])?.contextWindow;
  if (count(used))
    return {
      type: 'usage',
      context: { used, model: redact(model).slice(0, 200), ...(count(limit) && limit > 0 ? { limit } : {}) },
    };
}

/** Codex total spans the whole thread, including turns before a resume.
 * Only add a last-model-call reading when the thread counter advances. */
export function codexTurnUsage() {
  let previous: Counts | undefined, turn: Counts | undefined;
  return (tokenUsage: unknown, restored = false): ProviderUsage | undefined => {
    const usage = dict(tokenUsage);
    const total = codexCounts(usage?.total);
    // A quota update can re-emit the latest model reading under a new turn ID.
    // Remember the restored total before starting, but never add it to this turn.
    if (restored) {
      if (total && !turn) previous = total;
      return;
    }
    const last = codexCounts(usage?.last);
    if (!last || !total || last.input > total.input || last.output > total.output) return;
    if (
      previous &&
      (total.input < previous.input ||
        total.output < previous.output ||
        (total.input === previous.input && total.output === previous.output))
    )
      return;
    const next = addCounts(turn, last);
    if (!next || next.input > total.input || next.output > total.output) return;
    previous = total;
    turn = next;
    return { type: 'usage', ...turn };
  };
}

/** In stream-json mode, each result.usage covers one top-level prompt.
 * Steers may generate additional results. modelUsage includes prior sessions. */
export function claudeTurnUsage() {
  const seen = new Set<string>();
  let turn: Counts | undefined;
  return (message: unknown): ProviderUsage | undefined => {
    const body = dict(message);
    if (body?.type !== 'result' || body.parent_tool_use_id != null) return;
    const id = str(body.uuid);
    if (id && seen.has(id)) return;
    const usage = dict(body.usage);
    if (!usage || !count(usage.input_tokens) || !count(usage.output_tokens)) return;
    const cached = usage.cache_read_input_tokens;
    const created = usage.cache_creation_input_tokens;
    if ((cached != null && !count(cached)) || (created != null && !count(created))) return;
    const input = usage.input_tokens + (count(cached) ? cached : 0) + (count(created) ? created : 0);
    if (!count(input)) return;
    const longWrite = dict(usage.cache_creation)?.ephemeral_1h_input_tokens;
    const next = addCounts(turn, {
      input,
      output: usage.output_tokens,
      ...(count(cached) ? { cached } : {}),
      ...(count(created) ? { cacheWrite: created } : {}),
      ...(count(longWrite) && count(created) && longWrite <= created ? { cacheWrite1h: longWrite } : {}),
    });
    if (!next) return;
    if (id) seen.add(id);
    turn = next;
    return { type: 'usage', ...turn };
  };
}
