// Copy only the reviewed node-pty runtime. The updater replaces app.asar as a single file.
export const ptyFiles = [
  'LICENSE',
  'package.json',
  'lib/conpty_console_list_agent.js',
  'lib/eventEmitter2.js',
  'lib/index.js',
  'lib/interfaces.js',
  'lib/shared/conout.js',
  'lib/terminal.js',
  'lib/types.js',
  'lib/unixTerminal.js',
  'lib/utils.js',
  'lib/windowsConoutConnection.js',
  'lib/windowsPtyAgent.js',
  'lib/windowsTerminal.js',
  'lib/worker/conoutSocketWorker.js',
  'prebuilds/win32-x64/conpty.node',
  'prebuilds/win32-x64/conpty_console_list.node',
];

const required = [
  'arcade-preload.cjs',
  'caption-preload.cjs',
  'caption.css',
  'caption.html',
  'console-runtime/host.cjs',
  ...ptyFiles.map((name) => 'console-runtime/node_modules/node-pty/' + name),
  'icon.ico',
  'icon.png',
  'koffi.node',
  'main.mjs',
  'package.json',
  'preload.cjs',
  'server/hive.mjs',
  'server/manifest.json',
  'server/service.mjs',
  'terminal/link-panel-preload.cjs',
  'terminal/link-panel.html',
  'terminal/mono.woff2',
  'terminal/preload.cjs',
  'terminal/terminal.css',
  'terminal/link-menu.css',
  'terminal/terminal.html',
  'terminal/terminal.js',
  'terminal/xterm.css',
  'updateHelper.cjs',
  'web/arcade.html',
  'web/index.html',
  'web/phone.html',
  'web/assets/components.json',
  'web/assets/hive-license.txt',
  'web/assets/third-party.txt',
];

// Vite hashes can contain both hyphens and underscores. Limit dotted names to known bundles.
const asset = /^web\/assets\/([A-Za-z0-9][\w-]*(?:\.[A-Za-z]+)?)-[\w-]{8}\.(js|css|woff2|webp|wasm)$/;
const dottedScripts = new Set([
  'deviceCheck.worker',
  'extensions.worker',
  'voiceWhisper.worker',
  'three.module',
]);

function webAsset(path: string) {
  const match = asset.exec(path);
  if (!match) return false;
  const [, name, extension] = match;
  if (!name.includes('.')) return true;
  if (extension === 'wasm') return name === 'ort-wasm-simd-threaded.jsep';
  return extension === 'js' && dottedScripts.has(name);
}

export function checkArchive(
  entries: { path: string; size: number; unpacked?: boolean; link?: boolean }[],
): void {
  const missing = new Set(required);
  const seen = new Set<string>();
  for (const entry of entries) {
    if (
      !entry ||
      typeof entry.path !== 'string' ||
      !Number.isSafeInteger(entry.size) ||
      entry.size <= 0 ||
      entry.link ||
      entry.unpacked
    )
      throw new Error('Invalid application archive entry.');
    const key = entry.path.toLowerCase();
    if (seen.has(key)) throw new Error('Duplicate application archive entry.');
    seen.add(key);
    if (!missing.delete(entry.path) && !webAsset(entry.path))
      throw new Error('Unexpected application archive entry.');
  }
  if (missing.size) throw new Error('Incomplete application archive.');
}
