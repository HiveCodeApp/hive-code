import { manual } from './manual.js';
import { progress } from './progress.js';
import { Replay } from './replay.js';
import { audience } from './stadium.js';
import { milestones } from './missions.js';
import { makePanels } from './panels.js';
import { Run, colors, names, kits, tidbits } from './run.js';
import { Arena } from './arena.js';
import { AudioBus } from './audio.js';
const $ = (id) => document.getElementById(id);
const fmt = (n) => Math.floor(n).toLocaleString('en-US');
const icon = (id) => '<svg><use href="#' + id + '"/></svg>';
const { data, save } = progress(() => {
  $('bank').textContent = fmt(data.bank);
  $('best').textContent = fmt(data.best[data.mode]);
  if (phase === 'locker') $('balance').textContent = fmt(data.bank) + ' coins';
});
let cup = null,
  returned = false,
  trial = 0;
let frameId = 0;
const schedule = () => {
  cancelAnimationFrame(frameId);
  frameId = requestAnimationFrame(frame);
};
let arena,
  run,
  phase = 'home',
  last = 0,
  toastUntil = 0,
  started = 0,
  record = false,
  credited = 0;
const career = milestones(data),
  replay = new Replay();
let statsLog = {},
  frameClock = 0,
  queued = [];
const audio = new AudioBus(data.sound);
const panels = makePanels({ $, fmt, modal, back, data, mode, icon, audio, click, career });
let powerDisplay = '';
const isTouch = matchMedia('(pointer:coarse)').matches;
const speak = () => {
  $('speaker').setAttribute('href', data.sound ? '#audio' : '#mute');
  $('sound').setAttribute('aria-pressed', data.sound);
};
function click() {
  audio.wake();
  audio.fx('select');
}
function mode(m) {
  data.mode = m;
  document.body.classList.toggle('field', !!m);
  $('skillIcon').setAttribute('href', m ? '#egg' : '#ball');
  $('playLabel').textContent = m ? 'Play Football' : 'Play Basketball';
  const c = daily(data);
  $('cupStatus').textContent = c.tier ? medals[c.tier - 1][0] : c.best.filter(Boolean).length + ' / 2 sports';

  $('challenges').classList.toggle('claimable', career.ready() > 0);
  $('court').setAttribute('aria-pressed', !m);
  $('field').setAttribute('aria-pressed', !!m);
  $('bank').textContent = fmt(data.bank);
  $('best').textContent = fmt(data.best[m]);
  save();
}
function modal(html, exit) {
  document.querySelector('#home').inert = true;
  $('tools').inert = true;
  $('modal').hidden = false;
  $('panel').innerHTML =
    html + (exit ? '<button id="close" aria-label="Close">' + icon('cross') + '</button>' : '');
  $('panel').scrollTop = 0;
  if (exit) $('close').onclick = exit;
}
function back() {
  audio.hush();
  cup = null;
  trial = 0;
  panels.stop();
  $('home').inert = $('tools').inert = false;
  phase = 'home';
  $('modal').hidden = $('hud').hidden = $('stop').hidden = $('stage').hidden = true;
  $('home').hidden = $('guide').hidden = false;
  document.body.classList.remove('running');
  mode(data.mode);
}
function guide() {
  click();
  phase = 'help';
  manual({ field: data.mode, touch: isTouch, icon, modal, close: back, click });
}
function locker() {
  phase = 'locker';
  panels.locker();
}
function missions() {
  if (phase === 'ended') back();
  phase = 'missions';
  panels.missions();
}
function credit() {
  if (!run) return;
  career.track(run, statsLog);
  data.bank += run.coins - credited;
  credited = run.coins;
  if (!trial && Math.floor(run.points) > data.best[data.mode]) {
    record = true;
    data.best[data.mode] = Math.floor(run.points);
  }
  save();
}
function showReplay() {
  if (phase !== 'ended' || replay.frames.length < 2) return;
  phase = 'replay';
  $('tools').hidden = $('hud').hidden = $('modal').hidden = true;
  replay.open(arena, () => {
    phase = 'ended';
    started = performance.now();
    $('tools').hidden = $('hud').hidden = $('modal').hidden = false;
    arena.draw(run, 0);
  });
}
function settle() {
  audio.hush();
  if (returned || cup || trial) return finish();
  phase = 'offer';
  credit();
  modal(`<h1>Second wind</h1><h2>${fmt(run.distance - run.startAt)} m</h2>
 <p>${tidbits[run.dead]}. Get back in with a brief shield, once per regular run.</p>
 <button class="primary" id="return">Continue free</button>
 <button class="secondary" id="end">Finish run</button>
 <button class="secondary" id="restart">Start over</button>`);
  $('return').onclick = () => {
    returned = true;
    run.dead = false;
    run.grace = 1.65;
    run.chain = run.comboTime = 0;
    run.input('release');
    arena.crash = arena.shake = 0;
    arena.fx = [];
    toast('Second wind', 1.2);
    audio.fx('power');
    resume();
  };
  $('end').onclick = finish;
  $('restart').onclick = start;
}
function finish() {
  audio.hush();
  phase = 'ended';
  credit();
  started = performance.now();
  let prize = 0;
  if (trial && run.won) {
    const key = 2 * (trial - 1) + data.mode;
    if (!data.wins.includes(key)) {
      data.wins.push(key);
      prize = trial * 25;
      data.bank += prize;
      save();
    }
  }
  const bonus = cup ? result(data, cup, data.mode, run.distance) : 0;
  if (cup) save();
  modal(`<h1>${trial ? (run.won ? 'Stage won!' : run.dead ? 'Run over' : 'Task missed') : cup ? 'Daily Cup' : record ? 'New best!' : 'Run over'}</h1><h2>${fmt(run.points)}</h2>
 ${trial ? `<div class="row"><span>${run.objective.label}</span><strong>${run.objective.count} / ${run.objective.target}</strong></div>` : `<div class="row"><span>Best score</span><strong>${fmt(data.best[data.mode])}</strong></div>`}
 <div class="row"><span>Distance</span><strong>${fmt(run.distance - run.startAt)} m</strong></div>
 <div class="row"><span>Coins earned</span><strong>+${run.coins}</strong></div>
 <div class="row"><span>Best chain</span><strong>${run.stats.bestChain} · ${run.stats.near} near misses</strong></div>
 <div class="row"><span>Stage ${run.chapter}</span><strong>${run.stats.bounties} ${run.stats.bounties === 1 ? 'task' : 'tasks'} cleared</strong></div>
 <div class="row"><span>${run.mode ? 'Passes' : 'Three-pointers'}</span><strong>${run.stats.assists} · ${run.stats.clutch} perfect</strong></div>
 ${run.stats.sweeps ? `<div class="row"><span>Three-star routes</span><strong>${run.stats.sweeps}</strong></div>` : ''}
 <div class="row"><span>Scoring plays</span><strong>${run.stats.goals} · ${run.stats.perfect} perfect</strong></div>
 ${trial ? `<p>${run.won ? (prize ? 'First win • +' + prize + ' bonus coins' : 'Already won • try another event') : run.dead ? tidbits[run.dead] : 'Finish the task before the line to win.'}</p><button class="secondary" id="tourBoard">League Tour</button>` : cup ? `<div class="row"><span>Cup total</span><strong>${cup.best[0] + cup.best[1]} m · ${bonus ? '+' + bonus + ' coins' : cup.tier ? medals[cup.tier - 1][0] : 'Unranked'}</strong></div><button class="secondary" id="cupBoard">Cup results &amp; sports</button>` : `<p>${tidbits[run.dead]}.</p>`}
 <button class="primary" id="retry">Play again</button><button class="secondary" id="watch">Instant replay</button><button class="secondary" id="quit">Main menu</button>`);
  if (trial) $('tourBoard').onclick = tourMenu;
  if (cup) $('cupBoard').onclick = cupMenu;
  $('watch').onclick = showReplay;
  if (career.ready()) {
    const reward = document.createElement('button');
    reward.className = 'secondary gold';
    reward.textContent = 'Claim mission rewards';
    reward.onclick = missions;
    $('panel').appendChild(reward);
  }
  $('retry').onclick = start;
  $('quit').onclick = back;
}
function pause() {
  if (phase !== 'run') return;
  touch = null;
  run.input('release');
  phase = 'paused';
  audio.hush();
  cancelAnimationFrame(frameId);
  credit();
  modal(
    `<h1>Paused</h1><p>${fmt(run.points)} points · ${fmt(run.distance - run.startAt)} m · ${run.coins} coins</p>
 <fieldset id="renderOptions"><legend>Graphics</legend><div>
 <button value="speed">Fast</button><button value="auto">Auto</button><button value="ultra">Ultra</button>
 </div><small id="resolution"></small></fieldset>
 <button class="primary" id="resume">Resume</button>
 <button class="secondary" id="new">Restart</button>
 <button class="secondary" id="quit">Main menu</button>`,
    resume,
  );
  const options = Array.from($('renderOptions').querySelectorAll('button'));
  const reflect = () => {
    for (const b of options) b.setAttribute('aria-pressed', String(b.value === arena.detail));
    const { width, height } = arena.renderer.domElement;
    $('resolution').textContent =
      width +
      ' × ' +
      height +
      ' · ' +
      { speed: 'Lower GPU load', auto: 'Adapts to performance', ultra: 'Maximum detail' }[arena.detail];
  };
  for (const b of options)
    b.onclick = () => {
      data.detail = b.value;
      save();
      arena.display(data.detail);
      arena.draw(run, 0);
      reflect();
    };
  reflect();
  $('resume').onclick = resume;
  $('new').onclick = start;
  $('quit').onclick = back;
}
function resume() {
  click();
  $('tools').inert = false;
  $('modal').hidden = true;
  phase = 'run';
  last = performance.now();
  schedule();
}
function toast(t, length = 1.15) {
  const e = $('toast');
  e.classList.remove('scorePop');
  e.textContent = t;
  toastUntil = run.t + length;
}
function emit(name, v) {
  audio.fx(name, name === 'coin' ? run.coins : v);
  switch (name) {
    case 'waitShot':
      toast('Get closer to a gate', 0.65);
      break;
    case 'shatter':
      arena.burst(v.x, 1.42, -v.d, '#ffb619', 35, 2.5);
      break;
    case 'throw':
      toastUntil = 0;
      break;
    case 'assist': {
      toast((v.perfect ? 'Perfect ' : '') + (run.mode ? 'pass' : '3-pointer') + '  +' + fmt(v.value), 1.32);
      $('toast').classList.add('scorePop');
      const z = run.distance - v.at;
      arena.burst(v.x, v.y, z, '#ffbf48', 28, 1.18);
      arena.burst(v.x, v.y, z, run.mode ? '#f6384d' : '#a472ff', 17, 1.6);
      break;
    }
    case 'bankShot':
      toast('Bank shot!', 0.7);
      audio.fx('trick');
      break;
    case 'blitz':
      toast('Blitz • 250 per hit', 1);
      audio.fx('power');
      break;
    case 'victory':
      audio.fx('goal');
      toast('Stage won!', 2);
      for (const side of [-1, 1]) arena.burst(side * 2, 2, 0, '#ffd62f', 80, 2);
      break;
    case 'chapter':
      toast('Stage ' + v + ' • ' + run.objective.label, 1.55);
      break;
    case 'bounty':
      if (!run.launch) toast('Task complete • +' + v.coins + ' coins', 1.3);
      arena.burst(run.x, 1, -0.7, '#ffdc33', 21, 1.2);
      break;
    case 'star':
      arena.burst(v.x, v.y, 0.1, '#69faff', 17, 0.82, true);
      break;
    case 'sweep':
      toast('Three stars  +' + fmt(v) + '  •  +10 coins', 1.56);
      $('toast').classList.add('scorePop');
      for (const side of [-1, 1])
        arena.burst(run.x + side * 1.5, run.y + 0.7, -1.9, side > 0 ? '#63f9ff' : '#ffed86', 52, 1.73);
      break;
    case 'choice':
      toast('← ' + names[v[0]] + '   /   ' + names[v[1]] + ' →', 1.18);
      break;
    case 'cut':
      toast('Quick cut • +' + v + ' Rush', 0.91);
      break;
    case 'power':
      if (v !== 'shield') toast(names[v] + '!');
      arena.burst(run.x, 1.2, 0, colors[v], 21, 1.08, true);
      break;
    case 'coin':
      arena.burst(v.x, v.y, 0, '#ffd026', 8, 0.76, true);
      break;
    case 'smash':
    case 'crash':
      arena.shake = name === 'crash' ? 0.2 : 0.1;
      arena.burst(v.x, 1, 0, '#ff7112', 42, 2.28);
      break;
    case 'ready':
      if (!run.launch) toast(isTouch ? 'Tap Rush!' : 'Rush ready • Shift', 2);
      break;
    case 'jump':
      if (v === 2) arena.burst(run.x, run.y, 0, '#62eaff', 18);
      break;
    case 'block':
      toast('Shield save');
      break;
    case 'approach':
      toast(
        (v.x < 0 ? '←  Left' : v.x > 0 ? 'Right  →' : 'Center') +
          '   /   ' +
          (data.mode ? 'Goal line' : 'Dunk'),
        1.18,
      );
      break;
    case 'spring':
      toastUntil = 0;
      arena.shake = 0.05;
      arena.burst(run.x, run.y, 0, '#41faff', 25);
      break;
    case 'trick':
      arena.shake = 0.046;
      break;
    case 'combo':
      toast('Chain ' + v + ' • ×' + run.multi, 0.92);
      break;
    case 'near':
      toast('Near miss +' + fmt(v.bonus), 0.83);
      arena.burst(run.x, 0.6, 0, '#9bf5ff', 9);
      break;
    case 'miss':
      toast(data.mode ? 'Outside the pylons' : 'Missed the rim', 0.9);
      break;
    case 'goal': {
      const label = v.skill
        ? (v.perfect ? 'Perfect ' : '') + (data.mode ? 'touchdown' : 'dunk')
        : data.mode
          ? 'Goal line'
          : 'Layup';
      toast(label + ' +' + fmt(v.bonus), 1.5);
      $('toast').classList.add('scorePop');
      arena.shake = 0.085;
      arena.burst(run.x, run.y + 0.35, -0.5, '#ffc233', 19, 0.88, true);
      for (let side of [-1, 1])
        arena.burst(side * 3.7, run.y + 0.6, -3, data.mode ? '#ff3249' : '#923dff', 38, 1.75);
      break;
    }
    case 'hint':
      if (!run.force && run.t >= toastUntil - 0.18)
        toast(
          {
            jump: isTouch ? 'Swipe up' : 'Jump • Space',
            slide: isTouch ? 'Swipe down' : 'Slide • S',
            wall: isTouch ? 'Swipe sideways' : 'Dodge • A / D',
            vault: isTouch ? 'Swipe up twice' : 'Double jump • Space ×2',
          }[v],
          1.12,
        );
  }
}
function labelText(node, value) {
  const str = String(value);
  if (node.textContent !== str) node.textContent = str;
}
function update() {
  const obj = run.objective;
  labelText($('chapter'), 'Stage ' + String(run.chapter).padStart(2, '0'));
  const label = {
    coins: 'Coins',
    rush: 'Rush m',
    gates: 'Gates',
    skill: data.mode ? 'Dive' : 'Dunk',
    score: 'Points',
  }[obj.key];
  labelText($('targetText'), obj.done ? '✓ Complete' : label + ' ' + obj.count + '/' + obj.target);
  $('drive').classList.toggle('done', obj.done);
  $('drive').style.setProperty('--dist', run.finished ? 1 : (run.distance % 250) / 250);
  $('wash').className = run.grace ? 'safe' : run.powers.rush ? 'boost' : '';
  const ability = $('special');
  const ready =
    run.signature === 4 && !run.launch && !run.powers.flight && !run.shot && !run.pass && !run.blitz;
  ability.disabled = !ready;
  ability.classList.toggle('charged', ready);
  ability.style.setProperty('--ready', run.signature * 0.25);
  labelText(ability.firstElementChild, run.mode ? 'Blitz' : 'Bank shot');
  labelText(
    ability.lastElementChild,
    ready
      ? isTouch
        ? 'Tap'
        : 'E'
      : run.signature === 4
        ? '—'
        : run.blitz
          ? Math.ceil(run.blitz) + 's'
          : run.signature + '/4',
  );
  const stars = run.stars;
  const sc = $('starCue');
  sc.hidden = !stars || stars.total >= 3;
  if (!sc.hidden) {
    labelText(sc.firstElementChild, '★'.repeat(stars.total) + '☆'.repeat(3 - stars.total));
    const act = run.mode ? (isTouch ? 'Swipe down' : 'Slide • S') : isTouch ? 'Swipe up' : 'Jump • Space';
    const go = stars.total === 2 && stars.at + 6.35 - run.distance <= run.speed * 0.536;
    labelText(sc.lastElementChild, go ? act : 'Star lane');
    sc.classList.toggle('hot', go);
  }
  const call = $('callPlay'),
    c = !stars && run.chance;
  call.hidden = !c;
  if (c) {
    call.disabled = !c.ready;
    call.classList.toggle('perfect', c.perfect && c.ready);
    call.style.setProperty('--progress', c.progress);
    labelText($('callKey'), c.ready ? (isTouch ? 'Tap' : 'Q') : run.x < 0 ? '→' : '←');
    labelText($('callLabel'), c.ready ? (run.mode ? 'Deep pass' : 'Shoot a 3') : 'Move to center');
  }
  const combo = $('multiplier'),
    chain = $('streak'),
    cue = $('playCue');
  combo.hidden = run.multi <= 1;
  if (!combo.hidden) labelText(combo, '×' + run.multi);
  chain.hidden = !run.chain;
  if (run.chain) {
    labelText(chain, run.chain + ' chain');
    chain.style.setProperty('--progress', run.comboTime / 5);
  }
  cue.hidden = !run.play;
  if (run.play) {
    cue.style.setProperty('--progress', run.play.progress);
    cue.classList.toggle('perfect', run.play.perfect);
    labelText(
      $('cueLabel'),
      (run.play.direction === 1 ? 'Right →  ' : run.play.direction === -1 ? '← Left  ' : '') +
        (run.play.perfect ? 'Perfect ' : '') +
        (data.mode ? 'Dive' : 'Dunk'),
    );
    labelText($('cueKey'), isTouch ? (data.mode ? 'Swipe down' : 'Swipe up') : data.mode ? 'S' : 'Space');
  }
  labelText($('score'), String(Math.floor(run.points)).padStart(6, '0'));
  labelText($('cash'), run.coins);
  labelText($('meters'), Math.floor(run.distance - run.startAt) + (trial ? ' / 250 M' : ' M'));
  $('toast').style.opacity = run.t < toastUntil && !run.play && !run.trick ? 1 : 0;
  const p = run.powers,
    charge = $('charge'),
    full = run.meter >= 30;
  charge.classList.toggle('ready', full);
  charge.firstElementChild.style.transform = 'scaleX(' + (p.rush ? p.rush / 5 : run.meter / 30) + ')';
  labelText(
    charge.lastElementChild,
    p.rush ? Math.ceil(p.rush) + 's' : full ? (isTouch ? 'Tap' : 'Shift') : run.meter + '/30',
  );
  const html = Object.keys(p)
    .filter((k) => p[k] > 0 && k !== 'rush')
    .map(
      (k) =>
        '<div style="--power:' +
        colors[k] +
        '" aria-label="' +
        names[k] +
        '"><svg><use href="#perk' +
        k +
        '"/></svg><span>' +
        names[k] +
        '</span><b>' +
        Math.ceil(p[k]) +
        's</b></div>',
    )
    .join('');
  if (html !== powerDisplay) {
    $('powers').innerHTML = html;
    powerDisplay = html;
  }
}
function frame(t) {
  if (phase !== 'run') return;
  if (t <= last) {
    schedule();
    return;
  }
  const elapsed = (t - last) * 0.001,
    dt = Math.min(0.072, elapsed);
  last = t;
  const step = dt * (run.play ? 0.57 : run.trick ? 0.68 : run.pass ? 0.77 : 1);
  run.tick(step);
  replay.capture(run);
  audio.music(run);
  arena.draw(run, step);
  arena.adapt(elapsed);
  update();
  if (run.finished) {
    phase = 'ceremony';
    frameClock = t;
    const celebrate = (now) => {
      if (phase !== 'ceremony') return;
      arena.draw(run, Math.min(0.04, (now - last) * 0.001));
      last = now;
      if (now - frameClock < 920) frameId = requestAnimationFrame(celebrate);
      else finish();
    };
    frameId = requestAnimationFrame(celebrate);
    return;
  }
  if (run.dead) {
    phase = 'crash';
    frameClock = t;
    last = t;
    frameId = requestAnimationFrame(impact);
    return;
  }
  schedule();
}
function impact(t) {
  if (phase !== 'crash') return;
  arena.crash = Math.min(1, (t - frameClock) / 375);
  arena.draw(run, Math.max(0, Math.min(0.05, (t - last) * 0.001)));
  last = t;
  if (arena.crash < 1) frameId = requestAnimationFrame(impact);
  else settle();
}
async function start() {
  if (phase === 'loading' || phase === 'run') return;
  touch = null;
  powerDisplay = '';
  $('powers').replaceChildren();
  returned = false;
  phase = 'loading';
  queued = [];
  audio.wake();
  $('modal').hidden = $('hud').hidden = true;
  $('notice').className = 'warm';
  $('notice').innerHTML =
    icon(data.mode ? 'egg' : 'ball') +
    '<div><small>Rush League</small><b>' +
    (data.mode ? 'Kansas City' : 'Los Angeles') +
    '</b><i></i><span>Preparing ' +
    (data.mode ? 'the stadium' : 'the court') +
    '…</span></div>';
  $('notice').hidden = false;
  await document.fonts.ready;
  await audience.decode().catch(() => {});
  await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  try {
    if (!arena) arena = new Arena($('stage'), data.detail);
    arena.init(data.mode, data.kit[data.mode]);
    if (cup) cup = daily(data);
    run = new Run(
      data.mode,
      emit,
      cup ? course(cup.day, data.mode) : trial ? course('2030-01-0' + trial, data.mode) : Math.random,
      trial,
    );
    replay.reset();
    record = false;
    credited = 0;
    toastUntil = 0;
    statsLog = {};
    run.visualSeed =
      cup || trial
        ? Math.floor(course(cup ? cup.day : '2030-01-0' + trial, data.mode)() * 4294967296)
        : crypto.getRandomValues(new Uint32Array(1))[0];
    replay.capture(run);
    // Show the first move during venue loading. This also rasterizes the
    // timing bar and score before the first time-sensitive input.
    const hud = $('hud');
    hud.inert = true;
    hud.hidden = false;
    document.body.classList.add('running');
    update();
    const cue = $('playCue');
    cue.hidden = false;
    cue.style.setProperty('--progress', 0.6);
    $('cueKey').textContent = isTouch ? (data.mode ? 'Swipe down' : 'Swipe up') : data.mode ? 'S' : 'Space';
    $('cueLabel').textContent = data.mode ? 'Dive' : 'Dunk';
    $('cueLabel').textContent += ' on green';
    if (!arena.ready)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await arena.prepare(run);
    hud.inert = false;
    cue.classList.remove('perfect');
    $('home').hidden = $('guide').hidden = true;
    $('hud').hidden = $('stop').hidden = $('stage').hidden = false;
    document.body.classList.add('running');
    arena.draw(run, 0);
    update();
    $('tools').inert = false;
    $('notice').hidden = true;
    $('notice').className = '';
    phase = 'run';
    if (trial) toast('250 m • ' + run.objective.label, 1.5);
    if (cup) toast('Daily Cup · ' + (data.mode ? 'Football' : 'Basketball'));
    audio.fx('start');
    last = performance.now();
    for (const a of queued) run.input(a);
    queued = [];
    if (document.body.inert) pause();
    else schedule();
  } catch (e) {
    console.error(e);
    $('hud').inert = false;
    back();
    $('notice').className = '';
    $('notice').textContent =
      '3D graphics unavailable. Enable hardware acceleration in a WebGL 2 browser and reload.';
    setTimeout(() => ($('notice').hidden = true), 8500);
  }
}
function scheduleStill() {
  requestAnimationFrame(() => {
    if (phase === 'paused' || phase === 'ended') arena.draw(run, 0);
  });
}
function action(a) {
  if (phase === 'loading' && a !== 'pause' && queued.length < 8) {
    queued.push(a);
    return;
  }
  if (phase === 'run') {
    if (a === 'pause') pause();
    else run.input(a);
  } else if (phase === 'paused' && (a === 'pause' || a === 'jump')) resume();
  else if (phase === 'home') {
    if (a === 'jump') start();
    else if (a === 'left' || a === 'right') {
      click();
      mode(a === 'right' ? 1 : 0);
    }
  } else if (phase === 'ended' && a === 'jump' && performance.now() - started > 320) start();
  else if (phase === 'offer' && a === 'pause') finish();
  else if (phase === 'offer' && a === 'jump') $('return').click();
  else if (a === 'pause' && ['ended', 'help', 'locker', 'missions', 'cup', 'tour'].includes(phase)) back();
}
const bindings = {
  KeyQ: 'throw',
  KeyE: 'special',
  KeyA: 'left',
  KeyD: 'right',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  KeyW: 'jump',
  ArrowUp: 'jump',
  Space: 'jump',
  KeyS: 'slide',
  ArrowDown: 'slide',
  ShiftLeft: 'rush',
  ShiftRight: 'rush',
  KeyP: 'pause',
  Escape: 'pause',
};
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (
    e.code === 'Space' &&
    e.target.matches?.('button:focus-visible') &&
    phase !== 'home' &&
    phase !== 'run' &&
    phase !== 'replay'
  )
    return;
  if (phase === 'replay') {
    if (e.code === 'Escape') replay.close();
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) replay.toggle();
    }
    return;
  }
  if (phase === 'ended' && e.code === 'KeyR') return showReplay();
  if (e.code === 'Enter' && document.activeElement.tagName !== 'BUTTON') return action('jump');
  const a = bindings[e.code];
  if (!a) return;

  e.preventDefault();
  if (!e.repeat) action(a === 'slide' ? 'duck' : a);
});
addEventListener('keyup', (e) => {
  if ((phase === 'run' || phase === 'loading') && bindings[e.code] === 'slide') action('release');
});
let touch = null;
addEventListener('pointerdown', (e) => {
  if (phase !== 'run' || e.target.closest('button') || !e.isPrimary) return;
  touch = { x: e.clientX, y: e.clientY, id: e.pointerId };
});
function swipe(e) {
  if (!touch || touch.id !== e.pointerId) return;
  let x = e.clientX - touch.x,
    y = e.clientY - touch.y;
  if (touch.axis === (Math.abs(x) > Math.abs(y) ? 'x' : 'y')) return;
  if (Math.max(Math.abs(x), Math.abs(y)) > Math.max(19, Math.min(39, innerWidth * 0.048))) {
    action(Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'slide' : 'jump');
    touch = { x: e.clientX, y: e.clientY, id: e.pointerId, axis: Math.abs(x) > Math.abs(y) ? 'x' : 'y' };
  }
}
addEventListener('pointermove', swipe);
addEventListener('pointerup', (e) => {
  swipe(e);
  touch = null;
});
addEventListener('pointercancel', () => (touch = null));
addEventListener('resize', () => {
  if (phase === 'paused' || phase === 'ended') scheduleStill();
});
addEventListener('blur', pause);
addEventListener('pagehide', () => {
  if (phase === 'run' || phase === 'crash' || phase === 'ceremony') credit();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});
