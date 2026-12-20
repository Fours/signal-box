import { expect, test, type Page } from '@playwright/test';

// Working the panel in Chromium (milestone 3, T5): with the dispatcher off, a route set by clicking
// two signals clears, a conflicting one is refused with the log naming the conflict, and cancelling
// the first lets the second set; the same from the keyboard alone; with the dispatcher on, a route
// set for no train is cancelled, and the log says so; and hovering each kind of object says in
// words what the panel shows. With the dispatcher off, the single line's area, `L_*`, has no
// train in it for the first minutes of network-hour.

const panel = (page: Page) => page.getByRole('group', { name: 'Signalling panel: Demo network' });
const signal = (page: Page, id: string) => panel(page).locator(`[data-signal="${id}"]`);
const log = (page: Page) => page.getByRole('region', { name: 'Log' }).locator('li');

/** Opens the site paused, so nothing moves before the test has set the railway up. */
async function open(page: Page, errors: string[]) {
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?seed=1&speed=0');
  await expect(panel(page)).toBeVisible();
}

/** Runs at 16×, and waits for the single line's interlocking to be running. */
async function run(page: Page) {
  await page.getByRole('button', { name: '16×', exact: true }).click();
  await expect(panel(page).locator('[data-area-label="single"] .area-node')).toHaveText(
    /^node-\d$/,
    { timeout: 30_000 },
  );
}

/** Presses Tab, or Shift+Tab, until the focus is on what `selector` matches. */
async function tabTo(page: Page, selector: string, back = false) {
  for (let i = 0; i < 80; i += 1) {
    if ((await page.locator(`${selector}:focus`).count()) > 0) return;
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab');
  }
  throw new Error(`Tab never reached ${selector}`);
}

test('sets, refuses and cancels routes by clicks, with the dispatcher off', async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors);
  const dispatcher = page.getByRole('switch', { name: 'Dispatcher' });
  await expect(dispatcher).toHaveAttribute('aria-checked', 'true');
  await dispatcher.click();
  await expect(dispatcher).toHaveAttribute('aria-checked', 'false');
  await expect(log(page).first()).toContainText('Dispatcher off');
  await run(page);
  // The dispatcher's journal says so once it's running.
  await expect(page.locator('.dispatcher:not([data-on])')).toBeAttached({ timeout: 30_000 });

  // Entrance, then exit: the route sets, and its signal clears.
  await signal(page, 'L_S1').click();
  await expect(signal(page, 'L_S3')).toHaveAttribute('data-candidate', '');
  await signal(page, 'L_S3').click();
  await expect(log(page).first()).toContainText('Set L_S1-L_S3');
  await expect(signal(page, 'L_S1')).toHaveAttribute('data-lamp', 'proceed', { timeout: 30_000 });

  // The opposing route conflicts, and the log says with what.
  await signal(page, 'L_S2').click();
  await signal(page, 'L_S4').click();
  await expect(log(page).first()).toContainText('Set L_S2-L_S4 refused: conflicts with L_S1-L_S3');
  await expect(log(page).first()).toHaveClass('refused');

  // Cancelling the first, by its entrance, lets the second set.
  await signal(page, 'L_S1').click();
  const dialog = page.getByRole('dialog', { name: 'Cancel a route' });
  await expect(dialog).toContainText('Cancel route L_S1-L_S3');
  await dialog.getByRole('button', { name: 'Cancel the route' }).click();
  await expect(log(page).first()).toContainText('Cancelled L_S1-L_S3');
  await expect(signal(page, 'L_S1')).toHaveAttribute('data-lamp', 'danger');
  await signal(page, 'L_S2').click();
  await signal(page, 'L_S4').click();
  await expect(log(page).first()).toHaveText(/Set L_S2-L_S4$/);
  await expect(signal(page, 'L_S2')).toHaveAttribute('data-lamp', 'proceed', { timeout: 30_000 });

  // Hovering each kind of object says what the panel shows.
  const caption = page.locator('figcaption');
  // A straight section's box has no height, which Playwright takes for hidden, but its middle is
  // on the line.
  await panel(page).locator('[data-section="L_T9"]').hover({ force: true });
  await expect(caption).toHaveText(
    'Section L_T9, in Single line. The interlocking believes it clear. Click for its faults: its track circuit failed or lying, or something on the line.',
  );
  await panel(page).locator('[data-points="L_P2"] .hit').hover();
  await expect(caption).toHaveText(
    'Points L_P2, lying normal. Locked by route L_S2-L_S4, set normal. Click to stick or bypass their detection.',
  );
  await signal(page, 'L_S2').locator('.lamp').hover();
  await expect(caption).toHaveText(
    'Signal L2, showing proceed. Route L_S2-L_S4 is set and cleared from it.',
  );
  const train = panel(page).locator('[data-train]').first();
  await expect(train).toBeAttached({ timeout: 30_000 });
  await train.locator('.box').hover();
  await expect(caption).toHaveText(/^Train \d[A-Z]\d\d, at \d+ km\/h, with /);
  expect(errors).toEqual([]);
});

test('sets and cancels a route from the keyboard alone', async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors);
  await tabTo(page, '[role="switch"]');
  await page.keyboard.press('Space');
  await expect(log(page).first()).toContainText('Dispatcher off');
  await run(page);

  await tabTo(page, '[data-signal="L_S1"]');
  await page.keyboard.press('Enter');
  await expect(signal(page, 'L_S1')).toHaveAttribute('data-entrance', '');
  await tabTo(page, '[data-signal="L_S3"]');
  await expect(page.locator('figcaption')).toContainText('Click to set a route from L1 to here.');
  await page.keyboard.press('Enter');
  await expect(log(page).first()).toContainText('Set L_S1-L_S3');
  await expect(signal(page, 'L_S1')).toHaveAttribute('data-lamp', 'proceed', { timeout: 30_000 });

  // Back to the entrance: Enter asks, and Enter on the question's first answer cancels.
  await tabTo(page, '[data-signal="L_S1"]', true);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Cancel the route' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(log(page).first()).toContainText('Cancelled L_S1-L_S3');
  await expect(signal(page, 'L_S1')).toBeFocused();
  await expect(signal(page, 'L_S1')).toHaveAttribute('data-lamp', 'danger');
  expect(errors).toEqual([]);
});

test('with the dispatcher on, a route set for no train is cancelled, and the log says so', async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors);
  await run(page);
  // No train comes to J7 for the first minutes of the hour.
  await signal(page, 'J_S7').click();
  await signal(page, 'J_S8').click();
  await expect(log(page).filter({ hasText: /^\S+ Set J_S7-J_S8$/ })).toHaveCount(1);
  await expect(
    log(page).filter({ hasText: 'The dispatcher cancelled J_S7-J_S8: no train is coming to it' }),
  ).toHaveCount(1, { timeout: 30_000 });
  expect(errors).toEqual([]);
});
