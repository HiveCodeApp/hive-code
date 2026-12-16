import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishBest, lapTime, readBest } from '../apps/web/src/rush/records.ts';
import { arcadeNotices, flight, nextQuestion } from '../apps/web/src/rush/activity.ts';
import {
  Run,
  bend,
  contains,
  elevation,
  radius,
  routes,
  shift,
  slidePeriod,
  type Deck,
} from '../apps/web/src/rush/course.ts';
import { circuit, powered, rotate } from '../apps/web/src/rush/circuit.ts';
import { halfWidth, lockCount, LockRun } from '../apps/web/src/rush/lock.ts';
import type { Snapshot, Thread } from '../packages/contracts/src/index.ts';
const dt = 1 / 120;
test('Lock Shift reverses and accelerates on every hit through the final unlock', () => {
  const run = new LockRun();
  let time = 100;
  run.press(time);
  for (let n = lockCount; n > 0; n--) {
    const { speed, direction, target } = run;
    assert.equal(run.remaining, n);
    assert.ok(speed < 0.7);
    assert.ok((target - run.origin) * direction > halfWidth);
    time += (1000 * Math.abs(target - run.origin)) / speed;
    assert.ok(Math.abs(run.position(time) - target) < 0.001);
    run.press(time);
    if (n > 1) {
      assert.equal(run.direction, -direction);
      assert.ok(run.speed > speed);
    }
  }
  assert.equal(run.phase, 'won');
  assert.equal(run.remaining, 0);
  run.press(time + 500);
  assert.equal(run.remaining, lockCount);
});

test('Sequences add a dot every 14 hits and stay at five through the end of the round', () => {
  const run = new LockRun('Sequences');
  assert.equal(lockCount, 100);
  let time = 0;
  run.press(time);
  const hits = [0, 0, 0, 0, 0];
  while (run.remaining) {
    const { direction, markers, stage, remaining } = run;
    const stageEnd = [86, 72, 58, 44, 0][stage - 1];
    assert.equal(markers.length, Math.min(stage, remaining - stageEnd));
    const layout = [...markers].sort((a, b) => direction * (a.angle - b.angle)).map((m) => m.number);
    if (remaining === 58) assert.deepEqual(layout, [1, 3, 2, 4]);
    if (remaining === 44) assert.deepEqual(layout, [1, 3, 5, 2, 4]);
    for (const [i, marker] of markers.entries()) {
      assert.equal(run.stage, Math.min(5, 1 + Math.floor((100 - run.remaining) / 14)));
      hits[run.stage - 1]++;
      assert.equal(run.markers[0].number, i + 1);
      assert.equal(run.target, marker.angle);
      const distance = (marker.angle - run.origin) * run.direction;
      assert.ok(distance > 2 * halfWidth && distance < 1);
      if (remaining === 58) assert.equal(run.direction, [direction, direction, -direction, direction][i]);
      // Crossing a later number is safe, even when it lies between us and the target.
      for (const other of run.markers.slice(1)) {
        const ahead = (other.angle - run.origin) * run.direction;
        if (ahead > 0 && ahead < distance) assert.equal(run.expire(time + (1000 * ahead) / run.speed), false);
      }
      time += (1000 * distance) / run.speed;
      assert.equal(run.press(time), 'hit');
      assert.equal(run.remaining, remaining - i - 1);
    }
  }
  assert.deepEqual(hits, [14, 14, 14, 14, 44]);
  assert.equal(run.phase, 'won');
  assert.equal(run.stage, 5);
  run.press(time + 500);
  assert.equal(run.remaining, 100);
  assert.equal(run.markers.length, 1);
});

test('Sequences reject tapping a skipped number, and keep the same group across a pause', () => {
  const run = new LockRun('Sequences');
  let time = 0;
  run.press(time);
  for (let i = 0; i < 29; i++) {
    time += (1000 * Math.abs(run.target - run.origin)) / run.speed;
    run.press(time);
  }
  const [two, three] = run.markers;
  run.pause();
  run.press((time += 5000));
  assert.equal(run.target, two.angle);
  assert.ok(Math.abs(three.angle - run.origin) < Math.abs(two.angle - run.origin));
  assert.equal(run.press(time + (1000 * Math.abs(three.angle - run.origin)) / run.speed), 'miss');
  assert.equal(run.phase, 'early');
  assert.equal(run.remaining, 71);
  run.reset('Classic');
  assert.equal(run.markers.length, 1);
  assert.equal(run.remaining, 100);
});

