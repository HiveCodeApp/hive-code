import { builder, mini, cap, affordable, matching } from './builder.js';
import { crewUI, nameOf, updateClocks } from './crew.js';
import {
  advanceVillage,
  builders,
  remaining,
  schedule,
  jobFor,
  cancelJob,
  speedUp,
  duration,
  timeLabel,
} from './construction.js';
import { scenario } from './scenarios.js';
import { editor } from './editor.js';
import { applyLayout, layouts } from './layouts.js';
import { chips, chipIcon, equipped, configure } from './chips.js';
import * as E from './engine.js';
import { createWorld, buildingHeight } from './world.js';
import { icon } from './art.js';
import { load, save, subscribe, announce, loadHostSave, exportSave, importSave, hostStatus } from './host.js';
import { sound, unlockAudio, setMuted, setLevels, setScene } from './sound.js';
import { createPanes } from './panes.js';
import { badge } from './medals.js';
import { getHero, upgradeSkill, equipHero } from './heroes.js';
import { recruitMenus } from './roster.js';
import { streamResource } from './harvest.js';
import { exportRun, importRun } from './share.js';
import { initJourney, progress, feats, ranks, noteDrop, observe, record, advise, claim } from './journey.js';
import { startDaily } from './daily.js';
import { rows, planRow, moveRow, upgradeRow } from './rows.js';
import { trials, startTrial } from './trials.js';
import { beginLog, logAction, saveReplay, loadReplay, playStep, pruneReplays } from './replay.js';
import {
  storeLayout,
  restoreLayout,
  storeSquad,
  restoreSquad,
  importChallenge,
  exportChallenge,
} from './workshop.js';
const { U, H, B, P, levels, stats, info } = E;
const $ = (s) => document.querySelector(s),
  canvas = $('canvas'),
  hud = $('#hud'),
  modal = $('#modal'),
  live = $('#live'),
  markers = $('#markers');
