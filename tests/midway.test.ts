import assert from 'node:assert/strict';
import test from 'node:test';
import { isPower } from '../apps/web/src/rush/midway/powers.ts';
import { Tour, stageSize, roundSeconds, rushTime, type Target } from '../apps/web/src/rush/midway/tour.ts';
import { craters, launchPads, waveTime } from '../apps/web/src/rush/midway/waves.ts';

const stage = stageSize(960, 540);
const phone = stageSize(356, 530);
function play(round = 0, seed = 0.315) {
  const tour = new Tour();
  tour.start(seed);
  tour.advance(3);
  for (let i = 0; i < round; i++) {
    tour.advance(roundSeconds);
    tour.advance(3);
  }
  return tour;
}

function lead(tour: Tour, match: (target: Target) => boolean = () => true) {
  for (let i = 0; i < 70; i++) {
    const targets = tour.targets(stage, false, tour.elapsed + tour.flight);
    const aim = targets.findLast(
      (t, i) =>
        t.opacity === 1 &&
        match(t) &&
        !targets.slice(i + 1).some((other) => Math.hypot(other.x - t.x, other.y - t.y) <= other.radius),
    );
    if (aim) {
      const shot = tour.toss(aim, stage)!;
      assert.equal(shot.points, 0);
      tour.advance(tour.flight);
      assert.ok(shot.points > 0);
      return shot;
    }
    tour.advance(0.1);
  }
  assert.fail('No target in the next seven seconds');
}

test('Scores are settled on impact, pausing freezes airborne throws and replay keeps the record', () => {
  const tour = new Tour();
  tour.start();
  const aim = { x: 0, y: 0 };
  assert.equal(tour.toss(aim, stage), undefined);
  tour.advance(3);
  for (let i = 0; i < 3; i++) {
    const target = tour.targets(stage, false, tour.flight).find((t) => t.opacity === 1)!;
    const shot = tour.toss(target, stage)!;
    assert.equal(tour.toss(target, stage), undefined);
    tour.advance(0.05);
    tour.paused = true;
    tour.advance(90);
    assert.equal(tour.remaining, 19.95);
    assert.equal(shot.landed, false);
    assert.equal(tour.toss(aim, stage), undefined);
    tour.paused = false;
    tour.advance(0.2);
    assert.ok(shot.points);
    tour.advance(roundSeconds - 0.25);
    if (i < 2) {
      assert.equal(tour.phase, 'ready');
      assert.equal(tour.round, i + 1);
      tour.advance(3);
    }
  }
  assert.equal(tour.phase, 'results');
  assert.equal(tour.hits, 3);
  const total = tour.total;
  assert.ok(total > 0);
  assert.ok(tour.scores.every((n) => n > 0));
  assert.equal(total, tour.scores[0] + tour.scores[1] + tour.scores[2]);
  assert.equal(tour.best, total);
  assert.equal(tour.toss(aim, stage), undefined);
  tour.start();
  assert.equal(tour.best, total);
  assert.equal(tour.total, 0);
  assert.equal(tour.attempts, 0);
  assert.equal(tour.round, 0);
});

test('A volley can have multiple balls in flight. Two shots cannot claim the same target', () => {
  const tour = play(1);
  const duck = tour.targets(stage, false, tour.flight).find((t) => t.opacity === 1)!;
  const a = tour.toss(duck, stage)!;
  tour.advance(0.115);
  const b = tour.toss(duck, stage)!;
  assert.equal(a.landed, false);
  assert.equal(b.landed, false);
  assert.deepEqual(tour.advance(0.3), [a, b]);
  assert.equal(a.points, duck.value * 2);
  assert.equal(tour.total, a.points);
  assert.equal(b.points, 0);
  assert.equal(tour.hits, 1);
  assert.equal(tour.streak, 0);
});

