import assert from 'node:assert/strict';
import type { Page } from 'playwright';

// Replace only display labels in screenshot runs. Keep pairing, challenges
// and every signed request on the real loopback service.
export async function phoneScreenshotLabels(page: Page) {
  if (!process.env.HIVE_PHONE_SHOTS) return;
  await page.route(/\/api\/(?:phones|phone\/join)$/, async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const json = { ...(await response.json()), machine: 'Studio', project: 'Sample project' };
    await route.fulfill({ response, json });
  });
}

export async function phoneTransition(phone: Page, update: () => Promise<void>, frame: () => Promise<void>) {
  // Freeze the transition at its midpoint before capturing it. A wall-clock
  // delay can miss the whole animation when the shared host is under load.
  await phone.emulateMedia({ reducedMotion: 'no-preference' });
  await phone.evaluate(() => {
    const controller = new AbortController();
    document.addEventListener(
      'animationstart',
      (event) => {
        if (!event.pseudoElement.startsWith('::view-transition-')) return;
        controller.abort();
        for (const animation of document.getAnimations()) {
          const effect = animation.effect;
          if (!(effect instanceof KeyframeEffect) || !effect.pseudoElement?.startsWith('::view-transition-'))
            continue;
          const { delay = 0, duration } = effect.getTiming();
          animation.pause();
          animation.currentTime = delay + Number(duration) / 2;
        }
      },
      { signal: controller.signal },
    );
  });
  await update();
  await phone.waitForFunction(() => document.getAnimations().some((a) => a.playState === 'paused'));
  await frame();
  const opacities = await phone.evaluate(() => {
    const samples: number[] = [];
    for (const animation of document.getAnimations()) {
      if (animation.playState !== 'paused') continue;
      const effect = animation.effect;
      if (effect instanceof KeyframeEffect && effect.pseudoElement) {
        samples.push(Number(getComputedStyle(document.documentElement, effect.pseudoElement).opacity));
      }
      animation.play();
    }
    return samples;
  });
  assert.ok(
    opacities.some((value) => value > 0 && value < 1),
    'Expected a partial crossfade',
  );
  await phone.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
  await phone.emulateMedia({ reducedMotion: 'reduce' });
}
