const word = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// A trailing date stamp or "latest" says which snapshot, not which model.
const snapshot = /-(?:\d{8}|\d{4}-\d{2}-\d{2}|latest)$/;

function parts(id: string) {
  const context = id.match(/\[(\d+[km])\]$/i);
  return {
    base: (context ? id.slice(0, context.index) : id).replace(snapshot, ''),
    suffix: context ? ' · ' + context[1].toUpperCase() : '',
  };
}

/** The name of an id whose own text gives the family and the version, such as `claude-fable-5-2`. */
function shaped(id: string): string | undefined {
  const { base, suffix } = parts(id);

  // claude-fable-5-2, claude-opus-5, and the older claude-3-5-sonnet order.
  const claude =
    base.match(/^claude-(?<family>[a-z]+)-(?<major>\d{1,2})(?:-(?<minor>\d{1,2}))?$/) ??
    base.match(/^claude-(?<major>\d{1,2})(?:-(?<minor>\d{1,2}))?-(?<family>[a-z]+)$/);
  if (claude?.groups) {
    const { family, major, minor } = claude.groups;
    return word(family) + ' ' + major + (minor ? '.' + minor : '') + suffix;
  }

  // gpt-6.3-astra, gpt-6-luna, gpt-5.1-codex-max.
  const gpt = base.match(/^gpt-(?<version>\d+(?:\.\d+)?)-(?<family>[a-z]+)(?<rest>(?:-[a-z0-9]+)*)$/);
  if (gpt?.groups) {
    const { version, family, rest } = gpt.groups;
    const extra = rest ? ' ' + rest.slice(1).split('-').map(word).join(' ') : '';
    return word(family) + ' ' + version + extra + suffix;
  }
}

/** The name for text that carries no version of its own: a short alias is capitalised. */
function plain(text: string): string {
  const { base, suffix } = parts(text);
  return /^[a-z]{3,}$/.test(base) ? word(base) + suffix : text;
}

// A provider's short alias, such as Claude's `fable`, names a family and not a version. Only the
// provider's model list says which version it is today, so the names it gives are kept here: the
// last ones seen are saved on the device, and `current` holds the ids a list confirmed this session.
const savedNames = 'hive.modelNames';
const learned = new Map<string, string>();
const current = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
try {
  const saved: unknown = JSON.parse(globalThis.localStorage?.getItem(savedNames) || '{}');
  if (saved && typeof saved === 'object')
    for (const [id, name] of Object.entries(saved).slice(0, 200))
      if (typeof name === 'string' && name && name.length <= 120) learned.set(id, name);
} catch {
  // A device with no saved names learns them from the next model list.
}

type CatalogName = { id: string; name: string; resolved?: string };

/** Keep the names a provider's model list gives its aliases. Call it with each list that loads. */
export function learnModelNames(options: CatalogName[]) {
  let changed = false;
  for (const option of options) {
    if (!option.id || shaped(option.id)) continue;
    const name = modelLabel(option);
    if (!current.has(option.id) || learned.get(option.id) !== name) changed = true;
    current.add(option.id);
    learned.set(option.id, name);
  }
  if (!changed) return;
  version++;
  try {
    globalThis.localStorage?.setItem(
      savedNames,
      JSON.stringify(Object.fromEntries([...learned].slice(-200))),
    );
  } catch {
    // The names still hold for this session.
  }
  for (const listener of listeners) listener();
}

/** False for an alias that no model list has named this session: its list should be loaded. */
export function modelNameIsCurrent(id: string): boolean {
  return !!shaped(id) || current.has(id) || current.has(parts(id).base);
}

export function subscribeModelNames(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const modelNamesVersion = () => version;

/**
 * The name a person reads for a provider's model id: `claude-fable-5-2` is "Fable 5.2" and
 * `gpt-6.3-astra` is "Astra 6.3". An alias such as `fable` takes the name its provider's model list
 * gave it ("Fable 5.2"), and reads as "Fable" until a list has. Display only. Stored values, option
 * values and anything sent to a provider keep the id. An id that fits no known shape, and a name
 * that is already written for people, comes back unchanged.
 */
export function modelName(id: string): string {
  const fromShape = shaped(id);
  if (fromShape) return fromShape;
  const exact = learned.get(id);
  if (exact) return exact;
  const { base, suffix } = parts(id);
  const family = suffix && learned.get(base);
  return family ? family + suffix : plain(id);
}

/**
 * Prefer the concrete model behind an alias. Otherwise the id decides when it has a known shape, so a provider's own
 * spelling ("GPT-6.3-Astra") reads the same as everywhere else. Otherwise the catalog's name stands.
 */
export function modelLabel(option: CatalogName): string {
  if (option.resolved) return modelName(option.resolved);
  const name = (option.id && shaped(option.id)) || shaped(option.name) || plain(option.name);
  // A sparse list may omit a version that a previous list supplied.
  const previous = learned.get(option.id);
  return previous && /\b\d/.test(previous) && !/\b\d/.test(name) ? previous : name;
}

export function effortLabel(id: string): string {
  return id === 'xhigh' ? 'Extra High' : word(id);
}

// Price tiers, dearest first, from each provider's published per-token prices (checked 2026-12-14):
// Fable and Astra, then Opus, then Sonnet and Sol, then Terra, then Haiku and Luna. A family is a
// steadier key than a price: an older version can cost more than the current one of its family.
const tiers = [['fable', 'mythos', 'astra'], ['opus'], ['sonnet', 'sol'], ['terra'], ['haiku', 'luna']];

function cost(option: { id: string; name: string }) {
  const label = modelLabel(option).toLowerCase();
  for (const [tier, families] of tiers.entries())
    for (const family of families) {
      const found = label.match(new RegExp('(?:^|[^a-z])' + family + '(?: (\\d+(?:\\.\\d+)?))?(?![a-z])'));
      if (found) return { tier, family, version: Number(found[1] ?? 0) };
    }
  return { tier: tiers.length, family: '', version: 0 };
}

/**
 * A model list in rounds, each most expensive first: the newest version of every family (Fable 5.2,
 * Opus 5.5, Sonnet 5.5, Haiku 5.5), then the one before it of every family (Fable 5.1, Opus 5, …),
 * and so on, so two versions of one family never sit together while another family has a model to
 * put between them. A model of no known family keeps its place after the others. A list that mixes
 * providers passes `group`, the place of each model's provider, and stays one provider after another.
 */
export function byCost<T extends { id: string; name: string }>(
  list: T[],
  group?: (option: T) => number,
): T[] {
  const entries = list.map((option, index) => ({
    option,
    index,
    group: group?.(option) ?? 0,
    ...cost(option),
  }));
  // The versions of each family in one provider's part of the list, newest first.
  const versions = new Map<string, number[]>();
  for (const entry of entries) {
    if (!entry.family) continue;
    const key = entry.group + ':' + entry.family;
    const seen = versions.get(key) ?? [];
    if (!seen.includes(entry.version)) seen.push(entry.version);
    versions.set(
      key,
      seen.sort((a, b) => b - a),
    );
  }
  const round = (entry: (typeof entries)[number]) =>
    entry.family
      ? versions.get(entry.group + ':' + entry.family)!.indexOf(entry.version)
      : Number.MAX_SAFE_INTEGER;
  return entries
    .sort((a, b) => a.group - b.group || round(a) - round(b) || a.tier - b.tier || a.index - b.index)
    .map((entry) => entry.option);
}