test('Pop clusters and unlock three one-use winged tickets by bursting a pair of stars', () => {
  const tour = play();
  const star = (t: Target) => t.kind === 5;
  const burst = lead(tour, star);
  assert.ok(burst.hits.length > 1);
  assert.equal(
    burst.points,
    burst.hits.reduce((sum, item) => sum + item.value, 0),
  );
  assert.ok(tour.targets(stage).every((t) => !burst.hits.some((hit) => hit.id === t.id)));
  assert.equal(lead(tour, star).bonus, 'Ticket rush!');
  assert.equal(tour.stamps.size, 0);
  tour.advance(1.2);
  assert.deepEqual(
    tour
      .targets(stage)
      .filter((t) => t.prop === 'ticket')
      .map((t) => t.value),
    [1000, 1500, 2000],
  );
  assert.equal(lead(tour, (t) => t.prop === 'ticket').bonus, 'Ticket!');
});

test('Ring sets require all colors. Consecutive hits grow the multiplier, a miss resets it', () => {
  const tour = play(2);
  for (const [i, kind] of [0, 0, 1, 2].entries()) {
    const shot = lead(tour, (t) => t.kind === kind && !t.prop);
    assert.equal(shot.points, shot.hits[0].value * (i === 3 ? 2 : 1) + (i === 3 ? 1500 : 0));
  }
  assert.equal(tour.stamps.size, 0);
  assert.equal(tour.multiplier, 2);
  tour.toss({ x: 0, y: 0 }, stage);
  tour.advance(0.35);
  assert.equal(tour.multiplier, 1);
  assert.equal(tour.longest, 4);
});

test('Fast ducks require a lead and the last airborne throw can earn double before the stop closes', () => {
  const tour = play(1);
  tour.advance(19.5);
  assert.ok(tour.rush);
  const now = tour.targets(stage).find((t) => t.opacity === 1 && t.depth === 0)!;
  const late = tour.toss(now, stage)!;
  tour.advance(0.42);
  assert.equal(late.points, 0);
  const duck = tour.targets(stage, false, tour.elapsed + tour.flight).find((t) => t.opacity === 1)!;
  const last = tour.toss(duck, stage)!;
  tour.advance(0.09);
  assert.equal(tour.remaining, 0);
  assert.equal(tour.toss(duck, stage), undefined);
  tour.advance(0.1);
  assert.equal(last.points, duck.value * 4);
  tour.advance(0.3);
  assert.equal(tour.round, 2);
});

test('All booths deliver groups of moving targets throughout a round, including on phones', () => {
  for (const size of [stage, phone])
    for (let i = 0; i < 3; i++) {
      const tour = play(i);
      const ids = new Set<number>();
      for (let t = 0; t < 20; t += 0.25) {
        const targets = tour.targets(size, false, t);
        const live = targets.filter((t) => t.opacity >= 0.45);
        assert.ok(live.length >= 2);
        assert.equal(new Set(targets.map((t) => t.id)).size, targets.length);
        for (const target of live) ids.add(target.id);
        const later = tour.targets(size, false, t + 0.25);
        assert.ok(
          live.some((a) => later.some((b) => a.id === b.id && Math.hypot(a.x - b.x, a.y - b.y) > 15)),
        );
      }
      assert.ok(ids.size >= 30);
    }
});

test('Parking on a rail stops after four throws. A sweep or fresh press starts a new volley', () => {
  const tour = play(1);
  const aim = { x: 350, y: 260 };
  for (let i = 0; i < 15; i++) {
    tour.toss(aim, stage, false, i !== 0);
    tour.advance(0.18);
  }
  assert.equal(tour.attempts, 4);
  assert.ok(tour.toss({ ...aim, x: 380 }, stage, false, true));
  tour.advance(0.19);
  assert.ok(tour.toss(aim, stage));
});

