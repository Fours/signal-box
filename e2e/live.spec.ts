import { expect, test } from '@playwright/test';

// T1: the built page starts the live run in a worker. The clock moves, trains run, and pausing
// stops the clock, since paused, nothing in the railway moves (decision 0016).

/** Seconds after midnight, from the clock's `hh:mm:ss`. */
const seconds = (shown: string | null): number => {
  const [h = '0', m = '0', s = '0'] = (shown ?? '').split(':');
  return Number(h) * 3_600 + Number(m) * 60 + Number(s);
};

test('runs the railway in a worker, and pauses it', async ({ page }) => {
  const errors: string[] = [];
  const workers: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('worker', (worker) => workers.push(worker.url()));
  await page.goto('/?seed=1');
  await expect(page.getByLabel('Seed')).toHaveText('1');
  expect(workers).toEqual([expect.stringMatching(/worker/) as unknown]);

  // The clock counts from 07:00 at 4×.
  const time = page.getByLabel('Railway time');
  await expect(page.getByRole('button', { name: '4×', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect.poll(async () => seconds(await time.textContent())).toBeGreaterThan(7 * 3_600 + 4);

  // At 16×, the trains get going.
  await page.getByRole('button', { name: '16×', exact: true }).click();
  await expect(page.getByRole('button', { name: '16×', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const trains = page.getByRole('table', { name: 'Trains' });
  await expect(trains.locator('tbody tr').first()).toBeVisible();
  await expect
    .poll(
      async () => Math.max(0, ...(await trains.locator('tbody td').allTextContents()).map(Number)),
      {
        timeout: 30_000,
      },
    )
    .toBeGreaterThan(0);

  // Paused, the clock stops, and the rate falls to 0.
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByLabel('Rate')).toHaveText('0.0');
  const paused = await time.textContent();
  await page.waitForTimeout(1_500);
  await expect(time).toHaveText(paused ?? '');

  // At 1× it goes on.
  await page.getByRole('button', { name: '1×', exact: true }).click();
  await expect.poll(async () => seconds(await time.textContent())).toBeGreaterThan(seconds(paused));
  expect(errors).toEqual([]);
});
