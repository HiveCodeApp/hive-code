/* Aim Relay local benchmark • source data consists of 98 aggregate score quantiles. */
// Source board ID, title, entry count and score at each percentile in QUANTILES.
const QUANTILES = [0.01, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.97, 0.99, 0.999];
const REFERENCES = [
  [
    1103,
    'gp close long strafes',
    88310,
    [
      1646.93, 2403.22, 2846.57, 3312.08, 3605.47, 3851.92, 4087.93, 4305.73, 4437.46, 4695.69, 5041.3,
      5406.48, 5714.27, 6072.92,
    ],
  ],
  [
    11,
    'Tile Frenzy',
    582385,
    [38.09, 53.98, 61.18, 69.48, 75.55, 80.82, 85.78, 90.89, 96.23, 102.81, 111.62, 124.06, 134, 155.09],
  ],
  [544, '1wall5targets_pasu slow', 163895, [47, 67, 77, 89, 97, 104, 110, 116, 123, 131, 142, 155, 164, 191]],
  [
    600,
    'patTargetSwitch easy',
    56342,
    [4000, 4900, 5380, 5940, 6320, 6640, 6930, 7200, 7470, 7780, 8210, 8790, 9250, 10210],
  ],
  [
    121,
    'Thin Aiming Long Invincible',
    115107,
    [627, 969, 1149, 1385, 1571, 1736, 1896, 2059, 2237, 2450, 2753, 3171, 3483, 4006],
  ],
  [
    10,
    'Reflex Flick - Fair',
    181480,
    [
      14.75, 87.5, 170.42, 346.15, 569.41, 853.22, 1236.76, 1725.37, 2352.94, 3115.38, 4205, 5535.13, 6348,
      7311.39,
    ],
  ],
  [
    30,
    'Air Angelic 4 Voltaic',
    88658,
    [537, 894, 1076, 1296, 1470, 1630, 1792, 1968, 2175, 2433, 2818, 3361, 3709, 4276],
  ],
];
const MAP = [1, 0, 3, 1, 2, 6, 1, 1, 0, 5, 2, 4, 2, 1, 2, 2, 6, 4, 3, 2, 1, 2, 6, 1];
const TRACK = new Set([1, 5, 8, 11, 16, 17, 22]),
  SWITCH = new Set([2, 18]);
const FLICK_TIME = [
  0.422, 0, 0, 0.539, 0.449, 0, 0.63, 0.513, 0, 0.413, 0.582, 0, 0.443, 0.551, 0.556, 0.512, 0, 0, 0, 0.532,
  0.543, 0.496, 0, 0.501,
];
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const fmt = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 3 });
const ordinal = (n) =>
  n + ([11, 12, 13].includes(n % 100) ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
const escape = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (a) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[a],
  );

const MOTION = new Set([1, 2, 5, 10, 11, 15, 17, 18, 19, 21, 22]);
const styleSuffix = (c) => (c.pattern == null ? '' : ' · ' + ['Classic', 'Match', 'Evasive'][c.pattern]);

function settings(c = {}) {
  const m = clamp(num(c.mode, 0) | 0, 0, 23);
  const fixed = TRACK.has(m) || [6, 9, 12, 23].includes(m);
  const cells =
    m === 0 && Array.isArray(c.cells)
      ? [...new Set(c.cells.filter((n) => Number.isInteger(n) && n >= 0 && n < 35))].sort((a, b) => a - b)
      : [];
  const grid = cells.length >= 2 && cells.length < 35 ? cells : [];
  return {
    m,
    cells: grid,
    size: clamp(num(c.size, 1), 0.4, 2),
    secs: clamp(num(c.secs, 60), 10, 600),
    pattern: MOTION.has(m) ? clamp(num(c.pattern ?? 1, 1) | 0, 0, 2) : null,
    speed:
      TRACK.has(m) || SWITCH.has(m) || [4, 9, 10, 15, 19, 21].includes(m)
        ? clamp(num(c.speed, 1), 0.4, 2.5)
        : 1,
    spread: clamp(num(c.spread, 1), 0.45, 1.5),
    count: fixed
      ? 1
      : clamp(
          num(c.count, 3) | 0,
          SWITCH.has(m) || [13, 14].includes(m) ? 2 : 1,
          grid.length ? Math.min(grid.length - 1, 12) : 12,
        ),
    life: [4, 9, 15].includes(m) ? clamp(num(c.life, 1), 0.4, 3) : 1,
    bpm: m === 12 ? clamp(num(c.bpm, 105), 50, 220) : 105,
    dwell: SWITCH.has(m) ? clamp(num(c.dwell, 0.32), 0.12, 1.5) : 0.32,
    adaptive: !!c.adaptive,
  };
}

