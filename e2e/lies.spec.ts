import { expect, test, type Page } from '@playwright/test';

// The demo at the end of milestone 5, in Chromium: a track circuit lying under a train standing on
// the single line is caught, its section suspect and every route over it held at danger; the
// same lie on the junction, which has track circuits alone, with the train's radio cut and the
// junction's node killed, isn't, and the junction keeps a signal cleared into the section the
// train stands in. The panel draws both: the lie in the warning style, the train it hides, and
// the suspect section. On seed 1, 1T01 stands on L_T5 at L3 from about 07:03 to 07:06, waiting to
// cross, and at about 07:18:37 runs off the single line through J9 onto J_T6 and the junction.

test.describe.configure({ timeout: 150_000 });

const panel = (page: Page) => page.getByRole('group', { name: 'Signalling panel: Demo network' });
const signal = (page: Page, id: string) => panel(page).locator(`[data-signal="${id}"]`);
const section = (page: Page, id: string) => panel(page).locator(`[data-section="${id}"]`);
const log = (page: Page) => page.getByRole('region', { name: 'Log' }).locator('li');
const t1T01 = (page: Page) => panel(page).locator('[data-headcode="1T01"]');
const speed = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();

/** Seconds of railway time since 07:00, from the clock's `hh:mm:ss`. */
async function clock(page: Page): Promise<number> {
  const shown = (await page.getByLabel('Railway time').textContent()) ?? '';
  const [h = '0', m = '0', s = '0'] = shown.split(':');
  return (Number(h) - 7) * 3_600 + Number(m) * 60 + Number(s);
}

/**
 * Waits for the clock to reach `seconds` past 07:00, then presses `then`. Checked every 100 ms,
 * so at 16× it lands within two seconds of railway time.
 */
async function at(page: Page, seconds: number, then: string) {
  await expect
    .poll(() => clock(page), { timeout: 90_000, intervals: [100] })
    .toBeGreaterThanOrEqual(seconds);
  await speed(page, then);
}

async function open(page: Page, errors: string[], at: string) {
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`/?seed=1&speed=${at}`);
  await expect(panel(page)).toBeVisible();
}

/**
 * Clicks a section `along` the way, clear of a train standing on it. A straight section's client
 * box has no height, which Playwright takes for hidden, so it's forced, at its stroke's middle.
 */
async function clickSection(page: Page, id: string, along: number) {
  const hit = panel(page).locator(`[data-section-hit="${id}"]`);
  const box = await hit.boundingBox();
  await hit.click({
    force: true,
    position: { x: (box?.width ?? 0) * along, y: (box?.height ?? 0) / 2 },
  });
}

/** Makes a section's track circuit read clear, from its menu. */
async function lie(page: Page, id: string, along: number) {
  await clickSection(page, id, along);
  const dialog = page.getByRole('dialog', { name: 'Section faults' });
  await dialog.getByRole('button', { name: 'Make it read clear' }).click();
  await expect(dialog).toBeHidden();
  await expect(section(page, id)).toHaveAttribute('data-lies', 'trackCircuitClear');
  await expect(
    log(page).filter({ hasText: `${id}'s track circuit lies: it reads clear` }),
  ).toHaveCount(1);
}

test('a lie under a train on the single line is caught, and held at danger', async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors, '16');
  await at(page, 200, '¼×');
  await expect(t1T01(page)).not.toHaveAttribute('data-moving');
  await page.getByRole('switch', { name: 'Dispatcher' }).click();

  // 1T01 stands at L3, at L_T5's far end, so the section is clicked at its near quarter.
  await lie(page, 'L_T5', 0.25);
  await speed(page, '4×');
  // The plant still has 1T01 there, the lie hides it, and the area suspects the section: it saw
  // 1T01 enter and never saw it leave, or 1T01's report puts it there.
  await expect(section(page, 'L_T5')).toHaveAttribute('data-suspect', /^(vanished|report)$/, {
    timeout: 30_000,
  });
  await expect(section(page, 'L_T5')).toHaveAttribute('data-hidden', '');
  await expect(section(page, 'L_T5')).toHaveAttribute('data-light', 'occupied');
  await expect(t1T01(page)).toHaveAttribute('data-unseen', '');
  await expect(
    log(page).filter({ hasText: /L_T5 suspect: 1T01 (seen to enter|reports)/ }),
  ).not.toHaveCount(0);

  // A route over it, head on into 1T01, sets, and its signal stays at danger.
  await signal(page, 'L_S2').click();
  await signal(page, 'L_S4').click();
  await expect(log(page).filter({ hasText: /^.*Set L_S2-L_S4$/ })).toHaveCount(1);
  const from = await clock(page);
  await expect.poll(() => clock(page), { timeout: 60_000 }).toBeGreaterThan(from + 30);
  await expect(signal(page, 'L_S2')).toHaveAttribute('data-lamp', 'danger');
  await expect(section(page, 'L_T5')).toHaveAttribute('data-suspect', /./);
  await expect(page.locator('.incidents')).toHaveText('No incidents');
  expect(errors).toEqual([]);
});

test('the same lie on the junction, the train unheard and its node killed, is not', async ({
  page,
}) => {
  const errors: string[] = [];
  await open(page, errors, '256');
  // 1T01 runs on the single line towards J9, with authority over the junction. Its cab, hearing
  // nothing once its radio is cut, holds it some 50 s later: cut now, that's on J_T6.
  await at(page, 1_000, '16×');
  await at(page, 1_082, '¼×');
  const train = t1T01(page);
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
  await expect(train).toHaveAttribute('data-standing', '', { timeout: 60_000 });
  await expect(train).toHaveAttribute('data-unseen', '');
  await expect(section(page, 'J_T6')).toHaveAttribute('data-hidden', '');
  // The junction believes J_T6 clear, locked in the route 1T01 came in on, with J9 still
  // cleared into it: a signal at proceed into a train the interlocking can't see.
  await expect(section(page, 'J_T6')).toHaveAttribute('data-light', 'locked');
  await expect(signal(page, 'J_S9')).toHaveAttribute('data-lamp', 'proceed');
  const from = await clock(page);
  await expect.poll(() => clock(page), { timeout: 60_000 }).toBeGreaterThan(from + 20);
  await expect(section(page, 'J_T6')).not.toHaveAttribute('data-suspect');
  await expect(log(page).filter({ hasText: 'J_T6 suspect' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
