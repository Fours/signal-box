import { expect, test, type Page } from '@playwright/test';
import { at, clock, open, panel } from './railway.ts';

// The write-up's pictures of the panel (milestone 7, T9), each cropped to one area, so its signals
// and trains can still be made out on a phone. Only `npm run shot:design` runs it, in the
// `scene-shot` project, which isn't in `npm run test:e2e` (playwright.config.ts). The recorded runs
// are drawn where they went wrong, or at their end, which any machine gives again.

/** Four device pixels to one, since a crop a quarter of the panel wide fills the page's column. */
test.use({ deviceScaleFactor: 4 });

/** Where each area is on the drawing, as shares of its width and height. */
const CROPS = {
  junction: { left: 0, right: 0.27, bottom: 0.96 },
  single: { left: 0.41, right: 0.59, bottom: 0.56 },
} as const;

async function shoot(page: Page, name: string, crop: (typeof CROPS)[keyof typeof CROPS]) {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  const box = await page.locator('.drawing').boundingBox();
  if (box === null) throw new Error('No panel to draw');
  await page.screenshot({
    path: new URL(`../site/src/design/${name}.jpg`, import.meta.url).pathname,
    clip: {
      x: box.x + box.width * crop.left,
      y: box.y,
      width: box.width * (crop.right - crop.left),
      height: box.height * crop.bottom,
    },
    quality: 84,
  });
}

test('a train on its way through the junction', async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors, '4');
  await at(page, 7, 'Pause');
  await shoot(page, 'panel', CROPS.junction);
  expect(errors).toEqual([]);
});

test('the junction as it comes back on another node', async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors, '4');
  await at(page, 20, '1×');
  const from = await clock(page);
  const node = panel(page).locator('[data-area-label="junction"] .area-node');
  const killed = (await node.textContent()) ?? '';
  await page.getByRole('button', { name: `Kill ${killed}` }).click();
  await expect(node).toHaveText('no interlocking running');
  // It knows nothing for a moment only, before its first report. So the railway is slowed as its
  // leases run out, and the page itself presses Pause, on the frame it's back.
  await at(page, from + 6, '¼×');
  await page.waitForFunction(
    `(() => {
      const node = document.querySelector('[data-area-label="junction"] .area-node');
      if (!/^node-\\d$/.test(node?.textContent ?? '')) return false;
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'Pause')?.click();
      return true;
    })()`,
    undefined,
    { polling: 'raf', timeout: 30_000 },
  );
  await shoot(page, 'node-killed', CROPS.junction);
  expect(errors).toEqual([]);
});

for (const { run, name, crop } of [
  { run: 'standing-tail', name: 'standing-tail', crop: CROPS.junction },
  { run: 'track-circuit-clear-unnoticed', name: 'lie-believed', crop: CROPS.single },
  { run: 'track-circuit-clear-unnoticed-after', name: 'lie-suspected', crop: CROPS.single },
]) {
  test(`the recorded run ${run}, where it stops`, async ({ page }) => {
    await page.goto(`/?speed=256#recorded=${run}`);
    await expect(page.getByRole('region', { name: 'Timeline' })).toHaveClass(/replay/, {
      timeout: 60_000,
    });
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
      { timeout: 60_000 },
    );
    await shoot(page, name, crop);
  });
}