test('Lock Shift detects early taps, late taps and missed sweeps, and pauses between frames', () => {
  const run = new LockRun();
  run.press(0);
  run.press(250);
  assert.equal(run.phase, 'early');
  run.press(1000);
  run.press(3000);
  assert.equal(run.phase, 'late');
  run.press(4000);
  run.press(5400);
  assert.equal(run.remaining, lockCount - 1);
  run.pause();
  assert.equal(run.expire(60000), false);
  run.press(61000);
  assert.equal(run.remaining, lockCount - 1);
  assert.equal(run.expire(61001), false);
  assert.equal(run.expire(64000), true);
  assert.equal(run.expire(65000), false);
  assert.equal(run.phase, 'late');
});

function rider(level: number, floor: Deck, x: number, z: number, elapsed = 0) {
  const run = new Run(level);
  run.phase = 'rolling';
  run.floor = floor;
  run.elapsed = elapsed;
  run.x = x;
  run.z = z;
  run.y = elevation(floor, z, x - shift(floor, elapsed)) + radius;
  return run;
}
for (const [i, course] of routes.entries()) {
  test(course.name + ' requires steering and has a keyboard solution', () => {
    const straight = new Run(i);
    for (let t = 0; t < 120 * 10 && !straight.falls; t++) straight.step(dt, 0, 1, false);
    assert.equal(straight.falls, 1);
    const run = new Run(i);
    // Follow the main trail, adjusting every 100 ms with digital inputs only.
    const points = course.tokens.slice(0, [8, 9, 13, 12, 16, 16][i] ?? course.tokens.length);
    const goal = course.goal;
    let next = 0;
    for (let t = 0; t < course.limit * 10 && run.phase !== 'finished' && !run.falls; t++) {
      const p = points[next];
      const floor = run.floor;
      const x = floor?.slide
        ? (floor.left + floor.right) / 2 + shift(floor, run.elapsed)
        : p
          ? p.x + shift(p.floor, run.elapsed)
          : goal.x;
      const z = p ? p.z : goal.z + 1;
      const dx = x - run.x,
        dz = z - run.z;
      if (floor && Math.hypot(dx, dz) < (course.precision ? 0.56 : 0.87)) next++;
      const lead = course.precision ? (floor?.surface === 'ice' ? 0.94 : 0.7) : 0.38;
      const key = (v: number) => (Math.abs(v) < 0.34 ? 0 : Math.sign(v));
      const side = key(dx - lead * run.vx),
        forward = key(dz - lead * run.vz);
      for (let j = 0; j < 12; j++) run.step(dt, side, forward, false);
    }
    assert.equal(run.phase, 'finished', JSON.stringify([run.x, run.z, next, run.elapsed, run.falls]));
    assert.equal(run.falls, 0);
    assert.ok(run.taken.size >= points.length / 2);
    const time = run.elapsed;
    run.step(dt, 1, 1, false);
    assert.equal(run.elapsed, time);
  });
  for (const [index, bridge] of course.decks.entries()) {
    if (!bridge.slide) continue;
    const name = course.name + ' bridge at ' + bridge.start;
    const lanes = [bridge.left + 0.01, (bridge.left + bridge.right) / 2, bridge.right - 0.01];
    test(name + ' carries parked riders for a full cycle, including on the seams', () => {
      for (const z of [bridge.start, (bridge.start + bridge.end) / 2, bridge.end]) {
        for (const x of [bridge.left, lanes[1], bridge.right]) {
          const run = rider(i, bridge, x, z);
          const fixed =
            z === bridge.start
              ? course.decks[index - 1]
              : z === bridge.end
                ? course.decks[index + 1]
                : undefined;
          const waiting = fixed && rider(i, fixed, x, z);
          while (run.elapsed < slidePeriod) {
            run.step(dt, 0, 0, false);
            assert.equal(run.floor, bridge);
            assert.ok(Math.abs(run.x - shift(bridge, run.elapsed) - x) < 1e-6);
            if (waiting) {
              waiting.step(dt, 0, 0, false);
              assert.equal(waiting.floor, fixed);
              assert.equal(waiting.x, x);
            }
          }
        }
      }
    });
    test(name + ' supports boarding and leaving at both ends throughout the swing', () => {
      for (const end of [-1, 1]) {
        const landing = course.decks[index + end];
        const seam = end < 0 ? bridge.start : bridge.end;
        for (let sample = 0; sample < 16; sample++) {
          // Include both direction changes and maximum speed. Cross near the middle of one step.
          const t = slidePeriod * (1 + sample / 16);
          for (const x of lanes) {
            for (const boarding of [true, false]) {
              const direction = boarding ? -end : end;
              const start = t - dt / 2;
              const run = rider(
                i,
                boarding ? landing : bridge,
                x + shift(bridge, boarding ? t : start),
                seam - direction * 0.025,
                start,
              );
              run.vz = direction * 6;
              const where = `z=${seam} lane=${x} phase=${sample}/16 boarding=${boarding}`;
              for (let n = 0; n < 10; n++) {
                run.step(dt, 0, 0, false);
                assert.equal(run.floor, boarding ? bridge : landing, where);
                const expected = x + shift(bridge, boarding ? run.elapsed : t);
                assert.ok(Math.abs(run.x - expected) < 0.001, where);
              }
            }
          }
        }
      }
    });
    test(name + ' still lets the ball roll off either exposed side', () => {
      for (const side of [-1, 1]) {
        const run = rider(i, bridge, side < 0 ? lanes[0] : lanes[2], (bridge.start + bridge.end) / 2);
        run.vx = side * 6;
        run.step(dt, 0, 0, false);
        assert.equal(run.floor, undefined);
        assert.equal(run.falls, 0);
        for (let n = 0; n < 120 && !run.falls; n++) run.step(dt, 0, 0, false);
        assert.equal(run.falls, 1);
      }
    });
  }
}
test('precision paths stay one or two checkers wide and the ring has two exposed rims', () => {
  for (const course of routes.filter((r) => r.precision)) {
    for (const d of course.decks) {
      if (d.ring) {
        const { inner, outer, z } = d.ring;
        assert.equal(outer - inner, 4);
        for (let i = 0; i < 48; i++) {
          const a = (i * Math.PI) / 24;
          for (const r of [inner - 0.01, inner, inner + 2, outer, outer + 0.01]) {
            assert.equal(contains(d, r * Math.cos(a), z + r * Math.sin(a)), r >= inner && r <= outer);
          }
        }
      } else assert.ok(Math.min(d.right - d.left, d.end - d.start) <= 4, course.name);
    }
    for (const gem of course.tokens) assert.ok(contains(gem.floor, gem.x, gem.z), course.name);
  }
});
test('a flat ledge preserves forward momentum through the longer arc, including while braking', () => {
  const i = routes.findIndex((r) => r.name === 'Sky Terrace');
  const lip = routes[i].decks.find((d) => d.lip)!;
  const run = rider(i, lip, lip.lip!.x, lip.end - 0.01);
  run.vz = 3;
  run.step(dt, 0, 0, false);
  const z = run.z,
    speed = run.vz;
  for (let n = 0; n < 84; n++) run.step(dt, 0, -1, true);
  assert.equal(run.floor, undefined);
  assert.equal(run.vz, speed);
  assert.ok(Math.abs(run.z - z - speed * 0.7) < 1e-6);
  assert.ok(run.z - lip.end > 2);
  for (let n = 0; n < 10 && !run.floor; n++) run.step(dt, 0, 0, true);
  assert.equal(
    run.floor,
    routes[i].decks.find((d) => d.target),
  );
});

