import { expect, test } from '@playwright/test';
import {
  at,
  clock,
  hideOnTheJunction,
  lie,
  log,
  open,
  section,
  signal,
  speed,
  trainOf,
} from './railway.ts';

// The demo at the end of milestone 5, in Chromium: a track circuit lying under a train standing on
// the single line is caught, its section suspect and every route over it held at danger; the
// same lie on the junction, which has track circuits alone, with the train's radio cut and the
// junction's node killed, isn't, and the junction keeps a signal cleared into the section the
// train stands in. The panel draws both: the lie in the warning style, the train it hides, and
// the suspect section. On seed 1, 1T01 stands on L_T5 at L3 from about 07:03 to 07:06, waiting to
// cross, and at about 07:18:37 runs off the single line through J9 onto J_T6 and the junction.

test.describe.configure({ timeout: 150_000 });

test('a lie under a train on the single line is caught, and held at danger', async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors, '16');
  await at(page, 200, '¼×');
  await expect(trainOf(page, '1T01')).not.toHaveAttribute('data-moving');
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
  await expect(trainOf(page, '1T01')).toHaveAttribute('data-unseen', '');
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
  await open(page, errors, '64');
  // Back on another node, the junction reads J_T6 clear, and 1T01 stands there, hidden.
  const train = await hideOnTheJunction(page);
  await expect(train).toHaveAttribute('data-unseen', '');
  await expect(section(page, 'J_T6')).toHaveAttribute('data-hidden', '');
  // The junction believes J_T6 clear, locked in the route 1T01 came in on, with J9 still
  // cleared into it: a signal at proceed into a train the interlocking can't see.
  await expect(section(page, 'J_T6')).toHaveAttribute('data-light', 'locked');
  await expect(signal(page, 'J_S9')).toHaveAttribute('data-lamp', 'proceed');
  const from = await clock(page);
  await speed(page, '16×');
  await expect.poll(() => clock(page), { timeout: 60_000 }).toBeGreaterThan(from + 20);
  await expect(section(page, 'J_T6')).not.toHaveAttribute('data-suspect');
  await expect(log(page).filter({ hasText: 'J_T6 suspect' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