$('court').onclick = () => {
  click();
  mode(0);
};
$('field').onclick = () => {
  click();
  mode(1);
};
$('play').onclick = start;
$('stop').onclick = pause;
$('special').onclick = () => action('special');
// Commit on contact. A touch device can delay a synthesized click until
// after the green window has closed. Keep click handling for keyboards.
$('callPlay').onpointerdown = (e) => {
  if (e.isPrimary && e.button === 0 && !e.currentTarget.disabled) {
    e.preventDefault();
    action('throw');
  }
};
$('callPlay').onclick = () => action('throw');
$('charge').onclick = () => {
  if (phase === 'run') {
    if (run.meter >= 30) action('rush');
    else if (!run.powers.rush) toast(30 - run.meter + ' coins to Rush');
  }
};
$('challenges').onclick = () => {
  click();
  missions();
};
$('guide').onclick = guide;
$('locker').onclick = () => {
  click();
  locker();
};
$('sound').onclick = () => {
  data.sound = !data.sound;
  audio.set(data.sound);
  speak();
  save();
};
if (!document.fullscreenEnabled) $('full').hidden = true;
$('full').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    $('full').hidden = true;
  }
};
mode(data.mode);
speak();

import { daily, course, result, medals } from './cup.js';

function cupMenu() {
  click();
  back();
  phase = 'cup';
  const c = daily(data),
    [a, b] = c.best;
  modal(
    `<h1>Daily Cup</h1><h2>${fmt(a + b)} m</h2>
 <p>Set a distance in both sports. Your best runs add up. Same courses until midnight UTC.</p>
 ${medals.map(([name, target, coins], i) => `<div class="row"><span>${name} · ${target} m</span><strong>${i < c.tier ? '✓ Claimed' : '+' + coins + ' coins'}</strong></div>`).join('')}
 <button class="primary" id="hoops">Basketball · ${a} m</button>
 <button class="secondary" id="cupFootball">Football · ${b} m</button>`,
    back,
  );
  function enter(m) {
    cup = daily(data);
    mode(m);
    start();
  }
  $('hoops').onclick = () => enter(0);
  $('cupFootball').onclick = () => enter(1);
}
$('cupOpen').onclick = cupMenu;