test('course records keep time and coins from the same finish and preserve legacy times', () => {
  const values = new Map([['arcade.roll.v2.best.0', '20']]);
  const store = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const run = new Run();
  assert.deepEqual(readBest(0, store), { seconds: 20, coins: null });
  assert.equal(readBest(1, store), undefined);
  run.elapsed = 18;
  run.taken.add(0);
  assert.equal(finishBest(run, store)?.seconds, 20);
  run.phase = 'finished';
  const record = finishBest(run, store)!;
  assert.ok(record.recordedAt);
  assert.equal(record.seconds, 18);
  assert.equal(record.coins, 1);
  run.elapsed = 21;
  run.taken.add(1);
  assert.deepEqual(finishBest(run, store), record);
  assert.deepEqual(readBest(0, store), record);
  run.elapsed = 18;
  assert.equal(finishBest(run, store)?.coins, 2);
  run.elapsed = 17.123;
  run.taken.clear();
  finishBest(run, store);
  assert.equal(readBest(0, store)?.coins, 0);
  assert.equal(lapTime(readBest(0, store)!.seconds), '0:17.123');
  assert.equal(lapTime(59.9999), '1:00.000');
  values.set('arcade.roll.v3.best.1', 'corrupt');
  assert.equal(readBest(1, store), undefined);
});

