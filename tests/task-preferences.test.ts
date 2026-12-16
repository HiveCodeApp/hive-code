import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyTask,
  suggestModel,
  taskKindLabels,
  taskKinds,
  taskPreferenceLimits,
  taskPreferencesSchema,
  type TaskKind,
  type TaskPreferences,
} from '../packages/contracts/src/task-preferences.ts';

const code = { kind: 'code', provider: 'codex', model: 'gpt-6.3-astra' } as const;
const prefs: TaskPreferences = {
  version: 0,
  enabled: true,
  rules: [
    code,
    { kind: 'code', provider: 'claude', model: 'opus' },
    { kind: 'review', provider: 'claude', model: 'sonnet', keywords: ['handoff'] },
    { kind: 'research', provider: 'codex', model: 'lab/v1:fast_2', keywords: ['HandOff', 'a.*b'] },
    { kind: 'writing', provider: 'codex', model: 'writer', keywords: ['handoff'] },
  ],
};

test('classification favors the requested action and its first target', () => {
  const cases: [string, TaskKind][] = [
    ['Can you please refactor the renderer?', 'code'],
    ['Write a Python script to run tests', 'code'],
    ['Write integration tests for that script', 'tests'],
    ['Run the Vitest suite', 'tests'],
    ['Fix the failing tests', 'debug'],
    ['Why does it crash when I sign in?', 'debug'],
    ['How can I fix this error?', 'debug'],
    ['Review this bug fix and its tests', 'review'],
    ['Please audit the new endpoint', 'review'],
    ['Draft release notes for this fix', 'writing'],
    ['Write an email about failed tests', 'writing'],
    ['Compare two testing libraries', 'research'],
    ['Look up references for the review', 'research'],
    ['What should we do next?', 'general'],
    ['Show the preview and the latest contest results', 'general'],
    ['', 'general'],
  ];
  for (const [prompt, kind] of cases) assert.equal(classifyTask(prompt), kind, prompt);
  assert.deepEqual(Object.keys(taskKindLabels), [...taskKinds]);
});

test('pasted code and quoted examples do not supply actions or keyword overrides', () => {
  const pasted = '> Review this\n```ts\nfix("handoff")\n```\n~~~\ntest()\n~~~\nconst label = "handoff";';
  assert.equal(classifyTask(pasted), 'general');
  assert.equal(classifyTask('review("fix")\nPlease write unit tests'), 'tests');
  assert.equal(classifyTask('Draft a note\n```\nreview the fix'), 'writing');
  assert.deepEqual(
    suggestModel(pasted + '\nImplement the parser', 'codex', [code.model, 'lab/v1:fast_2'], prefs),
    {
      kind: 'code',
      model: code.model,
    },
  );
});

test('a rule applies only to its provider and exact available model ID', () => {
  const prompt = 'Implement an endpoint';
  const offered = [code.model, 'opus'];
  assert.deepEqual(suggestModel(prompt, 'codex', offered, prefs), { kind: 'code', model: code.model });
  assert.deepEqual(suggestModel(prompt, 'claude', offered, prefs), { kind: 'code', model: 'opus' });
  assert.equal(suggestModel(prompt, 'demo', offered, prefs), undefined);
  assert.equal(
    suggestModel(prompt, 'codex', ['opus', code.model.toUpperCase(), code.model + '-v2'], prefs),
    undefined,
  );
  assert.equal(suggestModel(prompt, 'codex', [], prefs), undefined);
  assert.equal(suggestModel(prompt, 'codex', offered, { ...prefs, enabled: false }), undefined);
  assert.equal(suggestModel('Review the patch', 'codex', ['sonnet'], prefs), undefined);
});

test('literal keywords take precedence in provider rule order, including when the model is missing', () => {
  const offered = [code.model, 'lab/v1:fast_2', 'writer', 'sonnet'];
  const prompt = 'Implement the HANDOFF';
  const research = { kind: 'research', model: 'lab/v1:fast_2' };
  assert.deepEqual(suggestModel(prompt, 'codex', offered, prefs), research);
  assert.deepEqual(suggestModel(prompt, 'claude', offered, prefs), { kind: 'review', model: 'sonnet' });
  assert.equal(suggestModel(prompt, 'codex', [code.model, 'writer'], prefs), undefined);
  assert.deepEqual(suggestModel('Implement a.*b', 'codex', offered, prefs), research);
  assert.deepEqual(suggestModel('Implement aabb', 'codex', offered, prefs), {
    kind: 'code',
    model: code.model,
  });
  assert.deepEqual(suggestModel('Research options', 'codex', offered, prefs), research);
});

test('general requires an explicit preference and a nonempty request, and is not a fallback', () => {
  const general: TaskPreferences = {
    ...prefs,
    rules: [{ provider: 'claude', kind: 'general', model: 'opus' }],
  };
  assert.equal(suggestModel('Hello', 'claude', ['opus'], prefs), undefined);
  assert.deepEqual(suggestModel('Hello', 'claude', ['opus'], general), { kind: 'general', model: 'opus' });
  for (const prompt of ['   ', '```\nReview the patch', 'Review the patch']) {
    assert.equal(suggestModel(prompt, 'claude', ['opus'], general), undefined);
  }
});

test('preferences accept distinct providers, bounded IDs and trimmed single-line keywords', () => {
  assert.deepEqual(taskPreferencesSchema.parse(prefs), prefs);
  const keyword = 'x'.repeat(taskPreferenceLimits.keyword);
  const parsed = taskPreferencesSchema.parse({
    ...prefs,
    rules: [{ ...code, model: 'A'.repeat(96), keywords: ['  C++  ', keyword] }],
  });
  assert.deepEqual(parsed.rules[0].keywords, ['C++', keyword]);
});

test('malformed, duplicate or authority-changing preferences fail validation', () => {
  for (const patch of [
    { version: -1 },
    { version: 0.5 },
    { enabled: 'false' },
    { rules: null },
    { rules: [code, { ...code, model: 'another' }] },
    { access: 'full' },
  ]) {
    assert.equal(taskPreferencesSchema.safeParse({ ...prefs, ...patch }).success, false);
  }
  for (const patch of [
    { provider: 'demo' },
    { provider: 'unknown' },
    { kind: 'unknown' },
    { accountId: 'other' },
    { chatMode: 'swarm' },
    { regex: '.*' },
    ...['', '--flag', 'space here', 'a\nb', 'A'.repeat(97)].map((model) => ({ model })),
    ...['  ', 'a\n', 'a\u202eb', 'a\u2028b', 'a'.repeat(taskPreferenceLimits.keyword + 1)].map((text) => ({
      keywords: [text],
    })),
    { keywords: Array(taskPreferenceLimits.keywords + 1).fill('word') },
  ]) {
    assert.equal(
      taskPreferencesSchema.safeParse({ ...prefs, rules: [{ ...code, ...patch }] }).success,
      false,
    );
  }
});
