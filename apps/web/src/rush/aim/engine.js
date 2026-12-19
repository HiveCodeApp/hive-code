import { releaseAimLock, requestAimLock } from '../pointer';
import { config, Game, clamp, sampleRoute } from './simulation.js';
import { createRenderer } from './renderer.js';
import { Synth } from './sound.js';

// All run state and listeners belong to a single Arcade entry.
export function createEngine(surface, scope, viewport, face) {
  let renderer = null,
    synth = null,
    game = null,
    last = null,
    hooks = {};
  let state = 'idle',
    input = 'Direct aim',
    direct = true,
    touchOnly = false,
    locked = false,
    listeners = [];
  let countdown = 0,
    lastTime = 0,
    lastPaint = 0,
    nextPaint = 0,
    raf = 0,
    epoch = 0,
    heldPointer = null;
  let fps = 0,
    frames = 0,
    fpsStart = 0,
    lastPointer = null;
  let position = 0,
    rate = 1,
    playSpeed = 1,
    replaying = false;

  function listen(target, name, fn, capture = false) {
    target.addEventListener(name, fn, capture);
    listeners.push(() => target.removeEventListener(name, fn, capture));
  }
  const running = () => state === 'running';
  const hasLock = () => renderer && scope.pointerLockElement === renderer.game;
  function release() {
    if (heldPointer !== null) {
      try {
        renderer.game.releasePointerCapture(heldPointer);
      } catch {}
      heldPointer = null;
    }
    locked = false;
    if (renderer) releaseAimLock(renderer.game);
  }
  function detach() {
    window.cancelAnimationFrame(raf);
    raf = 0;
    for (const fn of listeners) fn();
    listeners = [];
    release();
  }
  function stop() {
    state = 'idle';
    epoch++;
    detach();
    renderer?.hide();
    game = null;
    replaying = false;
  }
  function pause(reason) {
    if (!running()) return;
    state = 'paused';
    renderer.game.style.cursor = 'auto';
    epoch++;
    detach();
    game.down = game.contact = false;
    hooks.pause?.(reason);
  }
  function endReplay() {
    stop();
    hooks.replayEnd?.();
  }
  function exit() {
    if (replaying) return endReplay();
    stop();
    hooks.exit?.();
  }
  function setInput(value) {
    input = value;
    hooks.input?.(value);
  }
  function onLockChange() {
    if (!running() || replaying || touchOnly) return;
    if (locked && !hasLock()) pause();
  }
  function lockMouse() {
    const canvas = renderer.game,
      request = epoch;
    locked = false;
    touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
    direct = game.c.direct || touchOnly;
    if (touchOnly) return setInput('Direct aim');
    setInput('Capturing mouse');
    const current = () => request === epoch && running() && !replaying && !touchOnly;
    async function acquire() {
      try {
        const precise = await requestAimLock(canvas, current, !direct);
        if (!current()) return;
        if (!hasLock()) return pause('capture');
        locked = true;
        setInput(direct ? 'Direct aim' : precise ? 'Raw mouse input' : 'Pointer lock');
      } catch {
        if (current()) pause('capture');
      }
    }
    void acquire();
  }
  function local(e) {
    const rect = renderer.game.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * renderer.w) / Math.max(rect.width, 1),
      y: ((e.clientY - rect.top) * renderer.h) / Math.max(rect.height, 1),
    };
  }
  function aimAt(p) {
    // Discard overshoot so a single count back from the edge moves the reticle.
    const inset = Math.min(
      14 * Math.max(renderer.ratio * 0.62, renderer.unit) * game.c.crossSize,
      renderer.w / 2,
      renderer.h / 2,
    );
    // A flick beyond the field can land on the pause control at the top left.
    // Keep that shot in the game until the player aims back inside the field.
    p.atEdge = p.x <= inset || p.y <= inset || p.x >= renderer.w - inset || p.y >= renderer.h - inset;
    p.x = clamp(p.x, inset, renderer.w - inset);
    p.y = clamp(p.y, inset, renderer.h - inset);
    lastPointer = p;
    const x = p.x - renderer.w / 2,
      y = renderer.h / 2 - p.y,
      k = renderer.focal(game.c, true);
    game.az = Math.atan2(x, k);
    game.el = Math.atan2(y, Math.hypot(x, k));
  }
  function advance(now) {
    if (!running()) return;
    const elapsed = Math.max(0, (now - lastTime) / 1000);
    lastTime = Math.max(now, lastTime);
    if (renderer.loading || (!replaying && !touchOnly && (!locked || !hasLock()))) return;
    if (elapsed > 0.75) {
      if (!countdown) pause();
      return;
    }
    if (replaying) {
      position += elapsed * rate;
      return;
    }
    let dt = elapsed;
    if (countdown > 0) {
      const n = Math.ceil(countdown);
      dt = Math.max(0, dt - countdown);
      countdown = Math.max(0, countdown - elapsed);
      if (n !== Math.ceil(countdown)) synth.play(countdown > 0 ? 9 : 10);
    }
    if (dt > 0 && !countdown && !game.done) game.advance(dt);
  }
  function playFrame(now) {
    if (!running()) return;
    advance(now);
    if (!running()) return;
    if (replaying && position >= game.t) {
      endReplay();
      return;
    }
    if (!replaying && game.done) {
      game.capture();
      const summary = game.summary();
      summary.fps = Math.round(fps);
      summary.input = input;
      if (!hooks.practice) last = { game, direct, hooks };
      synth.play(11);
      stop();
      hooks.result?.(summary);
      return;
    }
    const cap = game.c.cap;
    if (!cap || now + 0.2 >= nextPaint || !lastPaint) {
      if (cap) nextPaint = nextPaint > now - 1000 / cap ? nextPaint + 1000 / cap : now + 1000 / cap;
      lastPaint = now;
      frames++;
      if (now - fpsStart >= 350) {
        fps = (frames * 1000) / (now - fpsStart);
        frames = 0;
        fpsStart = now;
      }
      const scene = replaying ? game.frame(position) : game;
      renderer.paint(scene, {
        fps,
        countdown,
        free: direct,
        replay: replaying,
        progress: replaying ? position / game.t : 0,
        rate,
        input,
      });
    }
    raf = window.requestAnimationFrame(playFrame);
  }
  function down(e) {
    if (!running() || e.button !== 0 || heldPointer !== null) return;
    e.preventDefault();
    e.stopPropagation();
    const p = !replaying && direct && !touchOnly ? lastPointer : local(e);
    if (replaying) {
      if (e.pointerType === 'touch') {
        if (p.y < renderer.h * 0.2) endReplay();
        else if (p.y > renderer.h * 0.79)
          position = clamp((p.x - renderer.w / 2) / (806 * renderer.ui) + 0.5, 0, 1) * game.t;
        else rate = rate ? 0 : playSpeed;
      }
      return;
    }
    if (!touchOnly && (!locked || !hasLock())) return;
    if (direct && !p.atEdge && renderer.pauseHit(p.x, p.y)) {
      pause();
      return;
    }
    advance(performance.now());
    if (!running() || renderer.loading || game.done) return;
    if (direct) aimAt(p);
    heldPointer = e.pointerId;
    if (touchOnly && e.pointerType !== 'mouse')
      try {
        renderer.game.setPointerCapture(e.pointerId);
      } catch {}
    if (!countdown) game.press();
    else if (game.hold) game.down = true;
  }
  function up(e) {
    if (!running() || replaying || heldPointer !== e.pointerId) return;
    advance(performance.now());
    if (game) {
      game.down = false;
      game.contact = false;
    }
    heldPointer = null;
  }
  function move(e) {
    if (!running() || replaying || !touchOnly) return;
    if (heldPointer !== null && e.pointerId !== heldPointer) return;
    if (countdown === 0 && game.hold && game.down) advance(performance.now());
    if (running()) aimAt(local(e));
  }
  function turn(e) {
    if (!running() || replaying || touchOnly || !locked || !hasLock()) return;
    const x = e.movementX,
      y = e.movementY;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !(x || y)) return;
    if (!direct && input === 'Raw mouse input') hooks.rawMove?.(x);
    if (game.down && game.hold && !countdown) advance(performance.now());
    if (!running()) return;
    // Pointer lock freezes clientX/Y. Direct aim moves a virtual cursor instead
    // of letting the desktop pointer escape to another window or monitor.
    if (direct) {
      const scale = renderer.ratio * game.c.cursorSpeed;
      aimAt({ x: lastPointer.x + x * scale, y: lastPointer.y + y * scale });
    } else game.turn(x, y);
  }
  function key(e) {
    if (!running() || e.metaKey || e.ctrlKey || e.altKey) return;
    const code = e.code || e.key;
    if (
      ![
        'Escape',
        'KeyP',
        'KeyR',
        'Space',
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        'Home',
      ].includes(code)
    )
      return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat && !['ArrowLeft', 'ArrowRight'].includes(code)) return;
    if (replaying) {
      if (code === 'Escape') return endReplay();
      if (code === 'Space' || code === 'KeyP') rate = rate ? 0 : playSpeed;
      if (code === 'Home' || code === 'KeyR') position = 0;
      if (code === 'ArrowLeft' || code === 'ArrowRight')
        position = clamp(position + (code === 'ArrowLeft' ? -3 : 3), 0, Math.max(0, game.t - 0.025));
      if (code === 'ArrowUp' || code === 'ArrowDown') {
        playSpeed = clamp(playSpeed * (code === 'ArrowUp' ? 2 : 0.5), 0.5, 2);
        if (rate) rate = playSpeed;
      }
      return;
    }
    if (code === 'Escape' || code === 'KeyP') pause(code);
    if (code === 'KeyR') restart();
  }
  function attach() {
    state = 'running';
    epoch++;
    renderer.show();
    const canvas = renderer.game;
    listen(canvas, 'pointerdown', down);
    listen(canvas, 'pointermove', move);
    listen(canvas, 'pointerleave', up);
    listen(window, 'pointerup', up, true);
    listen(window, 'pointercancel', up, true);
    listen(window, 'mousemove', turn, true);
    listen(surface, 'keydown', key, true);
    if (!replaying) listen(canvas, 'blur', pause);
    listen(window, 'hive-backgrounding', pause);
    listen(window, 'blur', pause);
    listen(window, 'pagehide', pause);
    listen(document, 'visibilitychange', () => {
      if (document.hidden) pause();
    });
    listen(document, 'pointerlockchange', onLockChange);
    listen(viewport, 'resize', () => {
      renderer.resize();
      if (direct && !replaying) aimAt(lastPointer);
    });
    listen(canvas, 'contextmenu', (e) => e.preventDefault());
    if (!replaying) {
      lockMouse();
      if (direct) aimAt(lastPointer ?? { x: renderer.w / 2, y: renderer.h / 2 });
    }
    lastTime = fpsStart = performance.now();
    lastPaint = nextPaint = fps = frames = 0;
    renderer.paint(replaying ? game.frame(position) : game, {
      fps,
      countdown,
      free: direct,
      replay: replaying,
      progress: replaying ? position / game.t : 0,
      rate,
      input,
    });
    raf = window.requestAnimationFrame(playFrame);
  }
  function start(settings = {}, callbacks = {}) {
    stop();
    hooks = callbacks || {};
    if (!renderer) renderer = createRenderer(surface, scope, face, pause);
    if (!synth) synth = new Synth();
    const c = config(settings);
    synth.enable(c.volume);
    game = new Game(c, (i) => synth.play(i));
    countdown = 3;
    position = 0;
    rate = playSpeed = 1;
    replaying = false;
    lastPointer = null;
    renderer.load(c.arena);
    attach();
    synth.play(9);
  }
  function restart() {
    if (!game) return;
    if (replaying) {
      position = 0;
      rate = playSpeed;
      return;
    }
    const c = { ...game.c };
    if (c.shuffle) c.seed = 1 + ((c.seed + Math.floor(Math.random() * 2147483645)) % 2147483646);
    if (state === 'paused') {
      start(c, hooks);
      hooks.resume?.();
      return;
    }
    game = new Game(c, (i) => synth.play(i));
    if (direct) aimAt({ x: renderer.w / 2, y: renderer.h / 2 });
    countdown = 3;
    lastTime = performance.now();
    synth.play(9);
  }
  function resume() {
    if (state !== 'paused' || !game) return;
    if (!replaying) {
      countdown = 1;
      synth.enable(game.c.volume);
    }
    attach();
    hooks.resume?.();
  }
  function replay(callbacks) {
    if (!last) return false;
    stop();
    hooks = callbacks || last.hooks;
    game = last.game;
    direct = last.direct;
    replaying = true;
    position = 0;
    rate = playSpeed = 1;
    countdown = 0;
    renderer.load(game.c.arena);
    attach();
    return true;
  }
  function destroy() {
    stop();
    renderer?.destroy();
    synth?.destroy();
    renderer = synth = last = null;
    hooks = {};
  }
  return {
    start,
    resume,
    pause,
    restart,
    exit,
    stop,
    replay,
    destroy,
    sampleRoute,
    get active() {
      return state !== 'idle';
    },
    get paused() {
      return state === 'paused';
    },
    get replaying() {
      return replaying;
    },
    get hasReplay() {
      return !!last;
    },
    get input() {
      return input;
    },
    get renderer() {
      return renderer?.sky ? 'WebGL 2' : 'Canvas 2D';
    },
  };
}
