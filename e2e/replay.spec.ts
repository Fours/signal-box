import { expect, test, type Page } from '@playwright/test';

// Replay on the panel in Chromium (milestone 4, T7). A line opened from a link runs in the worker
// and plays on the panel, read only, to its end, with a mark as each fault of its plan begins and
// ends. A planted bug's recorded run plays and stops at its violation, drawn where it happened,
// with the invariant's message in the log, and a scrub goes on past it. A line pasted into
// "Replay a line" plays the same way, and back to the live railway leaves it.

test.describe.configure({ timeout: 120_000 });

/**
 * Seed 7 of the railway's scenario, with no mix, from no commit: node-2 killed at 40 s for 10 s,
 * node-1 cut off from the rest for 8 s at 90 s, and train 0's radio cut for 20 s at 120 s, cut
 * short at 240 s. It passes. Printed by `run.replay` on the railway scenario with `mix: 'railway'`.
 */
const LINE =
  'eyJzZWVkIjo3LCJtb2RlIjoiY29udHJhY3QiLCJwbGFuIjpbeyJhdCI6NDAwMDAsImtpbGwiOiJub2RlLTIiLCJyZXN0YXJ0QWZ0ZXJNcyI6MTAwMDB9LHsiYXQiOjkwMDAwLCJwYXJ0aXRpb24iOltbIm5vZGUtMSJdLFsibm9kZS0yIiwibm9kZS0zIiwicGxhbnQiXV0sIm1zIjo4MDAwfSx7ImF0IjoxMjAwMDAsIndvcmxkIjoicmFkaW9DdXQiLCJtcyI6MjAwMDAsImRhdGEiOnsidHJhaW4iOjB9fV0sInVudGlsTXMiOjI0MDAwMCwidmVyc2lvbiI6IjEuOC4wIn0';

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
const said = (page: Page) => timeline(page).getByLabel('Timeline time');
const log = (page: Page) => page.getByRole('region', { name: 'Log' });

/** Seconds of railway time, from the clock. */
async function clock(page: Page): Promise<number> {
  return seconds((await page.getByLabel('Railway time').textContent()) ?? '');
}

/** Seconds of railway time from a time of day, `hh:mm:ss`. */
const seconds = (shown: string): number => {
  const [h = '0', m = '0', s = '0'] = shown.split(':');
  return Number(h) * 3_600 + Number(m) * 60 + Number(s) - 7 * 3_600;
};

/** The last second of railway time the timeline spans, from the time at its end. */
async function end(page: Page): Promise<number> {
  return seconds((await timeline(page).locator('.ends span').last().textContent()) ?? '');
}

test('a line from a link plays on the panel to its end, with a mark for each fault', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const opened = Date.now();
  await page.goto(`/?speed=256#replay=${LINE}`);
  await expect(timeline(page)).toHaveClass(/replay/, { timeout: 60_000 });
  const ranMs = Date.now() - opened;
  test.info().annotations.push({ type: 'replayed in', description: `${String(ranMs)} ms` });
  await expect(page.getByLabel('Seed')).toHaveText('7');
  // Read only: the panel is a picture, and the nodes can't be killed or started.
  await expect(drawing(page)).toHaveAttribute('role', 'img');
  await expect(page.getByRole('button', { name: /^Kill/ })).toHaveCount(0);
  // Three faults, each marked as it began and as it ended.
  await expect(timeline(page).locator('[data-mark="fault"]')).toHaveCount(3);
  await expect(timeline(page).locator('[data-mark="cleared"]')).toHaveCount(3);
  await expect(timeline(page).locator('[data-mark="violation"]')).toHaveCount(0);
  // It plays to its end, and stops there.
  const last = await end(page);
  await expect.poll(() => clock(page), { timeout: 60_000 }).toBe(last);
  await expect(page.getByRole('button', { name: 'Pause' })).toHaveAttribute('aria-pressed', 'true');
  await expect(log(page)).toContainText('node-2 killed');
  await expect(log(page)).toContainText('Railway fault radioCut');
  // Trains are drawn as the plant had them.
  await expect(drawing(page).locator('[data-train]').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("a planted bug's recorded run stops at its violation, drawn, and scrubs past it", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?speed=16#recorded=no-conflict-check');
  await expect(timeline(page)).toHaveClass(/replay/, { timeout: 30_000 });
  const violations = timeline(page).locator('[data-mark="violation"]');
  await expect(violations).not.toHaveCount(0);
  const first = Math.floor(Number(await violations.first().getAttribute('data-at')) / 1_000);
  // It stops at the first violation, paused.
  await expect.poll(() => clock(page), { timeout: 30_000 }).toBe(first);
  await expect(page.getByRole('button', { name: 'Pause' })).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(1_000);
  expect(await clock(page)).toBe(first);
  // Drawn where it happened: area single holds two routes that conflict, from L_S1 and L_S8.
  await expect(drawing(page).locator('[data-area-label="single"][data-violation]')).toBeVisible();
  await expect(drawing(page).locator('[data-signal="L_S1"][data-violation]')).toBeVisible();
  await expect(drawing(page).locator('[data-signal="L_S8"][data-violation]')).toBeVisible();
  await expect(log(page)).toContainText(
    'Violation: noConflictingRoutes: Area single holds L_S1-L_S3 and L_S8-L_S2 at once, which conflict',
  );
  // A scrub goes on past it, to the end of the run.
  const last = await end(page);
  await timeline(page)
    .getByRole('slider')
    .fill(String(last * 1_000));
  await expect.poll(() => clock(page)).toBe(last);
  await expect(said(page)).toContainText('Replay:');
  expect(errors).toEqual([]);
});

test('a line pasted into Replay a line plays, and back to the live railway leaves it', async ({
  page,
}) => {
  await page.goto('/?seed=1&speed=16');
  await expect(drawing(page)).toHaveAttribute('role', 'group');
  await page.getByRole('button', { name: 'Replay a line' }).click();
  const form = page.getByRole('form', { name: 'Replay a line' });
  await form.getByRole('textbox').fill(LINE);
  await form.getByRole('button', { name: 'Play' }).click();
  await expect(timeline(page)).toHaveClass(/replay/, { timeout: 60_000 });
  await expect(page).toHaveURL(/#replay=/);
  await expect(page.getByLabel('Seed')).toHaveText('7');
  await timeline(page).getByRole('button', { name: 'Back to the live railway' }).click();
  await expect(said(page)).toHaveText('Live');
  await expect(drawing(page)).toHaveAttribute('role', 'group');
  await expect(page).not.toHaveURL(/#replay=/);
  await expect(page.getByLabel('Seed')).toHaveText('1');
  // The live run moves on from where it stood.
  const from = await clock(page);
  await expect.poll(() => clock(page), { timeout: 30_000 }).toBeGreaterThan(from + 5);
  // And its own past is drawn by the live run again, not by the replay.
  await timeline(page)
    .getByRole('slider')
    .fill(String(from * 1_000));
  await expect(said(page)).toContainText('Past:');
  await expect.poll(() => clock(page)).toBeLessThanOrEqual(from + 1);
  await expect(page.getByLabel('Seed')).toHaveText('1');
});

test("a line that isn't one says so, and the live run goes on", async ({ page }) => {
  await page.goto('/?seed=1&speed=16#replay=not-a-line');
  await expect(page.getByRole('alert')).toContainText("That couldn't be replayed");
  await expect(said(page)).toHaveText('Live');
  const from = await clock(page);
  await expect.poll(() => clock(page), { timeout: 30_000 }).toBeGreaterThan(from + 5);
});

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
