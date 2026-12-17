import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { licenseFile } from '../../packages/contracts/src/notices.ts';
import { createNotices, inventoryFile, noticeFile } from '../../scripts/notices.ts';

// Fonts are stylesheet-only inputs, so they can be absent from the JS chunk graph.
const fonts = Object.keys(
  (
    JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      dependencies: Record<string, string>;
    }
  ).dependencies,
).filter((name) => name.startsWith('@fontsource'));
const notices = createNotices(fileURLToPath(new URL('../../', import.meta.url)));
function attribution(worker = false): Plugin {
  return {
    name: 'hive-attribution',
    apply: 'build',
    generateBundle(_, bundle) {
      for (const item of Object.values(bundle))
        if (item.type === 'chunk') for (const path of Object.keys(item.modules)) notices.track(path);
      if (worker) return;
      notices.includeAimRelayIcons();
      for (const name of [...fonts, 'vite']) notices.include(name);
      const { inventory, text } = notices.emit();
      this.emitFile({
        type: 'asset',
        fileName: licenseFile,
        source: readFileSync(new URL('../../LICENSE', import.meta.url)),
      });
      this.emitFile({ type: 'asset', fileName: inventoryFile, source: inventory });
      this.emitFile({ type: 'asset', fileName: noticeFile, source: text });
    },
  };
}
export default defineConfig({
  plugins: [attribution()],
  worker: { format: 'es', plugins: () => [attribution(true)] },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        arcade: fileURLToPath(new URL('./arcade.html', import.meta.url)),
        phone: fileURLToPath(new URL('./phone.html', import.meta.url)),
      },
    },
  },
});
