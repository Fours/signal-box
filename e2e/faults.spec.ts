import { expect, test, type Page } from '@playwright/test';

// Faults on the panel in Chromium (milestone 3, T6): killing a node greys its areas and drops their
// signals, and they come back on another node, with the log saying where; a train whose radio is
// cut stops, and restored, starts again, at a berth and between berths; a failed track circuit
// flashes and holds the train behind it, and repaired, it goes on; and one failing ahead of a
// running train stops it (milestone 5, T6). After each, the run carries on, and the plant records no
// incident. On seed 1, 1T01 is the first train of the hour: it runs from J1 over the junction onto
// the single line, and with the dispatcher off, waits at J1.

// Each runs several minutes of railway time, some of it at 1×.
test.describe.configure({ timeout: 120_000 });

const panel = (page: Page) => page.getByRole('group', { name: 'Signalling panel: Demo network' });
const signal = (page: Page, id: string) => panel(page).locator(`[data-signal="${id}"]`);
const log = (page: Page) => page.getByRole('region', { name: 'Log' }).locator('li');
const t1T01 = (page: Page) => panel(page).locator('[data-headcode="1T01"]');
const speed = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();

/** Seconds of railway time, from the clock's `hh:mm:ss`. */
async function clock(page: Page): Promise<number> {
  const shown = (await page.getByLabel('Railway time').textContent()) ?? '';
  const [h = '0', m = '0', s = '0'] = shown.split(':');
  return Number(h) * 3_600 + Number(m) * 60 + Number(s);
}

/** Waits for `seconds` of railway time to pass. */
async function wait(page: Page, seconds: number) {
  const from = await clock(page);
  await expect.poll(() => clock(page), { timeout: 60_000 }).toBeGreaterThan(from + seconds);
}

async function open(page: Page, errors: string[], at = 'speed=16') {
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`/?seed=1&${at}`);
  await expect(panel(page)).toBeVisible();
}

async function dispatcherOff(page: Page) {
  await page.getByRole('switch', { name: 'Dispatcher' }).click();
  await expect(log(page).filter({ hasText: 'Dispatcher off' })).toHaveCount(1);
}

/** The run carries on, at 16×: the clock moves, a train moves, and the plant has no incident. */
async function carriesOn(page: Page, errors: string[]) {
  await speed(page, '16×');
  await wait(page, 60);
  await expect(panel(page).locator('[data-train][data-moving]').first()).toBeAttached({
    timeout: 30_000,
  });
  await expect(page.locator('.incidents')).toHaveText('No incidents');
  expect(errors).toEqual([]);
}

/**
 * Clicks a section `along` the way, by default three quarters, past a train waiting at the signal
 * before it.
 * A straight section's client box has no height, which Playwright takes for hidden, so it's
 * forced, at the middle of its stroke.
 */
async function clickSection(page: Page, id: string, along = 0.75) {
  const hit = panel(page).locator(`[data-section-hit="${id}"]`);
  const box = await hit.boundingBox();
  await hit.click({
    force: true,
    position: { x: (box?.width ?? 0) * along, y: (box?.height ?? 0) / 2 },
  });
}

/** Opens a train's radio popover. It moves, so it's clicked where it is, not waited on to stand. */
async function radio(page: Page, train: ReturnType<typeof t1T01>, action: 'cut' | 'restore') {
  await train.dispatchEvent('click');
  const dialog = page.getByRole('dialog', { name: 'Train radio' });
  await dialog.locator(`[data-radio="${action}"]`).click();
  await expect(dialog).toBeHidden();
}

