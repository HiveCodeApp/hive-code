import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  agentConversation,
  groupAgentSpawns,
  groupToolActivity,
  turnActivity,
} from '../apps/web/src/groupToolActivity.ts';
import type { Message } from '../packages/contracts/src/index.ts';

let id = 0;
const message = (text: string, role: Message['role'] = 'system'): Message => ({
  id: String(++id),
  at: id,
  role,
  text,
});

test('only Hive’s workspace preparation note disappears from the conversation', () => {
  const text = 'Preparing isolated workspace.';
  const prompt = message(text, 'user');
  const reply = message(text, 'assistant');
  const failure = message('Could not prepare the isolated workspace.');
  assert.deepEqual(groupToolActivity([prompt, message(text), reply, failure]), [prompt, reply, failure]);
});

test('command summaries count calls and keep interleaved decisions and exits in order', () => {
  const messages = [
    message('Command: echo hello\necho goodbye'),
    message('Approved once.'),
    message('Command: git diff'),
    message('Command exited with 1'),
    message('Command exited with 0'),
  ];
  const [group] = groupToolActivity(messages);
  assert.ok('events' in group);
  assert.equal(group.kind, 'command');
  assert.equal(group.calls, 2);
  assert.equal(group.exits, 2);
  assert.equal(group.failed, 1);
  assert.deepEqual(
    group.events.map((event) => event.message),
    messages,
  );
  assert.equal(group.id, groupToolActivity(messages.slice(0, 1))[0].id);
});

test('automatic approvals and parallel successes fold without adding calls, even in old threads', () => {
  const receipts = [
    message('Codex warning: Automatic approval review approved (risk: low, authorization=[redacted])'),
    message('Command exited with 0'),
    message('Command exited with 0'),
  ];
  for (const commands of [[], [message('Command: ls'), message('Command: pwd')]]) {
    const rows = groupToolActivity([...commands, ...receipts]);
    assert.equal(rows.length, 1);
    const [group] = rows;
    assert.ok('events' in group);
    assert.equal(group.calls, commands.length);
    assert.equal(group.exits, commands.length);
    assert.deepEqual(
      group.events.filter((e) => e.receipt).map((e) => e.message),
      receipts,
    );
  }
  const early = groupToolActivity([
    receipts[0],
    { ...message('Command: pwd'), model: 'actual' },
    receipts[1],
  ]);
  assert.equal(early.length, 1);
  assert.ok('events' in early[0] && early[0].model === 'actual' && early[0].exits === 1);
});

test('model changes split activity and delayed exits stay with the command that started them', () => {
  const denied = message('Codex warning: Automatic approval review denied (risk: high)');
  const rows = groupToolActivity([
    { ...message('Command: one'), model: 'first', commandId: 'a' },
    { ...message('Command: two'), model: 'second', commandId: 'b' },
    denied,
    { ...message('Command exited with 0'), commandId: 'b' },
    { ...message('Command exited with 1'), commandId: 'a' },
    { ...message('Tool: Bash ls'), model: 'opus' },
    { ...message('Tool: Read file'), model: 'sonnet' },
  ]);
  assert.deepEqual(
    rows.map((row) => ('events' in row ? [row.model, row.calls, row.exits, row.failed] : row)),
    [['first', 1, 1, 1], ['second', 1, 1, 0], denied, ['opus', 1, 0, 0], ['sonnet', 1, 0, 0]],
  );
});

test('only recognized system activity folds, leaving warnings, prose and standalone failures intact', () => {
  const before = [
    message('Approved once.'),
    message('Command: hello', 'user'),
    message('Tool: Read', 'assistant'),
  ];
  const warning = message('Codex warning: check permissions');
  const after = [message('Command exited with 2'), message('Context compacted')];
  const rows = groupToolActivity([...before, message('Command: ls'), warning, ...after]);
  assert.deepEqual(rows.slice(0, 3), before);
  assert.deepEqual(rows.slice(4), [warning, ...after]);
});

test('interleaved workers stay at their first event, even across replies and late exits', () => {
  const a = { turn: 'turn', id: 'a' };
  const b = { turn: 'turn', id: 'b' };
  const first = { ...message('Started'), agent: { ...a, state: 'running' as const, name: 'Build' } };
  const lead = message('Command: first');
  const progress = message('Still working', 'assistant');
  const finished = { ...message('Agent finished'), agent: { ...a, state: 'finished' as const } };
  const rows = groupToolActivity(
    [
      first,
      lead,
      { ...message('[sub-agent] Command: check'), agent: a, commandId: 'check' },
      { ...message('[sub-agent] Command: verify'), agent: b, commandId: 'verify' },
      message('Command: second'),
      progress,
      { ...message('Command exited with 0'), commandId: 'verify' },
      finished,
      { ...message('Command exited with 1'), commandId: 'check' },
      { ...message('[sub-agent] Approval declined.'), agent: b },
      { ...message('Started'), agent: { turn: 'another', id: 'a' } },
    ],
    'turn',
  );
  assert.equal(rows.length, 5);
  const [build, commands, check, reply, old] = rows;
  assert.ok('events' in build && 'events' in check && 'events' in commands && 'events' in old);
  assert.equal(build.id, first.id);
  assert.equal(build.worker?.name, 'Build');
  assert.equal(build.worker?.state, 'finished');
  assert.equal(build.worker?.end, finished.at);
  assert.equal(build.failed, 1);
  assert.equal(commands.calls, 2);
  assert.equal(check.worker?.state, 'running');
  assert.equal(check.denied, 1);
  assert.equal(check.exits, 1);
  assert.equal(reply, progress);
  assert.equal(old.worker?.state, 'ended');
});

