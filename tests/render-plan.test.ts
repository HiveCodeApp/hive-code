import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planRender, type RenderHost, type RenderPlanInput } from '../packages/worker/src/render-plan.ts';

const GIB = 1024 ** 3;
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

function host(overrides: Partial<RenderHost> & { id: string }): RenderHost {
  return {
    local: false,
    trusted: true,
    ageMs: 1_000,
    cpuPercent: 10,
    memoryAvailable: 16 * GIB,
    memoryTotal: 32 * GIB,
    diskAvailable: 200 * GIB,
    diskTotal: 500 * GIB,
    agents: 0,
    samples: [{ codec: 'libx264', ms: [900, 1_000, 1_200], bytes: 400_000 }],
    measuredAt: NOW - DAY,
    ...overrides,
  };
}

function plan(overrides: Partial<RenderPlanInput> = {}): RenderPlanInput {
  return {
    seconds: 600,
    inputMB: 100,
    outputMB: 50,
    uploadMbps: 100,
    downloadMbps: 100,
    needsGpu: false,
    profile: 'balanced',
    ...overrides,
  };
}

const reasons = (result: ReturnType<typeof planRender>, id: string) =>
  result.rejected.find((r) => r.hostId === id)?.reasons.join('; ') ?? '';

test('median and spread are scaled to the duration and rounded up', () => {
  const result = planRender(
    plan({ seconds: 10 }),
    [host({ id: 'here', local: true, samples: [{ codec: 'libx264', ms: [1_201, 1_000, 900], bytes: 1 }] })],
    NOW,
  );
  assert.equal(result.chosen, 'here');
  assert.equal(result.decision, 'only-eligible');
  assert.deepEqual(result.codecs, { here: 'libx264' });
  const [estimate] = result.estimates;
  assert.equal(estimate?.processingMs, Math.ceil((1_000 * 10) / 3));
  assert.equal(estimate?.uncertaintyMs, Math.ceil((301 * 10) / 3));
  assert.equal(estimate?.predictedMs, estimate?.processingMs);
  assert.equal(result.moves, null);
});

test('a measured hardware encoder is compared with libx264 on the same host', () => {
  const samples = [
    { codec: 'libx264', ms: [3_000, 3_100, 3_200], bytes: 500_000 },
    { codec: 'h264_nvenc', ms: [400, 420, 440], bytes: 600_000 },
    { codec: 'h264_qsv', ms: [100, 100, 100], bytes: 0 },
    { codec: 'hevc_nvenc', ms: [1, 1, 1], bytes: 10 },
    { codec: 'h264_amf', ms: [50, 60], bytes: 10 },
  ];
  const result = planRender(plan(), [host({ id: 'here', local: true, samples })], NOW);
  assert.deepEqual(result.codecs, { here: 'h264_nvenc' });
  assert.equal(result.estimates[0]?.processingMs, 84_000);
  assert.match(result.explanation.join('\n'), /h264_nvenc about 1m 24s.*compared with libx264 about 10m 20s/);

  const steady = planRender(
    plan(),
    [
      host({
        id: 'here',
        local: true,
        samples: [
          { codec: 'libx264', ms: [1_000, 1_000, 1_000], bytes: 1 },
          { codec: 'h264_videotoolbox', ms: [500, 900, 2_500], bytes: 1 },
        ],
      }),
    ],
    NOW,
  );
  assert.deepEqual(steady.codecs, { here: 'libx264' }, 'spread counts against an erratic encoder');
});

test('a GPU render needs a measured hardware encode', () => {
  const gpu = { codec: 'h264_amf', ms: [500, 500, 500], bytes: 9 };
  const result = planRender(
    plan({ needsGpu: true }),
    [
      host({ id: 'cpu', local: true }),
      host({ id: 'failed', samples: [{ codec: 'h264_nvenc', ms: [5, 5, 5], bytes: 0 }] }),
      host({ id: 'gpu', samples: [{ codec: 'libx264', ms: [100, 100, 100], bytes: 9 }, gpu] }),
    ],
    NOW,
  );
  assert.equal(result.chosen, 'gpu');
  assert.deepEqual(result.codecs, { gpu: 'h264_amf' });
  assert.match(reasons(result, 'cpu'), /no GPU/);
  assert.match(reasons(result, 'cpu'), /needs a verified hardware encoder/);
  assert.match(reasons(result, 'failed'), /unverified/);
  assert.deepEqual(result.moves, { hostId: 'gpu', inputBytes: 100e6, outputBytes: 50e6 });
});

test('transfer uses decimal units and the guessed rates, and is marked as assumed', () => {
  const fast = { codec: 'libx264', ms: [100, 100, 100], bytes: 1 };
  const result = planRender(
    plan({ inputMB: 100, outputMB: 50, uploadMbps: 80, downloadMbps: 40, profile: 'fastest' }),
    [host({ id: 'here', local: true }), host({ id: 'peer', samples: [fast] })],
    NOW,
  );
  const peer = result.estimates.find((e) => e.hostId === 'peer');
  assert.equal(peer?.inputTransferMs, 10_000);
  assert.equal(peer?.outputReturnMs, 10_000);
  assert.match(peer?.basis ?? '', /assumed, not measured/);
  assert.equal(result.chosen, 'peer');
  assert.match(result.explanation.join('\n'), /guesses, not measurements/);
  assert.match(result.explanation.join('\n'), /nothing was started/);

  const unknown = planRender(plan({ uploadMbps: 0 }), [host({ id: 'peer' })], NOW);
  assert.equal(unknown.chosen, null);
  assert.match(reasons(unknown, 'peer'), /upload speed to this host is unknown/);
});