test('killing a node greys its area and drops its signals, until it fails over', async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  // The single line has a route cleared for 1T01 before long.
  const cleared = panel(page).locator('[data-signal^="L_"][data-lamp="proceed"]').first();
  await expect(cleared).toBeAttached({ timeout: 30_000 });
  const label = panel(page).locator('[data-area-label="single"]');
  const victim = (await label.locator('.area-node').textContent()) ?? '';
  expect(victim).toMatch(/^node-\d$/);
  const id = (await cleared.getAttribute('data-signal')) ?? '';

  // At 1×, so the minute or so the area is dark is seconds long to watch.
  await speed(page, '1×');
  await page.getByRole('button', { name: `Kill ${victim}` }).click();
  await expect(log(page).filter({ hasText: new RegExp(`${victim} killed$`) })).toHaveCount(1);
  await expect(label).toHaveClass(/dark/);
  await expect(label.locator('.area-node')).toHaveText('no interlocking running');
  // Its signals drop to danger once the field stops hearing from it, the one it had cleared
  // ringed, as its journal still says proceed.
  await expect(signal(page, id)).toHaveAttribute('data-dropped', '', { timeout: 10_000 });
  await expect(signal(page, id)).toHaveAttribute('data-lamp', 'danger');
  await expect(panel(page).locator('[data-signal^="L_"][data-lamp="proceed"]')).toHaveCount(0);
  await expect(page.locator(`[data-node="${victim}"]`)).toContainText('dead');

  // Back on another node, with the log saying which.
  await expect(label.locator('.area-node')).toHaveText(/^node-\d$/, { timeout: 30_000 });
  const other = (await label.locator('.area-node').textContent()) ?? '';
  expect(other).not.toBe(victim);
  await expect(label).not.toHaveClass(/dark/);
  await expect(
    log(page).filter({ hasText: `Single line's interlocking went down with ${victim}` }),
  ).toHaveCount(1);
  await expect(
    log(page).filter({ hasText: `Single line's interlocking failed over to ${other}` }),
  ).toHaveCount(1);

  // Started again, it joins the cluster.
  await page.getByRole('button', { name: `Start ${victim}` }).click();
  await expect(log(page).filter({ hasText: `${victim} started` })).toHaveCount(1);
  await expect(page.locator(`[data-node="${victim}"]`)).not.toContainText('dead');
  await carriesOn(page, errors);
});

test('a train at a berth with its radio cut stays, and restored, starts', async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors, 'speed=0');
  await dispatcherOff(page);
  await speed(page, '16×');
  // 1T01 waits at J1, on its berth, J_T1.
  const train = t1T01(page);
  await expect(train).toBeAttached({ timeout: 30_000 });
  await wait(page, 30);
  await expect(train).not.toHaveAttribute('data-moving');

  await radio(page, train, 'cut');
  await expect(train).toHaveAttribute('data-radio-cut', '');
  await expect(train.locator('[data-aerial-cut]')).toBeAttached();
  await expect(log(page).filter({ hasText: /1T01's radio cut$/ })).toHaveCount(1);
  // Its route set and cleared, it can't hear its authority, so it stays.
  await signal(page, 'J_S1').click();
  await signal(page, 'J_S2').click();
  await expect(signal(page, 'J_S1')).toHaveAttribute('data-lamp', 'proceed', { timeout: 30_000 });
  await wait(page, 60);
  await expect(train).not.toHaveAttribute('data-moving');

  await radio(page, train, 'restore');
  await expect(train).not.toHaveAttribute('data-radio-cut');
  await expect(train).toHaveAttribute('data-moving', '', { timeout: 30_000 });
  await page.getByRole('switch', { name: 'Dispatcher' }).click();
  await carriesOn(page, errors);
});

test('a running train with its radio cut stops between berths, and restored, starts', async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  const train = t1T01(page);
  await expect(train).toHaveAttribute('data-moving', '', { timeout: 30_000 });
  await radio(page, train, 'cut');
  // It brakes to a stand with no authority: its last ran out before it reached the end of it.
  await expect(train).toHaveAttribute('data-standing', '', { timeout: 30_000 });
  await expect(train).toHaveClass(/standing/);
  await expect(train).not.toHaveAttribute('data-moving');

  await radio(page, train, 'restore');
  // It registers on the approach it stands on, and goes on.
  await expect(train).toHaveAttribute('data-moving', '', { timeout: 30_000 });
  await expect(train).not.toHaveAttribute('data-standing');
  await carriesOn(page, errors);
});