function logit(p) {
  return Math.log(p / (1 - p));
}
const X = QUANTILES.map(logit);
function quantile(values, p) {
  let i = 1;
  while (i < QUANTILES.length && QUANTILES[i] < p) i++;
  if (i === QUANTILES.length) return values.at(-1);
  // Interpolate log score against log odds. Continue the first segment below P01.
  const t = (logit(p) - X[i - 1]) / (X[i] - X[i - 1]);
  return values[i - 1] * Math.pow(values[i] / values[i - 1], t);
}

// Mean pair separation gives small custom grids a different pace from wide grids.
function geometry(cells) {
  if (!cells.length) return 1;
  let distance = 0;
  for (let i = 1; i < cells.length; i++)
    for (let j = 0; j < i; j++) {
      distance += Math.hypot(
        1.6 * ((cells[i] % 7) - (cells[j] % 7)),
        1.28 * (Math.floor(cells[i] / 7) - Math.floor(cells[j] / 7)),
      );
    }
  return clamp((distance * 2) / (cells.length * (cells.length - 1) * 4.8), 0.38, 1.7);
}

function estimate(c, ref, p, gridScale) {
  const { m, secs, count, speed, spread, size, dwell, bpm, life } = c;
  const q = quantile(ref[3], p);
  const targetBonus = 107 + 7 * p; // Mean on-target points/s or points/hit before streaks.
  if (TRACK.has(m) || SWITCH.has(m)) {
    const top = ref[3].at(-1);
    const natural =
      (q / top) * (m === 17 ? 0.81 : m === 22 ? 0.85 : m === 8 ? 0.945 : m === 18 ? 0.875 : 0.91);
    const odds = ((natural / (1 - natural)) * size ** 0.85) / speed ** 0.68;
    const travel = [5, 8, 16].includes(m) ? spread ** 0.35 : 1;
    let contact = odds / (odds + travel);
    if (SWITCH.has(m)) {
      const transit =
        (m === 18 ? 0.2 : 0.155) * (spread / size) ** 0.42 * (3 / count) ** 0.16 * (1.24 - 0.48 * p);
      contact *= dwell / (dwell + transit);
      return secs * contact * (targetBonus + 68 / dwell);
    }
    return secs * contact * targetBonus;
  }
  const density = [13, 14].includes(m) ? (count / 3) ** 0.11 : (3 / count) ** 0.095;
  const index = Math.log2(1 + (4 * spread * gridScale) / size) / Math.log2(5);
  const movement =
    FLICK_TIME[m] * (0.3 + 0.7 * index) * density * ([10, 15, 19, 21].includes(m) ? speed ** 0.29 : 1);
  const pace = (q / ref[3][6]) ** (m === 9 ? 0.31 : 0.91);
  const interval = movement / Math.max(0.01, pace);
  const accuracy = clamp(0.73 + 0.25 * p + 0.04 * Math.log(size / speed), 0.35, 0.993);
  let attempts = secs / interval,
    expirations = 0,
    rhythm = 0;
  if (m === 12) {
    const beat = 60 / bpm;
    const onBeat = 1 / (1 + (interval / beat) ** 3.2);
    attempts = Math.ceil(secs / beat) * onBeat;
    expirations = Math.max(0, Math.floor(secs / beat) - attempts * accuracy);
    rhythm = 50 * clamp(1 - interval / (beat * 1.5), 0, 1);
  } else if (m === 9) {
    // A random wait precedes each target. An expired target still uses its entire lifetime.
    const ttl = (0.83 * life) / speed;
    const success = 1 / (1 + (interval / ttl) ** 2.8);
    const appearances = secs / (0.595 / speed + success * Math.min(ttl, interval) + (1 - success) * ttl);
    attempts = appearances * success;
    expirations = appearances * (1 - success);
  } else if (m === 4 || m === 15) {
    const ttl = ((m === 4 ? 1.48 : Math.max(0.62, 2.48 - 0.0135 * secs)) * life) / speed;
    const fail = 1 / (1 + (ttl / (interval * count * 0.76)) ** 3.4);
    const turnover = (secs * count) / ttl;
    expirations = turnover * fail;
    if (m === 15) {
      const survival = Math.min(1, 5 / Math.max(0.01, expirations + attempts * (1 - accuracy)));
      attempts *= survival;
      expirations *= survival;
    }
  }
  const hits = attempts * accuracy;
  const chainChance = (accuracy * attempts) / Math.max(0.01, attempts + expirations);
  let combo = 0;
  for (let i = 1; i <= Math.min(20, hits); i++) combo += 0.75 * chainChance ** i * (1 - i / hits);
  return Math.max(
    0,
    hits * (targetBonus + combo + rhythm) -
      (attempts - hits) * ([13, 14].includes(m) ? 50 : 35) -
      expirations * 15,
  );
}