test('local-only keeps the job here and untrusted peers never receive it', () => {
  const fast = { codec: 'libx264', ms: [1, 1, 1], bytes: 1 };
  const hosts = [
    host({ id: 'here', local: true }),
    host({ id: 'peer', samples: [fast] }),
    host({ id: 'stranger', trusted: false, samples: [fast] }),
  ];
  const local = planRender(plan({ profile: 'local-only' }), hosts, NOW);
  assert.equal(local.chosen, 'here');
  assert.match(reasons(local, 'peer'), /keeps work on this machine/);
  const open = planRender(plan({ profile: 'fastest' }), hosts, NOW);
  assert.equal(open.chosen, 'peer');
  assert.match(reasons(open, 'stranger'), /not in the trusted pool/);
  const pinned = planRender(plan({ pinnedHostId: 'here', profile: 'fastest' }), hosts, NOW);
  assert.equal(pinned.chosen, 'here');
  assert.match(reasons(pinned, 'peer'), /pinned to here/);
});

test('unknown, old and incomplete timing evidence is refused with the reason', () => {
  const result = planRender(
    plan(),
    [
      host({ id: 'undated', local: true, measuredAt: null }),
      host({ id: 'old', measuredAt: NOW - 7 * DAY - 1 }),
      host({ id: 'future', measuredAt: NOW + DAY }),
      host({ id: 'empty', samples: [] }),
      host({ id: 'nan', samples: [{ codec: 'libx264', ms: [1, Number.NaN, 3], bytes: 1 }] }),
      host({ id: 'edge', measuredAt: NOW - 7 * DAY }),
    ],
    NOW,
  );
  assert.equal(result.chosen, 'edge');
  assert.match(reasons(result, 'undated'), /no measurement date/);
  assert.match(reasons(result, 'old'), /7 days old \(limit 7 days\)/);
  assert.match(reasons(result, 'future'), /future/);
  assert.match(reasons(result, 'empty'), /no complete set of 3 encode timings/);
  assert.match(reasons(result, 'nan'), /no complete set of 3 encode timings/);
  for (const r of result.rejected) {
    assert.ok(result.explanation.includes(`Ruled out ${r.hostId}: ${r.reasons.join('; ')}.`));
  }
  assert.deepEqual(Object.keys(result.codecs), ['edge']);
});

test('stale reports, active agents and pressure rule a host out', () => {
  const result = planRender(
    plan(),
    [
      host({ id: 'stale', local: true, ageMs: 30_001 }),
      host({ id: 'ageless', ageMs: Number.NaN }),
      host({ id: 'busy', agents: 2 }),
      host({ id: 'hot', cpuPercent: 95 }),
      host({ id: 'tight', memoryAvailable: 0.5 * GIB }),
      host({ id: 'full', diskAvailable: 25 * GIB + 100e6, diskTotal: 500 * GIB }),
      host({ id: 'blind', memoryTotal: Number.POSITIVE_INFINITY }),
    ],
    NOW,
  );
  assert.equal(result.chosen, null);
  assert.equal(result.decision, 'none');
  assert.deepEqual(result.codecs, {});
  assert.match(reasons(result, 'stale'), /30s old: needs a fresh probe/);
  assert.match(reasons(result, 'ageless'), /report age is unknown/);
  assert.match(reasons(result, 'busy'), /2 active agents/);
  assert.match(reasons(result, 'hot'), /CPU pressure/);
  assert.match(reasons(result, 'tight'), /memory pressure/);
  assert.match(reasons(result, 'full'), /disk pressure.*job reservation/);
  assert.match(reasons(result, 'blind'), /memory measurement unavailable/);
  assert.ok(result.recovery.length > 0);

  const edge = planRender(plan(), [host({ id: 'here', local: true, ageMs: 30_000 })], NOW);
  assert.equal(edge.chosen, 'here');
});

test('out-of-bounds requests and repeated hosts produce no made-up plan', () => {
  for (const bad of [
    { seconds: 0 },
    { seconds: Number.POSITIVE_INFINITY },
    { seconds: 86_401 },
    { inputMB: -1 },
    { outputMB: Number.NaN },
    { uploadMbps: 100_001 },
    { downloadMbps: -5 },
    { profile: 'quiet' as never },
  ] satisfies Partial<RenderPlanInput>[]) {
    const result = planRender(plan(bad), [host({ id: 'here', local: true })], NOW);
    assert.equal(result.chosen, null, JSON.stringify(bad));
    assert.equal(result.decision, 'none');
    assert.deepEqual(result.estimates, []);
    assert.match(result.explanation[0] ?? '', /out of bounds/);
  }
  const repeated = planRender(
    plan(),
    [
      host({ id: 'here', local: true }),
      host({ id: 'here', samples: [{ codec: 'libx264', ms: [1, 1, 1], bytes: 1 }] }),
    ],
    NOW,
  );
  assert.equal(repeated.estimates.length, 1);
  assert.equal(repeated.estimates[0]?.processingMs, 200_000);
  assert.match(reasons(repeated, 'here'), /listed more than once/);
  assert.equal(planRender(plan(), [], NOW).chosen, null);
});
