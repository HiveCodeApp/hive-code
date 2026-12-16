// Offline loopback pilot. Compare bytes and reconstructed histories, never
// gate on local timings. Run separately from the small unit fixtures.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as settle, setTimeout as pause } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { serve } from '../apps/server/src/server.ts';
import type { Command } from '../packages/contracts/src/index.ts';
import {
  historyHeaders,
  mergeHistory,
  type HistorySnapshot,
} from '../packages/contracts/src/thread-history.ts';
import type { AdapterInput } from '../packages/core/src/demo.ts';
import { Engine } from '../packages/core/src/engine.ts';
import { syntheticSample } from '../packages/worker/src/host.ts';

const cwd = mkdtempSync(join(tmpdir(), 'hive-large-workspace-'));
const workspace = { db: join(cwd, 'project.sqlite'), count: 72, groups: 12 };
const longChat = { db: join(cwd, 'chat.sqlite'), count: 1, groups: 160 };
const sessionMarker = 'fixture-session-' + randomUUID();
const readings: string[] = [];

async function seed({ db, count, groups }: typeof workspace) {
  const details = Array.from(
    { length: 64 },
    (_, i) => 'Row ' + i + ' · Sort by date, keep equal keys in order and omit empty groups.',
  ).join('\n');
  const engine = new Engine({
    cwd,
    db,
    available: ['demo'],
    blocked: (n) => (n >= 3 ? 'Capacity' : null),
    run: async ({ prompt, emit }) => {
      emit({ type: 'session', text: sessionMarker + prompt });
      for (let block = 0; block < groups; block++) {
        emit({ type: 'status', text: 'Reading group ' + block });
        // Provider tools can interleave status events with a partial word.
        // These are distinct replies, so emit the provider's block boundary.
        emit({ type: 'text', newBlock: block > 0, text: prompt + ' · Group ' + block + '\n' + details });
      }
    },
  });
  try {
    for (let i = 0; i < count; i++)
      engine.command(randomUUID(), { kind: 'create', provider: 'demo', prompt: 'Review table ' + i });
    for (let n = 0; n < count; n += 3) {
      engine.tick();
      await settle();
    }
    assert.ok(engine.list.every((t) => t.status === 'idle' && t.session?.startsWith(sessionMarker)));
  } finally {
    await engine.close();
  }
}

const histories = (state: HistorySnapshot) => new Map(state.threads.map((t) => [t.id, t.messages]));