test('a failed track circuit flashes and holds the train behind it, and repaired, it goes', async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors, 'speed=0');
  await dispatcherOff(page);
  await speed(page, '16×');
  const train = t1T01(page);
  await expect(train).toBeAttached({ timeout: 30_000 });

  // J_T2, just past J1, fails: it reports occupied with nothing on it, and flashes.
  await clickSection(page, 'J_T2');
  const dialog = page.getByRole('dialog', { name: 'Section faults' });
  await dialog.getByRole('button', { name: 'Fail the track circuit' }).click();
  const section = panel(page).locator('[data-section="J_T2"]');
  await expect(section).toHaveAttribute('data-failed', '');
  await expect(section).toHaveClass(/failed/);
  await expect(section).toHaveAttribute('data-light', 'occupied', { timeout: 30_000 });
  // Not always the newest line: its axle counter still reads clear, so the junction soon says the two
  // disagree.
  await expect(log(page).filter({ hasText: /J_T2's track circuit failed$/ })).toHaveCount(1);

  // The route over it sets, but its signal stays at danger, and 1T01 waits behind it.
  await signal(page, 'J_S1').click();
  await signal(page, 'J_S2').click();
  await expect(log(page).filter({ hasText: /Set J_S1-J_S2$/ })).toHaveCount(1);
  await wait(page, 60);
  await expect(signal(page, 'J_S1')).toHaveAttribute('data-lamp', 'danger');
  await expect(train).not.toHaveAttribute('data-moving');

  // Repaired, the signal clears, and 1T01 goes.
  await clickSection(page, 'J_T2');
  await dialog.getByRole('button', { name: 'Repair the track circuit' }).click();
  await expect(section).not.toHaveAttribute('data-failed');
  await expect(signal(page, 'J_S1')).toHaveAttribute('data-lamp', 'proceed', { timeout: 30_000 });
  await expect(train).toHaveAttribute('data-moving', '', { timeout: 30_000 });
  await page.getByRole('switch', { name: 'Dispatcher' }).click();
  await carriesOn(page, errors);
});

test('a track circuit failing ahead of a running train stops it short, and repaired, it goes (milestone 5, T6)', async ({
  page,
}) => {
  // Milestone 3's case: before the emergency stop, the train ran on into a section of its route
  // that had gone occupied, on the authority it held (decision 0025).
  const errors: string[] = [];
  await open(page, errors);
  const train = t1T01(page);
  // The single line gives 1T01 authority to L3, over L_T3, as it sets off from J1, well before it
  // reaches the line.
  await expect(train).toHaveAttribute('aria-label', /with authority to signal L3\b/, {
    timeout: 60_000,
  });
  await speed(page, '1×');
  const lt3 = panel(page).locator('[data-section="L_T3"]');
  await expect(lt3.locator('title')).toContainText(/Locked in route .*L_S1-L_S3/);
  await expect(train).toHaveAttribute('data-moving', '');

  await clickSection(page, 'L_T3', 0.5);
  const dialog = page.getByRole('dialog', { name: 'Section faults' });
  await dialog.getByRole('button', { name: 'Fail the track circuit' }).click();
  await expect(lt3).toHaveAttribute('data-failed', '');
  // 1T01 brakes at once, its cab showing no authority, and stands, far short of L_T3, for as long
  // as L_T3 is failed: the stop is renewed while the single line hears it (decision 0025).
  await speed(page, '16×');
  await expect(train).toHaveAttribute('data-standing', '', { timeout: 30_000 });
  await wait(page, 60);
  await expect(train).toHaveAttribute('data-standing', '');
  await expect(lt3.locator('title')).toContainText('The plant has nothing on it.');

  // Repaired, it goes on.
  await clickSection(page, 'L_T3', 0.5);
  await dialog.getByRole('button', { name: 'Repair the track circuit' }).click();
  await expect(lt3).not.toHaveAttribute('data-failed');
  await expect(train).toHaveAttribute('aria-label', /with authority to signal L3\b/, {
    timeout: 30_000,
  });
  await expect(train).toHaveAttribute('data-moving', '', { timeout: 30_000 });
  await carriesOn(page, errors);
});
