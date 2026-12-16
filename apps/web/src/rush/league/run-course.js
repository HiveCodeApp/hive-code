import { launchHeight, rimHeight } from './scoring.js';
// Each string describes three lanes, facing forward. Dots are clear routes.
// Mark a preferred line with a lane offset and place the coin trail along it.
const hazard = { W: 'wall', J: 'jump', S: 'slide', V: 'vault' };
const pick = (run, xs) => xs[Math.floor(run.random() * xs.length)];
const flip = ([line, lane]) => [reverse(line), -lane];

function opening(run) {
  const high = run.random() < 0.68;
  const start = 24 + run.random() * 7;
  const side = pick(run, [-1, 1]);
  // A side trail trades the opening shield for a scoring boost. Both
  // approaches leave enough time to rejoin the elevated middle lane.
  for (let j = 0; j < 9; j++) {
    const at = 7 + j * 1.85;
    if (j === 4) run.add(pick(run, ['double', 'magnet']), side, at, 1.1);
    else run.add('coin', side, at, 0.92);
  }
  const low = run.random() < 0.5;
  const moves = [
    [low ? '.S.' : '.J.', 0],
    [low ? '.J.' : '.S.', 0],
    [pick(run, ['.W.', 'JW.', 'SW.']), 1],
    [pick(run, ['J.J', 'S.W', 'W.S']), 0],
    ['.V.', 0],
    pick(
      run,
      run.mode
        ? [
            ['JW.', -1],
            ['SW.', -1],
          ]
        : [
            ['W.S', 1],
            ['W.J', 1],
          ],
    ),
  ];
  if (run.random() < 0.5) [moves[1], moves[2]] = [moves[2], moves[1]];
  run.intro = side === 1 ? moves : moves.map(flip);
  run.lastLaunch = 0;
  return launch(run, start, 0, high, 0);
}
// Basketball strings vertical actions together; football emphasizes cuts
// and low gates. These drives join the deck after the first two sections.
const overtime = [
  [
    [
      ['.JW', 0],
      ['WJ.', 0],
      ['.VJ', 1],
      ['WVW', 0],
    ],
    [
      ['VSW', -1],
      ['JJJ', 0],
      ['.WJ', 1],
      ['WSV', 0],
    ],
    [
      ['JS.', -1],
      ['WVW', 0],
      ['SWJ', 1],
      ['.JV', 0],
    ],
    [
      ['J.V', 1],
      ['JW.', 1],
      ['VJW', 0],
      ['SSS', 0],
    ],
  ],
  [
    [
      ['.WS', 1],
      ['W.W', 0],
      ['SWW', -1],
      ['JSW', 0],
    ],
    [
      ['WSW', 0],
      ['.WW', -1],
      ['J.W', 0],
      ['WWS', 1],
    ],
    [
      ['.WV', -1],
      ['SSS', 0],
      ['WW.', 1],
      ['SWJ', 1],
    ],
    [
      ['WS.', 0],
      ['VW.', 1],
      ['WVW', 0],
      ['S.W', -1],
    ],
  ],
];
// A drive is mirrored as a unit so successive cuts and jumps have a rhythm.
const drives = [
  [
    [
      ['W.J', 0],
      ['JSW', 0],
      ['.WW', -1],
      ['VJ.', 0],
    ],
    [
      ['.JW', 0],
      ['W.V', 1],
      ['WSW', 0],
      ['J.S', -1],
    ],
    [
      ['J.W', 0],
      ['WJ.', 0],
      ['.WJ', 1],
      ['.SW', 0],
    ],
    [
      ['WWS', 1],
      ['JVW', 0],
      ['.SJ', -1],
      ['JJJ', 0],
    ],
    [
      ['VWJ', -1],
      ['.JW', 0],
      ['W.S', 1],
      ['SSS', 0],
    ],
  ],
  [
    [
      ['.WS', -1],
      ['W.S', 0],
      ['WW.', 1],
      ['JSW', 0],
    ],
    [
      ['SW.', -1],
      ['WJW', 0],
      ['SSS', 1],
      ['V.W', 0],
    ],
    [
      ['J.W', 0],
      ['.WW', -1],
      ['W.W', 0],
      ['WWS', 1],
    ],
    [
      ['WVW', 0],
      ['WW.', 1],
      ['WSJ', 0],
      ['.WS', -1],
    ],
    [
      ['WSW', 0],
      ['JWS', -1],
      ['.VW', 0],
      ['W.J', 1],
    ],
  ],
];

export const deckHeight = 1.65;
export const pace = (d) => 13 + 10 * (1 - Math.exp(-d / 850));
const reverse = (s) => s[2] + s[1] + s[0];
const speedAt = (d) => pace(d + 12);