test('Bandits spring up at the front and share the bullseye goal with ducks', () => {
  const tour = play(1);
  for (const size of [stage, phone]) {
    const sample = tour.targets(size, false, 0);
    const front = sample.find((t) => t.prop === 'bandit')!;
    assert.ok(front.y > Math.max(...sample.filter((t) => !t.prop).map((t) => t.y)));
    assert.deepEqual(tour.targets(size, false, 0), sample);
    const another = play(1, 0.45)
      .targets(size)
      .find((t) => t.id === front.id)!;
    assert.notEqual(front.x, another.x);
    const moved = tour.targets(size, false, 0.5).find((t) => t.id === front.id)!;
    assert.notEqual(moved.x, front.x);
    assert.ok(!tour.targets(size, false, 2.3).some((t) => t.id === front.id));
  }
  const hit = lead(tour, (t) => t.prop === 'bandit');
  assert.equal(hit.points, 1400);
  assert.equal(lead(tour, (t) => !t.prop).bonus, 'Gold rush!');
  tour.advance(1.7);
  const targets = tour.targets(stage);
  assert.ok(!targets.some((t) => t.prop === 'ticket' || t.prop === 'bandit'));
  const carts = targets.filter((t) => t.prop === 'cart');
  assert.deepEqual(
    carts.map((t) => t.value),
    [1000, 1500, 2000],
  );
  assert.equal(new Set(carts.map((t) => t.y)).size, 1);
  assert.equal(lead(tour, (t) => t.prop === 'cart').bonus, 'Gold!');
  assert.equal(tour.stamps.size, 0);
});

test('Rocket and crater catches pay separately. A full set summons three moving arms with one jackpot', () => {
  const tour = play(2);
  assert.equal(lead(tour, (t) => t.prop === 'worm').points, 600);
  assert.equal(lead(tour, (t) => t.prop === 'rocket').points, 900);
  assert.equal(tour.stamps.size, 0);
  for (const color of [0, 1, 2]) lead(tour, (t) => !t.prop && t.kind === color);
  tour.advance(0.45);
  const targets = tour.targets(phone);
  assert.ok(!targets.some((t) => t.prop === 'ticket' || t.prop === 'worm'));
  const arms = targets.filter((t) => t.prop === 'arm');
  assert.equal(arms.length, 3);
  for (const arm of arms) {
    const later = tour.targets(phone, false, tour.elapsed + 0.3).find((t) => t.id === arm.id)!;
    assert.notEqual(arm.y, later.y);
    assert.ok(arm.x > arm.radius && arm.x < phone.width - arm.radius);
  }
  for (const arm of arms) {
    const hit = lead(tour, (t) => t.id === arm.id);
    assert.equal(hit.points, arm.value * tour.multiplier + (arm.kind === 2 ? 3000 : 0));
    assert.ok(!tour.targets(stage).some((t) => t.id === arm.id));
  }
  assert.equal(tour.throws.at(-1)?.bonus, 'Octo jackpot!');
  assert.equal(tour.stamps.size, 0);
});

test('The King clears space for his arms, then releases the foreground when time runs out', () => {
  const tour = play(2);
  for (const color of [0, 1, 2]) lead(tour, (t) => !t.prop && t.kind === color);
  const start = tour.elapsed;
  for (const size of [stage, phone]) {
    for (let t = 0.4; t < 4.44; t += 0.07) {
      const targets = tour.targets(size, false, start + t);
      const arms = targets.filter((t) => t.prop === 'arm');
      assert.equal(arms.length, 3);
      for (const arm of arms) {
        for (const other of targets.filter((t) => t.prop !== 'arm' && t.opacity > 0.45)) {
          assert.ok(Math.hypot(arm.x - other.x, arm.y - other.y) > arm.radius + other.radius);
        }
      }
    }
    for (const t of [0.07, 0.16, 0.25, 4.55, 4.64, 4.73]) {
      const frame = tour.targets(size, false, start + t);
      assert.ok(!(frame.some((t) => t.prop === 'arm') && frame.some((t) => t.prop === 'worm')));
    }
    const after = tour.targets(size, false, start + 5);
    assert.ok(!after.some((t) => t.prop === 'arm'));
    assert.ok(after.some((t) => t.prop === 'worm'));
  }
});

test('Each trestle changes elevation and scale. High side boards pay double for a center hit', () => {
  const tour = play(1);
  for (const size of [stage, phone]) {
    const sample = tour.targets(size);
    const perches = sample.filter((t) => t.prop === 'lookout');
    assert.equal(perches.length, 2);
    assert.ok(perches[0].x < size.width * 0.15 && perches[1].x > size.width * 0.85);
    assert.ok(perches.every((t) => t.y < size.height * 0.37));
    for (const row of [0, 1]) {
      const at = sample.find((t) => t.depth === row && !t.prop && t.opacity === 1)!;
      const next = tour.targets(size, false, 0.05).find((t) => t.id === at.id)!;
      assert.notEqual(at.radius, next.radius);
      assert.notEqual(at.clipY, next.clipY);
    }
  }
  assert.equal(lead(tour, (t) => t.prop === 'lookout').points, 2000);
});