async function exercise({ db, count }: typeof workspace, stale?: HistorySnapshot) {
  const single = count === 1;
  const privateValue = randomUUID();
  let live: AdapterInput | undefined;
  const app = await serve({
    cwd,
    db,
    port: 0,
    limit: 1,
    available: ['demo'],
    sampleHost: () => syntheticSample(),
    sampleGpu: async () => [],
    discover: async () => {
      throw Error('Offline fixture');
    },
    simulation: async (input) => {
      live = input;
      input.emit({ type: 'text', text: 'Updated' });
      await input.approve('Complete the synthetic run?');
    },
  });
  try {
    const { origin } = app;
    const headers = { origin, cookie: 'hive=' + app.createSession() };
    const url = origin + '/api/state';
    const denied = await fetch(url, { headers: historyHeaders(stale?.history?.cursor) });
    assert.equal(denied.status, 401);
    await denied.body?.cancel();
    const read = async (extra?: Record<string, string>) => {
      const response = await fetch(url, { headers: { ...headers, ...extra } });
      assert.equal(response.status, 200);
      const body = await response.text();
      assert.ok(!body.includes(sessionMarker), 'provider session value exposed in the response');
      assert.ok(!body.includes(privateValue), 'unmasked prompt exposed in the response');
      const state: HistorySnapshot = JSON.parse(body);
      assert.equal(state.threads.length, count);
      assert.ok(state.threads.every((t) => !('session' in t)));
      return { state, bytes: Buffer.byteLength(body) };
    };
    const send = async (command: Extract<Command, { kind: 'send' | 'decide' }>, key = randomUUID()) => {
      const response = await fetch(origin + '/api/command', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ key, command }),
      });
      assert.equal(response.status, 200);
      assert.equal(await response.json(), command.id);
    };
    let previous = stale;
    let focus: string | undefined;
    if (single) {
      // A project with just one long chat should still open without its transcript.
      const { state, bytes } = await read(historyHeaders(undefined, ''));
      readings.push('long home ' + bytes + ' B');
      assert.equal(state.history?.focus, '');
      assert.equal(state.threads[0].status, 'idle');
      assert.equal(state.threads[0].historyDeferred, true);
      assert.equal(state.threads[0].messages.length, 0);
      assert.ok(bytes < 100 * 1024);
      previous = mergeHistory(state);
      focus = state.threads[0].id;
    }
    const readAndCompare = async (label: string, full = false) => {
      if (single) label = 'long ' + label;
      const start = performance.now();
      const { state: wire, bytes } = await read(historyHeaders(previous?.history?.cursor, focus));
      const next = mergeHistory(wire, previous);
      readings.push(label + ' ' + bytes + ' B / ' + Math.round(performance.now() - start) + ' ms');
      assert.ok(wire.history?.cursor);
      assert.equal(wire.history.focus, focus);
      const legacy = await read();
      assert.equal(legacy.state.history, undefined);
      assert.ok(legacy.bytes > (single ? 600 * 1024 : 3 * 1024 ** 2));
      assert.ok(legacy.state.threads.every((t) => !t.reuseMessages && t.messages.length >= 25));
      assert.ok(isDeepStrictEqual(histories(next), histories(legacy.state)), 'lost history during ' + label);
      if (full) {
        assert.equal(wire.history.base, undefined);
        assert.ok(wire.threads.every((t) => !t.reuseMessages));
        if (single) assert.ok(Buffer.byteLength(JSON.stringify(wire.threads[0].messages)) > 600 * 1024);
      } else {
        assert.equal(wire.history.base, previous!.history!.cursor);
        assert.ok(bytes < (single ? 100 * 1024 : legacy.bytes / 10), 'too much history sent during ' + label);
        assert.ok(wire.threads.filter((t) => t.messages.length).length <= 1);
      }
      previous = next;
      return next;
    };

    const initial = await readAndCompare(stale ? 'restart' : 'initial', true);
    if (stale) {
      assert.equal(initial.revision, stale.revision);
      assert.notEqual(initial.history!.cursor, stale.history!.cursor);
      assert.ok(isDeepStrictEqual(histories(initial), histories(stale)));
      return initial;
    }
    const idle = await readAndCompare('idle');
    assert.ok(idle.threads.every((t, i) => t.messages === initial.threads[i].messages));
    const id = idle.threads[0].id;
    const target = (s: HistorySnapshot) => s.threads.find((t) => t.id === id)!;

    // An independent reader starts on the home screen, then selects a chat
    // whose messages were never in its cache. No intervening write is needed.
    const focused = async (label: string, focus: string, prior?: HistorySnapshot) => {
      const start = performance.now();
      const { state: wire, bytes } = await read(historyHeaders(prior?.history?.cursor, focus));
      const next = mergeHistory(wire, prior);
      readings.push(label + ' ' + bytes + ' B / ' + Math.round(performance.now() - start) + ' ms');
      assert.equal(wire.history?.focus, focus);
      assert.ok(bytes < 256 * 1024, 'large inactive histories on ' + label);
      assert.deepEqual(
        next.threads.map((t) => t.id),
        initial.threads.map((t) => t.id),
      );
      for (const row of next.threads) {
        if (row.id === focus) {
          assert.ok(!row.historyDeferred);
          assert.ok(isDeepStrictEqual(row.messages, target(initial).messages));
        } else {
          assert.equal(row.historyDeferred, true);
          assert.equal(row.messages.length, 0);
        }
      }
      return next;
    };
    if (!single) {
      const home = await focused('home', '');
      const selected = await focused('selected', id, home);
      const unchanged = await focused('unchanged', id, selected);
      assert.ok(target(unchanged).messages === target(selected).messages);
    }

    // Freeze dispatch until the client has actually observed the queue.
    app.setDraining(true);
    const prompt =
      'Include the latest changes.' + (single ? ' ' + JSON.stringify({ password: privateValue }) : '');
    const followup = { kind: 'send', id, mode: 'queue', prompt } as const;
    const key = randomUUID();
    await send(followup, key);
    const queued = await readAndCompare('queued');
    assert.equal(target(queued).queue.length, 1);
    if (single) assert.ok(target(queued).queue[0].prompt.includes('[redacted]'));
    app.setDraining(false);
    const signal = AbortSignal.timeout(30000);
    while (!live) await pause(20, undefined, { signal });
    if (single) {
      assert.ok(live.sessionId?.startsWith(sessionMarker));
      assert.ok(live.prompt.includes(privateValue), 'the simulated provider must receive the original input');
    }
    const active = await readAndCompare('active');
    const approval = target(active).approval!.id;
    assert.equal(target(active).messages.at(-1)?.text, 'Updated');
    live.emit({ type: 'text', text: ' the table.' });
    const streamed = await readAndCompare('stream');
    assert.equal(target(streamed).messages.at(-1)?.text, 'Updated the table.');
    assert.ok(target(streamed).messages[0] === target(active).messages[0], 'reuse the immutable prefix');
    await send({ kind: 'decide', id, approval, accept: true });
    const done = await readAndCompare('completed');
    assert.equal(target(done).status, 'idle');
    if (single) {
      // Retry a lost command receipt after the client has already observed completion.
      await send(followup, key);
      const replay = await readAndCompare('replay');
      assert.equal(replay.revision, done.revision);
      assert.equal(target(replay).queue.length, 0);
      assert.equal(target(replay).status, 'idle');
    }
    return done;
  } finally {
    await app.close();
  }
}

try {
  await seed(workspace);
  const previous = await exercise(workspace);
  await exercise(workspace, previous);
  await seed(longChat);
  await exercise(longChat);
  console.log(
    'Hive history pilot passed · ' + workspace.count + ' threads and one long chat · ' + readings.join(' · '),
  );
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
}