function chooseRow(run, n, stage) {
  if (run.intro && n < run.intro.length) return run.intro[n];
  if (!run.drive.length) {
    const book = stage < 2 ? drives[run.mode] : [...drives[run.mode], ...overtime[run.mode]];
    if (stage >= 2 && !run.overtime) {
      run.overtime = true;
      run.bag = overtime[run.mode].map((_, i) => drives[run.mode].length + i);
    }
    // Draw each drive before repeating one. One RNG injection suffices for replays.
    if (!run.bag.length) run.bag = book.map((_, i) => i);
    const index = Math.floor(run.random() * run.bag.length);
    const pattern = book[run.bag.splice(index, 1)[0]];
    let mirror = run.random() < 0.5;
    if (Math.abs(run.route - (mirror ? -1 : 1) * pattern[0][1]) === 2) mirror = !mirror;
    run.drive = pattern.map((p) => (mirror ? flip(p) : p));
    // Leave the lane indicated by the coin arc intact. Vary only the
    // alternatives, so an improvised route can change between runs.
    if (stage >= 1)
      run.drive = run.drive.map(([line, lane]) => {
        const chars = [...line];
        const options = [0, 1, 2].filter((i) => i !== lane + 1);
        const i = pick(run, options);
        if (run.random() < 0.62)
          chars[i] = pick(run, stage < 3 ? ['J', 'S', 'W', '.'] : ['J', 'S', 'W', 'V']);
        if (chars.every((ch) => ch === '.')) chars[i] = run.mode ? 'S' : 'J';
        return [chars.join(''), lane];
      });
  }
  return run.drive.shift();
}

function launch(run, start, lane, elevated, exit) {
  const height = elevated ? deckHeight : 0;
  const pad = start + (elevated ? 22 : 9);
  if (elevated) {
    run.add('ramp', lane, start + 4);
    run.add('deck', lane, start + 16);
  }
  // The outer lane offers a guaranteed pickup in exchange for the shot.
  if (start > 100 && run.random() < 0.62) {
    const side = lane ? 0 : pick(run, [-1, 1]);
    for (let j = -2; j <= 2; j++) {
      if (!j) run.add(pick(run, ['double', 'magnet', 'shield']), side, pad, 0.95);
      else run.add('coin', side, pad + j * 2.12, 0.9);
    }
  }
  // Side lanes bypass the challenge. Do not place a mandatory gate until
  // landing plus enough time to make two cuts or a fresh double jump.
  for (let s = 0; s < pad - start - 1; s += 2) {
    run.add('coin', lane, start + s, 0.86 + height * Math.min(s / 8, 1));
  }
  const goalAt = pad + speedAt(pad) * 0.66;
  const padItem = run.add('spring', lane, pad, height);
  const goal = run.add('goal', exit, goalAt, run.mode ? 0 : height + rimHeight);
  goal.base = height;
  padItem.goal = goal;
  for (const t of [0.12, 0.26, 0.4, 0.79, 0.93]) {
    const y =
      t < 0.66
        ? launchHeight(run.mode, height, height, t / 0.66)
        : run.mode
          ? 0
          : Math.max(0, height + 1.095 - 4.46 * (t - 0.66) - 12.5 * (t - 0.66) ** 2);
    const u = Math.min(1, t / 0.48);
    run.add('coin', lane + (exit - lane) * u * u * (3 - 2 * u), pad + t * speedAt(pad), y + 0.88);
  }
  run.route = exit;
  run.next = pad + speedAt(pad) * 2.12 + 2;
}

function fork(run, at, speed, stage) {
  // Keep the ramp entrance past the previous row. At full speed this
  // leaves enough time to land and make two cuts before the first star.
  if (stage >= 1 && (!run.trial || at + 18 < run.trial * 250)) at += 7;
  // Never offer flight late in a section preceding a skill objective.
  const attack = ['double', 'magnet'];
  if (stage > 0 && stage % 4 !== 1 && run.lastLaunch === stage) attack.push('flight');
  const choices = [pick(run, attack), pick(run, ['shield', 'double', 'magnet'])];
  if (choices[0] === choices[1]) choices[1] = 'shield';
  if (run.random() < 0.5) choices.reverse();
  // At a power fork the central line is an optional shooting or passing
  // opportunity. Use the fork position to vary the side without consuming
  // more route random numbers, keeping earlier Daily Cup courses playable.
  const targetAt = at + speed * 0.54;
  if (!run.trial || targetAt < run.trial * 250 - 2) {
    const target = run.add('target', 0, targetAt, run.mode ? 2.18 : 3.05);
    target.x = (Math.floor(at * 1000) & 1 ? 1 : -1) * 3.46;
    target.line = at;
  }
  // The raised branch is opposite the receiver or basket. The primary
  // route, including its random stream and guaranteed recovery time, stays intact.
  const high =
    stage >= 1 && (!run.trial || at + 9 < run.trial * 250) ? (Math.floor(at * 1000) & 1 ? -1 : 1) : 0;
  if (high) {
    run.add('ramp', high, at - 12);
    run.add('deck', high, at);
    const series = { at, total: 0 };
    for (const [i, d] of [-10.25, -5.35, 6.35].entries()) {
      const floor = deckHeight * Math.min(1, (16 + d) / 8);
      const y = floor + (i < 2 ? 1.04 : run.mode ? 0.493 : 2.53);
      Object.assign(run.add('star', high, at + d, y), { series, i });
    }
    // Keep a flying power on the ground route so it cannot take the
    // player away before they can slide through the final star.
    if (high < 0 && choices[0] === 'flight') choices.reverse();
    if (high > 0 && choices[1] === 'flight') choices.reverse();
  }
  run.add(choices[0], -1, at, 1.05 + (high === -1 ? deckHeight : 0)).choice = choices;
  run.add(choices[1], 1, at, 1.05 + (high === 1 ? deckHeight : 0));
  for (let i = -3; i <= 3; i++) run.add('coin', 0, at + speed * i * 0.12, 0.85);
  run.route = 0;
  // Recovery after the last star includes a possible jump from the deck
  // and a fresh pair of inputs if the following row is a high vault.
  if (high) for (let i = 4; i < 9; i++) run.add('coin', 0, at + speed * i * 0.12, 0.85);
  run.next = at + (high ? 7 + speed * 1.47 : speed * 1.28);
}

