// Working the railway from the panel, for the tests that need it in one state or another: opening
// the page on seed 1, waiting for a moment of railway time, making a lie, and the lie milestone 5
// ends on, which hides a train from the junction (e2e/lies.spec.ts, e2e/beside.spec.ts).
import { expect, type Locator, type Page } from '@playwright/test';

export const panel = (page: Page) =>
  page.getByRole('group', { name: 'Signalling panel: Demo network' });
export const signal = (page: Page, id: string) => panel(page).locator(`[data-signal="${id}"]`);
export const section = (page: Page, id: string) => panel(page).locator(`[data-section="${id}"]`);
export const log = (page: Page) => page.getByRole('region', { name: 'Log' }).locator('li');
/** A train on the panel, by its headcode. */
export const trainOf = (page: Page, headcode: string) =>
  panel(page).locator(`[data-headcode="${headcode}"]`);
export const speed = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).click();

/** Seconds of railway time since 07:00, from the clock's `hh:mm:ss`. */
export async function clock(page: Page): Promise<number> {
  const shown = (await page.getByLabel('Railway time').textContent()) ?? '';
  const [h = '0', m = '0', s = '0'] = shown.split(':');
  return (Number(h) - 7) * 3_600 + Number(m) * 60 + Number(s);
}

/**
 * Waits for the clock to reach `seconds` past 07:00, then presses `then`. Checked every 100 ms,
 * so at 16× it lands within two seconds of railway time.
 */
export async function at(page: Page, seconds: number, then: string) {
  await expect
    .poll(() => clock(page), { timeout: 90_000, intervals: [100] })
    .toBeGreaterThanOrEqual(seconds);
  await speed(page, then);
}

export async function open(page: Page, errors: string[], at: string, query = '') {
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`/?seed=1&speed=${at}${query}`);
  await expect(panel(page)).toBeVisible();
}

/** The scene at its low quality, with its probe on `window`. */
export const SCENE_QUERY = '&scene-quality=low&scene-test';

/**
 * Opens the page at `at`×, takes the railway to the moment `reach` leaves it paused at, and only
 * then lets the scene's code load. Drawing in software can hold the page up for most of a minute,
 * minutes of the railway's, so nothing here has to be pressed in time once the scene is drawing.
 */
export async function openSceneAt<T>(
  page: Page,
  errors: string[],
  at: string,
  reach: () => Promise<T>,
): Promise<T> {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/assets\/scene-[^/]*\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await open(page, errors, at, SCENE_QUERY);
  const reached = await reach();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  release();
  await expect(page.locator('.scene')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  return reached;
}

/**
 * Clicks a section `along` the way, clear of a train standing on it. A straight section's client
 * box has no height, which Playwright takes for hidden, so it's forced, at its stroke's middle.
 */
export async function clickSection(page: Page, id: string, along: number) {
  const hit = panel(page).locator(`[data-section-hit="${id}"]`);
  const box = await hit.boundingBox();
  await hit.click({
    force: true,
    position: { x: (box?.width ?? 0) * along, y: (box?.height ?? 0) / 2 },
  });
}

/** Makes a section's track circuit read clear, from its menu. */
export async function lie(page: Page, id: string, along: number) {
  await clickSection(page, id, along);
  const dialog = page.getByRole('dialog', { name: 'Section faults' });
  await dialog.getByRole('button', { name: 'Make it read clear' }).click();
  await expect(dialog).toBeHidden();
  await expect(section(page, id)).toHaveAttribute('data-lies', 'trackCircuitClear');
  await expect(
    log(page).filter({ hasText: `${id}'s track circuit lies: it reads clear` }),
  ).toHaveCount(1);
}

/**
 * Hides 1T01 from the junction, on seed 1 opened at 64×: J_T6 has a track circuit alone, which
 * lies, the train's radio is cut, and the junction's node is killed, so nothing says it's there. It
 * ends paused, at about 07:19, with 1T01 standing on J_T6: the route it came in on stays locked
 * under it for only some 12 s more.
 */
export async function hideOnTheJunction(page: Page): Promise<Locator> {
  // 1T01 runs on the single line towards J9, with authority over the junction. Its cab, hearing
  // nothing once its radio is cut, holds it some 50 s later: cut now, that's on J_T6. It slows
  // down in steps, each with over two seconds of real time in hand, since a busy machine, as CI's
  // is, presses late, and nothing brings the train back once it has gone by.
  await at(page, 820, '16×');
  await at(page, 1_040, '4×');
  await at(page, 1_082, '¼×');
  const train = trainOf(page, '1T01');
  await expect(train).toHaveAttribute('data-moving', '');

  await train.dispatchEvent('click');
  await page.getByRole('dialog', { name: 'Train radio' }).locator('[data-radio="cut"]').click();
  await expect(train).toHaveAttribute('data-radio-cut', '');
  await lie(page, 'J_T6', 0.5);
  const junction = panel(page).locator('[data-area-label="junction"]');
  const victim = (await junction.locator('.area-node').textContent()) ?? '';
  expect(victim).toMatch(/^node-\d$/);
  await page.getByRole('button', { name: `Kill ${victim}` }).click();
  await expect(junction).toHaveClass(/dark/);

  // Back on another node, the junction reads J_T6 clear, and can't hear 1T01 run onto it. Its
  // cab hears nothing, so it brakes, and stands there, hidden.
  await speed(page, '16×');
  await expect(junction.locator('.area-node')).toHaveText(/^node-\d$/, { timeout: 30_000 });
  await speed(page, '4×');
  await expect(train).toHaveAttribute('data-standing', '', { timeout: 60_000 });
  await speed(page, 'Pause');
  return train;
}
