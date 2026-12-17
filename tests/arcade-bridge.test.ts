import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test, type TestContext } from 'node:test';
import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';
import { confineCursor } from '../apps/desktop/src/arcade-cursor.ts';
import { arcadePointerLock } from '../apps/desktop/src/arcade-input.ts';
import { arcadeWindow } from '../apps/desktop/src/arcade.ts';
import type { ArcadeFrame } from '../packages/extensions/src/popout.ts';

const origin = 'http://127.0.0.1:4318';
const page = origin + '/arcade';
const frame: ArcadeFrame = {
  api: 1,
  games: [],
  flight: { count: 1, pilot: 'mint', mode: 'Working', economical: false },
  hold: 'none',
  notice: null,
};

// Drive the actual window controller with in-memory events and no Electron process.
class WindowStub extends EventEmitter {
  closed = false;
  focuses = 0;
  main = { url: '' };
  sent: unknown[] = [];
  request!: (
    details: { url: string; method: string; resourceType: string },
    respond: (response: { cancel: boolean }) => void,
  ) => void;
  permission!: (source: unknown, kind: string, from: string, details: { isMainFrame: boolean }) => boolean;
  openChild!: () => { action: string };
  webContents = Object.assign(new EventEmitter(), {
    ipc: Object.assign(new EventEmitter(), {
      handle: (name: string, callback: (event: unknown) => boolean) => {
        this.webContents.ipc.on(name, callback);
      },
    }),
    isFocused: () => !this.closed,
    mainFrame: this.main,
    getURL: () => this.main.url,
    isDestroyed: () => this.closed,
    isCrashed: () => false,
    send: (channel: string, value: unknown) => this.sent.push([channel, value]),
    setWindowOpenHandler: (handler: WindowStub['openChild']) => (this.openChild = handler),
    session: Object.assign(new EventEmitter(), {
      webRequest: {
        onBeforeRequest: (handler: WindowStub['request']) => (this.request = handler),
      },
      setPermissionCheckHandler: (handler: WindowStub['permission']) => (this.permission = handler),
      setPermissionRequestHandler() {},
    }),
  });
  constructor(
    readonly options: BrowserWindowConstructorOptions = {},
    readonly load = () => Promise.resolve(),
  ) {
    super();
  }
  loadURL(url: string) {
    this.main.url = url;
    return this.load();
  }
  action(name: string, senderFrame = this.main, revision?: unknown) {
    this.webContents.ipc.emit('arcade:action', { senderFrame }, name, revision);
  }
  blocked(url: string, resourceType: string, method = 'GET') {
    let result: boolean | undefined;
    this.request({ url, method, resourceType }, ({ cancel }) => (result = cancel));
    return result;
  }
  isDestroyed() {
    return this.closed;
  }
  destroy() {
    this.closed = true;
    this.emit('closed');
  }
  isFocused() {
    return !this.closed;
  }
  getNativeWindowHandle() {
    const handle = Buffer.alloc(8);
    handle.writeBigUInt64LE(123n);
    return handle;
  }
  isMinimized() {
    return false;
  }
  focus() {
    this.focuses++;
  }
  show() {}
  removeMenu() {}
}

test('Windows raw mouse permission is per request and expires on blur or navigation', (t) => {
  const window = new WindowStub();
  window.main.url = page;
  const wc = window.webContents;
  const now = t.mock.method(performance, 'now', () => 50);
  const ready = arcadePointerLock(
    window as unknown as BrowserWindow,
    wc as unknown as BrowserWindow['webContents'],
    (url) => url === page,
    'win32',
  );
  const prepare = (senderFrame = window.main) => wc.ipc.emit('arcade:prepare-mouse', { senderFrame });
  assert.equal(ready(), false);
  prepare({ url: page });
  assert.equal(ready(), false);
  prepare();
  assert.ok(ready());
  assert.ok(ready(true));
  assert.equal(ready(true), false);
  for (const event of ['blur', 'did-start-navigation', 'render-process-gone']) {
    prepare();
    wc.emit(event);
    assert.equal(ready(), false);
  }
  prepare();
  now.mock.mockImplementation(() => 1100);
  assert.equal(ready(), false);
  window.closed = true;
  prepare();
  window.closed = false;
  assert.equal(ready(), false);
});

