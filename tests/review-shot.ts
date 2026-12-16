import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { homedir, hostname, tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import type { Locator, Page } from 'playwright';

// Use an existing temporary directory and synthetic fixtures only. Never
// capture failure pages with unknown content or the real machine name.
export function reviewShots(folder?: string) {
  const shots = folder && realpathSync(folder);
  const temp = realpathSync(tmpdir());
  if (shots) assert.ok(shots.startsWith(temp + sep), 'Use a temporary screenshot folder');
  return async (
    name: string,
    area: Locator | Page,
    midway = false,
    clip?: { x: number; y: number; width: number; height: number },
  ) => {
    if (!shots) return;
    assert.match(name, /^[a-z0-9_-]+$/i);
    const page = 'page' in area ? area.page() : area;
    if ('page' in area && !midway) await page.mouse.move(0, 0);
    await area.screenshot({
      ...(clip && { clip }),
      path: join(shots, name + '.png'),
      animations: midway ? 'allow' : 'disabled',
      style: '.key-target bdi, [data-private], input[type=password] { visibility: hidden !important }',
      mask: [...new Set([hostname(), homedir(), tmpdir(), temp])].map((text) => page.getByText(text)),
    });
  };
}