const memo = new Map();
function field(config) {
  const c = settings(config),
    key = JSON.stringify(c);
  if (memo.has(key)) return memo.get(key);
  const ref = REFERENCES[MAP[c.m]],
    scale = geometry(c.cells);
  // 999 equally spaced quantiles. The player gets the higher position on a tie.
  const scores = [];
  for (let i = 1; i <= 999; i++)
    scores.push(Math.max(scores.at(-1) || 1, Math.floor(estimate(c, ref, i / 1000, scale))));
  const value = { scores, c, ref, key };
  if (memo.size >= 20) memo.delete(memo.keys().next().value);
  memo.set(key, value);
  return value;
}

function rate(config, rawScore) {
  const score = Math.max(0, Math.floor(num(rawScore, 0)));
  const { scores, ref } = field(config);
  let i = 0;
  while (i < scores.length && scores[i] <= score) i++;
  const rank = 1000 - i;
  return {
    rank,
    total: 1000,
    percentile: i / 10,
    median: scores[499],
    next: scores[i] ?? null,
    p90: scores[899],
    p99: scores[989],
    reference: ref[0],
    name: ref[1],
  };
}

function widget(config, score) {
  const r = rate(config, score);
  return (
    '<span class="sb-widget"><b>SIMULATED FIELD' +
    styleSuffix(settings(config)).toUpperCase() +
    '</b><strong>#' +
    fmt(r.rank) +
    ' <small>/ 1,000</small></strong><span>' +
    ordinal(Math.floor(r.percentile)) +
    ' percentile &nbsp; ›</span></span>'
  );
}

const PAGE = 10;
const simLabel = (n) => 'Pace ' + String(n).padStart(3, '0');
const pctLabel = (value) => ordinal(Math.floor(value)) + ' percentile';
const controls = (label, action, extra = '') =>
  '<button type="button" data-sb="' + action + '" ' + extra + '>' + label + '</button>';
const numeric = (label, value) =>
  '<div><div class="over">' + label + '</div><b class="sb-value">' + value + '</b></div>';
const go = (max, jump) =>
  '<form data-sb="' +
  jump +
  '"><input class="sb-jump" type="number" min="1" max="' +
  max +
  '" inputmode="numeric" required aria-label="Go to rank" placeholder="Rank"/><button type="submit">Go</button></form>';
function pager(first, total, jump) {
  const end = Math.min(first + PAGE, total);
  return `<div class="sb-foot"><span class="muted">${fmt(first + 1)}–${fmt(end)} of ${fmt(total)}</span>
  ${go(total, jump)}<div class="sb-pages">${controls('‹', 'prev', 'aria-label="Previous ten" ' + (first <= 0 ? 'disabled' : ''))}${controls('›', 'next', 'aria-label="Next ten" ' + (end >= total ? 'disabled' : ''))}</div></div>`;
}
function transition(node, html) {
  const old = node.firstElementChild;
  if (old && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const p of node.querySelectorAll(':scope > .sb-prev')) p.remove();
    old.inert = true;
    old.setAttribute('aria-hidden', 'true');
    old.className = 'sb-prev';
    setTimeout(() => old.remove(), 190);
  } else node.replaceChildren();
  const fresh = document.createElement('div');
  fresh.className = 'sb-enter';
  fresh.innerHTML = html;
  node.prepend(fresh);
}