test('every marked drop catches a slow approach on the intended floor', () => {
  let drops = 0;
  for (const [i, course] of routes.entries()) {
    if (!course.precision) continue;
    for (const [n, floor] of course.decks.entries()) {
      if (!floor.lip) continue;
      const { x, z, dx, dz } = floor.lip;
      const next = course.decks.slice(n + 1).find((d) => d.target)!;
      const run = rider(
        i,
        floor,
        dx === 1 ? floor.right - 0.01 : dx === -1 ? floor.left + 0.01 : x,
        dz === 1 ? floor.end - 0.01 : z,
      );
      run.vx = 3 * dx;
      run.vz = 3 * dz;
      run.step(dt, 0, 0, false);
      assert.equal(run.floor, undefined, course.name);
      for (let t = 0; t < 120 && !run.floor; t++) run.step(dt, 0, 0, true);
      assert.equal(run.floor, next, course.name);
      assert.ok(Math.hypot(run.x - next.target!.x, run.z - next.target!.z) < 1, course.name);
      drops++;
    }
  }
  assert.equal(drops, 25);
});
test('too much forward speed overshoots the first shelf on Sky Terrace', () => {
  const i = routes.findIndex((r) => r.name === 'Sky Terrace');
  const floor = routes[i].decks.find((d) => d.lip)!;
  const run = rider(i, floor, floor.lip!.x, floor.end - 0.01);
  run.vz = 13;
  for (let t = 0; t < 200 && !run.falls; t++) run.step(dt, 0, 0, true);
  assert.equal(run.falls, 1);
});
test('ice cuts speed once on entry, then reduces steering, rolling friction and braking', () => {
  const level = routes.findIndex((r) => r.name === 'First Frost');
  const [start, ice] = routes[level].decks;
  const run = rider(level, start, 0, start.end - 0.01);
  run.vz = 10;
  run.step(dt, 0, 0, false);
  assert.equal(run.floor, ice);
  assert.ok(run.vz > 7 && run.vz < 7.3);
  run.step(dt, 0, 0, false);
  assert.ok(run.vz > 7);
  for (const brake of [false, true]) {
    const dry = rider(level, start, 0, 0),
      slick = rider(level, ice, 0, ice.start + 1);
    dry.vz = slick.vz = 5;
    for (let i = 0; i < 48; i++) for (const r of [dry, slick]) r.step(dt, 1, 0, brake);
    assert.ok(slick.vz > dry.vz);
    if (!brake) assert.ok(slick.vx < dry.vx / 2);
    else assert.ok(slick.vz < 3);
  }
});
test('boost ramps launch a free flight across every speedway gap', () => {
  let jumps = 0;
  for (const [level, route] of routes.entries())
    for (const [i, landing] of route.decks.entries()) {
      const ramp = route.decks[i - 1];
      if (!ramp || ramp.end >= landing.start || ramp.surface !== 'boost') continue;
      jumps++;
      const run = rider(level, route.decks[i - 2], (ramp.left + ramp.right) / 2, ramp.start - 0.01);
      run.vz = 3;
      run.step(dt, 0, 1, false);
      assert.ok(run.vz >= 16);
      let airborne = false;
      for (let n = 0; n < 200 && run.floor !== landing; n++) {
        run.step(dt, 0, 1, false);
        if (!run.floor && run.z > ramp.end && run.z < landing.start && run.vy > 0) airborne = true;
      }
      assert.ok(airborne);
      assert.equal(run.floor, landing, route.name);
    }
  assert.ok(jumps >= 6);
});
test('red tiles only trip grounded contact, leave a safe lane and reset this stage once', () => {
  const level = routes.findIndex((r) => r.name === 'Red Alert');
  const floor = routes[level].decks.find((d) => d.danger)!;
  const z = floor.start + 1;
  const run = rider(level, floor, 0, z);
  run.floor = undefined;
  run.y += 1;
  run.step(dt, 0, 0, false);
  assert.equal(run.falls, 0);
  for (let i = 0; i < 120 && !run.falls; i++) run.step(dt, 0, 0, false);
  assert.equal(run.hitTile, true);
  for (let i = 0; i < 180; i++) run.step(dt, 0, 0, false);
  assert.equal(run.falls, 1);
  assert.equal(run.hitTile, false);
  assert.equal(run.level, level);
  assert.equal(run.phase, 'ready');
  const safe = rider(level, floor, 3, z);
  safe.step(dt, 0, 0, false);
  assert.equal(safe.phase, 'rolling');
});
test('a fast diagonal shortcut across the inside corner on Cold Start lands on the next deck', () => {
  const [, bank, landing] = routes[0].decks;
  const z = bank.end - 1.25;
  const run = rider(0, bank, bank.right + bend(bank, z) - 0.01, z);
  run.vx = 8;
  run.vz = 11;
  run.step(dt, 0, 0, false);
  assert.equal(run.floor, undefined);
  assert.equal(run.falls, 0);
  for (let n = 0; n < 45 && !run.floor; n++) run.step(dt, 0, 0, false);
  assert.equal(run.floor, landing);
  assert.ok(run.x > bank.right && run.vz > 0);
  assert.equal(run.falls, 0);
});
test('the same approach clears an upper lip but a low hit deflects down', () => {
  const landing = routes[0].decks[2];
  for (const high of [true, false]) {
    const run = rider(0, landing, 6, landing.start - radius - 0.02);
    run.floor = undefined;
    run.y = high ? radius - 0.07 : -0.2;
    run.vy = -1;
    run.vz = 14;
    for (let i = 0; i < 9; i++) run.step(dt, 0, 0, false);
    assert.equal(run.falls, 0);
    if (high) {
      for (let i = 0; i < 60 && !run.floor; i++) run.step(dt, 0, 0, false);
      assert.equal(run.floor, landing);
      assert.ok(run.vz > 0);
    } else {
      assert.equal(run.floor, undefined);
      assert.ok(run.z < landing.start && run.vz <= 0);
      assert.ok(run.vy < -1 - 26 * 9 * dt, 'impact adds to the downward speed from gravity');
    }
  }
});
test('an airborne landing on a moving bridge preserves world momentum', () => {
  const bridge = routes[3].decks[1];
  const run = rider(3, bridge, 0, 12);
  run.floor = undefined;
  run.y += 0.01;
  run.vy = -2;
  run.step(dt, 0, 0, false);
  assert.equal(run.floor, bridge);
  assert.equal(run.falls, 0);
  assert.equal(run.y, radius);
  run.step(dt, 0, 0, false);
  assert.ok(Math.abs(run.x) < 0.001, 'the bridge should not instantly pull the ball sideways');
});
test('banked tracks bend the playable edges and pull the ball toward the low centre', () => {
  const bank = routes[0].decks.find((d) => d.bank && d.bend)!;
  const z = (bank.start + bank.end) / 2;
  const centre = (bank.left + bank.right) / 2 + bend(bank, z);
  for (const side of [-1, 1]) {
    const x = centre + side * ((bank.right - bank.left) / 2 - 0.05);
    const run = rider(0, bank, x, z);
    run.step(dt, 0, 0, false);
    assert.equal(run.floor, bank);
    assert.ok(run.vx * side < 0);
    assert.ok(run.y > elevation(bank, z, centre) + radius);
  }
});
test('a fall restarts the attempt and the timer waits for movement', () => {
  const run = new Run();
  for (let i = 0; i < 120; i++) run.step(dt, 0, 1, false);
  assert.equal(run.taken.size, 1);
  const speed = run.vz;
  run.step(dt, 0, 0, false);
  assert.ok(run.vz > speed * 0.95);
  for (let i = 0; i < 70; i++) run.step(dt, 0, 0, true);
  assert.ok(run.vz < speed * 0.1);
  for (let i = 0; i < 600 && run.phase !== 'ready'; i++) run.step(dt, 1, 0, false);
  assert.equal(run.phase, 'ready');
  assert.equal(run.falls, 1);
  assert.equal(run.taken.size, 0);
  run.step(dt, 0, 0, false);
  assert.equal(run.elapsed, 0);
  assert.equal(run.x, 0);
  assert.equal(run.z, 0);
});
test('gate misses do not win and timeouts freeze play', () => {
  const run = new Run();
  const { goal, decks } = run.route;
  run.x = goal.x + 3;
  run.z = goal.z - 0.01;
  run.vz = 5;
  run.y += goal.y;
  run.floor = decks.at(-1);
  run.step(dt, 0, 1, false);
  assert.ok(run.z > goal.z);
  assert.equal(run.phase, 'rolling');
  run.elapsed = run.route.limit;
  run.step(dt, 0, 1, false);
  const z = run.z;
  run.step(dt, 1, 1, false);
  assert.equal(run.phase, 'timeout');
  assert.equal(run.z, z);
});
test('circuit rotations respect boundaries and only matching connectors carry power', () => {
  assert.equal(rotate(9), 3);
  assert.equal(powered([2, 10, 10, 8]).size, 2);
  assert.equal(powered([2, 12, 2, 9]).size, 4);
  for (let i = 0; i < 50; i++) {
    const { tiles } = circuit(i);
    assert.ok(powered(tiles).size < tiles.length);
    assert.deepEqual(tiles, circuit(i).tiles);
  }
});
test('activity is bounded to a palette, mode, count and load flag, and questions follow thread family then age', () => {
  const selected = {
    id: 'root',
    provider: 'codex',
    title: 'private-title',
    active: { prompt: 'private-prompt', kind: 'chat' },
  } as Thread;
  const ask = (id: string, parent?: string, updated = 1) =>
    ({ id, parent, updated, approval: { id, text: 'private' } }) as Thread;
  const threads = [ask('old'), ask('peer', 'root', 9), selected, ask('other', undefined, 3)];
  const host = { cpuPercent: 20, memoryAvailable: 3e9 } as Snapshot['host'];
  assert.deepEqual(flight({ threads, host }, selected), {
    pilot: 'mint',
    count: 1,
    economical: false,
    mode: 'Working',
  });
  selected.active!.kind = 'review';
  assert.equal(flight({ threads, host }, selected).mode, 'Reviewing');
  assert.equal(flight({ threads: [], host }).mode, 'Free play');
  assert.equal(flight({ threads, host: { ...host, cpuPercent: 90 } }, selected).economical, true);
  assert.equal(flight({ threads, host: { ...host, memoryAvailable: 200 } }, selected).economical, true);
  assert.equal(nextQuestion(threads, selected)?.id, 'peer');
  assert.equal(nextQuestion(threads)?.id, 'old');
  assert.equal(nextQuestion([ask('root'), ...threads], selected)?.id, 'root');
  assert.equal(nextQuestion([selected], selected), undefined);
});

