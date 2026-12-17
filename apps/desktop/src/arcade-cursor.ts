import type { BrowserWindow } from 'electron';
import { createRequire } from 'node:module';

// Only loaded in the main process, after a Windows pointer lock. All coordinates
// come from the foreground HWND, in physical pixels even on mixed-DPI displays.
type CursorApi = {
  foreground(): number | bigint;
  client(handle: bigint, rect: Int32Array): number;
  origin(handle: bigint, point: Int32Array): number;
  get(rect: Int32Array): number;
  set(rect: Int32Array | null): number;
};

function user32(): CursorApi {
  const koffi: typeof import('koffi') = createRequire(import.meta.url)('./koffi.node');
  const dll = koffi.load('user32.dll');
  return {
    foreground: dll.func('uintptr_t GetForegroundWindow()'),
    client: dll.func('int GetClientRect(uintptr_t, void *)'),
    origin: dll.func('int ClientToScreen(uintptr_t, void *)'),
    get: dll.func('int GetClipCursor(void *)'),
    set: dll.func('int ClipCursor(void *)'),
  };
}
let api: ReturnType<typeof user32> | undefined;

export function confineCursor(win: BrowserWindow, native = (api ??= user32())) {
  const handle = win.getNativeWindowHandle().readBigUInt64LE();
  const rect = new Int32Array(4);
  const origin = new Int32Array(2);
  if (
    BigInt(native.foreground()) !== handle ||
    !native.client(handle, rect) ||
    !native.origin(handle, origin)
  )
    return;

  // Chromium clips almost to the frame, including Hive's title bar. Stay clear
  // of it, but inside Chromium's outer 15% recentering zone for adjusted input.
  const [, , width, height] = rect;
  const [x, y] = origin;
  const side = Math.floor(width * 0.05);
  const top = Math.floor(height * 0.12);
  if (side < 1 || top < 1) return;
  rect.set([x + side, y + top, x + width - side, y + height - top]);
  if (!native.set(rect)) return;
  return () => {
    // Chromium may already have unlocked, or another app may own the cursor.
    const current = new Int32Array(4);
    if (native.get(current) && rect.every((edge, i) => edge === current[i])) native.set(null);
  };
}