test('Each rocket emerges through the lit hatch, then veers inward and recedes', () => {
  const tour = play(2);
  for (const size of [stage, phone]) {
    const source = new Map<number, number>();
    const launched = new Set<number>();
    for (let at = 0; at < 8; at += 0.04) {
      const targets = tour.targets(size, false, at);
      for (const pad of launchPads(size, waveTime(at, rushTime))) {
        if (pad.signal > 0.5 && pad.age < 0.55) source.set(pad.id, pad.x);
        const rocket = targets.find((t) => t.id === pad.id);
        if (!rocket || !source.has(pad.id)) continue;
        if (pad.age < 1.12) {
          assert.equal(rocket.x, source.get(pad.id));
          assert.ok(rocket.y <= rocket.clipY!);
        }
        if (pad.age > 2) {
          assert.ok((rocket.x - pad.x) * pad.direction > 0);
          assert.ok(rocket.y < pad.y - pad.size * 0.53);
          assert.ok(rocket.radius < pad.size * 0.3);
          launched.add(pad.x);
        }
      }
    }
    assert.equal(launched.size, 2);
  }
});

test('Alien waves reuse the same three holes, including after a catch and during the rush', () => {
  const tour = play(2);
  lead(tour, (t) => t.prop === 'worm');
  for (const size of [stage, phone]) {
    const holes = craters(size);
    const visits = holes.map(() => new Set<number>());
    for (let t = tour.elapsed; t < roundSeconds; t += 0.15) {
      for (const alien of tour.targets(size, false, t).filter((t) => t.prop === 'worm')) {
        const lane = holes.findIndex((hole) => hole.x === alien.hole?.x && hole.y === alien.hole.y);
        assert.ok(lane >= 0);
        assert.ok(holes[lane].y > size.height * 0.7);
        const neckX = alien.x - (holes[lane].y - alien.y) * Math.tan(alien.lean!);
        assert.ok(Math.abs(neckX - holes[lane].x) < 0.001);
        visits[lane].add(alien.id);
      }
    }
    assert.ok(visits.every((ids) => ids.size >= 6));
  }
});

test('The crater rim conceals the sides of a rising worm on desktop and phone', () => {
  for (const size of [stage, phone]) {
    const tour = play(2);
    const hole = craters(size)[0];
    // Find a partially raised head that spans the curved edge.
    for (let i = 0; i < 300; i++) {
      const worm = tour
        .targets(size, false, tour.elapsed + tour.flight)
        .find(
          (t) =>
            t.prop === 'worm' &&
            t.hole?.x === hole.x &&
            t.opacity >= 0.45 &&
            Math.abs(t.y - hole.y) < hole.radius * 0.15,
        );
      if (worm) break;
      tour.advance(0.01);
    }
    const center = { x: hole.x, y: hole.y + hole.lip * 0.9 };
    const side = { ...center, x: hole.x + hole.halfWidth * 0.6 };
    for (const [aim, expected] of [
      [side, 0],
      [center, 600],
    ] as const) {
      const trial = play(2);
      trial.advance(tour.elapsed);
      const worm = trial
        .targets(size, false, trial.elapsed + trial.flight)
        .find((t) => t.prop === 'worm' && t.hole?.x === hole.x)!;
      assert.ok(Math.hypot(worm.x - aim.x, worm.y - aim.y) < worm.radius);
      const shot = trial.toss(aim, size)!;
      trial.advance(trial.flight);
      assert.equal(shot.points, expected);
    }
  }
});

