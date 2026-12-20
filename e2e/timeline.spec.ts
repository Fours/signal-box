import { expect, test, type Page } from '@playwright/test';

// The timeline in Chromium (milestone 3, T7): a track circuit failed and repaired, and a node
// killed, each make a mark; clicking a mark draws the panel at that moment, paused and read only,
// with the clock at the mark's time; and back to live resumes the run where it was. On seed 1 the
// single line's interlocking runs on node-2 from 3 s.

// A few minutes of railway time at 16×.
test.describe.configure({ timeout: 120_000 });

/** The panel, worked or not: live it's a group of signals to press, in the past a picture. */
const drawing = (page: Page) => page.locator('svg[aria-label="Signalling panel: Demo network"]');
const timeline = (page: Page) => page.getByRole('region', { name: 'Timeline' });
const said = (page: Page) => timeline(page).getByLabel('Timeline time');
const mark = (page: Page, kind: string) => timeline(page).locator(`[data-mark="${kind}"]`);

/** Seconds of railway time, from the clock's `hh:mm:ss`. */
async function clock(page: Page): Promise<number> {
  const shown = (await page.getByLabel('Railway time').textContent()) ?? '';
  const [h = '0', m = '0', s = '0'] = shown.split(':');
  return Number(h) * 3_600 + Number(m) * 60 + Number(s) - 7 * 3_600;
}

/** Waits for `seconds` of railway time to pass. */
async function wait(page: Page, seconds: number) {
  const from = await clock(page);
  await expect.poll(() => clock(page), { timeout: 60_000 }).toBeGreaterThan(from + seconds);
}

async function clickSection(page: Page, id: string) {
  const hit = drawing(page).locator(`[data-section-hit="${id}"]`);
  const box = await hit.boundingBox();
  await hit.click({
    force: true,
    position: { x: (box?.width ?? 0) * 0.75, y: (box?.height ?? 0) / 2 },
  });
}

/** Clicks a mark, and checks the panel is drawn from the past at its moment. */
async function scrubTo(page: Page, kind: string) {
  const target = mark(page, kind);
  const at = Number(await target.getAttribute('data-at'));
  await target.click();
  await expect(said(page)).toContainText('Past:');
  await expect.poll(() => clock(page)).toBe(Math.floor(at / 1_000));
  await expect(drawing(page)).toHaveAttribute('role', 'img');
  await expect(page.locator('.desk.past')).toBeVisible();
}

test('clicking a mark draws the panel at that moment, and back to live resumes', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?seed=1&speed=16');
  await expect(drawing(page)).toHaveAttribute('role', 'group');
  await expect(said(page)).toHaveText('Live');
  await wait(page, 30);

  const dialog = page.getByRole('dialog', { name: 'Section faults' });
  await clickSection(page, 'J_T2');
  await dialog.getByRole('button', { name: 'Fail the track circuit' }).click();
  await expect(mark(page, 'fault')).toHaveCount(1);
  await wait(page, 20);
  await clickSection(page, 'J_T2');
  await dialog.getByRole('button', { name: 'Repair the track circuit' }).click();
  await expect(mark(page, 'cleared')).toHaveCount(1);
  await wait(page, 20);
  await page.getByRole('button', { name: 'Kill node-2' }).click();
  await expect(mark(page, 'node')).toHaveCount(1);
  // Long enough for the single line to fail over, so the live panel no longer shows it dark.
  await wait(page, 30);
  await expect(drawing(page).locator('[data-area-label="single"]')).not.toHaveClass(/dark/);

  // The failure's moment: the section's track circuit has failed.
  await scrubTo(page, 'fault');
  await expect(drawing(page).locator('[data-section="J_T2"]')).toHaveAttribute('data-failed', '');
  // The repair's: it hasn't.
  await scrubTo(page, 'cleared');
  await expect(drawing(page).locator('[data-section="J_T2"]')).not.toHaveAttribute('data-failed');
  // The kill's: node-2 is dead, and nothing runs the single line.
  await scrubTo(page, 'node');
  await expect(drawing(page).locator('[data-area-label="single"]')).toHaveClass(/dark/);
  await expect(drawing(page).locator('[data-area-label="single"]')).toContainText(
    'no interlocking running',
  );

  // Paused while looking back: the run stands still.
  const paused = page.getByRole('button', { name: 'Pause', exact: true });
  await expect(paused).toHaveAttribute('aria-pressed', 'true');

  await timeline(page).getByRole('button', { name: 'Back to live' }).click();
  await expect(said(page)).toHaveText('Live');
  await expect(drawing(page)).toHaveAttribute('role', 'group');
  await expect(page.getByRole('button', { name: '16×', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await wait(page, 10);
  await expect(page.locator('.incidents')).toHaveText('No incidents');
  expect(errors).toEqual([]);
});

// Live, the slider's thumb stays at the far end. At 1× the live end moves on by a fraction of a
// second each pace, and a range snaps its value to its steps of a second: with its max at the live
// end, the thumb sat short of it, by most of the track in the first seconds, and jumped back each
// time the clock passed a whole second.
test('live, the thumb stays at the end at 1×', async ({ page }) => {
  await page.goto('/?seed=1&speed=1');
  await expect(timeline(page).getByLabel('Scrub through the last hour')).toBeVisible();
  await expect(said(page)).toHaveText('Live');
  await wait(page, 1);
  const samples: string[] = [];
  for (let i = 0; i < 16; i += 1) {
    // In the page's own words, since the e2e config has no DOM types.
    samples.push(
      await page.evaluate<string>(
        `(() => { const el = document.querySelector('input[aria-label="Scrub through the last hour"]'); return el.value + ' of ' + el.min + ' to ' + el.max; })()`,
      ),
    );
    await page.waitForTimeout(150);
  }
  for (const sample of samples) {
    const [value, , min, , max] = sample.split(' ');
    expect(value, sample).toBe(max);
    expect(Number(max)).toBeGreaterThan(Number(min));
  }
  // The live end moved on while it watched, so the thumb was asked to keep up.
  expect(new Set(samples).size).toBeGreaterThan(1);
});
