import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  byCost,
  effortLabel,
  learnModelNames,
  modelLabel,
  modelName,
  modelNameIsCurrent,
  modelNamesVersion,
} from '../apps/web/src/modelName.ts';

test('a model id reads as a family name and a dotted version', () => {
  const cases: [string, string][] = [
    ['claude-fable-5-2', 'Fable 5.2'],
    ['gpt-6.3-astra', 'Astra 6.3'],
    ['claude-opus-5-5', 'Opus 5.5'],
    ['claude-haiku-5-5', 'Haiku 5.5'],
    ['claude-opus-5', 'Opus 5'],
    ['gpt-6.2-astra', 'Astra 6.2'],
    ['gpt-6-astra', 'Astra 6'],
    ['gpt-6-luna', 'Luna 6'],
    ['gpt-6.2-sol', 'Sol 6.2'],
    ['gpt-5.1-codex-max', 'Codex 5.1 Max'],
    // A snapshot date or a context suffix does not hide the name.
    ['claude-sonnet-4-5-20250929', 'Sonnet 4.5'],
    ['claude-opus-4-20250514', 'Opus 4'],
    ['claude-3-5-sonnet-20241022', 'Sonnet 3.5'],
    ['claude-3-5-sonnet-latest', 'Sonnet 3.5'],
    ['claude-fable-5-2[1m]', 'Fable 5.2 · 1M'],
    ['gpt-6.3-astra-2026-11-02', 'Astra 6.3'],
    // A provider's short alias for a family.
    ['opus', 'Opus'],
    ['default', 'Default'],
    ['sonnet[1m]', 'Sonnet · 1M'],
  ];
  for (const [id, name] of cases) assert.equal(modelName(id), name, id);
});

test('an id of no known shape and a name already written for people stay as they are', () => {
  for (const text of [
    '',
    'o3',
    'gpt-4o',
    'gpt-5',
    'Fable 5.2',
    'Astra 6.3',
    'Additional model 3',
    'Default (recommended)',
    'claude-fable',
    'my-company/custom-model-v2',
    'CLAUDE-FABLE-5-2',
  ])
    assert.equal(modelName(text), text, text);
});