test('Windows clips only a confirmed game lock and releases on every exit path', () => {
  const window = new WindowStub();
  window.main.url = page;
  const wc = window.webContents;
  const win = window as unknown as BrowserWindow;
  let clip: Int32Array | null = null;
  let foreground = 123;
  let top = -900;
  const ready = arcadePointerLock(
    win,
    win.webContents,
    (url) => url === page,
    'win32',
    (owner) =>
      confineCursor(owner, {
        foreground: () => foreground,
        client: (handle, rect) => {
          assert.equal(handle, 123n);
          rect.set([0, 0, 1600, 1000]);
          return 1;
        },
        origin: (_, point) => {
          point.set([-1600, top]);
          return 1;
        },
        get: (rect) => {
          if (!clip) return 0;
          rect.set(clip);
          return 1;
        },
        set: (rect) => {
          clip = rect;
          return 1;
        },
      }),
  );
  const send = (action: string, senderFrame = window.main) =>
    wc.ipc.emit('arcade:' + action + '-mouse', { senderFrame });
  const acquire = () => {
    send('prepare');
    assert.ok(ready(true));
    send('confine', { url: page });
    assert.equal(clip, null);
    send('confine');
  };
  send('confine');
  assert.equal(clip, null);
  for (const event of [
    'unlock',
    'hide',
    'blur',
    'did-start-navigation',
    'render-process-gone',
    'destroyed',
  ]) {
    acquire();
    assert.deepEqual(clip, Int32Array.of(-1520, top + 120, -80, top + 880));
    top += 100;
    window.emit('move');
    assert.deepEqual(clip, Int32Array.of(-1520, top + 120, -80, top + 880));
    if (event === 'unlock') send('release');
    else if (event === 'hide' || event === 'blur') window.emit(event);
    else wc.emit(event);
    assert.equal(clip, null);
    assert.equal(window.listenerCount('move'), 0);
    send('confine');
    assert.equal(clip, null);
  }
  foreground = 999;
  acquire();
  assert.equal(clip, null);
  assert.deepEqual(window.sent.at(-1), ['arcade:lost-mouse', undefined]);
  foreground = 123;
  acquire();
  const other = Int32Array.of(12, 35, 80, 95);
  clip = other;
  window.emit('blur');
  assert.equal(clip, other);
});

function fixture(t: TestContext, load?: () => Promise<void>) {
  const owner = new WindowStub();
  const children: WindowStub[] = [];
  const bridge = arcadeWindow(
    owner as unknown as BrowserWindow,
    'app',
    () => true,
    (options) => {
      const window = new WindowStub(options, load);
      children.push(window);
      return window as unknown as BrowserWindow;
    },
  );
  t.after(bridge.close);
  return { owner, children, bridge };
}

test('one isolated window admits only its own document, local assets and focused game controls', async (t) => {
  const { bridge, children } = fixture(t);
  const opening = bridge.open(origin);
  const duplicate = bridge.open(origin);
  assert.equal(children.length, 1);
  const [child] = children;
  const prefs = child.options.webPreferences!;
  assert.match(prefs.partition!, /^hive-arcade-/);
  assert.match(prefs.preload!, /arcade-preload\.cjs$/);
  assert.ok(prefs.sandbox && prefs.contextIsolation && prefs.webSecurity);
  assert.equal(prefs.nodeIntegration, false);
  assert.equal(child.main.url, page);
  assert.equal(child.openChild().action, 'deny');
  assert.equal(child.blocked(page, 'mainFrame'), false);
  assert.equal(child.blocked(origin + '/assets/game.js', 'script'), false);
  assert.equal(child.blocked(origin + '/api/state', 'xhr'), true);
  assert.equal(child.blocked(origin + '/assets/game.js', 'subFrame'), true);
  assert.equal(child.blocked(origin + '/assets/game.js', 'script', 'POST'), true);
  assert.equal(child.blocked('https://example.org/assets/game.js', 'script'), true);
  assert.equal(child.permission(child.webContents, 'media', origin, { isMainFrame: true }), false);
  assert.equal(child.permission(child.webContents, 'pointerLock', origin, { isMainFrame: false }), false);
  assert.equal(
    child.permission(child.webContents, 'pointerLock', origin, { isMainFrame: true }),
    process.platform !== 'win32',
  );
  child.action('ready', { url: page });
  await Promise.resolve();
  assert.equal(child.focuses, 0);
  child.action('ready');
  assert.equal(await opening, true);
  assert.equal(await duplicate, true);
  assert.equal(child.blocked(page, 'mainFrame'), true);
  assert.equal(await bridge.open(origin), true);
  assert.equal(child.focuses, 2);
});