function weave(run, at, speed) {
  const side = run.route || (run.random() < 0.5 ? 1 : -1);
  const path = pick(
    run,
    run.mode
      ? [
          [side, 0, -side, 0],
          [0, side, 0],
          [side, 0, -side],
        ]
      : [
          [0, side, 0, -side],
          [0, -side, 0],
          [side, 0, side],
        ],
  );
  const beat = 0.68 + run.random() * 0.17;
  for (const lane of path) {
    const row = { at, scored: false };
    for (let l = -1; l <= 1; l++) {
      if (l !== lane) run.add('wall', l, at).row = row;
    }
    for (let i = -1; i <= 1; i++) run.add('coin', lane, at + i * speed * 0.1, 0.84);
    at += speed * beat;
  }
  run.route = path.at(-1);
  run.next = at + speed * 0.47;
}

export function placeRow(run) {
  const at = run.next,
    speed = speedAt(at),
    stage = Math.floor(at / 250),
    pos = at % 250;
  // Plan against absolute distance, never frame timing or player actions.
  // Only the current section is retained as the runner moves forward.
  if (run.section?.stage !== stage) {
    const swap = stage > 0 && stage % 4 !== 2 && run.random() < 0.46;
    const first = 22 + run.random() * 36,
      second = 135 + run.random() * (swap ? 18 : 43);
    run.section = {
      stage,
      launch: swap ? second : first,
      fork: swap ? first : second,
      weave: stage >= 3 && run.random() < 0.62,
    };
  }
  if (stage === 0 && run.lastLaunch < 0) return opening(run);
  const section = run.section;
  if (stage > run.lastLaunch && pos >= section.launch) {
    run.lastLaunch = stage;
    const entry = pick(run, run.route ? [run.route, 0] : [-1, 0, 1]);
    const exit =
      stage < 2 || (stage % 4 !== 2 && run.random() < 0.27) ? entry : entry ? 0 : pick(run, [-1, 1]);
    return launch(run, at, entry, run.random() < 0.66, exit);
  }
  if (stage > run.lastFork && pos >= section.fork) {
    run.lastFork = stage;
    return fork(run, at, speed, stage);
  }
  if (
    section.weave &&
    pos + speed * 3.87 <
      Math.min(
        stage > run.lastLaunch ? section.launch + 25 : 250,
        stage > run.lastFork ? section.fork + 25 : 250,
      )
  ) {
    section.weave = false;
    return weave(run, at, speed);
  }
  const n = run.gate++;
  let [line, lane] = chooseRow(run, n, stage);
  // The second section rewards gate clears. Guarantee that the marked
  // route has opportunities to earn them even on short, low-density draws.
  if (stage === 1 && line[lane + 1] === '.') {
    line = line.slice(0, lane + 1) + pick(run, ['S', 'J']) + line.slice(lane + 2);
  }
  const type = hazard[line[lane + 1]];
  const hasVault = line.includes('V');
  const beat = Math.max(1.06, 1.27 - stage * 0.035) + run.random() * 0.1;
  const gap = n < 5 ? 22 + run.random() * 4 : Math.max(18, speed * (hasVault ? 1.42 : beat));
  run.route = lane;
  const row = { at, scored: false };
  for (let l = -1; l <= 1; l++) {
    const item = hazard[line[l + 1]];
    if (!item) continue;
    run.add(item, l, at).row = row;
  }
  // Sample the same parabolas the player follows. A vault trail is visibly
  // higher than a regular jump even on the fastest part of the course.
  for (let j = -2; j <= 2; j++) {
    const t = j * 0.126;
    let y = 0.86;
    if (type === 'slide') y = 0.56;
    if (type === 'jump') y = 2.65 - 12.5 * t * t;
    if (type === 'vault') y = 3.95 - 12.5 * t * t;
    run.add('coin', lane, at + speed * t, y);
  }
  if (n >= run.nextPower && !hasVault) {
    run.nextPower = n + pick(run, [3, 4, 5, 6]);
    const power = pick(run, ['magnet', 'double', 'shield']);
    run.add(power, lane, at + speed * 0.62, 1.08);
  } else {
    for (let s = speed * 0.39; s < gap - speed * 0.44; s += 2.25) run.add('coin', lane, at + s, 0.86);
  }
  run.next = at + gap;
}
