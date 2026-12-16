import { hasRawMouseSetting, releaseAimLock, requestAimLock } from '../pointer';
import type { ArcadeSound } from '../sound';
import { AimRun, type Mode } from './run';
import { mouseScale, validMouse, type MouseSettings } from './sensitivity';
import { center, createStage, look } from './stage';

function read(key: string, fallback = 0) {
  try {
    const stored = localStorage.getItem('arcade.aim.' + key);
    if (stored === null) return fallback;
    const n = Number(stored);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: number) {
  try {
    localStorage.setItem('arcade.aim.' + key, String(value));
  } catch {
    /* The session still remembers it. */
  }
}

export class Match {
  run = new AimRun();
  mode: Mode = 'relay';
  phase: 'menu' | 'ready' | 'live' | 'paused' | 'results' = 'menu';
  view = center();
  mouse: MouseSettings = {
    sensitivity: Math.min(10, Math.max(0.01, read('sensitivity') || 0.35)),
    dpi: read('dpi') || 1600,
    hiveDpi: read('hiveDpi') || undefined,
  };
  best = { relay: read('relay'), click: read('click'), track: read('track') };
  record = false;
  countdown = 0;
  raw = !hasRawMouseSetting || read('raw', 1) === 1;
  direct = false;
  constructor() {
    if (!validMouse(this.mouse)) this.mouse = { sensitivity: this.mouse.sensitivity, dpi: 1600 };
  }
  setMouse(settings: MouseSettings, raw: boolean) {
    if (!validMouse(settings)) return;
    this.mouse = settings;
    this.raw = raw;
    if (hasRawMouseSetting) save('raw', Number(raw));
    save('sensitivity', settings.sensitivity);
    save('dpi', settings.dpi);
    save('hiveDpi', settings.hiveDpi ?? 0);
  }
  get active() {
    return this.phase === 'live' || this.phase === 'ready';
  }
}

export function play(
  canvas: HTMLCanvasElement,
  crosshair: HTMLElement,
  arrow: HTMLElement,
  match: Match,
  sound: ArcadeSound,
  update: () => void,
  economical: () => boolean,
) {
  const { run, view } = match;
  const stage = createStage(canvas, view);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const keys = new Set<string>();
  const events = new AbortController();
  const options = { signal: events.signal };
  let frame = 0,
    last = 0,
    lastHUD = 0;
  let x = 0,
    y = 0,
    pointing = false;
  let locked = false;
  let sensitivity = mouseScale(match.mouse).sensitivity;
  let attempt = 0;
  const release = () => {
    attempt++;
    locked = false;
    keys.clear();
    releaseAimLock(canvas);
  };
  function pause() {
    if (!match.active) return;
    match.phase = 'paused';
    release();
    sound.stop();
    update();
  }
  async function capture() {
    const id = ++attempt;
    try {
      await requestAimLock(canvas, () => id === attempt);
    } catch {
      if (id !== attempt) return;
      releaseAimLock(canvas);
      match.direct = true;
      aim(0, 0, false);
      Object.assign(view, center());
      update();
    }
  }
  document.addEventListener(
    'pointerlockchange',
    () => {
      if (document.pointerLockElement === canvas) {
        if (!match.active || match.direct) return release();
        locked = true;
      } else if (locked) pause();
    },
    options,
  );
  function aim(u: number, v: number, inside: boolean) {
    x = u;
    y = v;
    pointing = inside;
    crosshair.style.left = (u + 1) * 50 + '%';
    crosshair.style.top = (1 - v) * 50 + '%';
    crosshair.style.opacity = inside ? '1' : '0';
  }
  function begin(resume: boolean, touch: boolean) {
    if (!resume) {
      run.start(match.mode);
      Object.assign(view, center());
      match.record = false;
    }
    sensitivity = mouseScale(match.mouse).sensitivity;
    match.phase = 'ready';
    match.countdown = resume ? 1 : 2;
    match.direct = touch || !match.raw || !canvas.requestPointerLock;
    if (match.direct) Object.assign(view, center());
    aim(0, 0, !match.direct);
    canvas.focus({ preventScroll: true });
    if (!match.direct) void capture();
    sound.enable();
    sound.cue('count');
    update();
    schedule();
  }
  function finish() {
    match.phase = 'results';
    release();
    sound.finish();
    if (run.score > match.best[match.mode]) {
      match.record = true;
      match.best[match.mode] = run.score;
      save(match.mode, run.score);
    }
    update();
  }
  function feedback(points: number) {
    if (points) sound.pickup(Math.min(6, run.streak));
    else sound.spring();
    const marker = crosshair.firstElementChild as HTMLElement;
    marker.style.color = points ? '#8cffe7' : '#ff573d';
    if (!reduced.matches) {
      marker.getAnimations().forEach((a) => a.cancel());
      marker.animate(
        [
          { opacity: 0, scale: 0.7 },
          { opacity: 1, scale: 1, offset: 0.18 },
          { opacity: 0, scale: 1.35 },
        ],
        { duration: 170 },
      );
    }
    update();
  }
  function tick(now: number) {
    frame = 0;
    if (!match.active && match.phase !== 'menu') return;
    const dt = Math.max(0, (now - last) / 1000);
    frame = requestAnimationFrame(tick);
    if (economical() && dt < 0.047) return;
    last = now;
    if (match.phase === 'menu') {
      stage.draw(run.target, true, dt, reduced.matches);
      if (stage.atMenu()) cancelAnimationFrame(frame);
      return;
    }
    if (match.phase === 'ready') {
      const beat = Math.ceil(match.countdown);
      match.countdown = Math.max(0, match.countdown - dt);
      if (!match.countdown) match.phase = 'live';
      if (beat !== Math.ceil(match.countdown)) {
        sound.cue(match.countdown ? 'count' : 'start');
        update();
      }
    } else {
      const direction = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
      view.x = Math.max(-1.5, Math.min(1.5, view.x + direction * 3.6 * Math.min(dt, 0.1)));
      const before = run.score,
        id = run.target.id;
      run.step(dt, pointing && stage.onHead(run.target, x, y));
      if (id !== run.target.id) feedback(run.score - before);
      if (!run.remaining) return finish();
      if (now - lastHUD >= (run.target.gold ? 33 : 100)) {
        update();
        lastHUD = now;
      }
    }
    const angle = stage.draw(run.target, false, dt, reduced.matches);
    arrow.style.opacity = angle === undefined ? '0' : '1';
    if (angle !== undefined) arrow.style.transform = 'rotate(' + angle + 'rad) translateX(56px)';
  }
  function schedule() {
    last = performance.now();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(tick);
  }
  const point = (event: PointerEvent) => {
    if (!match.active || !match.direct || !event.isPrimary) return;
    const rect = canvas.getBoundingClientRect();
    aim(
      (2 * (event.clientX - rect.left)) / rect.width - 1,
      1 - (2 * (event.clientY - rect.top)) / rect.height,
      true,
    );
  };
  canvas.addEventListener('pointermove', point, options);
  canvas.addEventListener(
    'pointerleave',
    () => {
      if (match.direct) aim(0, 0, false);
    },
    options,
  );
  document.addEventListener(
    'mousemove',
    (e) => {
      if (locked && match.active) look(view, e.movementX, e.movementY, sensitivity);
    },
    options,
  );
  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.isPrimary || event.button !== 0 || match.phase !== 'live') return;
      point(event);
      if (run.target.gold || (!match.direct && !locked)) return;
      const before = run.score;
      run.click(stage.onHead(run.target, x, y));
      feedback(run.score - before);
    },
    options,
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.target instanceof HTMLInputElement) return;
      if (match.active && (e.code === 'KeyP' || e.code === 'Escape')) {
        e.preventDefault();
        pause();
      } else if (match.active && (e.code === 'KeyA' || e.code === 'KeyD')) {
        keys.add(e.code);
        e.preventDefault();
      } else if (match.phase === 'paused' && e.code === 'KeyP' && !canvas.closest('[inert]'))
        begin(true, false);
    },
    options,
  );
  window.addEventListener('keyup', (e) => keys.delete(e.code), options);
  canvas.addEventListener(
    'blur',
    () => {
      if (!match.direct) pause();
    },
    options,
  );
  window.addEventListener('hive-backgrounding', pause, options);
  window.addEventListener('blur', pause, options);
  window.addEventListener('pagehide', pause, options);
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) pause();
    },
    options,
  );
  function resize() {
    stage.resize();
    stage.draw(run.target, match.phase === 'menu', 1, true);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  return {
    begin,
    pause,
    menu() {
      match.phase = 'menu';
      schedule();
      update();
    },
    dispose() {
      if (match.active) match.phase = 'paused';
      events.abort();
      release();
      observer.disconnect();
      cancelAnimationFrame(frame);
      stage.dispose();
      sound.stop();
    },
  };
}