function mount(el, options = {}) {
  const { config = {}, names = [], runs = [], onPlay } = options;
  const modeName = (m) => escape(names[m] || 'Drill ' + String(m + 1).padStart(2, '0'));
  const cfgs = [config];
  const groups = new Map([[JSON.stringify(settings(config)), []]]);
  for (const run of runs)
    if (run?.config) {
      // Old scores predate motion styles. Preserve Classic on a replay of those settings.
      const saved =
        run.config.pattern == null && MOTION.has(Number(run.config.mode))
          ? { ...run.config, pattern: 0 }
          : run.config;
      const key = JSON.stringify(settings(saved));
      if (!groups.has(key)) {
        groups.set(key, []);
        cfgs.push(saved);
      }
      groups.get(key).push(run);
    }
  const root = document.createElement('section');
  root.className = 'sb';
  el.replaceChildren(root);
  root.innerHTML = `<div class="sb-head">
    <h1>Leaderboards</h1>
    <span class="sb-tag">Offline competition</span>
  </div><div class="sb-mount"></div>`;
  const area = root.querySelector('.sb-mount');
  const show = (html) => transition(area, html);
  let choice = 0,
    first = 0,
    details = false,
    useBest = true;
  const current = () => cfgs[choice];
  const sim = () => {
    const cfg = current(),
      { scores, c, ref, key } = field(cfg);
    const comparable = groups.get(key) || [];
    const pb = comparable.reduce((best, r) => (!best || r.score > best.score ? r : best), null);
    const run = useBest ? pb : comparable[0];
    const user = run && rate(cfg, run.score);
    return { scores, c, ref, comparable, run, user };
  };
  function drawSim() {
    const { scores, c, ref, comparable, run, user } = sim();
    const total = 999 + Number(!!run);
    first = clamp(first, 0, Math.floor((total - 1) / PAGE) * PAGE);
    const ranking = scores.map((s, i) => ({ s, name: simLabel(i + 1) })).reverse();
    if (run)
      ranking.splice(user.rank - 1, 0, {
        s: run.score,
        name: useBest ? 'You · best' : 'You · latest',
        you: true,
      });
    const yours = run ? Math.floor(run.score) : 0;
    const rows = ranking
      .slice(first, first + PAGE)
      .map((entry, i) => {
        const d = entry.s - yours;
        const rank = first + i + 1;
        return `<tr${entry.you ? ' class="me"' : ''}><td>#${fmt(rank)}</td><td>${entry.name}</td><td><strong>${fmt(entry.s)}</strong></td><td>${!run || entry.you ? '—' : (d > 0 ? '+' : '') + fmt(d)}</td></tr>`;
      })
      .join('');
    const headline = run
      ? `<div>
      <div class="over">${useBest ? 'Your best' : 'Latest run'} · ${fmt(yours)} pts</div>
      <div class="sb-hero">#${fmt(user.rank)} <small>/ 1,000</small></div>
      <div class="sb-track"><i style="width:${user.percentile}%"></i><b style="left:50%"></b><b style="left:90%"></b></div>
      <div class="sb-flex"><strong>${pctLabel(user.percentile)}</strong><span class="muted">${user.next == null ? 'Field leader' : fmt(user.next - yours) + ' pts to climb'}</span></div>
    </div>`
      : `<div><div class="over">Your place</div><div class="sb-hero">Unranked</div>
      <p>Finish a round to see where you land among 999 simulated scores.</p></div>`;
    const selector =
      cfgs.length > 1
        ? `<select class="sb-fit" data-sb-select aria-label="Select drill and settings">${cfgs
            .map((cfg, i) => {
              const s = settings(cfg);
              return `<option value="${i}" ${i === choice ? 'selected' : ''}>${i === 0 ? 'Current · ' : i + '. '}${modeName(s.m)}${styleSuffix(s)} · ${s.secs}s · ${Math.round(100 * s.size)}% size · ${Math.round(100 * s.speed)}% speed</option>`;
            })
            .join('')}</select>`
        : '';
    const info = details
      ? `<div class="sb-info">
      <h3>How the field works</h3>
      ${c.pattern !== null ? '<p>Each motion style has its own run history. All three use the same estimated pace targets because the reference data does not measure these styles separately.</p>' : ''}
      <p>The model uses 14 score quantiles from <strong>${escape(ref[1])}</strong> on KovaaK’s, sampled 16 Dec 2026. That board reported ${fmt(ref[2])} entries.</p>
      <p>Source scores at the 10th, 50th and 99th percentiles were ${fmt(ref[3][2])}, ${fmt(ref[3][6])} and ${fmt(ref[3][12])}. We interpolate the spread on a log scale, then estimate ${TRACK.has(c.m) ? 'time on target' : SWITCH.has(c.m) ? 'contact time and switches' : 'click pace, accuracy and streaks'} for this drill.</p>
      <p>Duration, geometry and movement settings affect the estimates. The lowest 1% is extrapolated. Each Pace number is a simulated performance level. The field is a training goal, never an official ranking.</p>

    </div>`
      : '';
    show(`<div class="sb-split">
      <div class="sb-pan sb-side">
        <div><div class="over accent">Simulated field${styleSuffix(c)}</div><h2 style="margin:.32rem 0 .5rem">${modeName(c.m)}</h2>
        <p>${c.secs}s · ${c.count} target${c.count === 1 ? '' : 's'} · ${Math.round(c.size * 100)}% size · ${Math.round(c.spread * 100)}% spread${c.speed !== 1 ? ' · ' + Math.round(c.speed * 100) + '% speed' : ''}</p></div>
        ${selector}
        ${headline}
        ${comparable.length > 1 ? `<div class="sb-set">${controls('Best', 'best', 'aria-pressed="' + useBest + '"')}${controls('Latest', 'latest', 'aria-pressed="' + !useBest + '"')}<span class="muted">${fmt(comparable.length)} runs</span></div>` : ''}
        <div class="sb-numbers">${numeric('Median', fmt(scores[499]))}${numeric('Top 10%', fmt(scores[899]))}${numeric('Top 1%', fmt(scores[989]))}</div>
        ${c.adaptive ? '<p>Adaptive runs use the starting settings for the comparison.</p>' : ''}
        ${onPlay ? controls('Train ' + modeName(c.m) + ' ›', 'play', 'class="primary"') : ''}
        ${controls(details ? 'Close scoring guide' : 'How are scores estimated?', 'details', 'aria-expanded="' + details + '"')}${info}
      </div>
      <div class="sb-pan">
        <div class="sb-bar"><h3>Simulated standings</h3><div class="sb-set">
        ${controls('Top 10', 'top', 'aria-pressed="' + (first === 0) + '"')}${run ? controls('My place', 'mine') : controls('Median', 'middle')}
        </div></div>
        <table aria-label="Simulated scores"><colgroup><col style="width:19%"><col style="width:35%"><col style="width:23%"><col style="width:23%"></colgroup>
        <thead><tr><th>Rank</th><th>Profile</th><th>Score</th><th>vs. you</th></tr></thead><tbody>${rows}</tbody></table>
        ${pager(first, total, 'jump')}
      </div></div>`);
  }
  function atMe() {
    const user = sim().user;
    first = user ? Math.floor((user.rank - 1) / PAGE) * PAGE : 0;
    drawSim();
  }

  function jump(rank) {
    first = Math.floor((rank - 1) / PAGE) * PAGE;
    drawSim();
  }

  root.addEventListener('change', (e) => {
    if (e.target.matches('[data-sb-select]')) {
      choice = Number(e.target.value);
      useBest = true;
      atMe();
    }
  });
  root.addEventListener('submit', (e) => {
    e.preventDefault();
    const rank = Number(e.target.querySelector('input').value);
    if (Number.isInteger(rank) && rank > 0) jump(rank);
  });
  root.addEventListener('click', (e) => {
    const button = e.target.closest('button[data-sb]');
    if (!button || button.disabled || button.closest('.sb-prev')) return;
    const action = button.dataset.sb;
    switch (action) {
      case 'play':
        return onPlay?.(settings(current()).m, current());
      case 'mine':
        return atMe();
      case 'middle':
        return jump(500);
      case 'details':
        details = !details;
        return drawSim();
      case 'best':
      case 'latest':
        useBest = action === 'best';
        return atMe();
      case 'top':
        return jump(1);
      case 'prev':
      case 'next':
        return jump(Math.max(1, first + 1 + (action === 'next' ? PAGE : -PAGE)));
    }
  });
  atMe();
  return () => root.remove();
}

export const Boards = { mount, widget, rate };