async function launch() {
  const restore = loadHostSave();
  const initial = (restore && (await restore)) ?? load(),
    g = initial?.game || E.createGame();
  let regular = null,
    incoming = null,
    sceneVersion = 0;
  g.jobs ??= [];
  if (!initial?.game) g.guide = 1;
  if (!(Number.isInteger(g.guide) && g.guide >= 0 && g.guide <= 4)) g.guide = 0;
  E.migrate(g, initial?.battle);
  initJourney(g);
  pruneReplays(g);
  let r = initial?.battle || null,
    world,
    selected = null,
    ghost = null,
    page = '',
    choice = '',
    notice,
    muted = false,
    blocked = document.body.inert,
    hidden = document.hidden,
    fast = false;
  let lastTime = performance.now(),
    lastSave = 0,
    lastBank = 0,
    oldStatus = '',
    result = null,
    flash = [],
    lastFrames = new WeakSet();

  try {
    muted = localStorage.getItem('tokenwild.quiet') === 'yes';
  } catch {}
  const prefs = { music: 65, effects: 85, quality: 'auto' };
  const qualities = { auto: 'Auto', ultra: 'Ultra', eco: 'Eco' };
  try {
    const stored = JSON.parse(localStorage.getItem('tokenwild.options'));
    for (const key of ['music', 'effects'])
      if (Number.isFinite(stored?.[key])) prefs[key] = Math.max(0, Math.min(100, stored[key]));
    if (Object.hasOwn(qualities, stored?.quality)) prefs.quality = stored.quality;
  } catch {}
  function applyPrefs() {
    setLevels(prefs.music / 100, prefs.effects / 100);
    try {
      localStorage.setItem('tokenwild.options', JSON.stringify(prefs));
    } catch {}
  }
  applyPrefs();
  setMuted(muted);
  function scene() {
    setScene(
      blocked || hidden ? 'paused' : result ? 'result' : !r ? 'home' : modal.open ? 'paused' : 'battle',
    );
  }
  const fmt = (n) => Math.floor(n).toLocaleString('en-US');
  const button = (act, label, cls = '', title = '', disabled = false) =>
    `<button data-do="${act}" class="${cls}" ${title ? 'title="' + title + '" aria-label="' + title + '"' : ''} ${disabled ? 'disabled' : ''}>${label}</button>`;
  const btn = (act, label, cls = '', title = '', disabled = false) =>
    button(act, label, 'btn ' + cls, title, disabled);
  const square = (act, i, title, cls = 'slate') => btn(act, icon(i), 'square ' + cls, title);
  const money = (k, n) => `<span class="money" title="${k}">${icon(k)}${fmt(n)}</span>`;
  const cost = (o) =>
    ['tokens', 'energy']
      .filter((k) => o[k])
      .map((k) => money(k, o[k]))
      .join(' ');
  const stars = (n) =>
    `<span class="stars" aria-label="${n} of 3 stars">${[1, 2, 3].map((i) => `<span class="${i > n ? 'blank' : ''}">${icon('star')}</span>`).join('')}</span>`;
  let coverage = false;
  const edits = editor(g);
  const undoButton = () =>
    edits.available() ? btn('undo', '↶ Undo', 'slate', 'Undo ' + edits.available() + ' (Ctrl+Z)') : '';
  const crew = crewUI(g, { btn, button, show });
  const catalog = builder(g, { btn, button, money, cost, show, undoButton });
  const pane = createPanes(g, { btn, button, money, cost, show, stars });
  const recruits = recruitMenus(g, { btn, button, money, cost, show, stars, refillButton });
  const squadMenu = recruits.squad,
    mapMenu = recruits.map;
  const current = () => g.buildings.find((b) => b.id === selected);
  const count = (k) => g.buildings.filter((b) => b.type === k).length;
  const firstBot = () =>
    ['tank', 'runner', 'breaker', 'volt', 'ranger', 'glitch', 'arc', 'mortar', 'patch'].find(
      (k) => r.army[k],
    ) || '';
  let construction = new Set();
  function syncJobs() {
    construction = new Set(g.jobs.flatMap((j) => j.ids));
  }
  syncJobs();
  function fresh() {
    const done = advanceVillage(g);
    if (done.length) {
      edits.clear();
      syncJobs();
      needsFrame = true;
      if (!r) {
        draw();
        if (page === 'builders' || page === 'stopJob') crew.menu();
        else if (page === 'build') catalog.build();
        else if (page === 'tiers') catalog.refresh();
        else if (page === 'rows' && current()) rowMenu(current());
        else if (page === 'squad') squadMenu();
        else if (page === 'bank') bank();
        else if (page === 'admin') admin();
        else if (page === 'training') recruits.training();
        else if (page === 'heroes') recruits.heroes();
        const first = done[0];
        toast(
          done.length === 1
            ? B[first.type].name + ' reached Lv. ' + first.level
            : done.length + ' upgrades completed',
        );
        sound('finish', first.type);
        for (const b of done.slice(0, 10)) sparkle(b);
      }
      checkpoint();
    }
    updateClocks(g);
    return stats(g);
  }
  function checkpoint() {
    if (regular) {
      lastSave = performance.now();
      return;
    }
    const ok = save(g, r?.spent || r?.replay || result ? null : r);
    $('#warning').textContent = ok
      ? hostStatus() === 'offline'
        ? 'Harness unavailable · saving on this device'
        : ''
      : 'Save unavailable · Export a backup in Settings';
    lastSave = performance.now();
  }
  function toast(msg) {
    clearTimeout(notice);
    live.textContent = msg;
    (modal.open ? modal : document.body).append(live);
    notice = setTimeout(() => (live.textContent = ''), 2400);
  }
  function error(msg) {
    if (msg) {
      toast(msg);
      sound('invalid');
      return true;
    }
    return false;
  }
  function close() {
    if (modal.open) modal.close();
    live.textContent = '';
    document.body.append(live);
    page = '';
    scene();
  }
  function show(id, title, body, foot = '', lock = false) {
    const same = page === id,
      scroll = same ? modal.querySelector('.scroll')?.scrollTop : 0;
    page = id;
    modal.dataset.page = id;
    live.textContent = '';
    const medallion = {
      journal: 'journal',
      share: 'rally',
      history: 'journal',
      daily: 'daily',
      defense: 'trials',
      trial: 'trials',
      friendly: 'rally',
    }[id];
    modal.innerHTML = `<header><h2 id="heading">${medallion ? badge(medallion) : icon({ heroes: getHero(g)?.key || 'atlas', admin: 'lab', builders: 'builder', stopJob: 'builder', restoreGame: 'core', training: 'lab', tiers: 'build', rows: 'wall', presets: 'squad', layouts: 'build', replace: 'build', guide: 'core', chips: 'lab', settings: 'settings', bank: 'tokens', pause: 'pause', result: 'star', map: 'raid', defense: 'shield', end: 'raid', sell: 'tokens' }[id] || id)}${title}</h2>${lock ? '' : square('close', 'close', 'Close', 'red')}</header><div class="scroll">${body}</div>${foot ? '<footer>' + foot + '</footer>' : ''}`;
    modal.append(live);
    if (!modal.open) modal.showModal();
    modal.querySelector('.scroll').scrollTop = scroll || 0;
    scene();
  }
  function wallet(s) {
    return (
      '<div class="wallet">' +
      ['tokens', 'energy']
        .map((k) =>
          button(
            'bank',
            `<span class="fill" style="width:${(100 * g[k]) / s[k + 'Cap']}%"></span>${icon(k)}<span class="amt">${fmt(g[k])}</span>`,
            'meter ' + k,
            fmt(g[k]) + ' of ' + fmt(s[k + 'Cap']) + ' ' + k,
          ),
        )
        .join('') +
      '</div>'
    );
  }
  function draw() {
    oldStatus = '';
    scene();
    if (r) {
      battleHud();
      return;
    }
    const s = stats(g),
      b = current();
    let html = `<div class="tl">${button('journal', `<span class="insignia">${badge(progress(g).portrait)}</span><span class="outline"><span class="word">Token<em>wild</em></span><span class="rank">Core Lv. ${s.level} ${icon('star')} ${s.stars}/${levels.length * 3}</span></span>`, 'profile', 'Field log and pilot rank')}</div>
  <div class="tr">${wallet(s)}${square('settings', 'settings', 'Settings and help', 'slate home')}</div>`;
    if (!ghost) html += crew.status();
    if (regular) html += btn('admin', 'Sandbox · Admin', 'purple sandboxTag');
    if (coverage)
      html +=
        '<div class="coverage panel"><div><b>Coverage</b><small><i></i>Towers <i></i>Traps <i></i>Repair</small></div>' +
        btn('scout:-1', 'Test', 'orange') +
        square('zones', 'close', 'Hide coverage', 'slate') +
        '</div>';
    if (ghost) {
      const { type, id } = ghost;
      html += `<div class="bar panel buildBar">${icon(type)}<div class="details"><h3>${id ? 'Move' : 'Place'} ${ghost.axis ? ghost.tiles.length + ' Firewalls' : B[type].name}</h3><small id="placeText">${placementText()}</small></div>
    ${id ? '' : square('build', 'build', 'Switch design') + btn('repeat', ghost.repeat ? 'Repeat ✓' : 'Repeat', ghost.repeat ? 'purple' : 'slate', 'Keep placing this design')}
    ${undoButton()}${btn('cancel', id ? 'Cancel' : 'Done', 'slate')}${btn('place', icon('check') + '<span id="confirmCost">' + (id ? 'Move' : cost(ghost.line?.cost || info(g, type).cost)) + '</span>', 'teal', 'Use preview position')}</div>`;
    } else if (b) {
      const k = b.type,
        d = info(g, k, b.level),
        job = jobFor(g, b.id),
        can = b.level < E.maxLevel(g, b),
        next = can ? info(g, k, b.level + 1) : null;
      const sale = { ...g, buildings: [...g.buildings] };
      const refund =
        E.canSell(g, b.id) && !E.sell(sale, b.id)
          ? cost({ tokens: sale.tokens - g.tokens, energy: sale.energy - g.energy })
          : '';
      const preview = mini(k, b.level) + (next ? '<b>›</b>' + mini(k, b.level + 1) : '');
      html += `<div class="bar panel editBar">${button('tiers', preview + '<span>Levels</span>', 'showLevels', 'Compare levels of ' + B[k].name)}<div class="details"><h3>${B[k].name} · Lv. ${b.level}</h3><small>${d.detail}${next ? '<span class="preview">Next · ' + next.detail + '</span>' : ''}</small></div>
    ${k === 'factory' ? btn('squad', 'Squad') : k === 'lab' ? btn('training', 'Training', 'teal') + btn('chips', chipIcon(equipped(g)) + 'Chips', 'purple') : k === 'core' ? btn('heroes', 'Heroes', 'orange') : ''}
    ${k === 'wall' && rows(g, b.id).length ? btn('rows', 'Edit row', 'purple') : ''}
    ${d.range && !coverage ? btn('zones', 'Coverage', 'slate') : ''}
    ${square('move', 'move', 'Move ' + B[k].name)}
    ${count(k) < E.limit(g, k) ? btn('blueprint:' + k, 'Copy', 'slate', 'Build another ' + B[k].name) : ''}
    ${E.canSell(g, b.id) ? btn('recycle', 'Sell' + (refund ? '<small>' + refund + '</small>' : ''), 'slate sellButton', 'Recycle for half cost up to storage limits. Uncollected production is lost.') : ''}
    ${job ? btn('builders', icon('builder') + crew.timer(job), 'orange') : can ? btn('upgrade', timeLabel(duration([b])) + ' · Upgrade ' + (next.requiredStars > s.stars ? money('star', next.requiredStars) : cost(next.cost)), 'teal') : btn('tiers', b.level === cap(k) ? 'Max level' : 'Core Lv. ' + (s.level + 1), 'slate')}
    ${square('cancel', 'close', 'Deselect', 'red')}</div>`;
    } else {
      html += `<div class="quickHarvest">${btn('harvest', icon('tokens') + 'Collect all', 'teal', 'Collect all ready farms')}</div><div class="quickUndo">${undoButton()}</div><div class="bl">${btn('map', icon('raid') + 'Raid', 'orange big')}</div>
    <div class="br">${btn('squad', icon('squad') + 'Squad', 'big')}${btn('build', icon('build') + 'Build', 'teal big')}</div>
    <div class="logbook">${button('heroes', icon(getHero(g)?.key || 'atlas') + '<b>Heroes</b>', 'outline heroShortcut', 'Hero abilities and practice')}${button('daily', badge('daily') + '<b>Daily</b>', 'outline', 'Daily expedition')}${button('journal', badge('journal') + '<b>Field log</b>' + (cost(g.log.reserve) ? '<i>!</i>' : ''), 'outline', 'Missions, supplies and replays')}</div>
    <div class="side">${square('defense', 'shield', 'Test defenses')}${square('overview', 'overview', 'View whole island')}${square('reset', 'center', 'Center village')}</div>`;
    }
    if (!ghost && !b && !coverage && g.guide) html += tutorial();
    hud.innerHTML = html;
  }
  const paintable = (k) => k === 'wall' || k === 'path';
  function placementText() {
    return (
      ghost.rowError ||
      ghost.line?.error ||
      (ghost.valid
        ? ghost.direct
          ? 'Release to move'
          : paintable(ghost.type) && !ghost.id
            ? 'Tap to place · Drag to draw a row'
            : 'Tap to place · Drag for precision'
        : 'Choose clear ground inside the grid')
    );
  }
  const eligibleRow = (tiles) => tiles.filter((t) => !jobFor(g, t.id) && t.level < E.maxLevel(g, t));
  function rowMenu(b) {
    const list = rows(g, b.id);
    show(
      'rows',
      'Edit Firewalls',
      `<div class="list"><p class="lead">Move a straight row together or upgrade every eligible segment by one level. The price covers the whole row.</p>` +
        list
          .map(
            ({ axis, tiles, cost: price, count: n }) =>
              '<div class="card slot">' +
              icon('wall') +
              '<div class="grow"><h3>' +
              (axis === 'x' ? '↘' : '↙') +
              ' ' +
              tiles.length +
              ' Firewalls</h3><small>' +
              (n ? n + ' can upgrade · ' + timeLabel(duration(eligibleRow(tiles))) : 'At current limit') +
              '</small></div><div class="row">' +
              btn('rowMove:' + axis, 'Move', 'slate') +
              btn('rowUp:' + axis, 'Upgrade ' + cost(price), 'teal', '', !n) +
              '</div></div>',
          )
          .join('') +
        '</div>',
      money('tokens', g.tokens) + btn('close', 'Back', 'slate'),
    );
  }
  function chipMenu() {
    const s = stats(g);
    show(
      'chips',
      'Lab chips',
      `<p class="lead">Fit one chip before a raid. Switch for free to suit each valley.</p><div class="list">` +
        Object.entries(chips)
          .map(([k, c]) => {
            const active = equipped(g) === k,
              locked = c.gate > s.stars;
            return button(
              'chip:' + k,
              chipIcon(k) +
                `<div class="grow"><h3>${c.name}</h3><small>${c.desc}</small></div><b>${active ? 'Fitted' : locked ? money('star', c.gate) : 'Fit'}</b>`,
              'card ' + (active ? 'ready' : ''),
              '',
              locked,
            );
          })
          .join('') +
        '</div>',
      money('star', s.stars) + btn('squad', 'Squad') + btn('map', 'Raid map', 'orange'),
    );
  }
  function refillButton() {
    return stats(g).space === stats(g).spaceCap
      ? ''
      : btn('refill', 'Refill ' + (E.refillCost(g) ? money('energy', E.refillCost(g)) : 'free'), 'teal');
  }
  function tryHero(key) {
    const sample = E.createGame();
    sample.stars = { 0: 3, 1: 3, 2: 3, 3: 3, 4: 3 };
    sample.captain = key;
    for (const b of sample.buildings) if (['factory', 'lab'].includes(b.type)) b.level = 4;
    sample.army = {
      tank: 2,
      runner: 3,
      breaker: 1,
      ranger: 2,
      patch: 1,
      arc: 1,
      volt: 2,
      glitch: 1,
      mortar: 1,
    };
    const { battle, error: message } = importChallenge(sample, exportChallenge(g));
    if (error(message)) return;
    battle.demo = true;
    begin(battle);
  }
  function bank() {
    const s = fresh();
    show(
      'bank',
      'Storage',
      `<div class="list">` +
        ['tokens', 'energy']
          .map((k) => {
            const sources = g.buildings.filter((b) => E.resource(b.type) === k);
            const rate = sources.reduce((a, b) => a + info(g, b.type, b.level).rate, 0);
            return `<div class="card">${icon(k)}<div><h3>${k === 'tokens' ? 'Tokens' : 'Energy'} · ${fmt(g[k])} / ${fmt(s[k + 'Cap'])}</h3><small>${rate}/min · ${fmt(sources.reduce((a, b) => a + Math.floor(b.stored), 0))} ready</small>Upgrade storage for more space.</div></div>`;
          })
          .join('') +
        '<small>Tap a producer to harvest instantly. Hold it to manage upgrades and placement.</small></div>',
      btn('harvest', 'Collect all', 'teal') + btn('build', 'Build'),
    );
  }
  function guide() {
    const s = stats(g);
    show(
      'guide',
      'Field guide',
      `<div class="list"><div class="card ready">${icon('core')}<div><h3>Model Core · Lv. ${s.level}</h3>${s.requiredStars ? 'Earn ' + s.requiredStars + ' total stars to unlock the next upgrade.' : 'Your Core is fully upgraded.'} You have ${s.stars}/${levels.length * 3} stars.</div></div>` +
        [
          [
            'builder',
            'Hire builders',
            'Two builders start with you. Unlock more at Core 3 and 6. Tap the builder badge to see active projects or cancel for a full refund. Campaign stars save 10s each on active jobs.',
          ],
          [
            'tokens',
            'Harvest your network',
            'Tap a farm or its marker to collect. Hold the building to move or upgrade it, or tap again just after collecting. Collect all harvests the village in one tap.',
          ],
          [
            'build',
            'Shape the base',
            'Press B or Build. Tap a tile to place. Drag to draw Firewalls or Garden Paths. Drag buildings to move them (hold first on touch). Drag empty ground to pan, scroll or pinch to zoom. Tap an existing Firewall and choose Edit row to shift or upgrade a whole run. The map button reveals all 32 × 32 tiles.',
          ],
          [
            'grove',
            'Try a new look',
            'Press U to upgrade a selected building or D to build another. Selling returns up to half your spend and discards uncollected production. Use ⓘ to compare levels. Build → Upgrades assigns a builder in one tap. Choose All in the level viewer for a matching group. Undo or Ctrl+Z restores up to 16 recent edits, until you harvest, start or finish an upgrade, spend elsewhere, battle or reload.',
          ],
          [
            'coil',
            'See the gaps',
            'In Build, tap Coverage to see tower range, trap triggers and repair areas. Darker overlaps show crossfire. Tap Test to run a free practice attack.',
          ],
          [
            'snare',
            'Set an ambush',
            'Traps are hidden from raiders. Place them in a gap or beside a defense. Each triggers once, then resets after the battle. Decorations never block bots.',
          ],
          [
            'raid',
            'Scout a valley',
            'Tap Raid and choose a target. Tap open ground outside the perimeter to deploy. Lead with Tanks, then send Rangers behind them. Hold to deploy a group.',
          ],
          [
            'boost',
            'Time your powers',
            'Overclock speeds nearby bots. Deep Freeze disables towers. Choose a power, then tap its target. Use Mend on wounded bots and Surge on buildings. Charges refresh every raid.',
          ],
          [
            'atlas',
            'Bring a hero',
            'Atlas joins after one star. Nova unlocks at four, Iris at eight and Sage at fourteen. Heroes join your first deployment. Tap their gold tile and aim an ability before they fall. Try both free from Heroes.',
          ],
          [
            'patch',
            'Specialize your squad',
            'Foundry level 2 opens Patch and Volt, level 3 adds Arc and Glitch, and level 4 unlocks Mortar. Open Squad → Training to permanently improve individual bots.',
          ],
          [
            'lab',
            'Fit a chip',
            'Open Squad → Chips to specialize your bots. Earn total stars to unlock new chips at 1, 5 and 10. Fit one for free before scouting.',
          ],
          [
            'star',
            'Earn three stars',
            'One each for destroying half the buildings, the Core and every building. Walls, traps and decorations do not count. Deployed bots are spent. Runners are always free.',
          ],
          [
            'raid',
            'Rally your bots',
            'After deploying, select Rally and tap a building. Your bots focus on it for seven seconds. You have two calls per raid.',
          ],
          [
            'shield',
            'Defend the Core',
            'Tap the shield to earn medals for protecting a copy of your village. Save a layout under Build, then compare tower positions.',
          ],
          [
            'star',
            'Earn merit',
            'Open the Field log to claim supplies, change your pilot badge and watch the last three fights. Daily missions use loan squads.',
          ],
        ]
          .map(([i, a, b]) => `<div class="row">${icon(i)}<div><h3>${a}</h3><small>${b}</small></div></div>`)
          .join('') +
        '</div>',
      btn('startTour', 'First steps', 'orange') + btn('close', 'Got it', 'teal'),
    );
  }
  function tutorial() {
    const tips = [
      [
        'mine',
        'Harvest your first farm',
        'Tap a farm or collect everything. Tokens build your base. Energy trains bots.',
        'Collect all',
      ],
      [
        'spark',
        'Guard the approach',
        'Place a hidden trap beside the Mill. Drag it later to guard a new approach.',
        'Set trap',
      ],
      [
        'builder',
        'Put a builder to work',
        'Upgrade your Bot Foundry for a bigger squad. Work continues while you’re away.',
        'Upgrade',
      ],
      [
        'raid',
        'Scout your first raid',
        'Drop a Tank on mint ground. Send Rangers behind it and use Freeze on a tower.',
        'Scout',
      ],
    ];
    const tip = tips[g.guide - 1];
    if (!tip) return '';
    const [k, label, desc, action] = tip;
    const factory = g.buildings.find((b) => b.type === 'factory');
    const price =
      g.guide === 2 && count('spark') < E.limit(g, 'spark')
        ? info(g, 'spark').cost
        : g.guide === 3 && factory.level === 1 && !jobFor(g, factory.id)
          ? info(g, 'factory', factory.level + 1).cost
          : null;
    return (
      '<section class="firstSteps panel">' +
      icon(k) +
      '<div><small>First steps · ' +
      g.guide +
      ' / 4</small><h3>' +
      label +
      '</h3><small>' +
      desc +
      '</small></div>' +
      btn('lesson', action + (price ? '<span>' + cost(price) + '</span>' : ''), 'teal') +
      button('skip', 'Skip', 'skipTour', 'Skip first steps') +
      '</section>'
    );
  }
  function trapLot() {
    const mill = g.buildings.find((b) => b.type === 'mine');
    let best = null,
      dist = Infinity;
    for (let x = 0; x < E.SIZE; x++)
      for (let z = 0; z < E.SIZE; z++) {
        const d = (x - mill.x + 1) ** 2 + (z - mill.z - 1) ** 2;
        if (d < dist && E.canPlace(g, 'spark', x, z)) {
          best = { x, z };
          dist = d;
        }
      }
    return best;
  }
  function lesson() {
    if (g.guide === 1) {
      if (g.buildings.some((b) => producer(b) && b.stored >= 1) && g.tokens < stats(g).tokensCap) harvest();
      else {
        g.guide = 2;
        draw();
        checkpoint();
      }
    } else if (g.guide === 2) {
      if (count('spark') >= E.limit(g, 'spark')) {
        g.guide = 3;
        draw();
        checkpoint();
        return;
      }
      const lot = trapLot();
      if (!lot) return error('Move a building to clear a tile first');
      if (error(edits.run('build Spark Trap', () => E.build(g, 'spark', lot.x, lot.z)))) return;
      sparkle(g.buildings.at(-1));
      sound('build', 'spark');
      g.guide = 3;
      draw();
      checkpoint();
    } else if (g.guide === 3) {
      const foundry = g.buildings.find((b) => b.type === 'factory');
      if (foundry.level > 1 || jobFor(g, foundry.id)) {
        g.guide = 4;
        draw();
        checkpoint();
      } else improve(foundry);
    } else if (g.guide === 4) start(0);
  }
  function admin() {
    const entry = (key, k, title, desc) =>
      button(
        'sandbox:' + key,
        icon(k) + '<div><h3>' + title + '</h3><small>' + desc + '</small></div>',
        'card adminCard',
      );
    const options =
      entry(
        'max',
        'nova',
        'Maxed village',
        'Core 7 · 96 stars · All troops and heroes · All 30 building types',
      ) +
      entry('mid', 'sage', 'Growing village', 'Core 4 · 27 stars · Sage and a mixed squad') +
      entry('start', 'core', 'First steps', 'Try the starter guide from the beginning.') +
      entry('copy', 'builder', 'Copy my village', 'Test changes on a copy of your saved base.');
    const tools = regular
      ? '<div class="adminTools">' +
        btn('fill', 'Fill storage', 'teal') +
        btn('finishJobs', 'Finish upgrades', 'orange', 'Complete construction now', !g.jobs.length) +
        btn('unlock', 'Open all raids', 'purple') +
        btn('heroes', 'Heroes') +
        btn('squad', 'Squad') +
        btn('map', 'Raid map', 'orange') +
        '</div>'
      : '';
    show(
      'admin',
      'Admin · Sandbox',
      '<p class="lead">' +
        (regular
          ? 'Sandbox active. Switching villages resets this test run.'
          : 'Choose a temporary test village.') +
        ' Your regular save stays separate. Reopening the game returns you to it.</p><div class="list">' +
        options +
        tools +
        '</div>',
      regular ? btn('returnGame', 'Return to my village', 'teal') : btn('close', 'Back to village', 'slate'),
    );
  }
  function swapGame(game, battle = null) {
    close();
    stopInput();
    edits.clear();
    resetMarkers();
    flash = [];
    result = selected = inspected = ghost = null;
    coverage = false;
    fast = false;
    page = '';
    r = battle;
    sceneVersion++;
    for (const k of Object.keys(g)) delete g[k];
    Object.assign(g, game);
    E.migrate(g, r);
    g.jobs ??= [];
    initJourney(g);
    pruneReplays(g);
    syncJobs();
    if (r) {
      choice = firstBot();
      frameDefense = r.index < 0 || !!r.friendly || r.index >= 12;
    }
    world.reset();
    fresh();
    draw();
    needsFrame = true;
    checkpoint();
    if (r?.started && !r.done) pause();
  }
  function sandbox(k) {
    if (!regular) {
      checkpoint();
      regular = { ...g };
    }
    const test = k === 'copy' ? structuredClone(regular) : scenario(k);
    test.guide = k === 'start' ? 1 : 0;
    swapGame(test);
    if (k === 'max' || k === 'mid') world.zoom(0.87, innerWidth / 2, innerHeight / 2);
    sound('level');
  }
  function exportFile() {
    const raw = exportSave(g, null);
    if (!raw) return error('Could not prepare a backup');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
    link.download = 'Tokenwild-' + new Date().toISOString().slice(0, 10) + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  function importFile() {
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.onchange = async () => {
      try {
        const selectedFile = file.files?.[0];
        if (!selectedFile) return;
        if (selectedFile.size > 1500000) return error('This file is too large for a Tokenwild save');
        const next = importSave(await selectedFile.text());
        if (
          !next ||
          !next.game.buildings.some((b) => b.type === 'factory') ||
          !next.game.buildings.some((b) => b.type === 'mine')
        )
          return error('Choose a valid Tokenwild backup');
        if (page !== 'settings' || regular) return;
        incoming = next;
        const s = stats(next.game);
        show(
          'restoreGame',
          'Restore backup?',
          '<p class="lead">Replace this village with Core Lv. ' +
            s.level +
            ' and ' +
            s.stars +
            ' stars? Export your current village first if you want to keep a separate copy.</p>',
          btn('settings', 'Cancel', 'slate') + btn('restoreGame', 'Replace village', 'orange'),
        );
      } catch {
        error('Could not open that backup');
      }
    };
    file.click();
  }
  function settings() {
    show(
      'settings',
      'Settings',
      `<div class="list"><div class="between"><h3>Game audio</h3>${btn('mute', muted ? 'Off' : 'On', muted ? 'slate' : 'teal')}</div>
  ${['music', 'effects'].map((k) => '<label class="mixer">' + (k === 'music' ? 'Music' : 'Effects') + '<input type="range" min="0" max="100" data-level="' + k + '" value="' + prefs[k] + '"><output>' + prefs[k] + '%</output></label>').join('')}
  <div class="between"><h3>Graphics</h3><div class="row">${Object.entries(qualities)
    .map(([k, v]) => btn('quality:' + k, v, prefs.quality === k ? 'teal' : 'slate'))
    .join('')}</div></div>
  <small>Ultra sharpens fine detail. Use Eco to reduce GPU load while your agents run.</small>
  <div class="between"><h3>Camera</h3>${btn('reset', 'Recenter', 'slate')}</div>
  <div class="between"><h3>How to play</h3>${btn('guide', 'Field guide')}</div>
  <div class="between"><h3>Test villages</h3>${btn('admin', icon('lab') + 'Admin', 'purple')}</div>
  ${regular ? '<small>Sandbox changes last until you return to your village or reopen the game.</small>' : '<div class="between"><h3>Village backup</h3><div class="row">' + btn('export', 'Export', 'teal') + btn('importFile', 'Import', 'slate') + '</div></div><small>' + (hostStatus() === 'linked' ? 'Connected to harness storage.' : hostStatus() === 'offline' ? 'Harness unavailable. Saving on this device only.' : 'Saves automatically on this device when browser storage is available. Keep the game at the same path or origin.') + '</small>'}</div>`,
      btn('close', 'Done', 'teal'),
    );
  }

  modal.addEventListener('input', (e) => {
    const k = e.target.dataset.level;
    if (!['music', 'effects'].includes(k)) return;
    prefs[k] = Number(e.target.value);
    e.target.nextElementSibling.value = prefs[k] + '%';
    applyPrefs();
  });
  modal.addEventListener('change', (e) => {
    if (e.target.dataset.level === 'effects') sound('collect', 'energy');
  });

  let aim = null,
    inspected = null;
  function inspection() {
    const b = inspected;
    if (!b || !b.hp) return '';
    const fire =
      b.damage && b.interval
        ? ' · ' +
          b.damage +
          (b.type === 'relay' ? ' repair / ' : ' damage / ') +
          Number(b.interval.toFixed(2)) +
          's · ' +
          b.range +
          ' range' +
          (b.type === 'pulse' ? ' · Splash' : '')
        : '';
    return B[b.type].name + ' L' + b.level + ' · ' + Math.ceil(b.hp) + ' HP' + fire;
  }
  const titleOf = (b) =>
    b.demo && H[b.hero?.key]
      ? H[b.hero.key].name + ' practice'
      : b.friendly
        ? 'Friendly raid'
        : b.daily?.title || trials[b.trialIndex]?.name || levels[b.index]?.name || 'Defense practice';
  const captainUnit = () =>
    r?.hero && r.units.find((u) => u.id === r.hero.unitId && u.type === r.hero.key && u.hp > 0);
  const targeting = () => (choice === 'ultimate' ? H[r?.hero?.key] : P[choice]);
  const keyOrder = [
    'runner',
    'tank',
    'ranger',
    'breaker',
    'boost',
    'freeze',
    'rally',
    'patch',
    'arc',
    'volt',
    'glitch',
    'mortar',
    'mend',
    'surge',
  ];
  function powerTip(k) {
    const d = r.powerStats[k];
    if (k === 'mend') return 'Tap wounded bots to restore ' + d.heal + ' HP';
    if (k === 'surge') return 'Tap a cluster of buildings for ' + d.damage + ' damage';
    return (
      (k === 'boost' ? 'Accelerate bots for ' : 'Disable towers for ') + d.duration + 's · Tap to target'
    );
  }
  function battleHud() {
    aim = null;
    const drill = r.index < 0;
    const tile = (k) => {
      const rally = k === 'rally';
      const spec = rally
        ? { name: 'Rally', desc: 'Send your squad after one building for 7s' }
        : U[k] || P[k];
      const n = rally ? r.rally.charges : (U[k] ? r.army : r.powers)[k];
      return button(
        'choose:' + k,
        (rally ? badge('rally') : icon(k)) + '<b>×' + n + '</b>' + (k === 'freeze' ? 'Freeze' : spec.name),
        'tile ' +
          (U[k] ? 'slate' : k === 'boost' ? 'purple' : rally ? 'orange' : '') +
          (choice === k ? ' picked' : ''),
        spec.name + ' · ' + spec.desc,
        !n || (!U[k] && !r.started),
      );
    };
    const hero = r.hero && H[r.hero.key];
    const life = captainUnit();
    const alive = !r.started || !!life;
    const ready = hero && r.hero.ready && alive;
    const skillTile = !hero
      ? ''
      : button(
          'choose:ultimate',
          icon(r.hero.key) +
            '<span class="powerBadge">' +
            icon(hero.ultimate.toLowerCase()) +
            '</span><span class="heroHealth"><i></i></span>' +
            (!alive ? 'Down' : r.hero.ready ? hero.ultimate : 'Used'),
          'tile orange captainTile ' + (choice === 'ultimate' ? 'picked' : ''),
          hero.ultimate + ' · ' + hero.ultimateDesc,
          !ready || !r.started,
        );
    const lessonTip =
      r.tour && U[choice]
        ? !r.started
          ? 'Drop a ' + U[choice].name + ' at the arrow on mint ground'
          : r.army.ranger
            ? 'Choose Rangers and deploy behind your Tank'
            : 'Hold to deploy more bots. Tap Freeze, then a tower.'
        : null;
    const tip =
      inspection() ||
      lessonTip ||
      (choice === 'rally'
        ? 'Tap a building to focus your bots for 7 seconds'
        : choice === 'ultimate'
          ? hero.ultimateDesc + ' Tap to target.'
          : P[choice]
            ? powerTip(choice)
            : !r.started
              ? hero
                ? hero.name + ' joins your first drop · Tap mint ground'
                : 'Tap mint ground to deploy · Tap a tower to inspect'
              : choice
                ? 'Tap or hold to deploy · ' + U[choice].name
                : ready
                  ? hero.ultimate + ' ready · Tap the gold tile to aim'
                  : r.rally.charges
                    ? 'Squad deployed · Use Rally to focus fire'
                    : 'Squad deployed');
    const bots = Object.keys(U).filter((k) => r.seed[k] > 0);
    const powers = Object.keys(P).filter((k) => r.powerStats[k]?.charges > 0);
    const view = r.replay || drill;
    hud.innerHTML = `<div class="tl">${btn('exit', r.replay ? 'Back' : drill ? 'Stop test' : r.started ? 'End raid' : 'Back', 'exit red')}</div>
 <div class="status"></div>
 <div class="tr">${button('speed', fast ? '2×' : '1×', 'btn square slate exit', 'Battle speed')}${square('pause', 'pause', 'Pause battle')}</div>
 <div class="bar">${view ? '<div class="panel report">' + (r.replay ? 'Replay · ' : '') + titleOf(r) + '<span id="countdown"></span></div>' : '<div class="tag">' + tip + '</div><div class="orderDeck" style="--slots:' + (bots.length + powers.length + 1 + Number(!!hero)) + ';--bots:' + bots.length + '"><div class="botDeck">' + bots.map(tile).join('') + '</div><div class="skillDeck">' + [...powers, 'rally'].map(tile).join('') + skillTile + '</div></div>'}</div>`;
    updateStatus();
  }
  function updateStatus() {
    if (r.hero && !r.replay && r.started) {
      const life = captainUnit(),
        bar = $('.heroHealth i');
      if (bar) bar.style.width = (life ? (100 * life.hp) / life.maxHp : 0) + '%';
    }
    const sec = Math.max(0, Math.ceil(r.time));
    const html = r.started
      ? `<span class="time">${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}</span> ${r.index < 0 ? 'Damage' : stars(r.stars)} ${r.percent}%`
      : `<span>${titleOf(r)}</span> <span class="hide-xs">${r.daily ? 'Loan squad' : r.friendly ? 'Practice' : cost(levels[r.index].loot)}</span>`;
    if (oldStatus !== html) {
      $('.status').innerHTML = html;
      oldStatus = html;
      const label = $('#countdown');
      if (label)
        label.textContent = r.replay
          ? Math.ceil(r.elapsed) + ' / ' + Math.ceil(r.replay.elapsed) + 's'
          : r.wave.length
            ? 'Incoming · ' + Math.max(0, Math.ceil(r.wave[0].time - r.elapsed)) + 's'
            : r.units.length + ' bots left';
    }
  }
  let frameDefense = false;
  function defenseBounds() {
    const list = [...r.buildings, ...r.wave, ...r.units];
    const min = (k) => Math.min(...list.map((b) => b[k]));
    const max = (k) => Math.max(...list.map((b) => b[k] + (B[b.type]?.size || 1)));
    const safe =
      r.index >= 12
        ? {
            top: $('.status').getBoundingClientRect().bottom,
            bottom: $('.bar .tag, .bar .report').getBoundingClientRect().top,
          }
        : null;
    world.frameBounds(min('x'), min('z'), max('x'), max('z'), safe);
  }
  function start(index) {
    if (index >= 0 && !stats(g).space) {
      squadMenu();
      toast('Assemble a squad first');
      return;
    }
    const next = E.startBattle(g, index);
    if (!next) {
      error('Clear the previous valley first');
      return;
    }
    if (index >= 0) configure(g, next);
    begin(next);
  }
  function begin(next) {
    if (!next) {
      error('Leave a clear approach from the island edge');
      return;
    }
    if (next.index === 0 && !next.replay && !next.friendly && !next.daily && g.guide === 4) {
      g.guide = 0;
      next.tour = true;
    }
    edits.clear();
    coverage = false;
    close();
    stopInput();
    inspected = null;
    r = next;
    frameDefense = r.index < 0 || !!r.friendly || r.index >= 12;
    ghost = selected = result = null;
    choice = r.replay ? '' : firstBot();
    fast = false;
    if (!r.replay) beginLog(r);
    flash = [];
    resetMarkers();
    world.reset();
    draw();
    sound('raid');
    checkpoint();
  }
  function leave() {
    close();
    stopInput();
    inspected = null;
    r = result = null;
    selected = ghost = null;
    fast = frameDefense = false;
    world.reset();
    resetMarkers();
    draw();
    checkpoint();
  }
  function settle() {
    if (result) return;
    stopInput();
    const drill = r.index < 0,
      preview = r.friendly || r.replay;
    const recorded = !r.replay && saveReplay(g, r);
    const report = preview ? null : record(g, r);
    if (r.friendly) E.finish(g, r);
    const intact = r.buildings.find((b) => b.type === 'core').hp > 0;
    const win = drill ? intact : r.stars > 0;
    const next = r.index + 1,
      campaign = !drill && !preview && !r.daily,
      opened = campaign && win && next < levels.length && !r.best;
    const savedSeconds =
      campaign && win && g.jobs.length
        ? Math.min(10 * r.stars, Math.max(...g.jobs.map((j) => remaining(j))))
        : 0;
    if (savedSeconds) {
      speedUp(g, savedSeconds);
      fresh();
    }
    result = { index: r.index, won: win, next: opened ? next : r.index };
    checkpoint();
    scene();
    sound(r.replay ? 'close' : win ? 'win' : 'lose');
    const s = stats(g),
      supply = report && cost(report.supply);
    const msg = [];
    if (savedSeconds) msg.push('Builder boost · Up to ' + savedSeconds + 's saved per project');
    let actions = btn('home', 'Village', 'slate') + btn('history', 'Battle log');
    if (r.replay) msg.push(r.replay.error || 'Replay complete. Your squad and rewards are unchanged.');
    else if (r.friendly) {
      msg.push('Practice complete. Your squad and resources are safe.');
      if (r.demo) actions += btn('heroes:' + r.hero.key, 'Heroes', 'teal');
      else
        actions +=
          (recorded ? btn('replayCode:0', 'Share replay', 'purple') : '') +
          btn('friendly', 'Challenges', 'teal');
    } else {
      if (drill) {
        if (report.defense) msg.push(report.defense.detail);
        if (r.breach) msg.push('First loss · ' + B[r.breach.type].name + ' at ' + r.breach.second + 's');
        actions += btn('defense', 'Trials', 'teal');
      } else if (r.daily) {
        msg.push(
          report.delta ? 'New daily best!' : 'Best today · ' + g.log.days[r.daily.key].score + '/3 stars',
        );
        actions += btn('retryDay', 'Retry free', 'teal');
      } else {
        if (report.old.campaign < 1 && s.stars >= 1)
          msg.push('Atlas unlocked! Your hero joins the first deployment for free.');
        if (report.old.campaign < 4 && s.stars >= 4) msg.push('Nova unlocked! Use Supernova to stun towers.');
        if (report.old.campaign < 14 && s.stars >= 14)
          msg.push('Sage unlocked! Reboot heals and accelerates bots.');
        if (report.old.campaign < 8 && s.stars >= 8)
          msg.push('Iris unlocked! Equip her in Heroes to use Starfall.');
        if (opened) msg.push(levels[next].name + ' unlocked!');
        const chip = Object.values(chips).find((c) => report.old.campaign < c.gate && s.stars >= c.gate);
        if (chip) msg.push(chip.name + ' unlocked in Squad → Chips.');
        if (report.seal) msg.push('Seal earned · ' + feats[r.index][0]);
        else if (!g.log.raids[r.index]?.seal) msg.push('Seal goal · 2+ stars. ' + feats[r.index][1]);
        if (cost(r.excess)) msg.push('Storage full. ' + cost(r.excess) + ' left behind.');
        if (s.requiredStars && s.stars >= s.requiredStars) msg.push('Your Core is ready to upgrade.');
        actions +=
          btn('squad', 'Squad') +
          btn(
            'again',
            E.refillCost(g)
              ? 'Refill & ' + (opened ? 'scout' : 'retry') + ' ' + money('energy', E.refillCost(g))
              : opened
                ? 'Next valley'
                : 'Retry',
            'teal',
          );
      }
      if (report.faster) msg.push('New best time · ' + report.seconds + 's');
      if (report.now.rank > report.old.rank) msg.push('Pilot promoted · ' + ranks[report.now.rank][1]);
      const award =
        report.now.rank > report.old.rank
          ? 'level'
          : report.seal || (report.trial && report.delta)
            ? 'medal'
            : null;
      if (award) {
        const end = result;
        setTimeout(() => {
          if (result === end && !hidden && !blocked) sound(award);
        }, 950);
      }
      if (supply) msg.push('Added to Field log cache · ' + supply);
      if (!win || r.stars < 3 || drill) msg.push(advise(r));
    }
    const symbol = drill ? (report?.trial ? stars(report.score) : badge('trials')) : stars(r.stars);
    show(
      'result',
      (r.replay ? 'Replay · ' : '') + titleOf(r),
      `<div class="result">${symbol}<h3>${drill ? (intact ? 'Core protected' : 'Core breached') : win ? 'Raid successful' : 'Raid repelled'}</h3>
 <p>${r.percent}% destroyed · ${Math.round(r.elapsed * 10) / 10}s</p>${campaign ? cost(r.loot) || 'No loot' : ''}${msg.map((line) => '<p>' + line + '</p>').join('')}</div>`,
      actions,
      true,
    );
  }
  function pause() {
    if (!r || result) return;
    stopInput();
    checkpoint();
    const mode = r.replay
      ? 'Watch your recorded commands.'
      : r.friendly
        ? 'Your practice squad is safe.'
        : r.daily
          ? r.daily.desc
          : r.index < 0
            ? 'Defend a copy of your village.'
            : levels[r.index].desc + ' Each deployed bot is spent when the raid ends.';
    show(
      'pause',
      'Paused',
      `<p class="lead">${titleOf(r)} · ${mode}</p>
 ${
   r.index < 0
     ? ''
     : '<div class="list">' +
       Object.values(r.powerStats)
         .map((p) => '<div><h3>' + p.name + '</h3>' + p.desc.replace(/\d+s\./, p.duration + 's.') + '</div>')
         .join('') +
       '<div><h3>Rally</h3>Focus on a building for seven seconds. Two calls per raid.</div>' +
       (r.hero
         ? '<div><h3>' +
           H[r.hero.key].name +
           ' · ' +
           H[r.hero.key].ultimate +
           '</h3>' +
           H[r.hero.key].ultimateDesc +
           '</div>'
         : '') +
       '</div>'
 }`,
      btn('exit', r.replay ? 'Back' : r.index < 0 ? 'Stop test' : r.started ? 'End raid' : 'Back', 'red') +
        btn('mute', muted ? 'Sound off' : 'Sound on', 'slate') +
        btn('close', 'Resume', 'teal'),
      true,
    );
  }
  function toggleMute(value) {
    muted = value;
    setMuted(value);
    try {
      localStorage.setItem('tokenwild.quiet', value ? 'yes' : 'no');
    } catch {}
    if (page === 'settings') settings();
    if (page === 'pause') pause();
  }
  function prep(k, b, repeat = paintable(k) || E.category(k) === 'trap' || E.category(k) === 'decor') {
    if (!b) {
      const d = info(g, k);
      if (count(k) >= E.limit(g, k)) return error('Build limit reached');
      if (!affordable(g, d))
        return error(
          g.tokens < d.cost.tokens
            ? 'Need ' + (d.cost.tokens - g.tokens) + ' more tokens'
            : 'Need ' + (d.cost.energy - g.energy) + ' more energy',
        );
    }
    close();
    const s = B[k].size,
      center = world.ground(innerWidth / 2, innerHeight / 2);
    let best = Infinity,
      x = b?.x || 0,
      z = b?.z || 0;
    if (!b)
      for (let i = 0; i <= E.SIZE - s; i++)
        for (let j = 0; j <= E.SIZE - s; j++) {
          const score = (i + s / 2 - center.x) ** 2 + (j + s / 2 - center.z) ** 2;
          if (score < best && E.canPlace(g, k, i, j)) {
            x = i;
            z = j;
            best = score;
          }
        }
    if (!b && !isFinite(best)) {
      error('No space available. Move or sell a building.');
      return;
    }
    selected = b?.id ?? null;
    ghost = { type: k, level: b?.level || 1, x, z, id: b?.id, valid: true, repeat: !b && repeat };
    draw();
  }
  function place() {
    const { type, id, x, z, line, repeat } = ghost;
    fresh();
    if (!ghost.valid) {
      error(placementText());
      if (ghost.direct) {
        selected = ghost = null;
        draw();
      }
      return;
    }
    if (id && x === current().x && z === current().z) {
      ghost = null;
      draw();
      return;
    }
    const failure = edits.run((id ? 'move ' : 'build ') + B[type].name, () =>
      ghost.axis
        ? moveRow(g, id, ghost.axis, x, z)
        : id
          ? E.move(g, id, x, z)
          : line
            ? E.buildLine(g, x, z, line.endX, line.endZ, type)
            : E.build(g, type, x, z),
    );
    if (error(failure)) return;
    const b = id ? current() : g.buildings.at(-1);
    if (ghost.axis) {
      for (const tile of ghost.tiles) sparkle(tile);
    } else if (line) {
      for (const tile of line.tiles) sparkle({ ...tile, type });
    } else sparkle(b);
    if (!id && g.guide === 2) {
      g.guide = 3;
      ghost.repeat = false;
    }
    sound(id ? 'move' : 'build', type);
    selected = null;
    ghost = null;
    if (repeat && g.guide !== 3 && !id && count(type) < E.limit(g, type) && affordable(g, info(g, type))) {
      draw();
      prep(type, null, true);
      const next = [
        [Math.sign(b.x - x) || (!line ? 1 : 0), Math.sign(b.z - z)],
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ].find(([i, j]) => E.canPlace(g, type, b.x + i, b.z + j));
      if (next && ghost) {
        ghost.x = b.x + next[0];
        ghost.z = b.z + next[1];
      }
    } else draw();
    checkpoint();
  }
  function reposition(x, y, anchor = null) {
    let p = world.ground(x, y),
      s = B[ghost.type].size;
    if (ghost.direct) {
      p.x += ghost.direct.dx;
      p.z += ghost.direct.dz;
    }
    const tileKey = [Math.round(p.x - s / 2), Math.round(p.z - s / 2), anchor?.x, anchor?.z].join(',');
    if (tileKey === ghost.tileKey) return;
    ghost.tileKey = tileKey;
    ghost.x = Math.round(p.x - s / 2);
    ghost.z = Math.round(p.z - s / 2);
    ghost.valid = E.canPlace(g, ghost.type, ghost.x, ghost.z, ghost.id);
    if (ghost.axis) {
      const plan = planRow(g, ghost.id, ghost.axis, ghost.x, ghost.z);
      ghost.valid = !plan.error;
      ghost.rowError = plan.error;
      ghost.tiles = plan.tiles;
    } else if (paintable(ghost.type) && !ghost.id) {
      let endX = ghost.x,
        endZ = ghost.z;
      if (anchor) {
        ghost.x = Math.floor(anchor.x);
        ghost.z = Math.floor(anchor.z);
        if (Math.abs(endX - ghost.x) > Math.abs(endZ - ghost.z)) endZ = ghost.z;
        else endX = ghost.x;
      }
      const line = E.lineInfo(g, ghost.x, ghost.z, endX, endZ, ghost.type);
      ghost.line = { ...line, endX, endZ };
      ghost.tiles = line.tiles;
      ghost.valid = !line.error;
      $('#confirmCost').innerHTML = cost(line.cost) || 'Place';
    }
    $('#placeText').textContent = placementText();
  }
  function sparkle(b) {
    const h = B[b.type].size / 2;
    flash.push({
      type: 'drop',
      x: b.x + h,
      z: b.z + h,
      radius: h * 1.42,
      t: 0,
      life: 0.78,
      color: '#ffe861',
    });
  }
  const producer = (b) => !!E.resource(b?.type);
  let lastHarvest = 0,
    lastProducer = null;
  function harvest(id) {
    fresh();
    const sources = g.buildings
      .filter((b) => producer(b) && (id == null || id === b.id))
      .map((b) => [b, b.stored]);
    const failure = E.collect(g, id);
    if (failure) {
      if (id && failure === 'Storage full') {
        const k = E.resource(sources[0][0].type);
        $('.meter.' + k)?.animate(
          [{ filter: 'brightness(1)' }, { filter: 'brightness(1.8)' }, { filter: 'brightness(1)' }],
          300,
        );
        lastHarvest = performance.now();
        lastProducer = id;
        toast('Storage full · Hold to manage the building');
        sound('invalid');
      } else error(failure);
      return;
    }
    edits.clear();
    const streams = { tokens: [], energy: [] };
    for (const [b, old] of sources) {
      const amount = Math.round(old - b.stored);
      if (!amount) continue;
      const k = E.resource(b.type);
      streams[k].push({ point: projectB(b), amount });
      sparkle(b);
    }
    if (g.guide === 1) g.guide = 2;
    if (page === 'bank') close();
    selected = null;
    lastProducer = id;
    lastHarvest = performance.now();
    draw();
    indicators();
    checkpoint();
    for (const [k, items] of Object.entries(streams))
      if (items.length) streamResource(k, items, () => !r && !blocked && !hidden);
  }
  function homeHit(x, y) {
    const pt = world.ground(x, y);
    return (
      world.pick(x, y) ??
      g.buildings.find(
        (b) => pt.x >= b.x && pt.z >= b.z && pt.x < b.x + B[b.type].size && pt.z < b.z + B[b.type].size,
      )?.id ??
      null
    );
  }
  function back() {
    if (page === 'result') {
      leave();
      return;
    }
    if (page === 'end') {
      close();
      return;
    }
    if (modal.open) {
      close();
      return;
    }
    if (r) {
      pause();
      return;
    }
    if (!selected && !ghost) coverage = false;
    selected = ghost = null;
    draw();
  }
  function watchCode(code) {
    const battle = importRun(code);
    if (!battle) {
      error('Invalid or incompatible replay code');
      return;
    }
    begin(battle);
  }
  function undoEdit() {
    const label = edits.undo();
    if (!label) return;
    selected = ghost = null;
    flash = [];
    needsFrame = true;
    draw();
    checkpoint();
    if (page === 'build') catalog.build();
    sound('undo');
    toast('Undid ' + label);
  }
  function improve(b, many = false, group = many ? matching(g, b) : [b]) {
    if (error(schedule(g, group))) return;
    if (g.guide === 3) g.guide = 4;
    edits.clear();
    syncJobs();
    sound('work', b.type);
    needsFrame = true;
    checkpoint();
    if (page === 'rows') close();
    if (!page) selected = null;
    draw();
    if (page === 'build') catalog.build();
    else if (page === 'tiers') catalog.refresh();
    toast(
      (group.length > 1 ? group.length + ' × ' : '') +
        B[b.type].name +
        ' · Builder assigned · ' +
        timeLabel(duration(group)),
    );
  }
  function action(cmd) {
    const [a, k] = cmd.split(':'),
      b = current();
    fresh();
    if (result && ['history', 'defense', 'friendly', 'squad', 'replayCode', 'heroes'].includes(a)) leave();
    if (!r && ghost && ['journal', 'bank', 'settings', 'builders', 'admin'].includes(a)) {
      ghost = selected = null;
      draw();
    }
    const cue = {
      heroes: 'open',
      training: 'tab',
      chapter: 'tab',
      close: page === 'pause' ? 'resume' : 'close',
      cancel: 'close',
      settings: 'open',
      guide: 'open',
      bank: 'open',
      build: 'open',
      map: 'open',
      journal: 'open',
      defense: 'open',
      squad: 'open',
      chips: 'tab',
      daily: 'tab',
      history: 'tab',
      layouts: 'tab',
      presets: 'tab',
      trial: 'tab',
      speed: 'speed',
      pause: 'pause',
      blueprint: 'select',
    };
    if (cue[a]) sound(cue[a], k);
    else if (
      ![
        'harvest',
        'choose',
        'refill',
        'place',
        'more',
        'less',
        'upgrade',
        'skill',
        'try',
        'equip',
        'chip',
        'recycle',
        'scout',
        'dailyStart',
        'trialStart',
        'replay',
        'again',
      ].includes(a)
    )
      sound('tap');
    switch (a) {
      case 'close':
      case 'cancel':
        back();
        break;
      case 'builders':
        crew.menu();
        break;
      case 'stopJob': {
        const j = jobFor(g, +k);
        if (!j) {
          crew.menu();
          break;
        }
        show(
          'stopJob',
          'Cancel upgrade?',
          '<p class="lead">' +
            nameOf(g, j) +
            ' will stay at its current level. The full cost returns to storage and any excess goes to your Field log cache.</p>',
          btn('builders', 'Keep building', 'slate') + btn('cancelJob:' + k, 'Cancel upgrade', 'red'),
        );
        break;
      }
      case 'cancelJob':
        if (!error(cancelJob(g, jobFor(g, +k)))) {
          edits.clear();
          syncJobs();
          draw();
          checkpoint();
          crew.menu();
          sound('undo');
        }
        break;
      case 'lesson':
        lesson();
        break;
      case 'skip':
        g.guide = 0;
        draw();
        checkpoint();
        break;
      case 'startTour':
        close();
        selected = ghost = null;
        coverage = false;
        g.guide = 1;
        draw();
        checkpoint();
        break;
      case 'admin':
        admin();
        break;
      case 'sandbox':
        sandbox(k);
        break;
      case 'returnGame':
        if (regular) {
          const back = regular;
          regular = null;
          swapGame(back);
          sound('close');
        }
        break;
      case 'finishJobs':
      case 'fill':
      case 'unlock':
        if (!regular) break;
        if (a === 'finishJobs') {
          speedUp(g, 999999);
          fresh();
        }
        if (a === 'fill') {
          const s = stats(g);
          g.tokens = s.tokensCap;
          g.energy = s.energyCap;
        }
        if (a === 'unlock') g.stars = Object.fromEntries(levels.map((_, i) => [i, 3]));
        edits.clear();
        draw();
        admin();
        sound('level');
        break;
      case 'export':
        if (!regular) exportFile();
        break;
      case 'importFile':
        if (!regular) importFile();
        break;
      case 'restoreGame':
        if (incoming && !regular) {
          swapGame(incoming.game, incoming.battle);
          incoming = null;
          toast('Backup restored');
        }
        break;
      case 'quality':
        prefs.quality = k;
        applyPrefs();
        world.setQuality(k);
        needsFrame = true;
        settings();
        break;
      case 'history':
      case 'journal':
      case 'daily':
      case 'friendly':
      case 'defense':
        pane[a]();
        break;
      case 'wear':
        if (ranks.some(([key, , n]) => key === k && progress(g).points >= n)) {
          g.log.portrait = k;
          checkpoint();
          draw();
          pane.journal();
          sound('medal');
        }
        break;
      case 'claim': {
        const gain = claim(g);
        if (!cost(gain)) {
          error('Make some space in storage first');
          break;
        }
        sound('collect');
        checkpoint();
        draw();
        pane.journal();
        toast('Collected ' + gain.tokens + ' Tokens and ' + gain.energy + ' Energy');
        break;
      }
      case 'dailyStart':
        begin(startDaily());
        break;
      case 'retryDay':
        begin(startDaily(r.daily.key));
        break;
      case 'trial':
        pane.trial(+k);
        break;
      case 'trialStart':
        if (!+k || g.log.trials[+k - 1]?.score) begin(startTrial(g, +k));
        break;
      case 'replay': {
        const battle = loadReplay(g, +k);
        if (battle) begin(battle);
        else error('This recording is unavailable');
        break;
      }
      case 'layouts':
      case 'presets':
        pane.slots(a === 'presets');
        break;
      case 'restore':
      case 'store':
      case 'writeLayout':
      case 'writeSquad': {
        const squad = page === 'presets' || a === 'writeSquad';
        if (a === 'store' && (squad ? g.squads : g.layouts)?.[+k]) {
          show(
            'replace',
            'Replace slot ' + (+k + 1) + '?',
            '<p class="lead">The saved ' +
              (squad ? 'squad' : 'layout') +
              ' in this slot will be overwritten.</p>',
            btn(squad ? 'presets' : 'layouts', 'Cancel', 'slate') +
              btn((squad ? 'writeSquad:' : 'writeLayout:') + k, 'Replace', 'orange'),
          );
          break;
        }
        const op =
          a === 'restore' ? (squad ? restoreSquad : restoreLayout) : squad ? storeSquad : storeLayout;
        if (error(!squad && a === 'restore' ? edits.run('layout change', () => op(g, +k)) : op(g, +k))) break;
        selected = ghost = null;
        checkpoint();
        needsFrame = true;
        draw();
        if (a === 'restore') {
          sound('move');
          if (squad) squadMenu();
          else {
            close();
            world.reset();
          }
        } else pane.slots(squad);
        toast('Slot ' + (+k + 1) + (a === 'restore' ? ' loaded' : ' saved'));
        break;
      }
      case 'replayCode': {
        const code = exportRun(g, +k);
        if (!code) {
          error('This attack cannot be shared');
          break;
        }
        show(
          'share',
          'Share attack',
          `<div class="list"><h3>${titleOf(g.replays[+k])} · ${g.replays[+k].percent}% destroyed</h3>
     <p>Copy the recording below. Your friend can paste it in Field log → Battle log to watch your attack. Both games need a compatible replay version.</p>
     <div class="row"><input id="shareCode" readonly aria-label="Your replay code" value="${code}">${btn('copyCode', 'Copy')}</div>
     <small>Includes the map, squad, upgrades that affect combat and commands. A friendly attack includes the challenged layout. No balance or account information is included.</small>
    </div>`,
          btn('history', 'Battle log', 'slate') + btn('friendly', 'Challenges', 'purple'),
        );
        break;
      }
      case 'watchCode':
        watchCode($('#runCode').value.trim());
        break;
      case 'copyCode': {
        const box = $('#shareCode');
        box.select();
        const fallback = () => {
          if (page === 'friendly' || page === 'share')
            toast('Code selected · Copy with Ctrl+C or your device menu');
        };
        if (navigator.clipboard?.writeText)
          navigator.clipboard.writeText(box.value).then(() => {
            if (page === 'friendly' || page === 'share') toast('Code copied');
          }, fallback);
        else fallback();
        break;
      }
      case 'self':
      case 'import': {
        if (a === 'import' && $('#challenge').value.trim().startsWith('TWR')) {
          watchCode($('#challenge').value.trim());
          break;
        }
        if (!stats(g).space) {
          squadMenu();
          toast('Assemble a squad first');
          break;
        }
        const ret = importChallenge(g, a === 'self' ? exportChallenge(g) : $('#challenge').value.trim());
        if (!error(ret.error)) begin(ret.battle);
        break;
      }
      case 'zones':
        coverage = page === 'build' || !coverage;
        close();
        draw();
        break;
      case 'overview':
        world.overview();
        break;
      case 'reset':
        world.reset();
        close();
        break;
      case 'heroes':
        recruits.heroes(k);
        break;
      case 'training':
        recruits.training(k);
        break;
      case 'try':
        tryHero(k);
        break;
      case 'skill': {
        if (error(upgradeSkill(g, k))) break;
        sound('level');
        checkpoint();
        draw();
        if (H[k]) recruits.heroes(k);
        else recruits.training(k);
        toast((H[k] || U[k]).name + ' upgraded!');
        break;
      }
      case 'equip': {
        const old = getHero(g)?.key;
        if (error(equipHero(g, k))) break;
        sound('hero', k === 'none' ? old : k);
        checkpoint();
        draw();
        recruits.heroes(k === 'none' ? old : k);
        break;
      }
      case 'chapter':
        mapMenu(+k);
        break;
      case 'settings':
        settings();
        break;
      case 'guide':
        guide();
        break;
      case 'mute':
        toggleMute(!muted);
        break;
      case 'bank':
        bank();
        break;
      case 'harvest':
        harvest(k ? +k : undefined);
        break;
      case 'build':
      case 'catalog':
        selected = ghost = null;
        draw();
        catalog.build(k);
        break;
      case 'book':
        catalog.tiers(k, null, true);
        break;
      case 'tiers':
        catalog.tiers(b.type, b.id, false);
        break;
      case 'locate': {
        const t = g.buildings.find((v) => v.id === +k),
          s = B[t.type].size;
        close();
        selected = t.id;
        world.frameBounds(t.x, t.z, t.x + s, t.z + s);
        draw();
        break;
      }
      case 'remix': {
        if (error(edits.run('layout change', () => applyLayout(g, +k)))) break;
        selected = ghost = null;
        close();
        sound('move');
        checkpoint();
        world.reset();
        draw();
        toast(layouts[+k].name + ' · Layout applied');
        break;
      }
      case 'repeat':
        ghost.repeat = !ghost.repeat;
        draw();
        break;
      case 'undo':
        undoEdit();
        break;
      case 'quick':
      case 'bulk':
        improve(
          g.buildings.find((v) => v.id === +k),
          a === 'bulk',
        );
        break;
      case 'blueprint':
        prep(k);
        break;
      case 'move':
        prep(b.type, b);
        break;
      case 'place':
        place();
        break;
      case 'rows':
        rowMenu(b);
        break;
      case 'rowMove': {
        prep('wall', b);
        ghost.axis = k;
        ghost.tiles = rows(g, b.id).find((a) => a.axis === k).tiles;
        draw();
        break;
      }
      case 'rowUp':
        improve(b, false, eligibleRow(rows(g, b.id).find((a) => a.axis === k).tiles));
        break;
      case 'recycle':
        if (!error(edits.run('sell ' + B[b.type].name, () => E.sell(g, b.id)))) {
          sound('sell', b.type);
          selected = null;
          checkpoint();
          draw();
          toast(B[b.type].name + ' recycled · Undo to restore');
        }
        break;
      case 'upgrade':
        improve(b);
        break;
      case 'autosquad':
        if (!error(recruits.autoSquad(k))) {
          sound('train');
          checkpoint();
          squadMenu();
          draw();
        }
        break;
      case 'squad':
        if (result) leave();
        squadMenu();
        break;
      case 'chips':
        chipMenu();
        break;
      case 'chip':
        if (chips[k] && stats(g).stars >= chips[k].gate) {
          g.chip = k;
          sound('chip', k);
          checkpoint();
          draw();
          chipMenu();
        }
        break;
      case 'more':
      case 'less':
        if (!error(E.train(g, k, a === 'more' ? 1 : -1))) {
          sound(a === 'more' ? 'train' : 'remove', k);
          checkpoint();
          squadMenu();
          draw();
        }
        break;
      case 'refill':
        if (!error(E.refill(g))) {
          sound('refill');
          checkpoint();
          page === 'map' ? mapMenu() : squadMenu();
          draw();
        }
        break;
      case 'map':
        mapMenu();
        break;
      case 'scout':
        start(+k);
        break;
      case 'pause':
        pause();
        break;
      case 'speed':
        fast = !fast;
        draw();
        break;
      case 'choose':
        inspected = null;
        choice = k;
        sound('choose', k);
        draw();
        break;
      case 'exit':
        if (r.replay || !r.started || r.index < 0) {
          const old = r;
          leave();
          if (old.replay) pane.history();
          else if (old.daily) pane.daily();
          else if (old.demo) recruits.heroes(old.hero.key);
          else if (old.friendly) pane.friendly();
          else if (old.index < 0) pane.defense();
          else mapMenu();
        } else
          show(
            'end',
            'End raid?',
            `<p class="lead">${r.friendly ? 'End this practice attempt?' : r.daily ? 'Keep your current daily score. Your own bots are safe.' : 'Keep your current loot. Bots already deployed will be spent.'}</p>`,
            btn('close', 'Resume', 'slate') + btn('confirmEnd', 'End raid', 'red'),
          );
        break;
      case 'confirmEnd':
        settle();
        break;
      case 'home':
        leave();
        break;
      case 'again': {
        const i = result.next;
        if (stats(g).space < stats(g).spaceCap && error(E.refill(g))) break;
        start(i);
        break;
      }
    }
  }
  function tap(x, y) {
    const pt = world.ground(x, y);
    if (r) {
      if (r.index < 0 || r.done || r.replay || !choice) return false;
      const power = !!P[choice];
      if (choice === 'ultimate') {
        if (error(E.ultimate(r, pt.x, pt.z))) return false;
        logAction(r, 'ultimate', r.hero.key, pt.x, pt.z);
        sound('ultimate', r.hero.key);
        choice = firstBot();
        checkpoint();
        draw();
        return false;
      }
      if (choice === 'rally') {
        const id = world.pick(x, y);
        const target = r.buildings.find((b) => b.id === id && b.hp && !E.trap(b) && !E.decor(b));
        if (target) {
          pt.x = target.x + B[target.type].size / 2;
          pt.z = target.z + B[target.type].size / 2;
        }
        if (error(E.rally(r, pt.x, pt.z))) return false;
        if (r.buildings.some((b) => b.id === r.rally.target && b.type === 'core')) r.coreOrder = true;
        logAction(r, 'rally', 'rally', pt.x, pt.z);
        sound('rally');
        choice = firstBot();
        checkpoint();
        draw();
        return false;
      }
      if (!power && !r.started) {
        const id = world.pick(x, y);
        const hit = r.buildings.find((b) => b.id === id && b.hp && !E.trap(b) && !E.decor(b));
        if (hit) {
          inspected = inspected === hit ? null : hit;
          stopHold();
          sound('select', hit.type);
          draw();
          return false;
        }
      }
      const first = !r.started;
      const kind = power ? 'cast' : 'deploy';
      if (error(E[kind](r, choice, pt.x, pt.z))) return false;
      inspected = null;
      logAction(r, kind, choice, pt.x, pt.z);
      if (!power) noteDrop(r, pt.x, pt.z);
      sound(kind, choice);
      if (first && r.hero) sound('hero', r.hero.key);
      const more = !power && r.army[choice] > 0;
      if (!more) choice = r.tour && r.army.ranger ? 'ranger' : firstBot();
      checkpoint();
      draw();
      return more;
    }
    if (ghost) {
      reposition(x, y);
      place();
      return false;
    }
    const id = homeHit(x, y),
      b = g.buildings.find((b) => b.id === id);
    if (producer(b)) {
      fresh();
      const again = id === lastProducer && performance.now() - lastHarvest < 1600;
      if (b.stored >= 1 && !again) {
        harvest(id);
        return false;
      }
    }
    selected = id;
    if (selected != null) sound('select', current()?.type);
    draw();
    return false;
  }

  const tracked = new Map();
  let lessonSpot = null;
  function resetMarkers() {
    tracked.clear();
    markers.replaceChildren();
    lessonSpot = null;
  }
  function projectB(b) {
    const d = B[b.type].size / 2;
    return world.project(b.x + d, b.z + d, buildingHeight(b) + 0.2);
  }
  function indicators() {
    const active = new Set();
    const collect = hud.querySelector('.quickHarvest button');
    if (collect) {
      const empty = !g.buildings.some((b) => b.stored >= 1);
      if (collect.disabled !== empty) collect.disabled = empty;
    }
    function marker(key, pt, html, cls, state) {
      active.add(key);
      let it = tracked.get(key);
      if (!it) {
        const el = document.createElement(
          cls === 'marker' || cls === 'jobMarker' || cls === 'hintAction' ? 'button' : 'div',
        );
        el.className = cls;
        if (cls === 'hintAction') {
          el.dataset.do = 'lesson';
          el.title = 'First steps';
        }
        if (cls === 'jobMarker') {
          el.dataset.do = 'builders';
          el.title = 'Builders';
        }
        if (cls === 'marker') {
          el.dataset.do = 'harvest:' + key;
          el.title = 'Collect';
        }
        markers.append(el);
        it = { el };
        tracked.set(key, it);
      }
      if (state !== it.state) {
        it.state = state;
        it.el.innerHTML = html();
      }
      const x = Math.round(pt.x),
        y = Math.round(pt.y);
      if (it.x !== x) {
        it.x = x;
        it.el.style.left = x + 'px';
      }
      if (it.y !== y) {
        it.y = y;
        it.el.style.top = y + 'px';
      }
    }
    if (!r && !ghost) {
      if (!selected && !coverage && g.guide > 0 && g.guide <= 3) {
        const b = g.buildings.find((t) => t.type === (g.guide === 3 ? 'factory' : 'mine'));
        if (g.guide === 2 && !lessonSpot) lessonSpot = trapLot();
        const pt =
          g.guide === 2 && lessonSpot
            ? world.project(lessonSpot.x + 0.5, lessonSpot.z + 0.5, 0.25)
            : projectB(b);
        if (g.guide === 1 && b.stored >= 10) pt.y -= innerWidth < 520 ? 35 : 48;
        marker(
          'teach' + g.guide,
          pt,
          () => '<b>' + ['', 'Tap to harvest', 'Place trap', 'Foundry'][g.guide] + '</b><i></i>',
          'hintAction',
          g.guide,
        );
      } else lessonSpot = null;
      for (const j of g.jobs) {
        const id = j.ids[0],
          b = g.buildings.find((v) => v.id === id),
          s = remaining(j);
        const pt = projectB(b);
        if (b.stored >= 10 && selected !== b.id) pt.y -= 44;
        marker('timer' + id, pt, () => icon('builder') + timeLabel(s), 'jobMarker', s);
      }
      for (const b of g.buildings)
        if (b.stored >= 10 && b.id !== selected) {
          const k = E.resource(b.type);
          marker(b.id, projectB(b), () => icon(k) + fmt(b.stored), 'marker', Math.floor(b.stored));
        }
    } else if (r) {
      if (r.tour && !r.started && U[choice])
        marker(
          'teachRaid',
          world.project(7.5, 16.5, 0.15),
          () => '<b>Deploy here</b><i></i>',
          'hintPoint',
          1,
        );
      if (r.rally?.target != null) {
        const target = r.buildings.find((b) => b.id === r.rally.target),
          n = Math.ceil(r.rally.remaining);
        if (target) marker('flag', projectB(target), () => badge('rally') + n + 's', 'flag', n);
      }
      const lanes = new Set();
      for (const wave of r.wave) {
        if (wave.time > r.elapsed + 5) break;
        const id = 'lane' + Math.floor(wave.x) + ':' + Math.floor(wave.z);
        if (lanes.has(id)) continue;
        lanes.add(id);
        const n = Math.max(0, Math.ceil(wave.time - r.elapsed));
        marker(
          id,
          world.project(wave.x, wave.z, 1),
          () => icon(wave.type) + ' ' + n + 's',
          'flag lane',
          wave.type + n,
        );
      }
      function hp(key, obj, pt, cls) {
        if (obj.hp <= 0 || obj.hp >= obj.maxHp) return;
        marker(
          key,
          pt,
          () => '<i style="width:' + Math.ceil((obj.hp / obj.maxHp) * 100) + '%"></i>',
          cls,
          obj.hp,
        );
      }
      for (const b of r.buildings)
        if (b.hp < b.maxHp && !E.trap(b) && !E.decor(b)) hp('b' + b.id, b, projectB(b), 'hp');
      for (const u of r.units)
        hp(
          'u' + u.id,
          u,
          world.project(u.x, u.z, H[u.type] ? 2.15 : 1.28),
          H[u.type] ? 'hp captainHp' : 'hp unit',
        );
    }
    for (const [key, it] of tracked)
      if (!active.has(key)) {
        it.el.remove();
        tracked.delete(key);
      }
  }
  const fingers = new Map();
  let hold = 0,
    drag = null;
  const distance = () => {
    const [a, b] = fingers.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  function stopHold() {
    clearTimeout(hold);
    hold = 0;
  }
  function cancelDirect() {
    if (ghost?.direct) {
      selected = ghost = null;
      draw();
    }
  }
  function stopInput() {
    fingers.clear();
    stopHold();
    drag = null;
    aim = null;
    cancelDirect();
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (blocked || modal.open || e.button > 1) return;
    canvas.setPointerCapture(e.pointerId);
    const x = e.clientX,
      y = e.clientY;
    fingers.set(e.pointerId, { x, y });
    stopHold();
    if (fingers.size > 1) {
      drag = null;
      aim = null;
      cancelDirect();
      return;
    }
    drag = { x, y, moved: false, held: false, pan: e.button === 1 || e.shiftKey };
    if (!r && !ghost && !drag.pan) {
      const id = homeHit(x, y),
        b = g.buildings.find((t) => t.id === id);
      if (b) {
        if (e.pointerType !== 'touch' || selected === id) drag.pick = b;
        hold = setTimeout(() => {
          if (!drag || drag.moved || r || ghost || modal.open || blocked || fingers.size !== 1) return;
          drag.pick = b;
          drag.held = true;
          selected = id;
          sound('select', b.type);
          draw();
        }, 390);
      }
    }
    if (r && targeting() && !drag.pan) aim = world.ground(x, y);
    if (r && U[choice] && !drag.pan) {
      const repeat = () => {
        if (!drag || drag.moved || modal.open || !r || blocked) return;
        drag.held = true;
        if (tap(x, y)) hold = setTimeout(repeat, 175);
      };
      hold = setTimeout(repeat, 340);
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = fingers.get(e.pointerId);
    if (r && targeting() && !drag?.pan && fingers.size < 2) aim = world.ground(e.clientX, e.clientY);
    if (!p) {
      if (ghost && !ghost.direct && !drag && !modal.open && e.pointerType === 'mouse' && !blocked)
        reposition(e.clientX, e.clientY);
      return;
    }
    const x = e.clientX,
      y = e.clientY,
      dx = x - p.x,
      dy = y - p.y;
    const before = fingers.size === 2 ? distance() : 0;
    p.x = x;
    p.y = y;
    if (before > 0) {
      const [a, b] = fingers.values();
      world.zoom(distance() / before, (a.x + b.x) / 2, (a.y + b.y) / 2);
      world.pan(dx / 2, dy / 2);
      return;
    }
    if (!drag || (drag.held && r)) return;
    if (Math.hypot(x - drag.x, y - drag.y) > 5) drag.moved = true;
    if (!drag.moved) return;
    stopHold();
    if (r && targeting() && !drag.pan) return;
    if (!ghost && drag.pick && !r && !drag.pan) {
      const b = drag.pick,
        h = B[b.type].size / 2,
        start = world.ground(drag.x, drag.y);
      prep(b.type, b);
      ghost.direct = { dx: b.x + h - start.x, dz: b.z + h - start.z };
      draw();
    }
    if (ghost && !drag.pan) reposition(x, y, world.ground(drag.x, drag.y));
    else world.pan(dx, dy);
  });
  canvas.addEventListener('pointerup', (e) => {
    stopHold();
    if (!fingers.delete(e.pointerId)) return;
    if (drag && !drag.pan && !blocked && !modal.open) {
      if (ghost) {
        reposition(e.clientX, e.clientY, drag.moved ? world.ground(drag.x, drag.y) : null);
        place();
      } else if (!drag.held && (!drag.moved || (r && targeting()))) tap(e.clientX, e.clientY);
    }
    drag = null;
  });
  canvas.addEventListener('pointercancel', stopInput);
  canvas.addEventListener('pointerleave', () => (aim = null));
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (!blocked)
        world.zoom(
          Math.exp(-Math.max(-240, Math.min(240, e.deltaY * (e.deltaMode ? 16 : 1))) * 0.0014),
          e.clientX,
          e.clientY,
        );
    },
    { passive: false },
  );
  function unlock() {
    void unlockAudio();
  }
  document.addEventListener('pointerdown', unlock, true);
  document.addEventListener('click', (e) => {
    if (blocked) return;
    const control = e.target.closest('[data-do]');
    if (control && !control.disabled) action(control.dataset.do);
  });
  modal.addEventListener('cancel', (e) => {
    e.preventDefault();
    back();
  });
  modal.addEventListener('click', (e) => {
    if (e.target !== modal || ['result', 'pause', 'end'].includes(page)) return;
    const q = modal.getBoundingClientRect();
    if (e.clientX < q.left || e.clientX > q.right || e.clientY < q.top || e.clientY > q.bottom) back();
  });
  document.addEventListener('keydown', (e) => {
    if (
      !blocked &&
      !r &&
      (!modal.open || page === 'build') &&
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === 'z'
    ) {
      e.preventDefault();
      stopInput();
      undoEdit();
      return;
    }
    if (blocked || modal.open || e.ctrlKey || e.metaKey || e.altKey) return;
    unlock();
    if (e.key === 'Escape') {
      e.preventDefault();
      stopInput();
      back();
      return;
    }
    if (!r && !drag && !e.repeat) {
      if (e.key === 'F8') {
        e.preventDefault();
        admin();
        return;
      }
      const key = e.key.toLowerCase(),
        building = current();
      if (key === 'b') action('build');
      if (key === 'u' && !ghost && building) action('upgrade');
      if (key === 'd' && !ghost && building) action('blueprint:' + building.type);
    }
    if (e.key === '0') world.reset();
    if (e.key === '-' || e.key === '=' || e.key === '+') world.zoom(e.key === '-' ? 0.865 : 1.155);
    if (ghost && !drag && e.key === 'Enter' && !e.target.closest('button')) place();
    if (r && !r.replay && r.hero?.ready && captainUnit() && e.key.toLowerCase() === 'h')
      action('choose:ultimate');
    const key = keyOrder[{ 0: 9, g: 10, m: 11, e: 12, s: 13 }[e.key.toLowerCase()] ?? Number(e.key) - 1];
    if (
      r &&
      !r.replay &&
      r.index >= 0 &&
      key &&
      (r.army[key] || (r.started && (key === 'rally' ? r.rally.charges : r.powers[key])))
    )
      action('choose:' + key);
  });
  function interrupt() {
    stopInput();
    checkpoint();
    if (r?.started && !result && !modal.open) pause();
  }
  window.addEventListener('pagehide', interrupt);
  window.addEventListener('arcade-hold', () => {
    blocked = true;
    scene();
    interrupt();
  });
  window.addEventListener('arcade-resume', () => {
    blocked = false;
    scene();
    fresh();
    lastTime = performance.now();
  });
  window.addEventListener('blur', stopInput);
  document.addEventListener('visibilitychange', () => {
    hidden = document.hidden;
    scene();
    if (hidden) interrupt();
    else {
      fresh();
      lastTime = performance.now();
    }
  });
  window.addEventListener('resize', () => world?.resize());
  const allowed = (x, z) => !!r && E.canDeploy(r, x, z);
  let lastActivity = performance.now();
  for (const type of ['keydown', 'pointerdown', 'wheel', 'resize', 'pointermove', 'click'])
    window.addEventListener(
      type,
      () => {
        lastActivity = performance.now();
      },
      { passive: true },
    );
  function frame(t) {
    if (!r && !needsFrame && t - lastActivity > 4000 && t - lastTime < 31) {
      requestAnimationFrame(frame);
      return;
    }
    const dt = Math.min(0.25, Math.max(0, (t - lastTime) / 1000));
    lastTime = t;
    if (!blocked && !hidden) {
      if (t - lastBank > 390) {
        fresh();
        lastBank = t;
      }
      const run = !modal.open;
      if (run && r && !r.done) {
        const before = r.stars,
          wave = r.wave.length,
          time = r.time,
          wasAlive = !!captainUnit();
        if (r.replay) playStep(r, fast ? 2 * dt : dt);
        else E.step(r, fast ? 2 * dt : dt);
        if (!r.replay && !r.friendly) observe(r);
        if (wasAlive && !captainUnit() && !r.replay) {
          if (choice === 'ultimate') choice = firstBot();
          draw();
        }
        if (before < r.stars && r.index >= 0) sound('star', r.stars);
        if (wave > r.wave.length) sound('wave');
        if (time > 10 && r.time <= 10) sound('warning');
        for (const fx of r.fx)
          if (!lastFrames.has(fx)) {
            const type = Object.keys(r.unitStats).find((k) => r.unitStats[k].color === fx.color);
            if (
              [
                'volt',
                'glitch',
                'mortar',
                'heal',
                'arc',
                'frost',
                'prism',
                'relay',
                'coil',
                'spark',
                'snare',
                'cachetrap',
                'echo',
              ].includes(fx.type)
            )
              sound(fx.type);
            if (r.replay && ['bastion', 'starfall', 'supernova', 'reboot'].includes(fx.type))
              sound('ultimate', r.hero?.key);
            if (fx.type === 'burst') sound(fx.radius < 1 ? 'down' : 'break', type);
            if (fx.type === 'shot') sound('shot', type || 'turret');
            if (fx.type === 'pulse' || fx.type === 'hit') sound(fx.type, type);
            if (r.replay && fx.type === 'drop') sound(H[type] ? 'hero' : 'deploy', type);
            if (r.replay && P[fx.type]) sound('cast', fx.type);
            lastFrames.add(fx);
          }
        updateStatus();
      }
      if (!r && flash.length) {
        for (const f of flash) f.t += dt;
        flash = flash.filter((f) => f.t < f.life);
      }
      if (run || needsFrame) {
        const target = ghost || inspected || current();
        world.render(
          {
            aim: aim && targeting() && r ? { ...aim, ...targeting() } : null,
            buildings: r?.buildings || g.buildings,
            units: r?.units || [],
            fx: r?.fx || flash,
            sceneVersion,
            construction: !r ? construction : null,
            coverage,
            selected: inspected?.id ?? selected,
            range: inspected ? inspected.range : target ? info(g, target.type, target.level).range : 0,
            ghost,
            grid: !!ghost,
            battle: r,
            deploying: !!(r && r.index >= 0 && U[choice] && r.army[choice]),
            canDeploy: allowed,
          },
          run ? dt : 0,
        );
        if (frameDefense && r) {
          defenseBounds();
          frameDefense = false;
        }
        indicators();
        needsFrame = false;
      }
      if (r?.done && !result && !modal.open) settle();
      if (t - lastSave > (r?.started ? 2200 : 15000) && run) checkpoint();
    }
    requestAnimationFrame(frame);
  }
  let needsFrame = true;
  window.addEventListener('resize', () => {
    needsFrame = true;
  });
  try {
    world = createWorld(canvas);
    world.setQuality(prefs.quality);
    fresh();
    if (r) {
      choice = firstBot();
      frameDefense = r.index < 0 || !!r.friendly || r.index >= 12;
    }
    draw();
    if (r?.started && !r.done && !result) pause();
    lastTime = performance.now();
    frame(lastTime);
    $('#loading').remove();
    subscribe((type, value) => {
      if (type === 'mute') toggleMute(value);
      if (type === 'pause') {
        blocked = true;
        scene();
        stopInput();
        checkpoint();
        announce('paused');
      }
      if (type === 'resume') {
        blocked = false;
        scene();
        fresh();
        lastTime = performance.now();
      }
    });
    checkpoint();
    announce('ready');
  } catch (e) {
    console.error(e);
    $('#loading').innerHTML =
      '<b>Tokenwild</b><span>Could not start the 3D world. Enable WebGL 2 and hardware acceleration, then reload.</span>';
  }
}
launch().catch((e) => {
  console.error(e);
  $('#loading').textContent = 'Could not open this village. Reopen the game to retry.';
});
