import assert from 'node:assert/strict';
import type { Locator } from 'playwright';

// Start sampling at the DOM change. Waiting for a server response or for
// Playwright to scroll a button into view must not eat the animation window.
export async function checkCollapse(
  button: Locator,
  panel: Locator,
  opening: boolean,
  capture?: () => Promise<void>,
) {
  await button.scrollIntoViewIfNeeded();
  const recording = await panel.evaluateHandle((el) => {
    const from = el.getBoundingClientRect().height;
    const observer = new MutationObserver(() => {
      observer.disconnect();
      for (const animation of el.getAnimations()) {
        animation.pause();
        animation.currentTime = Number(animation.effect!.getTiming().duration) * 0.5;
      }
    });
    observer.observe(el, { attributes: true, attributeFilter: ['hidden'] });
    return { el, from, observer };
  });
  try {
    await button.click();
    await button
      .page()
      .waitForFunction(({ el }) => el.getAnimations().some((a) => a.playState === 'paused'), recording);
    const frame = await recording.evaluate(({ el, from }) => ({
      from,
      mid: el.getBoundingClientRect().height,
      opacity: Number(getComputedStyle(el).opacity),
    }));
    if (capture) await capture();
    const to = await recording.evaluate(({ el }) => {
      for (const a of el.getAnimations()) a.finish();
      return el.getBoundingClientRect().height;
    });
    const detail = JSON.stringify({ ...frame, to, opening });
    assert.ok(frame.opacity > 0 && frame.opacity < 1, detail);
    assert.ok(
      opening
        ? frame.from === 0 && frame.mid > 0 && frame.mid < to
        : frame.from > frame.mid && frame.mid > 0 && to === 0,
      detail,
    );
  } finally {
    await recording.evaluate(({ observer }) => observer.disconnect());
    await recording.dispose();
  }
}