function chat(id: string, status: Thread['status'], updated = 1): Thread {
  return {
    id,
    title: id,
    status,
    provider: 'demo',
    created: 1,
    updated,
    children: [],
    queue: [],
    messages: [],
  };
}

test('Arcade announces new finishes once and never treats an agent waiting on other agents as a question', () => {
  const activity = arcadeNotices();
  const old = chat('old', 'idle');
  const team = chat('team', 'waiting');
  const running = chat('other', 'running');
  assert.equal(activity.observe([old, team, running], old), null);
  const finished = chat('other', 'idle', 2);
  const first = activity.observe([old, team, finished], old);
  assert.deepEqual(first, { kind: 'finished', revision: 1 });
  assert.equal(activity.observe([{ ...old, updated: 5 }, team, finished], old), first);
  const instant = chat('instant', 'idle', 3);
  const all = [old, team, finished, instant];
  const latest = activity.observe(all)!;
  assert.equal(activity.open(first!.revision), undefined);
  assert.equal(activity.open(latest.revision), 'instant');
  assert.equal(activity.open(activity.observe(all)!.revision), 'other');
  assert.equal(activity.observe(all), null);
  assert.equal(activity.observe([old, team, running]), null);
  assert.equal(activity.observe([old, team, chat('other', 'failed')]), null);
  assert.equal(activity.observe([old, { ...team, status: 'idle', retired: true }]), null);
  activity.observe();
  assert.equal(activity.observe(all), null);
});