data.wins ??= [];
function tourMenu() {
  click();
  back();
  phase = 'tour';
  const trials = [
    ['Fast start', 'Collect 20 coins'],
    ['Breakaway', 'Clear or smash 3 gates'],
    ['Showtime', 'Time a dunk or dive and hit the goal'],
    ['Finals', 'Score 3,500 points • Rush starts full'],
  ];
  modal(
    `<h1>League Tour</h1><p>Finish 250 m and complete the task. Win either sport to open the next stage. Each first win pays a bonus.</p>
 ${trials
   .map(([title, desc], i) => {
     const open = !i || data.wins.some((k) => Math.floor(k / 2) === i - 1);
     return `<div class="event"><strong>0${i + 1} / ${title}</strong><b>${open ? '+' + (i + 1) * 25 + ' coins' : 'Locked'}</b><p>${desc}</p>
 ${[0, 1].map((m) => `<button data-key="${i * 2 + m}" ${open ? '' : 'disabled'}>${icon(m ? 'egg' : 'ball')}${m ? 'Football' : 'Basketball'} ${data.wins.includes(i * 2 + m) ? '✓' : ''}</button>`).join('')}</div>`;
   })
   .join('')}<p>${data.wins.length} / 8 wins</p>`,
    back,
  );
  for (const b of $('panel').querySelectorAll('[data-key]'))
    b.onclick = () => {
      const key = Number(b.dataset.key);
      trial = 1 + Math.floor(key / 2);
      mode(key % 2);
      start();
    };
}
$('tour').onclick = tourMenu;

window.addEventListener('arcade-hold', () => {
  pause();
  document.body.toggleAttribute('data-paused', phase === 'paused');
});
