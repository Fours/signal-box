import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { hideOnTheJunction, open } from './railway.ts';

// The screenshots in decision 0030: the board beside the panel, drawn on this machine's GPU at
// full quality, with the timetable running on the panel; the junction's board with units on it
// (milestone 6, T5); a train the junction can't see, followed with the overlay on (T6); and a
// train stopped at what it struck, as a recorded run ends (T7). And the picture in the README and
// on the how-it-works page, T6's drawn narrower (T9). Only `npm run shot:scene` runs it, in the
// `scene-shot` project, which isn't in `npm run test:e2e` (playwright.config.ts).

const OUT = new URL('../docs/decisions/data/0030-t2/', import.meta.url);

test('the board beside the panel', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/?seed=1&scene-test');
  await expect(page.locator('.scene')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  // A few minutes of the timetable, so the panel has trains on it.
  await page.waitForTimeout(20_000);
  await page.getByRole('button', { name: 'Pause' }).click();
  const renderer = await page.evaluate(() => {
    const probe = (
      globalThis as typeof globalThis & {
        signalBoxScene?: { hold(t: number): void; snapshot(): unknown };
      }
    ).signalBoxScene;
    probe?.hold(8);
    probe?.snapshot();
    const gl = (
      globalThis as unknown as {
        document: { createElement(t: string): { getContext(n: string): WebGLContext | null } };
      }
    ).document
      .createElement('canvas')
      .getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  });
  test.info().annotations.push({ type: 'renderer', description: renderer });
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: new URL('board-beside-panel.jpg', OUT).pathname, quality: 88 });
});

/** The little of WebGL the renderer's name needs, since e2e/ has no DOM types. */
interface WebGLContext {
  getExtension(name: string): { readonly UNMASKED_RENDERER_WEBGL: number } | null;
  getParameter(name: number): unknown;
}

/** What the shot reads of the probe: the adapter's trains, and holding the scene's own time. */
interface UnitsProbe {
  values(): { readonly trains: readonly { readonly cars: readonly { area: string }[] }[] } | null;
  hold(time: number): void;
}
type UnitsWindow = typeof globalThis & { signalBoxScene?: UnitsProbe };

test('units on the board', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/?seed=1&speed=16&scene-test');
  await expect(page.locator('.scene')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  await page.locator('.scene').scrollIntoViewIfNeeded();
  // Until a unit is on the junction's board.
  const onBoard = () =>
    page.evaluate(
      () =>
        (globalThis as UnitsWindow).signalBoxScene
          ?.values()
          ?.trains.filter((t) => t.cars.some((c) => c.area === 'junction')).length ?? 0,
    );
  await expect.poll(onBoard, { timeout: 120_000 }).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.evaluate(() => {
    (globalThis as UnitsWindow).signalBoxScene?.hold(8);
  });
  await page.waitForTimeout(500);
  const out = new URL('../docs/decisions/data/0030-t5/', import.meta.url);
  mkdirSync(out, { recursive: true });
  await page.locator('.scene').screenshot({
    path: new URL('units-on-the-board.jpg', out).pathname,
    quality: 90,
  });
});

/** 1T01 on the junction, which believes the track under it clear, followed with the overlay on. */
async function followTheHidden(page: Page) {
  const errors: string[] = [];
  await open(page, errors, '64', '&scene-test');
  await expect(page.locator('.scene')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  const train = await hideOnTheJunction(page);
  await page.getByRole('switch', { name: 'Show what the interlocking believes' }).check();
  await train.dispatchEvent('click');
  await page.getByRole('button', { name: 'Follow it up close', exact: true }).click();
  await page.locator('.controls').scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(4_000);
  expect(errors).toEqual([]);
}

test('a train the interlocking can’t see', async ({ page }) => {
  test.setTimeout(180_000);
  await followTheHidden(page);
  const out = new URL('../docs/decisions/data/0030-t6/', import.meta.url);
  mkdirSync(out, { recursive: true });
  await page.screenshot({
    path: new URL('a-train-the-interlocking-cant-see.jpg', out).pathname,
    quality: 88,
  });
});

test.describe('for the README and the how-it-works page', () => {
  // Narrower, so the panel's words can still be read at the width of a column of text.
  test.use({ viewport: { width: 1280, height: 1000 } });

  test('the close-up', async ({ page }) => {
    test.setTimeout(180_000);
    await followTheHidden(page);
    await page.screenshot({
      path: new URL('../site/src/how-it-works/close-up.jpg', import.meta.url).pathname,
      quality: 80,
    });
  });
});

test('a train at what it struck', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?speed=256&scene-test#recorded=obstruction-struck');
  await expect(page.locator('.scene')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  await expect(page.getByRole('region', { name: 'Timeline' })).toHaveClass(/replay/);
  await expect(page.getByRole('button', { name: 'Pause' })).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 60_000 },
  );
  await page.locator('.scene').scrollIntoViewIfNeeded();
  await page.waitForTimeout(4_000);
  const out = new URL('../docs/decisions/data/0030-t7/', import.meta.url);
  mkdirSync(out, { recursive: true });
  await page.locator('.scene').screenshot({
    path: new URL('a-train-at-what-it-struck.jpg', out).pathname,
    quality: 90,
  });
  expect(errors).toEqual([]);
});
