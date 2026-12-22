import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// The built page starts the live run in a worker and draws the whole network on the panel, running
// the timetable: every section, set of points and signal of the layout, each area with the node
// that runs it, and trains by headcode, moving. Pausing stops the clock, since paused, nothing in
// the railway moves (decision 0016).

interface Named {
  readonly id: string;
}
const layout = JSON.parse(
  readFileSync(new URL('../layouts/network.json', import.meta.url), 'utf8'),
) as { sections: Named[]; points: Named[]; signals: Named[]; areas: Named[] };

/** Seconds after midnight, from the clock's `hh:mm:ss`. */
const seconds = (shown: string | null): number => {
  const [h = '0', m = '0', s = '0'] = (shown ?? '').split(':');
  return Number(h) * 3_600 + Number(m) * 60 + Number(s);
};

test('draws the whole network running the timetable, and pauses it', async ({ page }) => {
  const errors: string[] = [];
  const workers: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('worker', (worker) => workers.push(worker.url()));
  await page.goto('/?seed=1');
  await expect(page.getByLabel('Seed')).toHaveText('1');
  expect(workers).toEqual([expect.stringMatching(/worker/) as unknown]);

  // Every part of the layout is drawn.
  const panel = page.getByRole('group', { name: 'Signalling panel: Demo network' });
  await expect(panel).toBeVisible();
  const ids = async (attribute: string) => {
    const drawn = await panel.locator(`[${attribute}]`).all();
    return (await Promise.all(drawn.map((d) => d.getAttribute(attribute)))).sort();
  };
  const sorted = (items: Named[]) => items.map((x) => x.id).sort();
  expect(await ids('data-section')).toEqual(sorted(layout.sections));
  expect(await ids('data-points')).toEqual(sorted(layout.points));
  expect(await ids('data-signal')).toEqual(sorted(layout.signals));
  expect(await ids('data-area-label')).toEqual(sorted(layout.areas));

  // The clock counts from 07:00 at 4×.
  const time = page.getByLabel('Railway time');
  await expect(page.getByRole('button', { name: '4×', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect.poll(async () => seconds(await time.textContent())).toBeGreaterThan(7 * 3_600 + 4);

  // Every area has an interlocking running on a node, and the nodes say what they run.
  for (const area of layout.areas) {
    await expect(panel.locator(`[data-area-label="${area.id}"] .area-node`)).toHaveText(
      /^node-\d$/,
    );
  }
  await expect(page.getByRole('list', { name: 'Nodes' })).toContainText('node-1');

  // At 16×, trains come on and move, with their headcodes and ends of authority, and the
  // interlocking lights the track they hold.
  await page.getByRole('button', { name: '16×', exact: true }).click();
  const trains = panel.locator('[data-train]');
  await expect(trains.first()).toBeVisible({ timeout: 30_000 });
  await expect(trains.first().locator('.headcode')).toHaveText(/^\d[A-Z]\d\d$/);
  const where = async () => {
    const boxes = await trains.locator('rect.box').all();
    return (await Promise.all(boxes.map((b) => b.getAttribute('x')))).join();
  };
  const before = await where();
  await expect.poll(where, { timeout: 30_000 }).not.toBe(before);
  await expect(panel.locator('[data-authority]').first()).toBeAttached({ timeout: 30_000 });
  await expect(panel.locator('[data-light="occupied"]').first()).toBeAttached();
  await expect(panel.locator('[data-light="locked"]').first()).toBeAttached({ timeout: 30_000 });
  await expect(panel.locator('[data-lamp="proceed"]').first()).toBeAttached({ timeout: 30_000 });

  // Hovering a train says what it shows in words.
  await trains.first().hover();
  await expect(page.locator('figcaption')).toContainText(/^Train \d[A-Z]\d\d, at \d+ km\/h/);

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

// Milestone 6, T6. This project turns WebGL off, as some visitors' browsers do.
test('without WebGL, says so under the panel, which works without it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?seed=1&speed=0');
  const scene = page.locator('.scene');
  await expect(scene).toHaveAttribute('data-state', 'failed', { timeout: 30_000 });
  await expect(scene.getByRole('note')).toContainText(
    'The close-up couldn’t start here, so there’s no 3D view',
  );
  await expect(scene.locator('canvas')).toHaveCount(0);
  await expect(scene.getByRole('switch')).toHaveCount(0);
  const panel = page.getByRole('group', { name: 'Signalling panel: Demo network' });
  const above = await panel.boundingBox();
  const under = await scene.boundingBox();
  expect(under?.y).toBeGreaterThan((above?.y ?? 0) + (above?.height ?? 0));
  // There's no close-up to bring an area into, or to follow a train in, so none is offered.
  await expect(panel.locator('[data-area-label="junction"]')).not.toHaveAttribute('role');
  await expect(panel.locator('[data-in-view]')).toHaveCount(0);

  // A route sets by hand, and its signal clears.
  await page.getByRole('switch', { name: 'Dispatcher' }).click();
  await page.getByRole('button', { name: '16×', exact: true }).click();
  await expect(panel.locator('[data-area-label="single"] .area-node')).toHaveText(/^node-\d$/, {
    timeout: 30_000,
  });
  await expect(page.locator('.dispatcher:not([data-on])')).toBeAttached({ timeout: 30_000 });
  await panel.locator('[data-signal="L_S1"]').click();
  await panel.locator('[data-signal="L_S3"]').click();
  await expect(panel.locator('[data-signal="L_S1"]')).toHaveAttribute('data-lamp', 'proceed', {
    timeout: 30_000,
  });
  expect(errors).toEqual([]);
});