test('reply groups combine providers at a shared spawn point without crossing a turn or lead activity', () => {
  const spawn = (id: string, turn = 'one', provider: Message['provider'] = 'codex'): Message => ({
    ...message('Started'),
    provider,
    agent: { turn, id, name: id, state: 'running' },
  });
  const rows = groupAgentSpawns(
    groupToolActivity([
      spawn('a'),
      spawn('b', 'one', 'claude'),
      message('Command: check'),
      spawn('c'),
      { ...message('Done'), agent: { turn: 'one', id: 'a', role: 'assistant' } },
      message('Checking', 'assistant'),
      spawn('d'),
      spawn('e', 'two'),
      message('[sub-agent] Command: old'),
    ]),
  );
  assert.deepEqual(
    rows.map((row) =>
      Array.isArray(row) ? row.map((g) => g.worker?.name) : 'events' in row ? row.kind : row.role,
    ),
    [['a', 'b'], 'command', ['c'], 'assistant', ['d'], ['e'], 'agent'],
  );
  assert.ok(Array.isArray(rows[0]) && rows[0][0].events.at(-1)?.message.text === 'Done');
});

test('lead commands stay on their side of a spawn even with late receipts and agent updates', () => {
  const agent = { id: 'worker', turn: 'now' };
  const rows = groupToolActivity([
    { ...message('Command: before'), commandId: 'before' },
    { ...message('Started'), agent: { ...agent, state: 'running' } },
    message('Command: after'),
    { ...message('Command exited with 1'), commandId: 'before' },
    { ...message('Agent finished'), agent: { ...agent, state: 'finished' } },
    message('Command: last'),
  ]);
  assert.deepEqual(
    rows.map((row) => 'events' in row && [row.kind, row.calls, row.failed]),
    [
      ['command', 1, 1],
      ['agent', 0, 0],
      ['command', 2, 0],
    ],
  );
});

test('agent conversations preserve instructions, follow-ups and replies as chat, isolated from the lead', () => {
  const agent = { id: 'nested', turn: 'current' };
  const [group] = groupToolActivity(
    [
      { ...message('Check the lockfile'), agent: { ...agent, role: 'user' } },
      { ...message('[sub-agent] Command: pnpm list'), agent },
      { ...message('Command: looks like a tool but is prose'), agent: { ...agent, role: 'assistant' } },
      message('Progress from lead', 'assistant'),
      { ...message('Check the version too'), agent: { ...agent, role: 'user' } },
      { ...message('All good'), agent: { ...agent, role: 'assistant' } },
    ],
    'current',
  );
  assert.ok('events' in group);
  assert.equal(group.calls, 1);
  assert.deepEqual(
    agentConversation(group).map((m) => ('events' in m ? m.calls : m.role)),
    ['user', 1, 'assistant', 'user', 'assistant'],
  );
});

test('older interleaved transcripts use one anonymous summary per provider and request', () => {
  const rows = groupToolActivity([
    ...Array.from({ length: 12 }, () => [
      message('Command: main'),
      message('[sub-agent] Command: child'),
      message('Command exited with 0'),
    ]).flat(),
    message('Continue', 'user'),
    message('[sub-agent] Command: another'),
  ]);
  assert.equal(rows.length, 4);
  assert.ok('events' in rows[0] && rows[0].calls === 12);
  assert.ok('events' in rows[1] && rows[1].calls === 12 && rows[1].worker?.state === 'history');
});

test('subagent denials stay folded with the commands or together when no commands were reported', () => {
  const denied = () => message('[sub-agent] Approval declined.');
  const rows = groupToolActivity([
    denied(),
    denied(),
    message('[sub-agent] Command: inspect'),
    denied(),
    message('[sub-agent] Command: inspect again'),
    denied(),
  ]);
  assert.deepEqual(
    rows.map((row) => 'events' in row && [row.kind, row.calls, row.denied]),
    [['agent', 2, 4]],
  );
});

test('distinguishes agent calls, their nested activity and mixed provider tools', () => {
  const rows = groupToolActivity([
    message('Web search: example'),
    message('MCP tool: files/list'),
    message('File change: index.ts'),
    message('Native sub-agent call: spawnAgent'),
    message('[sub-agent] Command: ls'),
    message('Command exited with 0'),
    message('Command: pwd'),
    message('Tool: Bash pwd'),
    message('Denied.'),
    message('Tool: Agent'),
    message('[sub-agent] Tool: Read README.md'),
  ]);
  assert.deepEqual(
    rows.map((row) => 'events' in row && [row.provider, row.kind, !!row.worker, row.calls, row.denied]),
    [
      ['codex', 'tool', false, 4, 0],
      ['codex', 'agent', true, 1, 0],
      ['claude', 'command', false, 1, 1],
      ['claude', 'agent', true, 1, 0],
    ],
  );
});

test('activity icons follow provider events and ignore tool-like conversation text', () => {
  for (const text of ['Command: pwd', 'Tool: Bash pwd', 'Tool: PowerShell ls', '[sub-agent] Command: ls'])
    assert.equal(turnActivity(message(text)), 'Command');
  for (const text of ['MCP tool: hive/read_thread', 'Tool: mcp__hive__read_thread'])
    assert.equal(turnActivity(message(text)), 'Hive');
  assert.equal(turnActivity(message('MCP tool: other/read_thread')), 'Working');
  assert.equal(turnActivity(message('Command exited with 0')), 'Working');
  assert.equal(turnActivity(message('Command: ls', 'assistant')), 'Working');
  assert.equal(turnActivity(message('Command: ls', 'user')), 'Thinking');
});