test('only the current notice can raise the owner, and malformed frames end the session', async (t) => {
  const { bridge, children, owner } = fixture(t);
  const opening = bridge.open(origin);
  const [child] = children;
  child.action('ready');
  await opening;
  bridge.publish(frame);
  child.action('review');
  const reply = { ...frame, notice: { kind: 'reply', revision: 1 } };
  bridge.publish(reply);
  child.action('review', { url: page }, 1);
  child.action('decide');
  child.action('review', child.main, '1');
  child.action('review');
  assert.equal(owner.focuses, 0);
  child.action('review', child.main, 1);
  assert.equal(owner.focuses, 1);
  const finished = { ...frame, notice: { kind: 'finished', revision: 2 } };
  bridge.publish(finished);
  child.action('review', child.main, 1);
  assert.equal(owner.focuses, 1);
  child.action('review', child.main, 2);
  assert.equal(owner.focuses, 2);
  bridge.publish({ ...finished, hold: 'offline' });
  child.action('review', child.main, 2);
  assert.equal(owner.focuses, 2);
  assert.equal(child.closed, false);
  bridge.publish({ ...frame, prompt: 'private' });
  assert.equal(child.closed, true);
  const hidden = { count: 0, pilot: 'gold', mode: 'Free play', economical: true };
  assert.deepEqual(child.sent, [
    ['arcade:frame', { ...frame, flight: hidden }],
    ['arcade:frame', { ...reply, flight: hidden }],
    ['arcade:frame', { ...finished, flight: hidden }],
    ['arcade:frame', { ...frame, hold: 'offline', flight: hidden }],
  ]);
  assert.deepEqual(
    owner.sent,
    ['ready', { review: 1 }, { review: 2 }, 'closed'].map((action) => ['hive:arcade-action', action]),
  );
});

test('reloads, crashes, hiding and stale events cannot leave or replace a live game', async (t) => {
  const { bridge, children, owner } = fixture(t);
  const first = bridge.open(origin);
  owner.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.equal(await first, false);
  const second = bridge.open(origin);
  const [old, child] = children;
  assert.notEqual(old.options.webPreferences!.partition, child.options.webPreferences!.partition);
  old.action('close');
  child.action('ready');
  assert.equal(await second, true);
  owner.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  assert.equal(child.closed, false);
  child.webContents.emit('render-process-gone');
  assert.equal(child.closed, true);
  const third = bridge.open(origin);
  owner.emit('hide');
  assert.equal(await third, false);
  assert.equal(children[2].closed, true);
});

test('failed or stalled page loads resolve false and destroy their hidden windows', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failed = fixture(t, () => Promise.reject(Error()));
  assert.equal(await failed.bridge.open(origin), false);
  assert.equal(failed.children[0].closed, true);
  const hanging = fixture(t, () => new Promise<void>(() => {}));
  const opening = hanging.bridge.open(origin);
  hanging.children[0].action('ready');
  t.mock.timers.tick(12_000);
  assert.equal(await opening, false);
  assert.equal(hanging.children[0].closed, true);
});
