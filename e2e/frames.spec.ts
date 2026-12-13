import { expect, test, type Page } from '@playwright/test';

// The page keeps up (decision 0008): the network at top speed, 256×, with Backstage open on the
// busiest node and one of its areas selected, so the tree, the details and the timeline all draw
// as the railway runs. No animation frame takes 50 ms or more. Chromium's long-animation-frame
// entries time every frame that runs past 50 ms, from its first task to its paint, which is what
// a visitor would feel as a stutter, as Troupe's e2e/frames.spec.ts measures it.

/** The budget for one frame, in ms. */
const BUDGET_MS = 50;
/** How long it watches for, in ms of real time. */
const WATCH_MS = 15_000;

test.describe.configure({ timeout: 90_000 });

const seconds = (shown: string | null): number => {
  const [h = '0', m = '0', s = '0'] = (shown ?? '').split(':');
  return Number(h) * 3_600 + Number(m) * 60 + Number(s);
};

// In the page's own words, since the e2e config has no DOM types.
const WATCH = `
  window.longFrames = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) window.longFrames.push(Math.round(entry.duration));
  }).observe({ type: 'long-animation-frame' });
`;

async function watchFrames(page: Page) {
  await page.evaluate(WATCH);
}

test(`256× with Backstage open keeps every frame under ${String(BUDGET_MS)} ms`, async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?seed=1&speed=256');
  const panel = page.getByRole('group', { name: 'Signalling panel: Demo network' });
  await expect(panel).toBeVisible();
  // Past the first trains, so the railway is busy.
  const time = page.getByLabel('Railway time');
  await expect.poll(async () => seconds(await time.textContent())).toBeGreaterThan(7 * 3_600 + 600);

  await page.getByRole('button', { name: 'Backstage', exact: true }).click();
  await expect(page.getByRole('tree', { name: 'Actors' })).toBeVisible({ timeout: 15_000 });
  // The junction's interlocking, on whichever node holds it, with its details and journal.
  await panel.getByRole('button', { name: /^Junction: .*Backstage/ }).click();
  await expect(page.getByRole('region', { name: 'Details: junction' })).toBeVisible();

  await watchFrames(page);
  const rate = page.getByLabel('Rate');
  const rates: number[] = [];
  const from = seconds(await time.textContent());
  const started = Date.now();
  while (Date.now() - started < WATCH_MS) {
    await page.waitForTimeout(1_000);
    rates.push(Number(await rate.textContent()));
  }
  const railway = seconds(await time.textContent()) - from;
  const long = await page.evaluate<number[]>('window.longFrames');
  const sorted = [...rates].sort((a, b) => a - b);
  test.info().annotations.push({
    type: 'measured',
    description: JSON.stringify({
      railwaySeconds: railway,
      realSeconds: (Date.now() - started) / 1_000,
      rate: { min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1) },
    }),
  });
  console.log(test.info().annotations.at(-1)?.description);
  // The railway kept moving, and every entry is past 50 ms by definition, so there should be none.
  expect(railway).toBeGreaterThan(60);
  expect(long).toEqual([]);
  expect(errors).toEqual([]);
});
