import { expect, test, type Page } from '@playwright/test';

// The page keeps up (decision 0008): the network at top speed, 256×, with Backstage open on the
// busiest node and one of its areas selected, so the tree, the details and the timeline all draw
// as the railway runs. Chromium's long-animation-frame entries time every frame that runs past
// 50 ms, from its first task to its paint, which is what a visitor would feel as a stutter, as
// Troupe's e2e/frames.spec.ts measures it.
//
// The rule is not "no frame of 50 ms or more", as milestone 3 had it, because a machine's speed
// moves that number and the page fails at a cliff. The load is Backstage's: with it closed, the
// page has no long frame even with its main thread slowed 10×. Open at 256×, it takes in about
// 1,100 of the node's events each pace, some 0.9 ms on an Apple M5 Pro, and redraws its tree,
// details and timeline each frame. That is short tasks, never one long one, so frames stay short
// until they no longer fit, and then most are long. On the M5, slowed by Chromium's CPU throttling,
// three runs each gave no long frame at 4.5×, 3 to 6 in 15 s at 5× (0.7% to 1.5% of the frames
// drawn, none past 60 ms), and about 50 at 6× (17%). GitHub's four shared cores, with no GPU, sit
// near that edge: CI failed with 6 frames of 50 to 65 ms, and again with one of 59 ms, on commits
// that drew nothing new. So a slow machine shows a few frames just past 50 ms, and a regression
// shows dozens. The rule allows at most 1 frame in 100 to reach 50 ms. On the M5 that fails two of
// the three runs at 5× (a rule of none failed all three) and every run at 6×, so it's about as
// sensitive as a rule of none was. No frame may reach 100 ms, so a single stall can't hide among
// the frames it allows. The test also runs alone, in its own project (playwright.config.ts), so no
// second browser shares the machine while it measures.

/** The budget for one frame, in ms. */
const BUDGET_MS = 50;
/** At most one frame in this many may reach the budget. */
const ONE_IN = 100;
/** No frame may reach this, in ms: twice the budget, a hitch on any machine. */
const STALL_MS = 100;
/** How long it watches for, in ms of real time. */
const WATCH_MS = 15_000;

test.describe.configure({ timeout: 90_000 });

const seconds = (shown: string | null): number => {
  const [h = '0', m = '0', s = '0'] = (shown ?? '').split(':');
  return Number(h) * 3_600 + Number(m) * 60 + Number(s);
};

// In the page's own words, since the e2e config has no DOM types. It counts the frames drawn, and
// keeps each long one's start, from when the watch began, and its length, in ms.
const WATCH = `
  window.watchStart = performance.now();
  window.framesDrawn = 0;
  window.longFrames = [];
  const count = () => { window.framesDrawn++; requestAnimationFrame(count); };
  requestAnimationFrame(count);
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      window.longFrames.push([
        Math.round(entry.startTime - window.watchStart),
        Math.round(entry.duration),
      ]);
    }
  }).observe({ type: 'long-animation-frame' });
`;

async function watchFrames(page: Page) {
  await page.evaluate(WATCH);
}

const TITLE = `256× with Backstage open: 1 frame in ${String(ONE_IN)} may reach ${String(BUDGET_MS)} ms, none ${String(STALL_MS)} ms`;

test(TITLE, async ({ page }) => {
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
  const drawn = await page.evaluate<number>('window.framesDrawn');
  const long = await page.evaluate<[number, number][]>('window.longFrames');
  const sorted = [...rates].sort((a, b) => a - b);
  test.info().annotations.push({
    type: 'measured',
    description: JSON.stringify({
      railwaySeconds: railway,
      realSeconds: (Date.now() - started) / 1_000,
      rate: { min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1) },
      framesDrawn: drawn,
      longFrames: long,
    }),
  });
  console.log(test.info().annotations.at(-1)?.description);
  // The railway kept moving, and the page drew. Every entry is past 50 ms by definition.
  expect(railway).toBeGreaterThan(60);
  expect(drawn).toBeGreaterThan(0);
  expect(long.length, 'frames of 50 ms or more').toBeLessThanOrEqual(drawn / ONE_IN);
  expect(Math.max(0, ...long.map(([, ms]) => ms)), 'the longest frame').toBeLessThan(STALL_MS);
  expect(errors).toEqual([]);
});
