import { expect, test, type Page } from '@playwright/test';

// How long a whole twenty-minute run takes to replay in the worker (milestone 4, T7), measured
// once every other test has finished, as the frame budget is (playwright.config.ts). On GitHub's
// runner, beside the hunt page's replays, it measured the neighbours: 10.4 s, twice, where alone it
// takes 3 s (milestone 5, T9).

test.describe.configure({ timeout: 120_000 });

/** The same plan, run for the whole twenty minutes, as an unshrunk line is. */
const WHOLE_RUN =
  'eyJzZWVkIjo3LCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6NDAwMDAsImtpbGwiOiJub2RlLTIiLCJyZXN0YXJ0QWZ0ZXJNcyI6MTAwMDB9LHsiYXQiOjkwMDAwLCJwYXJ0aXRpb24iOltbIm5vZGUtMSJdLFsibm9kZS0yIiwibm9kZS0zIiwicGxhbnQiXV0sIm1zIjo4MDAwfSx7ImF0IjoxMjAwMDAsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6MjAwMDAsImRhdGEiOnsidHJhaW4iOjB9fV0sInZlcnNpb24iOiIxLjguMCJ9';

/**
 * The longest a twenty-minute run may take to replay in the worker before the panel would need to
 * play views as they come (milestone 4, "Replay on the panel"). T7 measured 2 to 3 s.
 */
const REPLAY_BUDGET_MS = 10_000;

const drawing = (page: Page) => page.locator('svg[aria-label="Signalling panel: Demo network"]');
const timeline = (page: Page) => page.getByRole('region', { name: 'Timeline' });

/** Seconds of railway time from a time of day, `hh:mm:ss`. */
const seconds = (shown: string): number => {
  const [h = '0', m = '0', s = '0'] = shown.split(':');
  return Number(h) * 3_600 + Number(m) * 60 + Number(s) - 7 * 3_600;
};

/** The last second of railway time the timeline spans, from the time at its end. */
async function end(page: Page): Promise<number> {
  return seconds((await timeline(page).locator('.ends span').last().textContent()) ?? '');
}

test('a whole twenty-minute run replays in the worker within the budget', async ({ page }) => {
  await page.goto('/?seed=1&speed=0');
  await expect(drawing(page)).toHaveAttribute('role', 'group');
  await page.getByRole('button', { name: 'Replay a line' }).click();
  const form = page.getByRole('form', { name: 'Replay a line' });
  await form.getByRole('textbox').fill(WHOLE_RUN);
  const started = Date.now();
  await form.getByRole('button', { name: 'Play' }).click();
  await expect(page.locator('.replaying progress')).toBeVisible();
  await expect(timeline(page)).toHaveClass(/replay/, { timeout: 60_000 });
  const ms = Date.now() - started;
  test
    .info()
    .annotations.push({ type: 'twenty minutes replayed in', description: `${String(ms)} ms` });
  console.log(`A twenty-minute run replayed in ${String(ms)} ms`);
  expect(ms).toBeLessThan(REPLAY_BUDGET_MS);
  expect(await end(page)).toBeGreaterThan(19 * 60 - 60);
});