test('a quick follow-up between snapshots counts as a finish while title edits and sidebar moves do not', () => {
  const activity = arcadeNotices();
  const row = { ...chat('chat', 'idle'), activityAt: 1 };
  assert.equal(activity.observe([row]), null);
  assert.equal(activity.observe([{ ...row, title: 'Edited', updated: 2 }]), null);
  assert.equal(activity.observe([{ ...row, settled: true, activityAt: 3 }]), null);
  assert.equal(activity.observe([{ ...row, settled: false, activityAt: 4 }]), null);
  const first = activity.observe([{ ...row, activityAt: 5 }])!;
  assert.equal(first.kind, 'finished');
  const followUp = { ...row, activityAt: 6 };
  const second = activity.observe([followUp])!;
  assert.equal(activity.open(first.revision), undefined);
  assert.equal(activity.open(second.revision), row.id);
  assert.equal(activity.observe([followUp]), null);
});

test('snoozed threads stay quiet until a request wakes them', () => {
  const activity = arcadeNotices();
  const snoozedUntil = Date.now() + 60_000;
  const goal: Thread = { ...chat('goal', 'idle'), goalPaused: true, snoozedUntil };
  assert.equal(activity.observe([chat('task', 'running'), goal]), null);
  assert.equal(activity.observe([{ ...chat('task', 'idle'), snoozedUntil }, goal]), null);
  assert.equal(activity.observe([{ ...chat('task', 'idle'), settled: false, activityAt: 3 }, goal]), null);
  const awake = { ...chat('task', 'approval'), approval: { id: 'ask', text: 'private' } };
  const notice = activity.observe([awake, goal])!;
  assert.equal(activity.open(notice.revision), 'task');
  assert.equal(activity.observe([{ ...awake, snoozedUntil }, goal]), null);
  assert.equal(activity.open(notice.revision), undefined);
});

test('reply notices outrank finishes and an old click cannot open a replacement approval', () => {
  const activity = arcadeNotices();
  const goal: Thread = { ...chat('goal', 'idle'), goalPaused: true };
  const request = (id: string) => ({ ...chat('task', 'approval'), approval: { id, text: 'private' } });
  const first = activity.observe([request('one'), goal])!;
  assert.deepEqual(first, { kind: 'reply', revision: 1 });
  const next = activity.observe([request('two'), goal])!;
  assert.equal(activity.open(first.revision), undefined);
  assert.equal(activity.open(next.revision), 'task');
  const answer = chat('task', 'idle');
  const paused = activity.observe([answer, goal])!;
  assert.equal(paused.kind, 'reply');
  assert.equal(activity.open(paused.revision), 'goal');
  assert.equal(activity.open(next.revision), undefined);
  const done = activity.observe([answer])!;
  assert.equal(done.kind, 'finished');
  assert.equal(activity.open(done.revision), 'task');
  activity.observe();
  assert.equal(activity.open(done.revision), undefined);
});