test('a catalog entry is named from its id when the id has a known shape', () => {
  assert.equal(modelLabel({ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra' }), 'Astra 6.3');
  assert.equal(modelLabel({ id: 'claude-fable-5-2', name: 'claude-fable-5-2' }), 'Fable 5.2');
  // An alias says less than the provider's own name for it.
  assert.equal(modelLabel({ id: 'opus', name: 'Claude Opus 5.5' }), 'Claude Opus 5.5');
  assert.equal(modelLabel({ id: 'opus', name: 'Opus' }), 'Opus');
  assert.equal(modelLabel({ id: 'extra-3', name: 'Additional model 3' }), 'Additional model 3');
  assert.equal(modelLabel({ id: '', name: 'Use CLI default' }), 'Use CLI default');
  assert.equal(modelLabel({ id: 'custom', name: 'claude-opus-5-5' }), 'Opus 5.5');
});

test("a model list reads in rounds of each family's next newest version, most expensive first", () => {
  const names = (list: { id: string; name: string }[]) => byCost(list).map((m) => modelLabel(m));
  assert.deepEqual(
    names([
      { id: 'opus', name: 'Opus 5.5' },
      { id: 'fable', name: 'Fable 5.2' },
      { id: 'sonnet', name: 'Sonnet 5.5' },
      { id: 'haiku', name: 'Haiku 5.5' },
      { id: 'claude-fable-5-1', name: 'Fable 5.1' },
      { id: 'claude-haiku-4-5-20251001', name: 'Haiku 4.5' },
      { id: 'claude-sonnet-5', name: 'Sonnet 5' },
      { id: 'claude-opus-5', name: 'Opus 5' },
      { id: 'claude-opus-4-8', name: 'Opus 4.8' },
    ]),
    [
      'Fable 5.2',
      'Opus 5.5',
      'Sonnet 5.5',
      'Haiku 5.5',
      'Fable 5.1',
      'Opus 5',
      'Sonnet 5',
      'Haiku 4.5',
      'Opus 4.8',
    ],
  );
  assert.deepEqual(
    names([
      { id: 'extra-1', name: 'Additional model 1' },
      { id: 'gpt-6-luna', name: 'GPT-6-Luna' },
      { id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' },
      { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra' },
      { id: 'gpt-6.2-astra', name: 'GPT-6.2-Astra' },
      { id: 'extra-0', name: 'Additional model 0' },
      { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra' },
      { id: 'gpt-6.1-sol', name: 'GPT-6.1-Sol' },
      { id: 'gpt-6-astra', name: 'GPT-6-Astra' },
    ]),
    [
      'Astra 6.3',
      'Sol 6.2',
      'Terra 6.1',
      'Luna 6',
      'Astra 6.2',
      'Sol 6.1',
      'Astra 6',
      'Additional model 1',
      'Additional model 0',
    ],
  );
});

test('a list that mixes providers stays one provider after another, each most expensive first', () => {
  const mixed = [
    { id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol', provider: 'codex' },
    { id: 'haiku', name: 'Haiku 5.5', provider: 'claude' },
    { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', provider: 'codex' },
    { id: 'fable', name: 'Fable 5.2', provider: 'claude' },
  ];
  const order = ['claude', 'codex'];
  assert.deepEqual(
    byCost(mixed, (m) => order.indexOf(m.provider)).map((m) => modelLabel(m)),
    ['Fable 5.2', 'Haiku 5.5', 'Astra 6.3', 'Sol 6.2'],
  );
  assert.deepEqual(
    byCost(mixed).map((m) => modelLabel(m)),
    ['Astra 6.3', 'Fable 5.2', 'Sol 6.2', 'Haiku 5.5'],
  );
});

test('the resolved model names aliases and the account default even when the catalog omits versions', () => {
  assert.equal(modelLabel({ id: 'fable', name: 'Fable', resolved: 'claude-fable-5-2' }), 'Fable 5.2');
  assert.equal(
    modelLabel({ id: '', name: 'Default (recommended)', resolved: 'claude-opus-5-5' }),
    'Opus 5.5',
  );
});

test('reasoning levels read as words, including new provider levels', () => {
  assert.equal(effortLabel('xhigh'), 'Extra High');
  assert.equal(effortLabel('high'), 'High');
  assert.equal(effortLabel('adaptive'), 'Adaptive');
});

// Keep learning tests last: the names learned here stay for the rest of the run.
test("an alias takes the version its provider's model list gives it", () => {
  assert.equal(modelName('fable'), 'Fable');
  assert.equal(modelNameIsCurrent('fable'), false);
  assert.equal(modelNameIsCurrent('claude-fable-5-2'), true);
  const before = modelNamesVersion();
  learnModelNames([
    { id: '', name: 'Default (recommended)' },
    { id: 'fable', name: 'Fable 5.2' },
    { id: 'opus', name: 'Opus 5.5' },
    { id: 'claude-fable-5-1', name: 'A name the id overrules' },
  ]);
  assert.equal(modelNamesVersion(), before + 1);
  assert.equal(modelName('fable'), 'Fable 5.2');
  assert.equal(modelName('fable[1m]'), 'Fable 5.2 · 1M');
  assert.equal(modelName('opus'), 'Opus 5.5');
  assert.equal(modelName('sonnet'), 'Sonnet');
  assert.equal(modelName('claude-fable-5-1'), 'Fable 5.1');
  assert.equal(modelNameIsCurrent('fable'), true);
  assert.equal(modelNameIsCurrent('fable[1m]'), true);
  assert.equal(modelNameIsCurrent('sonnet'), false);
  // The same list again changes nothing, and a new version replaces the old name.
  learnModelNames([{ id: 'fable', name: 'Fable 5.2' }]);
  assert.equal(modelNamesVersion(), before + 1);
  learnModelNames([{ id: 'fable', name: 'Fable 5.3' }]);
  assert.equal(modelName('fable'), 'Fable 5.3');
});

test('a resolved version survives a later list with only a family name', () => {
  learnModelNames([{ id: 'haiku', name: 'Haiku', resolved: 'claude-haiku-5-5' }]);
  assert.equal(modelName('haiku'), 'Haiku 5.5');
  const before = modelNamesVersion();
  const sparse = { id: 'haiku', name: 'Haiku' };
  learnModelNames([sparse]);
  assert.equal(modelName('haiku'), 'Haiku 5.5');
  assert.equal(modelLabel(sparse), 'Haiku 5.5');
  assert.equal(modelNamesVersion(), before);
});
