// Run with Node 24. Optionally pass a trusted local baseline commit hash.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const browser = await chromium.launch({
  args: [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-accelerated-2d-canvas',
    '--disable-gpu-compositing',
  ],
});
try {
  const baseline = process.argv[2];
  if (baseline && !/^[a-f0-9]{7,40}$/.test(baseline)) throw Error('Expected a local commit hash');
  const cases = baseline
    ? [
        [baseline, undefined],
        [baseline, 4],
      ]
    : [];
  for (const [revision, arena] of [...cases, ['working', undefined]]) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const root = 'apps/web/src/rush/';
    const legacy =
      revision !== 'working' &&
      !execFileSync('git', ['ls-tree', '--name-only', revision, root + 'aim/simulation.js'], {
        timeout: 10000,
      }).length;
    await page.route('**/*', (route) => {
      const name = new URL(route.request().url()).pathname.slice(1);
      if (!name)
        return route.fulfill({
          contentType: 'text/html',
          body: '<body style="margin:0;height:100vh"></body>',
        });
      if (!/^[a-z]+\.js$|^images\/a0[0-5]\.webp$/.test(name)) return route.abort();
      const path = root + (legacy ? 'stratos/' : 'aim/') + name;
      const body =
        revision === 'working'
          ? readFileSync(path)
          : execFileSync('git', ['show', revision + ':' + path], { maxBuffer: 10_000_000, timeout: 10000 });
      return route.fulfill({ body, contentType: name.endsWith('.js') ? 'text/javascript' : 'image/webp' });
    });
    await page.goto('http://127.0.0.1/');
    const results = await page.evaluate(async (arena) => {
      const { createRenderer } = await import('/renderer.js');
      const { Game, config } = await import('/simulation.js');
      const c = config({ arena, mode: 0, seed: 42, cross: 2, fps: false });
      const g = new Game(c, () => {});
      const renderer = createRenderer(
        document.body,
        document,
        (a, i) => '/images/a' + a + i + '.webp',
        () => {},
      );
      renderer.load(c.arena);
      renderer.show();
      while (renderer.loading) await new Promise(requestAnimationFrame);
      const gl = renderer.sky?.gl;
      if (renderer.arena !== c.arena || (c.arena < 4 && !gl)) throw Error('Arena failed to load');
      const pixel = new Uint8Array(4);
      const frame = (i) => {
        g.advance(1 / 120);
        g.az = Math.sin(i * 0.12) * 0.32;
        g.el = Math.sin(i * 0.06) * 0.14;
        renderer.paint(g, { free: false, countdown: 0 });
      };
      // Force both layers to finish rasterizing, including deferred canvas commands.
      const flush = () => {
        gl?.readPixels(960, 540, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        renderer.ctx.getImageData(960, 540, 1, 1);
      };
      for (let i = 0; i < 12; i++) {
        frame(i);
        await new Promise(requestAnimationFrame);
      }
      // Measure browser frame callbacks with no readback in the loop.
      const t = performance.now();
      for (let i = 0; i < 90; i++) {
        frame(i);
        await new Promise(requestAnimationFrame);
      }
      const fps = 90000 / (performance.now() - t);
      for (let i = 0; i < 12; i++) {
        frame(i);
        flush();
      }
      const samples = [];
      for (let i = 0; i < 100; i++) {
        const t = performance.now();
        frame(i);
        flush();
        samples.push(performance.now() - t);
      }
      samples.sort((a, b) => a - b);
      // Amortize the cost of the readback barrier over multiple frames.
      const batches = [];
      for (let b = 0; b < 10; b++) {
        const t = performance.now();
        for (let i = 0; i < 10; i++) frame(b * 10 + i);
        flush();
        batches.push((performance.now() - t) / 10);
      }
      batches.sort((a, b) => a - b);
      renderer.destroy();
      return { arena: c.arena, medianMs: samples[50], p95Ms: samples[94], batchMs: batches[5], fps };
    }, arena);
    console.log(revision, results);
    await page.close();
  }
} finally {
  await browser.close();
}
