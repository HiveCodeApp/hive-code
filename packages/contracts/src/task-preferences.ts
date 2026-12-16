import { z } from 'zod';
import type { Provider } from './index.ts';

export const taskKinds = ['code', 'debug', 'review', 'tests', 'writing', 'research', 'general'] as const;
export type TaskKind = (typeof taskKinds)[number];
export const taskKindLabels: Record<TaskKind, string> = {
  code: 'Code',
  debug: 'Debug',
  review: 'Review',
  tests: 'Tests',
  writing: 'Writing',
  research: 'Research',
  general: 'General',
};

export const taskPreferenceLimits = { keywords: 8, keyword: 64 } as const;
const keyword = z
  .string()
  .max(taskPreferenceLimits.keyword)
  .regex(/^[^\p{Cc}\p{Cf}\u2028\u2029]+$/u)
  .trim()
  .min(1);
const rule = z.strictObject({
  kind: z.enum(taskKinds),
  provider: z.enum(['codex', 'claude']),
  // Match the model IDs accepted by create commands and provider discovery.
  model: z.string().regex(/^[A-Za-z0-9][.a-zA-Z0-9_:/-]{0,95}$/),
  keywords: z.array(keyword).max(taskPreferenceLimits.keywords).optional(),
});
export const taskPreferencesSchema = z.strictObject({
  version: z.number().int().nonnegative(),
  enabled: z.boolean(),
  rules: z
    .array(rule)
    .max(taskKinds.length * 2)
    .refine(
      (rules) => new Set(rules.map(({ provider, kind }) => provider + ':' + kind)).size === rules.length,
      'Choose at most one model per task and provider.',
    ),
});
export type TaskPreferences = z.infer<typeof taskPreferencesSchema>;

// Ignore quoted examples and pasted code, including an unfinished fence while typing.
function requestText(prompt: string) {
  return prompt
    .slice(0, 32000)
    .replace(/(```|~~~)[\s\S]*?(?:\1|$)/g, '\n')
    .replace(/^[ \t]*(?:>|\/\/|[\w$.]+\(|(?:const|let|var|function|class|def|import)\s).*$/gm, '')
    .trim()
    .toLowerCase();
}

const actions: [TaskKind, RegExp][] = [
  ['review', /^(?:review|audit|critique|inspect|code review|check for (?:bugs|regressions))\b/],
  ['debug', /^(?:debug|fix|diagnose|troubleshoot|reproduce|find the (?:bug|root cause))\b/],
  ['research', /^(?:research|compare|look up|search for|find (?:sources|references|papers)|fact[- ]check)\b/],
  ['writing', /^(?:draft|proofread|rewrite|edit|summari[sz]e|translate|document|polish)\b/],
  ['code', /^(?:implement|refactor|code|port|build|optimi[sz]e|program|scaffold)\b/],
];
const targets: [TaskKind, RegExp][] = [
  ['tests', /\b(?:tests?|specs?|coverage|pytest|vitest|jest)\b/],
  ['writing', /\b(?:email|docs?|documentation|readme|article|report|guide|post|release notes)\b/],
  [
    'code',
    /\b(?:script|function|code|api|component|feature|class|endpoint|app|parser|plugin|page|utility|module|widget|cli)\b/,
  ],
];

// Prefer the requested action over incidental subjects, e.g. "review this bug fix".
function infer(text: string): TaskKind {
  for (const line of text.split(/\n|[.!?]\s+/)) {
    const task = line
      .trim()
      .replace(/^(?:(?:please|can|could|would|will|you|help|me|i|need|want|to|just|kindly)[, ]+)+/, '');
    if (!task) continue;
    for (const [kind, action] of actions) if (action.test(task)) return kind;
    // "Write a script to run tests" and "write tests for the script" have different targets.
    if (/^(?:write|create|add|run|rerun|generate|extend|update|make|execute)\b/.test(task)) {
      let first = Infinity;
      let result: TaskKind = /^write\b/.test(task) ? 'writing' : 'general';
      for (const [kind, target] of targets) {
        const index = task.search(target);
        if (index >= 0 && index < first) {
          first = index;
          result = kind;
        }
      }
      return result;
    }
    if (/\b(?:fail(?:s|ing|ed)?|crash(?:es|ed|ing)?|stack trace|traceback)\b/.test(task)) return 'debug';
    if (/^(?:why|how|investigate)\b.*\b(?:broken|bug|error|exception|hangs?|timeout)\b/.test(task))
      return 'debug';
    if (/^(?:tests?|pytest|vitest|jest)\b/.test(task)) return 'tests';
  }
  return 'general';
}

export function classifyTask(prompt: string): TaskKind {
  return infer(requestText(prompt));
}

export function suggestModel(
  prompt: string,
  provider: Provider,
  available: readonly string[],
  prefs: TaskPreferences,
): { kind: TaskKind; model: string } | undefined {
  if (!prefs.enabled || provider === 'demo' || !available.length) return;
  const text = requestText(prompt);
  if (!text) return;
  const rules = prefs.rules.filter((rule) => rule.provider === provider);
  // First literal match wins. An unavailable preference never silently falls through.
  const override = rules.find((rule) => rule.keywords?.some((word) => text.includes(word.toLowerCase())));
  const kind = override?.kind ?? infer(text);
  const match = override ?? rules.find((rule) => rule.kind === kind);
  if (match?.model && available.includes(match.model)) return { kind, model: match.model };
}
