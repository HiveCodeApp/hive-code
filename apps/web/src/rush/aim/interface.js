import { hasRawMouseSetting } from '../pointer';
import { cmPerTurn, maxYaw, minYaw, profiles, sensitivityFor, yawFor, yawForDistance } from './mouse.js';
import { carbonGrid } from './simulation.js';

export function gameUI(host, env) {
  const { icons, assets, engine, boards } = env;
  const $ = (q) => host.querySelector(q),
    $$ = (q) => [...host.querySelectorAll(q)];
  const icon = (name) => icons[name] || '',
    esc = (x) =>
      String(x ?? '').replace(
        /[<>&"']/g,
        (s) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[s],
      );
  const num = (x) => Math.round(x || 0).toLocaleString('en-US'),
    pct = (x) => (x * 100).toFixed(1) + '%',
    time = (s) => [Math.floor(s / 60), Math.ceil(s) % 60].map((n) => ('0' + n).slice(-2)).join(':');
  const all = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const types = ['Flicking', 'Tracking', 'Switching', 'Precision', 'Reflex', 'Arcade'];
  const modes = [
    [
      'Grid Rush',
      0,
      3,
      'Snap between three targets on a shifting grid. Chain clean hits to build your score.',
    ],
    [
      'Slipstream',
      1,
      1,
      'Hold left click and follow long lateral strafes. Read the slowdown before each turn.',
    ],
    ['Overdrive', 2, 4, 'Hold left click to fill a ring, then switch to the next moving target.'],
    ['Pinpoint', 3, 5, 'Clear tiny targets in a tight cluster. Make short, controlled adjustments.'],
    ['Flashpoint', 4, 3, 'Hit each target before its ring runs out. Prioritize the shortest fuse.'],
    ['Airborne', 1, 1, 'Hold left click and follow a drone through changes in height, speed and depth.'],
    ['Wide Split', 0, 1, 'Flick across the arena as the target jumps between the far edges.'],
    ['Scatter', 3, 6, 'Pick a path through six small targets. Keep a steady tempo without missing.'],
    [
      'Figure Eight',
      1,
      1,
      'Trace a smooth figure eight. Hold left click and stay locked through the crossover.',
    ],
    ['First Light', 4, 1, 'Wait for a single target to appear, then click. Early clicks extend the delay.'],
    ['Free Fall', 0, 4, 'Catch bouncing targets near the apex of each arc. Keep moving between hits.'],
    [
      'Razor Line',
      1,
      1,
      'Hold left click and track a tiny target as it drifts vertically during long strafes.',
    ],
    ['Backbeat', 5, 1, 'A target appears on every beat. Land each click early in its beat for extra points.'],
    ['Relay', 2, 5, 'Click the gold-ringed target. Read the field and follow the ring as it transfers.'],
    ['Blackout', 4, 6, 'Break the bright targets and avoid the dark decoys marked with an X.'],
    [
      'Last Stand',
      5,
      3,
      'Keep five lives through an accelerating storm. Each miss or timeout costs one life.',
    ],
    ['Orbit', 1, 1, 'Hold left click through an elliptical circuit. Match the change in apparent size.'],
    ['Juke', 1, 1, 'Hold left click through quick cuts and longer carries. React to each change of pace.'],
    ['Crossfire', 2, 5, 'Hold to charge targets that change direction. Switch as soon as each ring fills.'],
    ['Whirl', 0, 4, 'Read the curve of each target and click through the changing gaps.'],
    ['Depth Shift', 3, 4, 'Targets pop up at different depths. Read the size and adjust before each click.'],
    ['Sidewinder', 0, 5, 'Click targets sliding at independent speeds through horizontal lanes.'],
    ['Ricochet', 1, 1, 'Hold left click and match sharp diagonal rebounds and midair reversals.'],
    ['Home Base', 3, 1, 'Return to center after every outward flick. Keep both movements equally clean.'],
  ];
  const names = modes.map((m) => m[0]),
    maps = ['Summit Station', 'Neon Heights', 'Red Canyon', 'Ion Lab', 'Carbon Grid', 'Pearl Grid'];
  const motionNames = ['Classic', 'Match', 'Evasive'];
  const moves = (m) => [1, 2, 5, 10, 11, 15, 17, 18, 19, 21, 22].includes(m);
  const motionTag = (c) => (moves(c.mode) ? ' · ' + motionNames[c.pattern ?? 0] : '');
  const defaults = {
    pattern: 1,
    pace: 0,
    arena: carbonGrid,
    secs: 60,
    count: 3,
    speed: 1,
    size: 1,
    spread: 1,
    dwell: 0.32,
    bpm: 105,
    life: 1,
    adaptive: false,
    cells: [],
    seed: 0,
  };
  const system = {
    arena: carbonGrid,
    direct: false,
    cursorSpeed: 1,
    rawMouse: true,
    hiveDpi: '',
    skin: 0,
    cross: 2,
    crossSize: 0.91,
    color: 0xff2338,
    ink: 0xffffff,
    volume: 35,
    cap: 0,
    fps: false,
    brightness: 1,
    fx: true,
    hud: true,
    invert: false,
    fov: 103,
    fovAxis: 0,
    indicators: false,
    dpi: 800,
    sens: 0.4,
    profile: 0,
  };
  const scenarios = [
    ['Morning Circuit', 'Wake up your control with four short drills.', [0, 8, 3, 2], 30],
    ['Reactive Focus', 'Fast reversals, sudden reveals and changing arcs.', [17, 9, 22, 10], 45],
    ['Long Game', 'Build smooth tracking stamina across five paths.', [1, 5, 8, 16, 11], 60],
    ['Arcade Gauntlet', 'Rhythm, decoys, a relay and five lives.', [12, 14, 13, 15], 45],
    ['Precision Test', 'A repeatable baseline across three skill families.', [7, 11, 18], 60],
    [
      'Match Practice',
      'From long strafes to quick cuts. Finish with two Evasive drills.',
      [1, 17, 5, 18, 21, 22],
      30,
    ],
  ];
  let stage,
    layer,
    screen = 'home',
    modal = '',
    offset = 0,
    cat = -1,
    selected = 0,
    run,
    live = false,
    paused = false,
    replaying = false,
    hasReplay = false;
  let activeList = null,
    queueAt = 0,
    stageScores = [],
    editing = [],
    currentList = -1,
    records = [],
    noticeTimer,
    draft,
    muted = 35,
    eco = false,
    held = false;
  let save = {
    settings: { ...system },
    gameProfiles: [],
    tweaks: {},
    runs: [],
    lists: [],
    custom: [],
    xp: 0,
    selected: 0,
    stars: [],
  };
  // Keep existing drill history, playlists and mouse settings after the rename.
  const key = 'arcade.stratos.v1';
  try {
    let d = JSON.parse(localStorage.getItem(key));
    if (d?.settings && Array.isArray(d.runs))
      save = { ...save, ...d, settings: { ...system, ...d.settings } };
  } catch {}
  selected = clamp(+save.selected || 0, 0, 23);
  offset = selected - (selected % 6);
  function persist() {
    save.selected = selected;
    try {
      localStorage.setItem(key, JSON.stringify(save));
    } catch {
      notice('Storage unavailable. This session will stay in memory.');
    }
  }
  function notice(s) {
    const t = $('.toast');
    t.textContent = s;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      t.textContent = '';
    }, 3300);
  }
  const soft = (label, act, ic = '', cls = 'soft', more = '') =>
    `<button type="button" class="${cls}" data-do="${act}" ${more}>${icon(ic)}${label}</button>`;
  const btn = (ic, act, title, cls = '') =>
    soft('', act, ic, 'ico ' + cls, `title="${title}" aria-label="${title}"`);
  const tag = (t) => `<span class="chip">${t}</span>`;
  const stat = (label, v) =>
    `<div class="stat"><span class="label">${label}</span><strong>${v}</strong></div>`;
  const action = (txt, id, ic = 'play') => soft(txt, id, ic, 'cta');
  const radius = [
    0.55, 0.53, 0.52, 0.205, 0.5, 0.55, 0.41, 0.3, 0.45, 0.46, 0.48, 0.265, 0.55, 0.46, 0.49, 0.52, 0.48, 0.5,
    0.51, 0.48, 0.49, 0.43, 0.42, 0.32,
  ];
  const track = (i) => modes[i][1] === 1,
    sw = (i) => [2, 18].includes(i),
    single = (i) => track(i) || [6, 9, 12, 23].includes(i);
  const day = () => new Date().toISOString().slice(0, 10);
  const daily = () => Math.floor(Date.now() / 86400000);
  const dailyId = () => [14, 15, 12, 19, 0, 4, 10, 2, 18, 17, 5, 20, 3, 13][daily() % 14];
  const combos = () => [
    {
      title: 'Daily Run',
      info: `${names[dailyId()]} · ${day()} UTC · Same seed all day`,
      seq: [
        {
          ...defaults,
          mode: dailyId(),
          count: modes[dailyId()][2],
          seed: daily(),
          arena: save.settings.arena,
        },
      ],
    },
    ...scenarios.map(([title, info, ids, secs]) => ({
      title,
      info,
      seq: ids.map((mode, i) => ({
        ...defaults,
        mode,
        secs,
        arena: save.settings.arena,
        count: modes[mode][2],
        pattern: title === 'Precision Test' ? 0 : title === 'Match Practice' && i >= 4 ? 2 : 1,
        seed: title === 'Precision Test' ? 3028 + i : 0,
      })),
    })),
    ...save.lists,
  ];
  const modeConfig = (mode = selected) => ({
    ...defaults,
    mode,
    arena: save.settings.arena,
    count: modes[mode][2],
    ...save.tweaks[mode],
  });
  const difficulty = (c) =>
    c.adaptive
      ? 'Adaptive'
      : c.speed / c.size > 1.31
        ? 'Expert'
        : c.speed / c.size < 0.82
          ? 'Easy'
          : 'Standard';
  const nextSeed = (previous) =>
    previous
      ? 1 + ((previous + Math.floor(Math.random() * 2147483645)) % 2147483646)
      : 1 + Math.floor(Math.random() * 2147483646);
  function turnRate({ sens, profile, dpi, hiveDpi }) {
    return yawFor(profile, hiveDpi ? (sens * dpi) / hiveDpi : sens);
  }
  function config(override, { preferences = save.settings, same = false } = {}) {
    const cfg = { ...defaults, ...preferences, ...(override || modeConfig()) };
    // Retrying an old run must use the currently selected game's view and reticle.
    Object.assign(cfg, aimPreferences(preferences));
    if (hasRawMouseSetting) cfg.direct = !cfg.rawMouse;
    cfg.yaw = turnRate(cfg);
    cfg.shuffle ??= !cfg.seed;
    if (!cfg.seed || (cfg.shuffle && !same)) cfg.seed = nextSeed(cfg.seed);
    const model = boards.rate(cfg, 0);
    cfg.goal =
      cfg.challengeGoal ||
      [0, model.median, model.p90, model.p99, (bestFor(cfg) || model.median - 1) + 1][cfg.pace || 0];
    cfg.ghost = cfg.pace === 4 ? newPace(cfg) : [];
    if (eco) cfg.cap = Math.min(cfg.cap || 60, 60);
    return cfg;
  }
  function fingerprint(c) {
    let keys = [
      'mode',
      'secs',
      'size',
      'spread',
      'count',
      'speed',
      'adaptive',
      'bpm',
      'life',
      'dwell',
      'cells',
    ];
    return JSON.stringify([...keys.map((k) => c[k]), moves(c.mode) ? (c.pattern ?? 0) : 0]);
  }
  function bestFor(c, skip = 0) {
    return save.runs
      .slice(skip)
      .reduce((b, r) => (fingerprint(r.config) === fingerprint(c) ? Math.max(b, r.score) : b), 0);
  }
  function logo() {
    return `<svg viewBox="0 0 52 44" fill="var(--gold)" aria-hidden="true"><path d="M1 32 21 2h29l-6.2 9H26L12.6 32Z"/><path d="M51 12 31 42H2l6-9h18l13.4-21Z"/><path fill="#fff" d="m16 28 8-12h12l-8 12z"/></svg>AIM RELAY`;
  }
  function header() {
    const s = save.settings;
    return `<header class="bar"><button class="brand" data-do="home" aria-label="Aim Relay home">${logo()}</button><nav>${[
      ['home', 'Training'],
      ['lists', 'Playlists'],
      ['boards', 'Rankings'],
      ['stats', 'Progress'],
    ]
      .map(([id, n]) => soft(n, id, '', screen === id || (screen === 'library' && id === 'home') ? 'on' : ''))
      .join('')}</nav>
 <div class="group bar-tools">${btn(s.volume ? 'volume-2' : 'volume-x', 'mute', s.volume ? 'Mute' : 'Unmute', 'mute')}${btn('settings', 'settings', 'Settings')}${soft(`<span><svg viewBox="0 0 40 44" fill="none"><path d="M20 1 39 11.5V32L20 43 1 32V11.5Z" stroke="currentColor" stroke-width="2.5"/></svg>${Math.floor(save.xp / 1000) + 1}</span>`, 'stats', '', 'lev', `aria-label="Level ${Math.floor(save.xp / 1000) + 1} progress" title="Level ${Math.floor(save.xp / 1000) + 1}"`)}</div></header>`;
  }
  function art(i) {
    const variant = i % 6;
    const coords = [
      [
        [27, 28, 18],
        [68, 27, 15],
        [48, 49, 22],
      ],
      [[72, 31, 28]],
      [
        [26, 31, 18],
        [54, 47, 16],
        [79, 23, 19],
      ],
      [
        [53, 33, 15],
        [22, 18, 9],
        [81, 45, 10],
        [34, 54, 9],
      ],
      [[52, 36, 27]],
      [
        [35, 43, 16],
        [70, 22, 18],
      ],
    ][variant];
    const paths = [
      '',
      'M5 34 Q32 10 52 32 T113 20',
      'M26 30 54 46 78 22',
      '',
      '',
      'M-2 17Q25 85 55 39T106 12',
    ];
    const asset = [0, 1, 2, 3, 1, 0, 2, 3, 0, 1, 2, 3, 1, 0, 3, 2, 0, 1, 3, 2, 0, 2, 1, 3][i];
    const hue = [0, 184, 21, 269, 350, 160, 2, 178, 79, 44, 300, 34][i % 12];
    return `<div class="art" style="--hue:${hue}deg"><div class="pic" style="background-image:url('${assets['map' + asset]}')"></div><svg viewBox="0 0 100 66" preserveAspectRatio="none" fill="none" stroke="#fff" stroke-width=".85" opacity=".88">${paths[variant] ? `<path d="${paths[variant]}" stroke-dasharray="3 2"/>` : variant === 3 || variant === 4 ? `<circle cx="52" cy="23" r="17" stroke-dasharray="15 3"/><circle cx="52" cy="23" r="20" opacity=".42"/>` : ''}</svg>${coords.map(([x, y, s], k) => `<img alt="" class="orb" style="left:${x}%;top:${y}%;width:${s}%;--a:${k * 16 - 10}deg" src="${assets.orb}">`).join('')}</div>`;
  }
  function tile(i, active = false, act = 'select') {
    return `<button class="tile${active ? ' on' : ''}" data-do="${act}-${i}" aria-label="${names[i]}" aria-pressed="${active}">${art(i)}<span class="wash"></span><span class="title"><strong>${names[i]}</strong><span class="kind">${types[modes[i][1]]}</span></span>${active ? `<span class="tick">${icon('check')}</span>` : ''}</button>`;
  }
  function backdrop(a) {
    if (a >= carbonGrid) return 'class="bg grid-bg' + (a === 5 ? ' pearl' : '') + '"';
    return `class="bg" style="background-image:url('${a === 0 ? assets.deck : assets['map' + a]}')"`;
  }
  function home() {
    let c = modeConfig(),
      [name, kind, n, desc] = modes[selected];
    let field = track(selected)
      ? [[58, 46, 33, -7, 23]]
      : [
          [21, 30, 12, -10, 26],
          [51, 47, 28, -5, 21],
          [83, 25, 16, 8, 28],
        ];
    if (c.pattern === 0 && selected === 17)
      desc = 'Hold left click and follow a series of sharp lateral reversals.';
    if (c.pattern === 0 && selected === 1)
      desc = 'Hold left click and follow a long strafe from wall to wall.';
    if (c.count !== n) desc = desc.replace(/\b(three|six)\b/, String(c.count));
    return `<div class="scene"><div ${backdrop(c.arena)}></div></div>${header()}
 <main class="home"><div class="hero"><div class="sky-orbs">${field.map(([x, y, size, tilt, sh], k) => `<div class="drone" style="--sz:${size}%;--x:${x}%;--y:${y}%;--tilt:${tilt}deg;--delay:-${k * 2}s;--sh:${sh}cqh"><img alt="" src="${assets.orb}"></div>`).join('')}</div>
 <section class="hero-copy"><div class="eyebrow"><i class="stripes"></i>${types[kind]}${moves(selected) ? ' / ' + soft(motionNames[c.pattern] + ' ' + icon('chevron-down'), 'tune', '', 'style-pick', 'aria-label="Choose movement style"') : ''}</div>
 <h1 ${name.length > 9 ? 'style="font-size:min(7.75cqw,13.5cqh)"' : ''}>${name}</h1><p>${desc}</p>
 <div class="meta">${soft(`${c.secs}s`, 'duration', 'timer', '')}<i class="sep"></i>${soft(`${c.count} target${c.count === 1 ? '' : 's'}`, 'tune', 'crosshair', '')}<i class="sep"></i>${soft('Aim settings', 'settings', 'settings', '', 'title="Sensitivity, crosshair and input calibration"')}</div>
 <div class="row hero-btns"><button id="start" data-do="play" class="cta">${icon('play')}START RUN <kbd>SPACE</kbd></button>${btn('sliders-horizontal', 'tune', 'Customize drill', 'tune')}</div>
 </section>${soft(`${maps[c.arena]} ${icon('chevron-down')}`, 'arena', 'map-pin', 'map-pick')}</div>
 <section class="shelf"><div class="spread shelfhead"><div class="row"><h3>Scenarios</h3><span class="num">${String(selected + 1).padStart(2, '0')} / 24</span></div><div class="group">${soft('View all', 'library', 'layout-grid', 'pill')}${btn('chevron-left', 'prev', 'Previous scenarios')}${btn('chevron-right', 'next', 'Next scenarios')}</div></div>
 <div class="rail">${all(6, (k) => tile((offset + k) % 24, (offset + k) % 24 === selected))}</div></section></main>`;
  }
  function shell(t, sub, body, tools = '', id = '') {
    return (
      header() +
      `<main class="page" ${id ? `id="${id}"` : ''}><div class="spread wrap" style="margin-bottom:calc(1.6 * var(--unit))"><div><div class="eyebrow" style="margin-bottom:calc(.55 * var(--unit))"><i class="stripes"></i>${sub}</div><h2>${t}</h2></div><div class="tools">${tools}</div></div>${body}</main>`
    );
  }
  // A six-digit code selects an original drill, settings and a repeatable seed.
  // Randomization stays within tested ranges for each family.
  function challenge(code) {
    let state = (code + 1) >>> 0;
    function roll(n) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      let x = state;
      x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
      x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
      return ((x ^ (x >>> 16)) >>> 0) % n;
    }
    const mode = roll(24);
    const c = {
      ...defaults,
      mode,
      seed: code + 1,
      arena: roll(4),
      secs: [20, 30, 45, 60, 90][roll(5)],
      pace: 1,
    };
    c.count = single(mode) ? 1 : Math.max(2, modes[mode][2] + roll(4) - 1);
    c.size = (65 + roll(13) * 5) / 100;
    c.spread = (75 + roll(12) * 5) / 100;
    if (![0, 3, 6, 7, 12, 13, 14, 20, 23].includes(mode)) c.speed = (70 + roll(16) * 5) / 100;
    if (sw(mode)) c.dwell = (16 + roll(12) * 4) / 100;
    if (mode === 12) c.bpm = 70 + roll(20) * 5;
    if ([4, 9, 15].includes(mode)) c.life = (70 + roll(12) * 5) / 100;
    if (mode === 0) {
      c.cells = Array.from({ length: 35 }, (_, i) => i).filter(() => roll(4) > 0);
      if (c.cells.length < 12) c.cells = [];
    }
    if (moves(mode) && roll(4) === 0) c.pattern = 2;
    return c;
  }
  const rollCode = () => Math.floor(Math.random() * 1e6);
  function challengePreview() {
    const v = $('#challengeCode').value;
    const valid = /^[0-9]{6}$/.test(v);
    $('[data-do="runCode"]').disabled = !valid;
    if (!valid) {
      $('#preview').textContent = 'Enter six digits, including any leading zeros.';
      return;
    }
    const c = challenge(Number(v));
    $('#preview').innerHTML =
      `<div class="box stack"><div class="spread"><h3>${names[c.mode]}</h3>${tag(c.secs + 's')}</div><div class="small">${maps[c.arena]}${motionTag(c)} · ${c.count} target${c.count === 1 ? '' : 's'} · ${Math.round(100 * c.size)}% size · ${Math.round(100 * c.spread)}% spread${c.speed === 1 ? '' : ' · ' + Math.round(100 * c.speed) + '% speed'}</div><p>${modes[c.mode][3]}</p><div class="small gold">Simulated median · ${num(boards.rate(c, 0).median)} pts</div></div>`;
  }
  function codes() {
    dialog(
      'challenge',
      'Challenge code',
      `<div class="stack"><p>Pick a mix or enter a friend's code. The same six digits set the drill, arena, rules and seed on every device.</p><div class="spread"><input id="challengeCode" type="text" inputmode="numeric" aria-label="Six-digit challenge code" maxlength="6" value="${String(rollCode()).padStart(6, '0')}" style="font-size:calc(1.6 * var(--unit));font-weight:700;letter-spacing:.1em;min-width:0;width:66%"/>${soft('Shuffle', 'shuffle', 'rotate-ccw')}</div><div id="preview"></div>${action('Play challenge', 'runCode')}</div>`,
      'slim',
    );
    challengePreview();
  }
  function newPace(cfg) {
    const reference = save.runs.find(
      (r) => fingerprint(cfg) === fingerprint(r.config) && r.score === cfg.goal - 1,
    );
    return reference?.timeline?.length ? reference.timeline : [];
  }

  function library() {
    return shell(
      'Scenarios',
      'Training library',
      `<div class="spread wrap"><div class="group wrap">${['All', ...types, 'Saved'].map((t, i) => soft(t, 'filter-' + i, '', 'tab' + (i === cat + 1 ? ' on' : ''))).join('')}</div><input id="find" placeholder="Search drills" aria-label="Search drills" type="search"></div><div class="modes" id="libraryGrid">${libraryTiles('')}</div>`,
      soft('Challenge code', 'codes', 'crosshair') + soft('Back', 'home', 'arrow-left'),
    );
  }
  function libraryTiles(query) {
    let q = query.toLowerCase();
    if (cat === 6)
      return (
        save.custom
          .map(
            (c, i) =>
              `<div class="box stack"><h3>${esc(c.title)}</h3><div class="small">${names[c.cfg.mode]} · ${c.cfg.secs}s · ${maps[c.cfg.arena]}</div>${action('Load', 'load-' + i)}${soft('Remove', 'remove-' + i, 'trash-2', 'ghost')}</div>`,
          )
          .join('') || '<p class="dim">Open Customize drill to save a setup here.</p>'
      );
    return (
      modes
        .map(([n, t], i) =>
          (cat < 0 || t === cat) && (n + ' ' + types[t]).toLowerCase().includes(q)
            ? tile(i, i === selected)
            : '',
        )
        .join('') || '<p class="dim">No matching drills.</p>'
    );
  }
  function lists() {
    return shell(
      'Playlists',
      'Training plans',
      `<div class="split">${combos()
        .map(
          ({ title, seq, info }, i) =>
            `<div class="box stack"><div class="spread"><h3 style="margin:0">${esc(title)}</h3>${tag(time(seq.reduce((s, c) => s + c.secs, 0)))}</div><div class="small">${esc(info || seq.map((c) => names[c.mode]).join(' · '))}</div><div class="group wrap">${seq.map((c) => soft(names[c.mode], 'select-' + c.mode, '', 'pill')).join('')}</div><div class="spread" style="margin-top:auto">${action(i ? 'Start playlist' : 'Play daily', 'queue-' + i)}<div class="group">${i > scenarios.length ? btn('trash-2', 'delList-' + i, 'Delete playlist') : ''}${btn('list-plus', 'edit-' + i, i > scenarios.length ? 'Edit playlist' : 'Copy to new playlist')}</div></div></div>`,
        )
        .join('')}</div>`,
      action('New playlist', 'new', 'plus'),
    );
  }
  function makeList() {
    const item = combos()[currentList];
    dialog(
      'edit',
      currentList <= scenarios.length ? 'Build playlist' : 'Edit playlist',
      `<label class="field"><span>Name</span><input id="listName" type="text" maxlength="38" value="${esc(currentList > scenarios.length ? item.title : 'My warm-up')}"></label><div class="rule"></div><div class="group wrap"><select id="addMode" aria-label="Add drill">${names.map((n, i) => `<option value="${i}" ${i === selected ? 'selected' : ''}>${n}</option>`).join('')}</select>${soft('Add drill', 'append', 'plus')}<span class="small">Uses saved drill settings</span></div><div class="stack" style="margin:calc(1.15 * var(--unit)) 0" id="sequence">${sequence()}</div><div class="tools">${action('Save playlist', 'saveList', 'check')}</div>`,
    );
  }
  function sequence() {
    return (
      editing
        .map(
          (c, i) =>
            `<div class="spread"><div>${i + 1}. ${names[c.mode]} · ${c.secs}s</div><div class="group">${i ? btn('chevron-up', 'up-' + i, 'Move up') : ''}${btn('x', 'drop-' + i, 'Remove')}</div></div>`,
        )
        .join('') || '<p>Add a drill to start building your queue.</p>'
    );
  }

  function fadeDialog() {
    if (!modal || !layer.firstElementChild || !env.motion() || !layer.animate) return;
    const copy = layer.cloneNode(true);
    copy.removeAttribute('id');
    copy.className = 'leaving';
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    for (const node of copy.querySelectorAll('[id],[data-do],[data-key]')) {
      node.removeAttribute('id');
      node.removeAttribute('data-do');
      node.removeAttribute('data-key');
    }
    host.append(copy);
    copy.firstElementChild.style.animation = 'none';
    copy.firstElementChild.scrollTop = layer.firstElementChild.scrollTop;
    copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 145, fill: 'forwards' }).finished.then(
      () => copy.remove(),
      () => copy.remove(),
    );
  }
  function dialog(id, title, html, cls = '') {
    clearRoute();
    fadeDialog();
    modal = id;
    stage.inert = true;
    layer.innerHTML = `<section class="dialog ${cls}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="spread head"><h2>${esc(title)}</h2>${btn('x', id === 'pause' ? 'resume' : 'close', 'Close')}</div>${html}</section>`;
    layer.querySelector('button')?.focus({ preventScroll: true });
  }
  function close() {
    if (!modal) return;
    clearRoute();
    fadeDialog();
    stage.inert = false;
    modal = '';
    layer.replaceChildren();
  }
  function chooseMap() {
    dialog(
      'arena',
      'Choose arena',
      `<div class="opts">${maps.map((n, i) => soft(`<span class="mini" style="background:${i < 4 ? `url(${assets['map' + i]}) center/cover` : i === 4 ? '#0b1019' : '#9199a3'}"></span><strong>${n}</strong>`, 'map-' + i, '', 'choice map-card' + (i === modeConfig().arena ? ' on' : ''))).join('')}</div>`,
    );
  }
  function values(name) {
    return draft[name];
  }
  function range(k, title, min, max, step = 0.05, unit = '%') {
    let v = values(k);
    return `<label class="field"><span>${title}</span><input data-key="${k}" min="${min}" max="${max}" step="${step}" type="range" value="${v}" data-unit="${unit}"><output>${unit === '%' ? Math.round(v * 100) : v}${unit}</output></label>`;
  }
  function field(k, title, type = 'number', extra = '') {
    const v = values(k);
    return `<label class="field"><span>${title}</span><input data-key="${k}" type="${type}" ${extra} ${type === 'checkbox' ? (v ? 'checked' : '') : `value="${type === 'color' ? '#' + v.toString(16).padStart(6, '0') : esc(v)}"`}></label>`;
  }
  function select(k, title, options) {
    return `<label class="field"><span>${title}</span><select data-key="${k}">${options
      .map((a, i) => {
        let [v, n] = Array.isArray(a) ? a : [i, a];
        return `<option value="${v}" ${v === values(k) ? 'selected' : ''}>${n}</option>`;
      })
      .join('')}</select></label>`;
  }
  const aimKeys = [
    'sens',
    'profile',
    'dpi',
    'hiveDpi',
    'rawMouse',
    'direct',
    'cursorSpeed',
    'invert',
    'fov',
    'fovAxis',
    'cross',
    'crossSize',
    'ink',
    'indicators',
  ];
  const aimPreferences = (source) => Object.fromEntries(aimKeys.map((key) => [key, source[key]]));
  let profileName = '',
    measuredDpi = 0;
  function profileControls() {
    return `<div class="label gold">Game profiles</div><div class="opts">
      <label class="field"><span>Load profile</span><select id="gameProfile"><option value="">Choose game</option>${save.gameProfiles.map(({ name }, i) => `<option value="${i}">${esc(name)}</option>`).join('')}</select></label>
      <div class="group" style="min-width:0"><input type="text" style="flex:1;width:0" id="profileName" aria-label="Game name" maxlength="40" placeholder="Game name" value="${esc(profileName)}">${soft('Save profile', 'saveProfile')}${btn('trash-2', 'deleteProfile', 'Delete profile')}</div>
    </div>`;
  }
  function mouseSettings() {
    const inputMode = hasRawMouseSetting
      ? field('rawMouse', 'Raw mouse input', 'checkbox')
      : field('direct', 'Direct cursor', 'checkbox');
    return `<div class="opts">${select(
      'profile',
      'Sensitivity scale',
      profiles.map((p) => p[0]),
    )}${field('sens', 'Sensitivity', 'number', 'step="any" required')}${field('dpi', 'Mouse DPI', 'number', 'min="50" max="64000" required')}<label class="field"><span>cm / 360°</span><input type="number" data-key="distance" min="0.000001" step="any" required></label>${field('hiveDpi', 'Hive DPI', 'number', 'min="50" max="64000" placeholder="Same"')}
 ${select('fovAxis', 'FOV convention', ['Horizontal', 'Vertical', 'Horizontal 4:3', 'Horizontal 16:9'])}${field('fov', 'FOV (°)', 'number', 'min="30" max="150" step="any" required')}<output id="sense" class="small gold"></output>${inputMode}${range('cursorSpeed', 'Cursor speed', 0.25, 3)}${field('invert', 'Invert vertical axis', 'checkbox')}</div>
 <p>Match your game’s DPI, cm / 360° and FOV convention. Use raw camera input for distance matching. Direct cursor uses Cursor speed and fits the field to the screen. Test aim runs for 10 seconds without saving a score.</p>
 <div class="group">${soft('Calibrate 10 cm', 'calibrate')}<p>Move the mouse horizontally 10 cm in one direction, then press P. The camera may stop at the edge. Keep moving to the mark.</p></div>
 ${measuredDpi ? `<div class="group">${soft('Use ' + measuredDpi + ' Hive DPI', 'useDpi')}<p>Measured from the last 10 cm swipe. This keeps your target cm / 360°.</p></div>` : ''}
 ${field('indicators', 'Off-screen target arrows', 'checkbox')}`;
  }
  function settings(initial = save.settings) {
    draft = { ...initial };
    dialog(
      'settings',
      'Settings',
      `${profileControls()}<div class="label gold">Mouse & view</div>${mouseSettings()}
 <div class="rule"></div><div class="label gold">Crosshair & targets</div><div class="opts">${select('cross', 'Crosshair', ['Dot', 'Cross', 'Cross + dot', 'Ring', 'Ring + dot'])}${range('crossSize', 'Crosshair size', 0.4, 3)}${field('ink', 'Crosshair color', 'color')}${field('color', 'Target color', 'color')}${select('skin', 'Finish', ['Core', 'Solid', 'Gloss'])}<div id="sample" style="background:#313f50;border-radius:calc(.35 * var(--unit));text-align:center"></div></div>
 <div class="rule"></div><div class="label gold">Experience</div><div class="opts">${range('brightness', 'Arena light', 0.15, 1.25)}${range('volume', 'Sound', 0, 100, 1, '')}${select(
   'cap',
   'Frame limit',
   [
     [0, 'Display rate'],
     [60, '60'],
     [120, '120'],
     [144, '144'],
     [165, '165'],
     [240, '240'],
     [360, '360'],
     [500, '500'],
   ],
 )}${field('fps', 'Show FPS', 'checkbox')}${field('hud', 'Score display', 'checkbox')}${field('fx', 'Impact effects', 'checkbox')}</div>
 <p>${hasRawMouseSetting ? 'Turn off raw input to move the reticle instead of the camera.' : 'Direct cursor moves the reticle instead of the camera.'} Both modes capture the mouse. Press P or Esc to release it. Leave Hive DPI blank unless your mouse switches DPI outside the game.</p>
 <div class="spread settings-actions">${soft('Defaults', 'resetSettings', 'rotate-ccw', 'ghost')}${soft('Test aim', 'testAim', 'crosshair')}<div class="settings-apply" inert>${action('Apply', 'apply', 'check')}</div></div>`,
      'settings',
    );
    sample();
  }
  function sample(changed) {
    $('.settings-apply').inert = Object.keys(draft).every((key) => draft[key] === save.settings[key]);
    const yaw = turnRate(draft);
    const sens = $('[data-key="sens"]');
    const distance = $('[data-key="distance"]');
    const ratio = draft.hiveDpi && draft.dpi ? draft.hiveDpi / draft.dpi : 1;
    sens.min = sensitivityFor(draft.profile, minYaw * ratio);
    sens.max = sensitivityFor(draft.profile, maxYaw * ratio);
    if (!changed || changed === 'distance' || changed === 'profile')
      sens.value = draft.sens > 0 ? Number(draft.sens.toPrecision(10)) : '';
    const valid =
      sens.validity.valid && $('[data-key="dpi"]').validity.valid && $('[data-key="hiveDpi"]').validity.valid;
    const cm = cmPerTurn(draft.hiveDpi || draft.dpi, yaw);
    if (!changed || ['sens', 'dpi', 'hiveDpi', 'profile'].includes(changed))
      distance.value = valid ? Number(cm.toPrecision(6)) : '';
    const physical = draft.hiveDpi ? cm.toFixed(2) + ' cm / 360° · ' : '';
    $('#sense').textContent = valid ? physical + Number(yaw.toPrecision(7)) + '° / count' : '— ° / count';
    let cross = draft.cross;
    $('#sample').innerHTML =
      `<svg viewBox="0 0 230 42" width="100%" style="height:calc(2.6 * var(--unit))"><circle cx="70" cy="21" r="14" fill="#${draft.color.toString(16).padStart(6, '0')}"/><g transform="translate(154 21) scale(${draft.crossSize * 0.7})" fill="none" stroke="#${draft.ink.toString(16).padStart(6, '0')}" stroke-width="2">${[0, 2, 4].includes(cross) ? '<circle r="1.5" fill="currentColor"/>' : ''}${cross >= 3 ? '<circle r="9"/>' : ''}${[1, 2].includes(cross) ? '<path d="M-12 0h7M5 0h7M0 -12v7M0 5v7"/>' : ''}</g></svg>`;
  }
  function cellGrid() {
    return all(35, (i) =>
      soft(
        '',
        'cell-' + i,
        '',
        draft.cells.includes(i) ? 'on' : '',
        `aria-label="Grid position ${i + 1}" aria-pressed="${draft.cells.includes(i)}"`,
      ),
    );
  }
  let previewAnimations = [],
    previewSeed = 1,
    previewPaused = false;
  function clearRoute() {
    for (const animation of previewAnimations) {
      animation.onfinish = null;
      animation.cancel();
    }
    previewAnimations = [];
  }
  function routeEditor() {
    return `<section class="route-panel">
 <div class="spread wrap"><span class="label gold">Movement</span><div class="group" role="group" aria-label="Movement style">${motionNames.map((label, i) => soft(label, 'pattern-' + i, '', 'tab')).join('')}</div></div>
 <div class="route"><div class="route-grid" aria-hidden="true">${all(4, () => '<i></i>')}<img src="${assets.orb}" alt=""></div>
 ${soft('Pause preview', 'route', '', 'pill')}</div>
 <div id="movementHint" class="small" aria-live="polite"></div></section>`;
  }
  function showRoute() {
    if (!moves(draft.mode) || !$('#movementHint')) return;
    clearRoute();
    const hints = [
      'Original movement for comparing earlier runs.',
      'Varied timing and changes of pace. Each target moves independently.',
      'Shorter commitments and faster changes of pace. Read each turn.',
    ];
    $('#movementHint').textContent = hints[draft.pattern];
    $$('.route-panel .tab').forEach((button, i) => {
      button.classList.toggle('on', i === draft.pattern);
      button.setAttribute('aria-pressed', String(i === draft.pattern));
    });
    const keyframes = engine.sampleRoute({ ...draft, seed: draft.seed || previewSeed });
    const toggle = $('[data-do="route"]');
    const dots = $$('.route-grid > *');
    for (const [i, el] of dots.entries()) {
      const trail = dots.length - 1 - i;
      const animation = el.animate(keyframes, { duration: 10000, delay: trail * 42, fill: 'both' });
      if (previewPaused) animation.pause();
      if (!trail)
        animation.onfinish = () => {
          toggle.textContent = 'Replay sample';
        };
      previewAnimations.push(animation);
    }
    toggle.textContent = previewPaused ? 'Play sample' : 'Pause sample';
  }
  function toggleRoute() {
    const main = previewAnimations.at(-1);
    if (!main) return;
    previewPaused = main.playState === 'running';
    if (main.playState === 'finished') showRoute();
    else {
      previewAnimations.forEach((animation) => (previewPaused ? animation.pause() : animation.play()));
      $('[data-do="route"]').textContent = previewPaused ? 'Play sample' : 'Pause sample';
    }
  }
  function turnReport(r) {
    if (!r.turns || !r.turnTime || r.turnTime >= r.seconds) return '';
    const after = clamp(r.turnOn / r.turnTime, 0, 1),
      rest = clamp((r.on - r.turnOn) / (r.seconds - r.turnTime), 0, 1);
    const bar = (text, n) =>
      `<div><span>${text}</span><i><b style="width:${n * 100}%"></b></i><strong>${pct(n)}</strong></div>`;
    return `<div class="turn-stats"><div class="small">${r.turns} lateral turns · Time on target</div>${bar('First 250 ms', after)}${bar('Other time', rest)}</div>`;
  }

  function tune() {
    draft = structuredClone(modeConfig());
    if (!draft.cells.length) draft.cells = Array.from({ length: 35 }, (_, i) => i);
    let m = selected;
    previewPaused = !env.motion() || eco;
    previewSeed = nextSeed();
    dialog(
      'tune',
      names[m],
      `<p>${modes[m][3]}</p>${moves(m) ? routeEditor() : ''}<div class="opts">
 ${field('secs', 'Seconds', 'number', 'min="10" max="600"')}${select('arena', 'Arena', maps)}${m === 0 && draft.count === 3 ? select('pattern', 'Opening', ['Classic', 'Shuffled']) : ''}
 ${range('size', 'Target size', 0.4, 2)}${![0, 3, 6, 7, 12, 13, 14, 20, 23].includes(m) ? range('speed', 'Speed', 0.4, 2.5) : ''}
 ${range('spread', 'Spread', 0.45, 1.5)}${single(m) ? '' : field('count', 'Targets', 'number', `min="${[2, 13, 14, 18].includes(m) ? 2 : 1}" max="12"`)}
 ${sw(m) ? range('dwell', 'Charge time', 0.12, 1.5, 0.01, 's') : ''}
 ${[4, 9, 15].includes(m) ? range('life', 'Lifetime', 0.4, 3) : ''}
 ${m === 12 ? range('bpm', 'Beat', 50, 220, 1, ' BPM') : ''}
 ${select('pace', 'Race against', ['Off', 'Median', 'Top 10%', 'Top 1%', ...(bestFor(modeConfig()) || draft.pace === 4 ? ['Personal best'] : [])])}${field('adaptive', 'Adaptive difficulty', 'checkbox')}${field('seed', 'Seed · 0 random', 'number', 'min="0" max="2147483646"')}</div>
 ${m === 0 ? `<div class="rule"></div><div class="spread"><span class="label">Spawn cells</span>${soft('Select all', 'allCells', '', 'ghost')}</div><div class="cells">${cellGrid()}</div>` : ''}
 <div class="rule"></div><p>Seed 0 gives you a fresh run on retry. Enter a seed to repeat a sequence. Adaptive mode adjusts difficulty every five seconds.</p>
 <div class="spread wrap" style="margin-top:calc(1.3 * var(--unit))">${soft('Reset', 'reset', 'rotate-ccw', 'ghost')}<div class="tools">${soft('Save preset', 'preset', 'bookmark')}${action('Apply', 'apply', 'check')}</div></div>`,
    );
    showRoute();
  }
  function validate() {
    const invalid = $$('input[data-key]').find(
      (a) => a.type === 'number' && ((a.value === '' && a.dataset.key !== 'hiveDpi') || !a.validity.valid),
    );
    if (invalid) {
      invalid.focus();
      notice('Check the value and range of this setting.');
      return false;
    }
    if (modal === 'tune' && !draft.mode && draft.cells.length <= draft.count) {
      notice('Select more cells than targets to leave space for respawns.');
      return false;
    }
    return true;
  }
  function storeTune() {
    if (draft.cells.length === 35 || draft.mode !== 0) draft.cells = [];
    save.tweaks[draft.mode] = structuredClone(draft);
  }
  function progress() {
    let runs = save.runs,
      t = runs.reduce((s, r) => s + r.seconds, 0),
      level = Math.floor(save.xp / 1000) + 1;
    let played = new Set(runs.map((x) => x.config.mode));
    return shell(
      'Progress',
      'Local profile',
      `<div class="stack"><div class="box"><div class="metrics">${stat('Level', level)}${stat('Recent runs', runs.length)}${stat('Time practiced', Math.floor(t / 60) + 'm ' + Math.floor(t % 60) + 's')}${stat('Scenarios', played.size + ' / 24')}</div>
 <div style="height:calc(.36 * var(--unit));background:#344052;margin:calc(1.4 * var(--unit)) 0 calc(.6 * var(--unit))"><div style="background:var(--gold);height:100%;width:${(save.xp % 1000) / 10}%"></div></div><div class="small">${save.xp % 1000} / 1,000 XP to level ${level + 1} · Last 500 results stored on this device</div></div>
 <div class="box"><h3>Milestones</h3><div class="metrics">${[
   ['First steps', runs.length > 0, 'Finish a run'],
   [
     'Clean sweep',
     runs.some((r) => r.acc >= 0.95 && r.hits >= 20 && !track(r.config.mode)),
     '95% on 20+ hits',
   ],
   ['Magnetic', runs.some((r) => r.bestHold >= 5), '5s continuous lock'],
   ['Explorer', played.size >= 12, 'Try 12 drills'],
 ]
   .map(
     ([n, ok, d]) =>
       `<div class="stack"><div class="group ${ok ? 'gold' : 'dim'}">${icon(ok ? 'medal' : 'lock-keyhole')}${n}</div><div class="small">${d}</div></div>`,
   )
   .join('')}</div></div>
 ${
   runs.length
     ? `<div class="box"><div class="spread"><h3>Run history</h3><select id="history" aria-label="Filter results"><option value="-1">All scenarios</option>${Array.from(
         played,
       )
         .map((i) => `<option value="${i}">${names[i]}</option>`)
         .join(
           '',
         )}</select></div><div id="historyList" class="stack" style="margin-top:calc(1 * var(--unit))">${history(-1)}</div></div>`
     : `<div class="box stack"><h3>Set a baseline</h3><p class="dim">Play a repeatable three-drill test, then compare your next attempt.</p><div>${action('Start precision test', 'queue-5')}</div></div>`
 }
 </div>`,
      '',
    );
  }
  function history(mode) {
    let list = save.runs.map((r, i) => ({ r, i })).filter(({ r }) => mode < 0 || r.config.mode === mode);
    const matched = list
      .filter((e) => fingerprint(e.r.config) === fingerprint(list[0].r.config))
      .slice(0, 30)
      .reverse();
    return (
      (matched.length > 1
        ? `<div class="small">${names[matched[0].r.config.mode]} · Last ${matched.length} runs with matching settings · Score and accuracy</div>${plot(matched.map(({ r }) => [r.score, r.acc * 1000]))}`
        : '') +
      list
        .map(
          ({ r, i }) =>
            `<div class="spread choice"><div><b>${names[r.config.mode]}</b><div class="small">${new Date(r.date).toLocaleString()} · ${r.config.secs}s${motionTag(r.config)}</div></div><div class="row"><b class="gold">${num(r.score)}</b><span>${pct(r.acc)}</span>${btn('rotate-ccw', 'repeat-' + i, 'Play these settings')}</div></div>`,
        )
        .join('')
    );
  }
  function plot(graph) {
    if (!graph?.length) return '<p class="small">No full seconds recorded.</p>';
    const high = Math.max(0, ...graph.map((p) => p[0])),
      max = high || 1;
    const line = (i, max) =>
      graph
        .map((p, k) => `${(k / Math.max(1, graph.length - 1)) * 440},${178 - (168 * p[i]) / max}`)
        .join(' ');
    return `<svg class="graph" viewBox="-5 0 450 188">${all(5, (i) => `<path d="M0 ${10 + i * 42}H440" stroke="#ffffff22"/>`)}<polyline fill="none" stroke="#6fd7ff" stroke-width="2.5" points="${line(1, 1000)}"/><polyline fill="none" stroke="#ffda32" stroke-width="3" points="${line(0, max)}"/></svg><div class="spread small"><b class="gold">Score · ${num(high)} peak</b><b style="color:#6fd7ff">Accuracy · 0–100%</b></div>`;
  }
  function scatter(shots) {
    return `<svg class="graph" viewBox="0 0 204 204"><circle cx="102" cy="102" r="64" fill="#1b3647" stroke="#7394ac" stroke-width="1"/>${[16, 32, 48, 80, 96].map((r) => `<circle cx="102" cy="102" r="${r}" stroke="#90c3e843" fill="none"/>`).join('')}<path d="M102 0V204M0 102H204" stroke="#ffffff45"/>${shots
      .filter((s, i) => i % Math.max(1, Math.floor(shots.length / 650)) === 0)
      .map(
        ([, hit, x, y]) =>
          `<circle cx="${102 + clamp(x * 0.64, -99, 99)}" cy="${102 - clamp(y * 0.64, -99, 99)}" r="2.15" fill="${hit ? '#55e2c1' : '#ff6767'}" opacity=".7"/>`,
      )
      .join('')}</svg>`;
  }
  function tips(r) {
    let c = r.config,
      m = c.mode,
      shots = r.shots || [],
      miss = shots.filter((a) => !a[1]);
    if (!shots.length)
      return [
        'Start with a clear input',
        track(m) || sw(m)
          ? 'Hold the left button as you move over a target.'
          : 'Move the reticle onto a target, then click once.',
        0,
      ];
    if (track(m) || sw(m)) {
      if (r.held < r.seconds * 0.75)
        return [
          'Stay engaged',
          'Hold the mouse button through direction changes to avoid losing contact time.',
          1,
        ];
      if (
        r.turns >= 3 &&
        r.turnTime > 0 &&
        r.seconds > r.turnTime &&
        (r.on - r.turnOn) / (r.seconds - r.turnTime) - r.turnOn / r.turnTime > 0.15
      )
        return [
          'Follow the turn',
          'You lost more contact just after reversals. Try a slower run, then bring the speed back up.',
          17,
        ];
      if (r.acc < 0.45)
        return [
          'Smooth out the chase',
          'Practice slower arcs. Follow the center instead of jumping ahead of the turn.',
          8,
        ];
      if (r.acc > 0.77)
        return [
          'Try shorter reversals',
          'You held the line well. Juke tests changes in speed and direction.',
          17,
        ];
      return [
        'Watch the turns',
        'Try the thin target next. Use the average center error to gauge control.',
        11,
      ];
    }
    if (r.expired > r.misses + 3)
      return ['Chase the timer', 'Most drops came from expired targets. Read the smallest ring first.', 4];
    if (miss.length >= 5) {
      const delta = miss.reduce((s, a) => s + clamp(a[2], -200, 200), 0) / miss.length;
      if (Math.abs(delta) > 52)
        return [
          `Misses lean ${delta > 0 ? 'right' : 'left'}`,
          'Try short, deliberate clicks. Settle in the center before committing.',
          3,
        ];
    }
    if (r.acc > 0.92 && r.hits / r.seconds < 0.72)
      return [
        'Pick up the tempo',
        'Try to land at least one clean hit every second. Keep your eyes on the next target.',
        0,
      ];
    if (r.acc > 0.92)
      return ['Push your pace', 'Strong accuracy. Widen the transfer and see if you can hold it.', 6];
    return [
      'Tighten the grouping',
      'Bring your clicks closer to the center. Try Scatter at a steady pace.',
      7,
    ];
  }
  function results(r) {
    const c = r.config,
      m = c.mode,
      isHold = track(m) || sw(m),
      best = bestFor(c, 1),
      previous = save.runs.slice(1).find((a) => fingerprint(a.config) === fingerprint(c)),
      advice = tips(r);
    const deltas = r.shots
      .filter((s) => s[1])
      .map((s) => s[4])
      .sort((a, b) => a - b);
    let list = activeList
      ? `<div class="box spread wrap"><div class="label gold">${esc(activeList.title)} · ${stageScores.length} / ${activeList.seq.length}</div><strong>${num(stageScores.reduce((s, v) => s + v, 0))} total points</strong></div>`
      : '';
    return shell(
      names[m],
      r.lives <= 0 ? 'Out of lives' : 'Run complete',
      `<div class="stack">${list}<div class="box spread wrap"><div class="row"><span class="loud gold">${num(r.score)}</span><div class="stack" style="gap:calc(.46 * var(--unit))">${r.score > best ? tag('Personal best') : '<span class="label">Run score</span>'}<div class="small">${previous ? `${r.score - previous.score >= 0 ? '+' : ''}${num(r.score - previous.score)} vs last` : 'First result'} · +${r.xp} XP</div></div></div><div class="row wrap">
 ${stat(isHold ? 'On target' : 'Accuracy', pct(r.acc))}${stat(track(m) ? 'Contact' : 'Hits', track(m) ? r.on.toFixed(2) + 's' : num(r.hits))}${stat(isHold ? 'Longest hold' : 'Best chain', isHold ? r.bestHold.toFixed(2) + 's' : '×' + r.combo)}${stat(isHold ? 'Held' : 'Misses', isHold ? r.held.toFixed(2) + 's' : r.misses)}</div></div>
 <div class="results-layout"><div class="box"><h3>Run timeline</h3>${plot(r.graph)}<div class="rule"></div><p class="small">${r.seconds.toFixed(1)}s · ${maps[c.arena]} · ${difficulty(c)}${motionTag(c)}${c.adaptive ? ' · Ended at ' + Math.round(r.finalScale * 100) + '%' : ''}${r.fps ? ' · ' + Math.round(r.fps) + ' FPS' : r.frames ? ' · ' + Math.round(r.frames / r.seconds) + ' avg FPS' : ''}</p>${turnReport(r)}</div>
 <div class="box"><h3>${isHold ? 'Tracking' : 'Click'} map</h3>${scatter(r.shots)}<div class="small">Center error · ${(isHold ? r.on > 0 : r.hits) ? Math.round(r.meanError * 100) + '% of radius' : '—'}<br>${isHold ? 'Sampled at 20 Hz' : c.count === 1 ? 'Median hit delay · ' + (deltas.length ? deltas[Math.floor(deltas.length / 2)] + ' ms' : '—') : `${r.expired} expired · ${(r.hits / r.seconds).toFixed(2)} hits/s`}</div></div>
 <div class="box stack"><button data-do="boards" class="ranking-link">${boards.widget(c, r.score)}${icon('trophy')}</button><div class="small">${c.challengePace ? 'Simulated P' + c.challengePace + ' · ' : ''}${c.goal ? (r.score >= c.goal ? 'Goal cleared · ' : 'Goal missed · ') + num(c.goal) + ' pts' : 'Median · ' + num(boards.rate(c, 0).median) + ' pts'}</div><div style="border-top:1px solid var(--line);padding-top:calc(1 * var(--unit))"><b>${advice[0]}</b><p class="small" style="margin:calc(.45 * var(--unit)) 0 calc(.85 * var(--unit))">${advice[1]}</p>${soft(names[advice[2]], 'select-' + advice[2], 'arrow-right', 'pill')}</div></div></div>
 <div class="spread wrap"><span class="small">${c.code ? 'Challenge ' + esc(c.code) + ' · ' : ''}Seed ${c.seed} · ${isHold ? 'Hold left click' : 'Click'} · ${esc(r.input || 'Mouse')}</span><div class="tools">${soft('Customize', 'editRun', 'sliders-horizontal')}${soft('Replay', 'replay', 'rewind')}${action('Race median', 'race', 'timer')}</div></div></div>`,
      soft('Training', 'home', 'arrow-left') +
        (c.shuffle ? soft('Same seed', 'same', 'rotate-ccw') : '') +
        (activeList && queueAt + 1 < activeList.seq.length
          ? action('Next drill', 'continue', 'skip-forward')
          : action('Run again', 'retry', 'rotate-ccw')),
      'results',
    );
  }
  const hooks = {
    result: (r) => finish(r),
    pause,
    resume: () => resumed(),
    exit: () => leave(),
    replayEnd: () => endReplay(),
  };
  function testAim(calibrate = false) {
    if (!validate()) return;
    const trial = config({ ...modeConfig(0), secs: 10, seed: 1, pace: 0 }, { preferences: draft });
    if (calibrate && trial.direct)
      return notice('Use camera input for calibration. Turn off Direct cursor or enable Raw mouse input.');
    let counts = 0;
    measuredDpi = 0;
    close();
    live = true;
    function back(reason) {
      engine.stop();
      live = false;
      if (calibrate && reason === 'KeyP') {
        const dpi = Math.round((Math.abs(counts) * 2.54) / 10);
        if (dpi >= 50 && dpi <= 64000) measuredDpi = dpi;
        else notice('No usable raw movement. Retry with raw input and a measured 10 cm swipe.');
      }
      settings(draft);
      if (measuredDpi) $('[data-do="useDpi"]').focus();
      if (calibrate && reason === 'finished')
        notice('Press P immediately after moving 10 cm to finish calibration.');
      if (reason === 'capture') notice('Allow mouse capture to test your aim.');
    }
    try {
      engine.start(trial, {
        practice: true,
        rawMove: (x) => (counts += x),
        pause: back,
        exit: back,
        result: () => back('finished'),
      });
    } catch (error) {
      back();
      notice('Could not start. ' + error.message);
    }
  }
  function play(cfg, same = false) {
    if (held) return;
    close();
    live = true;
    paused = false;
    replaying = false;
    hasReplay = false;
    run = config(cfg, { same });
    try {
      engine.start(run, hooks);
    } catch (e) {
      live = false;
      notice('Could not start. ' + e.message);
    }
  }
  function finish(summary) {
    if (!live || replaying) return;
    live = paused = false;
    hasReplay = true;
    if (summary.seed) run.seed = summary.seed;
    const xp =
      summary.score > 0 ? Math.max(1, Math.round(summary.seconds * 0.8 + summary.acc * summary.seconds)) : 0;
    const r = { ...summary, score: Math.floor(summary.score), date: Date.now(), config: run, xp };
    if (activeList) stageScores[queueAt] = r.score;
    save.xp += xp;
    let { shots, graph, ...rec } = r;
    const { ghost, ...storedConfig } = rec.config;
    rec.config = storedConfig;
    const best = bestFor(storedConfig);
    if (r.score > best) {
      for (const old of save.runs)
        if (old.timeline && fingerprint(old.config) === fingerprint(storedConfig)) delete old.timeline;
      rec.timeline = graph.map((row) => row[0]);
    }
    save.runs = [rec, ...save.runs].slice(0, 500);
    records = [r];
    persist();
    close();
    render('results');
  }
  function pause(reason) {
    if (!live || paused) return;
    paused = true;
    const detail =
      reason === 'capture'
        ? 'Could not capture the mouse. Allow mouse capture and select Resume to retry.'
        : names[run.mode] + motionTag(run) + ' · ' + maps[run.arena];
    dialog(
      'pause',
      replaying ? 'Replay paused' : 'Run paused',
      `<div class="stack"><p>${detail}</p>${action('Resume', 'resume')}${!replaying ? soft(run.shuffle ? 'Restart with new seed' : 'Restart run', 'restart', 'rotate-ccw') : ''}${soft(replaying ? 'Return to results' : 'Leave run', 'leave', 'arrow-left')}</div>`,
      'slim',
    );
  }
  function resumed() {
    paused = false;
    close();
  }
  function endReplay() {
    replaying = live = paused = false;
    close();
    if (screen !== 'results') render('results');
  }
  function leave() {
    engine.stop();
    if (replaying) {
      endReplay();
      return;
    }
    live = false;
    paused = false;
    activeList = null;
    close();
    render('home');
  }
  let boardDispose;
  function render(to = screen) {
    if (to !== 'results' && screen === 'results') activeList = null;
    screen = to;
    host.getRootNode().host.toggleAttribute('data-aim-results', screen === 'results');
    if (typeof boardDispose === 'function') boardDispose();
    boardDispose = null;
    const before = stage.querySelector('main');
    if (
      before &&
      before.getAnimations &&
      env.motion() &&
      screen !== 'boards' &&
      before.id !== 'boards' &&
      !before.classList.contains('home')
    ) {
      let ghost = before.cloneNode(true);
      for (const node of ghost.querySelectorAll('[id],[data-do],[data-key]')) {
        node.removeAttribute('id');
        node.removeAttribute('data-do');
        node.removeAttribute('data-key');
      }
      ghost.inert = true;
      ghost.removeAttribute('id');
      ghost.style.cssText +=
        ';position:absolute;bottom:0;left:0;width:100%;z-index:3;background:#09111b;pointer-events:none;animation:none';
      host.append(ghost);
      ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140 }).finished.then(
        () => ghost.remove(),
        () => ghost.remove(),
      );
    }
    const previous = stage.querySelector('.scene .bg');
    stage.innerHTML =
      screen === 'home'
        ? home()
        : screen === 'library'
          ? library()
          : screen === 'lists'
            ? lists()
            : screen === 'stats'
              ? progress()
              : screen === 'results'
                ? results(records[0])
                : header() + '<main id="boards"></main>';
    const next = stage.querySelector('.scene .bg');
    if (previous && next && !previous.isEqualNode(next) && env.motion()) {
      next.after(previous);
      const fade = previous.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease' });
      fade.finished.then(
        () => previous.remove(),
        () => previous.remove(),
      );
    }
    if (screen === 'boards') {
      boardDispose = boards.mount($('#boards'), {
        config: run || modeConfig(),
        names,
        runs: save.runs,
        onPlay: (i, c) => {
          if (c)
            save.tweaks[i] = Object.fromEntries(
              [...Object.keys(defaults), 'mode'].map((k) => [
                k,
                k === 'seed' && c.shuffle ? 0 : (c[k] ?? defaults[k]),
              ]),
            );
          choose(i);
        },
      });
    }
  }
  function size() {
    return host.clientWidth <= 510 ? 3 : host.clientWidth <= 730 ? 4 : 6;
  }
  function choose(i) {
    close();
    selected = i;
    run = null;
    persist();
    if ((i - offset + 24) % 24 >= size()) offset = Math.floor(selected / size()) * size();
    render('home');
  }
  function confirmRemove(title, id) {
    dialog(
      'remove',
      title,
      `<div class="stack"><p>This removes the saved setup from this device.</p><div class="tools">${soft('Cancel', 'close')}${action('Remove', id, 'trash-2')}</div></div>`,
      'slim',
    );
  }
  function command(raw) {
    let [act, tail] = raw.split('-'),
      i = Number(tail);
    if (held) return;
    switch (act) {
      case 'home':
      case 'stats':
      case 'lists':
      case 'boards':
      case 'library':
        close();
        cat = -1;
        render(act);
        break;
      case 'mute':
        if (save.settings.volume) {
          muted = save.settings.volume;
          save.settings.volume = 0;
        } else save.settings.volume = muted;
        env.volume?.(save.settings.volume);
        persist();
        render();
        break;
      case 'select':
        choose(i);
        break;
      case 'next':
      case 'prev':
        offset = (offset + (act === 'next' ? size() : -size()) + 24) % 24;
        choose(offset);
        break;
      case 'play':
        activeList = null;
        play();
        break;
      case 'race':
        activeList = null;
        play({ ...run, pace: 1, challengeGoal: 0, challengePace: 0 });
        break;
      case 'retry':
        play(run);
        break;
      case 'same':
        play(run, true);
        break;
      case 'pattern':
        draft.pattern = i;
        showRoute();
        break;
      case 'route':
        toggleRoute();
        break;
      case 'repeat':
        activeList = null;
        play(
          { pattern: 0, ...save.runs[i].config, ...save.settings, arena: save.runs[i].config.arena },
          true,
        );
        break;
      case 'editRun':
        save.tweaks[run.mode] = Object.fromEntries(
          [...Object.keys(defaults), 'mode'].map((k) => [k, k === 'seed' && run.shuffle ? 0 : run[k]]),
        );
        choose(run.mode);
        tune();
        break;
      case 'replay':
        if (hasReplay) {
          replaying = live = true;
          if (!engine.replay(hooks)) endReplay();
        }
        break;
      case 'leave':
        leave();
        break;
      case 'resume':
        resumed();
        engine.resume();
        break;
      case 'restart':
        resumed();
        engine.restart();
        break;
      case 'queue':
        activeList = combos()[i];
        queueAt = 0;
        stageScores = [];
        play(activeList.seq[0]);
        break;
      case 'continue':
        play(activeList.seq[++queueAt]);
        break;
      case 'new':
        editing = [];
        currentList = -1;
        makeList();
        break;
      case 'edit':
        editing = structuredClone(combos()[i].seq);
        currentList = i;
        makeList();
        break;
      case 'append':
        if (editing.length >= 30) return notice('A playlist holds 30 drills.');
        editing.push(modeConfig(Number($('#addMode').value)));
        $('#sequence').innerHTML = sequence();
        break;
      case 'drop':
        editing.splice(i, 1);
        $('#sequence').innerHTML = sequence();
        break;
      case 'up':
        [editing[i - 1], editing[i]] = [editing[i], editing[i - 1]];
        $('#sequence').innerHTML = sequence();
        break;
      case 'saveList': {
        const title = $('#listName').value.trim();
        if (!editing.length || !title) return notice('Enter a name and add a drill.');
        const ix = currentList - 1 - scenarios.length;
        save.lists[ix < 0 ? save.lists.length : ix] = { title, seq: editing };
        persist();
        close();
        render();
        break;
      }
      case 'delList':
        confirmRemove('Remove playlist?', `erase-${i}`);
        break;
      case 'erase':
        save.lists.splice(i - 1 - scenarios.length, 1);
        persist();
        close();
        render();
        break;
      case 'filter':
        cat = i - 1;
        render();
        break;
      case 'arena':
        chooseMap();
        break;
      case 'map':
        save.settings.arena = i;
        save.tweaks[selected] = { ...modeConfig(), arena: i };
        persist();
        close();
        render();
        break;
      case 'duration':
        dialog(
          'duration',
          'Run length',
          `<div class="opts">${[10, 15, 30, 45, 60, 90, 120, 180].map((n) => soft(n + ' seconds', 'seconds-' + n, '', 'choice' + (n === modeConfig().secs ? ' on' : ''))).join('')}</div>`,
          'slim',
        );
        break;
      case 'seconds':
        save.tweaks[selected] = { ...modeConfig(), secs: i };
        persist();
        close();
        render();
        break;
      case 'codes':
        codes();
        break;
      case 'shuffle':
        $('#challengeCode').value = String(rollCode()).padStart(6, '0');
        challengePreview();
        break;
      case 'runCode': {
        const v = $('#challengeCode').value;
        if (/^[0-9]{6}$/.test(v)) {
          activeList = null;
          play({ ...challenge(Number(v)), code: v });
        }
        break;
      }
      case 'tune':
        tune();
        break;
      case 'settings':
        profileName = '';
        measuredDpi = 0;
        settings();
        break;
      case 'cell':
        draft.cells = draft.cells.includes(i)
          ? draft.cells.filter((n) => n !== i)
          : [...draft.cells, i].sort((a, b) => a - b);
        $('.cells').innerHTML = cellGrid();
        break;
      case 'allCells':
        draft.cells = Array.from({ length: 35 }, (_, i) => i);
        $('.cells').innerHTML = cellGrid();
        break;
      case 'preset':
        if (validate())
          dialog(
            'preset',
            'Save preset',
            `<div class="stack"><input id="presetName" value="${names[selected]} ${save.custom.length + 1}" maxlength="36" aria-label="Preset name">${action('Save', 'savePreset', 'check')}</div>`,
            'slim',
          );
        break;
      case 'savePreset': {
        let title = $('#presetName').value.trim();
        if (!title) return notice('Give your preset a name.');
        storeTune();
        save.custom.push({ title, cfg: draft });
        persist();
        close();
        render();
        notice('Saved in Scenarios → Saved');
        break;
      }
      case 'remove':
        confirmRemove('Remove preset?', `discard-${i}`);
        break;
      case 'discard':
        save.custom.splice(i, 1);
        persist();
        close();
        render();
        break;
      case 'load': {
        const c = save.custom[i].cfg;
        save.tweaks[c.mode] = c;
        choose(c.mode);
        break;
      }
      case 'reset':
        delete save.tweaks[selected];
        persist();
        render();
        tune();
        break;
      case 'saveProfile':
      case 'deleteProfile': {
        const name = profileName.trim();
        if (!name) return $('#profileName').focus();
        const index = save.gameProfiles.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
        if (act === 'deleteProfile') {
          if (index < 0) return notice('Choose a saved profile first.');
          save.gameProfiles.splice(index, 1);
          profileName = '';
        } else {
          if (!validate()) return;
          const entry = { name, values: aimPreferences(draft) };
          if (index < 0) save.gameProfiles.push(entry);
          else save.gameProfiles[index] = entry;
          profileName = name;
        }
        persist();
        settings(draft);
        break;
      }
      case 'calibrate':
        testAim(true);
        break;
      case 'useDpi':
        draft.hiveDpi = measuredDpi;
        measuredDpi = 0;
        settings(draft);
        break;
      case 'testAim':
        testAim();
        break;
      case 'resetSettings':
        profileName = '';
        measuredDpi = 0;
        settings({ ...system, arena: save.settings.arena });
        break;
      case 'apply':
        if (validate()) {
          if (modal === 'settings') {
            save.settings = draft;
            env.volume?.(draft.volume);
          } else storeTune();
          persist();
          close();
          render();
        }
        break;
      case 'close':
        close();
        break;
    }
  }
  function input(e) {
    const a = e.target;
    if (a.id === 'profileName') profileName = a.value;
    if (a.id === 'gameProfile' && a.value !== '') {
      const entry = save.gameProfiles[Number(a.value)];
      profileName = entry.name;
      measuredDpi = 0;
      settings({ ...draft, ...aimPreferences(entry.values) });
      return;
    }
    if (a.id === 'challengeCode') challengePreview();
    if (a.id === 'find') $('#libraryGrid').innerHTML = libraryTiles(a.value);
    if (a.id === 'history') $('#historyList').innerHTML = history(+a.value);
    if (!a.dataset.key) return;
    const k = a.dataset.key;
    let v =
      a.type === 'checkbox'
        ? a.checked
        : a.type === 'color'
          ? parseInt(a.value.slice(1), 16)
          : Number(a.value);
    if (k === 'profile') {
      draft.sens = sensitivityFor(v, yawFor(draft.profile, draft.sens));
    }
    if (k === 'distance') {
      draft.sens = v > 0 && draft.dpi > 0 ? sensitivityFor(draft.profile, yawForDistance(draft.dpi, v)) : 0;
      sample(k);
      return;
    }
    draft[k] = k === 'hiveDpi' && !a.value ? '' : v;
    if (a.type === 'range')
      a.nextElementSibling.textContent = (a.dataset.unit === '%' ? Math.round(100 * v) : v) + a.dataset.unit;
    if (modal === 'tune' && ['speed', 'seed', 'spread', 'size'].includes(k)) showRoute();
    if (modal === 'settings') sample(k);
  }
  function keydown(e) {
    if (held || (live && !paused) || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      // The browser can release pointer lock before the same Esc reaches us.
      if (modal === 'pause') return;
      if (modal) close();
      else if (screen !== 'home') render('home');
      return;
    }
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || modal || e.repeat) return;
    if (screen === 'home') {
      if (['Space', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
        e.stopPropagation();
        if (e.code === 'Space') command('play');
        else choose((selected + (e.code === 'ArrowRight' ? 1 : 23)) % 24);
      }
    } else if (screen === 'results' && e.code === 'KeyR') {
      e.preventDefault();
      command('retry');
    }
  }
  host.innerHTML =
    '<div class="shell"></div><section id="layer"></section><div class="toast" role="status"></div>';
  stage = $('.shell');
  layer = $('#layer');
  host.addEventListener('click', (e) => {
    let b = e.target.closest('[data-do]');
    if (b && !b.disabled) command(b.dataset.do);
    else if (e.target === layer && modal !== 'pause') close();
  });
  host.addEventListener('input', input);
  host.addEventListener('keydown', keydown);
  save.settings.volume = env.volume();
  render();
  return {
    setState(h, e, v) {
      held = h;
      eco = e;
      if ((held || eco) && previewAnimations.at(-1)?.playState === 'running') toggleRoute();
      if (v != null) save.settings.volume = v;
      if (h && engine?.active) engine.pause();
    },
    pause() {
      if (engine?.active) engine.pause();
    },
    dispose() {
      clearRoute();
      engine?.destroy();
      clearTimeout(noticeTimer);
      if (typeof boardDispose === 'function') boardDispose();
    },
  };
}
