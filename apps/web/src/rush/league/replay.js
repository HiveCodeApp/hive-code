// Fixed-duration ring of world snapshots. Playback never ticks the game or awards points.
const fields = [
  'x',
  'y',
  't',
  'distance',
  'ground',
  'speed',
  'lean',
  'slidePose',
  'duckPose',
  'trickAge',
  'jumpAge',
  'air',
  'vy',
];
const $ = (id) => document.getElementById(id);
export class Replay {
  constructor() {
    this.reset();
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div id="replay" hidden>
   <strong>Instant replay</strong><button id="leaveReplay">Exit replay</button>
   <div id="replayBar"><input id="scrub" aria-label="Replay position" type="range" min="0" step="0.001">
    <button id="toggleReplay">Pause</button><button id="viewReplay">Camera • Side</button>
    <button id="speedReplay">0.5×</button><span id="timeReplay"></span>
   </div></div>`,
    );
    this.view = 1;
    this.rate = 0.5;
    $('toggleReplay').onclick = () => this.toggle();
    $('speedReplay').onclick = () => {
      this.rate = this.rate === 1 ? 0.25 : this.rate * 2;
      $('speedReplay').textContent = this.rate + '×';
    };
    $('viewReplay').onclick = () => {
      this.view = (this.view + 1) % 4;
      $('viewReplay').textContent = 'Camera • ' + ['Chase', 'Side', 'Low', 'Front'][this.view];
      this.show();
    };
    $('scrub').oninput = () => {
      this.play(false);
      this.at = Number($('scrub').value);
      this.show();
    };
    $('leaveReplay').onclick = () => this.close();
    addEventListener('resize', () => {
      if (this.active)
        requestAnimationFrame(() => {
          if (this.active) this.show();
        });
    });
  }
  reset() {
    this.frames = [];
    this.active = false;
  }
  capture(r) {
    const list = this.frames;
    if (!r.dead && list.length && r.t - list.at(-1).t < 0.024) return;
    const frame = {
      pass: r.pass ? { ...r.pass } : null,
      lastAssist: r.lastAssist,
      cheerAt: r.cheerAt,
      impacts: r.impacts.slice(),
      visualSeed: r.visualSeed,
      blitz: r.blitz,
      shot: r.shot ? { ...r.shot } : null,
      trial: r.trial,
      plant: r.plant,
      plantAt: r.plantAt,
      dribble: r.dribble,
      fromHand: r.fromHand,
      chapter: r.chapter,
      points: r.points,
      coins: r.coins,
      chain: r.chain,
      jumps: r.jumps,
      slide: r.slide,
      mode: r.mode,
      trick: r.trick,
      launch: r.launch ? { ...r.launch } : null,
      lastPlay: r.lastPlay,
      powers: { ...r.powers },
      items: [],
    };
    for (const k of fields) frame[k] = r[k];
    for (const o of r.items)
      if (o.d <= 83 && !o.gone) frame.items.push({ type: o.type, x: o.x, y: o.y, at: o.at, d: o.d });
    list.push(frame);
    while (list.length > 2 && list[1].t < r.t - 8) list.shift();
  }
  open(arena, exit) {
    this.arena = arena;
    this.exit = exit;
    this.active = true;
    this.at = 0;
    this.length = this.frames.at(-1).t - this.frames[0].t;
    this.saved = {
      bank: arena.bank,
      height: arena.height,
      touchdown: arena.touchdown,
      cx: arena.cx,
      cy: arena.cy,
      crash: arena.crash,
      fov: arena.fov,
      dive: arena.dive,
    };
    arena.shake = 0;
    arena.fx = [];
    $('replay').hidden = false;
    $('scrub').max = this.length;
    this.show();
    this.play(true);
  }
  close() {
    if (!this.active) return;
    this.active = false;
    this.play(false);
    $('replay').hidden = true;
    Object.assign(this.arena, this.saved, { replayView: null, fx: [] });
    this.exit();
  }
  play(v) {
    cancelAnimationFrame(this.frame);
    this.playing = v;
    $('toggleReplay').textContent = v ? 'Pause' : 'Play';
    if (!v) return;
    this.last = performance.now();
    const draw = (t) => {
      if (!this.active || !this.playing) return;
      this.at = Math.min(this.length, this.at + Math.max(0, Math.min(t - this.last, 90)) * 0.001 * this.rate);
      this.last = t;
      this.show();
      if (this.at >= this.length) this.play(false);
      else this.frame = requestAnimationFrame(draw);
    };
    this.frame = requestAnimationFrame(draw);
  }
  toggle() {
    if (!this.playing && this.at >= this.length - 0.001) this.at = 0;
    this.play(!this.playing);
  }
  show() {
    const frames = this.frames,
      t = this.at + frames[0].t;
    let i = 1;
    while (i < frames.length - 1 && frames[i].t < t) i++;
    const a = frames[i - 1],
      b = frames[i],
      u = Math.max(0, Math.min(1, (t - a.t) / Math.max(0.00001, b.t - a.t)));
    const r = { ...a, replay: true };
    for (const k of fields) r[k] = a[k] + u * (b[k] - a[k]);
    r.items = a.items.map((o) => ({ ...o, d: o.at - r.distance }));
    const arena = this.arena;
    arena.crash = 0;
    arena.replayView = this.view;
    arena.draw(r, 0);
    $('scrub').value = this.at;
    $('timeReplay').textContent = this.at.toFixed(1) + ' / ' + this.length.toFixed(1) + 's';
  }
}