test('Each booth offers both powers on opposite sides, with five seconds per direct hit', () => {
  for (const round of [0, 1, 2]) {
    for (const size of [stage, phone]) {
      for (const reduced of [false, true]) {
        const tour = play(round);
        const badges = [];
        for (const time of [3.4, 12.4]) {
          tour.advance(time - tour.elapsed - tour.flight);
          const badge = tour.targets(size, reduced, time).find((t) => isPower(t.prop))!;
          assert.ok(badge && badge.opacity === 1);
          badges.push(badge);
          const shot = tour.toss(badge, size, reduced)!;
          assert.equal(tour.power, undefined);
          tour.advance(tour.flight);
          assert.equal(shot.points, 500);
          assert.equal(tour.stamps.size, 0);
          assert.equal(tour.power, badge.prop);
          assert.ok(!tour.targets(size, reduced).some((t) => t.id === badge.id));
          tour.paused = true;
          tour.advance(30);
          assert.ok(Math.abs(tour.powerRemaining - 5) < 1e-9);
          tour.paused = false;
          tour.advance(4.95);
          const late = tour.toss({ x: 20, y: 200 }, size, reduced)!;
          tour.advance(0.2);
          assert.equal(late.power, badge.prop);
          assert.equal(late.aims.length, badge.prop === 'scatter' ? 3 : 1);
          assert.equal(tour.power, undefined);
        }
        assert.deepEqual(badges.map((b) => b.prop).sort(), ['scatter', 'turbo']);
        assert.notEqual(badges[0].x < size.width / 2, badges[1].x < size.width / 2);
      }
    }
  }
});

test('A nearby gold star cannot activate or clear a hanging badge', () => {
  const tour = play(0, 0);
  const time = 2.8;
  const targets = tour.targets(stage, false, time);
  const badge = targets.find((t) => isPower(t.prop))!;
  const star = targets.find(
    (t) => t.kind === 5 && Math.hypot(t.x - badge.x, t.y - badge.y) < t.radius * 4.6,
  )!;
  tour.advance(time - tour.flight);
  const shot = tour.toss(star, stage)!;
  tour.advance(tour.flight);
  assert.equal(shot.hits[0].id, star.id);
  assert.equal(tour.power, undefined);
  assert.ok(tour.targets(stage).some((t) => t.id === badge.id));
});

test('Scatter earns two bullseyes with one throw and one streak increment', () => {
  const tour = play(1, 0.8);
  tour.advance(3.24);
  lead(tour, (t) => t.prop === 'scatter');
  tour.advance(4.175 - tour.elapsed);
  // Two adjacent ducks on the right rail line up with the center and right dots.
  const shot = tour.toss({ x: 843, y: 332 }, stage)!;
  tour.advance(tour.flight);
  assert.equal(shot.aims.length, 3);
  assert.equal(shot.hits.length, 2);
  assert.notEqual(shot.hits[0].id, shot.hits[1].id);
  assert.equal(shot.points, 2 * (shot.hits[0].value + shot.hits[1].value));
  assert.equal(shot.bonus, 'Gold rush!');
  assert.equal(tour.hits, 2);
  assert.equal(tour.attempts, 2);
  assert.equal(tour.streak, 2);
});

test('Turbo can overtake an airborne ring and doubles the stationary volley limit', () => {
  const tour = play(2, 0);
  tour.advance(3);
  const normalDelay = tour.repeatDelay;
  const badge = tour.targets(stage, false, tour.elapsed + tour.flight).find((t) => t.prop === 'turbo')!;
  tour.toss(badge, stage);
  tour.advance(0.11);
  const aim = { x: 0, y: 0 };
  const normal = tour.toss(aim, stage)!;
  tour.advance(0.08);
  const fast = tour.toss(aim, stage)!;
  assert.equal(fast.power, 'turbo');
  assert.equal(fast.aims.length, 1);
  assert.ok(tour.repeatDelay < normalDelay);
  assert.deepEqual(tour.advance(0.2), [fast, normal]);
  for (let i = 1; i < 8; i++) {
    assert.ok(tour.toss(aim, stage, false, true));
    tour.advance(tour.repeatDelay);
  }
  assert.equal(tour.toss(aim, stage, false, true), undefined);
  assert.ok(tour.toss({ x: 100, y: 100 }, stage, false, true));
  tour.advance(5);
  assert.equal(tour.repeatDelay, normalDelay);
  assert.equal(tour.power, undefined);
});
