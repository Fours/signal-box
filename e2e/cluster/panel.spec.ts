import { expect, test, type Browser, type Page } from '@playwright/test';
import { TestRailway } from '../../test/multiprocess/harness.ts';
import { clock, log, panel, signal, trainOf } from '../railway.ts';
import { panelUrl, ticksOf, wayTo } from './cluster.ts';

// The panel on the real cluster (milestone 7, T5), against the plant and three nodes as processes, on
// one railway from its first minute, at real time: it draws the railway and its trains run; a route
// set by hand is set, and a train takes it; the page picks up where it was once it's cut off and can
// reach the plant again; a train whose radio is cut stops, and runs on once it's restored; and with a
// node killed, its areas' signals drop to danger, the node is unreachable and then dead, and its
// areas come back on another. All the while the plant keeps its ticks.
test.describe.configure({ mode: 'serial', timeout: 180_000 });

let railway: TestRailway;
let page: Page;
const errors: string[] = [];

async function openPanel(browser: Browser, url: string): Promise<Page> {
  const opened = await browser.newPage();
  opened.on('pageerror', (error) => errors.push(error.message));
  await opened.goto(url);
  await expect(panel(opened)).toBeVisible();
  return opened;
}
const lines = (text: string | RegExp) => log(page).filter({ hasText: text });

test.beforeAll(async ({ browser }) => {
  railway = await TestRailway.create({ panel: true });
  await railway.start();
  page = await openPanel(browser, panelUrl(railway));
});
test.afterAll(async () => {
  await railway.close();
});

test('draws the railway, and its trains run', async () => {
  await expect(panel(page).locator('[data-area-label] .area-node')).toHaveText([
    /^node-\d$/,
    /^node-\d$/,
    /^node-\d$/,
  ]);
  const box = trainOf(page, '1T01').locator('rect.box');
  await expect(box).toBeAttached({ timeout: 30_000 });
  const x = await box.getAttribute('x');
  await expect.poll(() => box.getAttribute('x'), { timeout: 30_000 }).not.toBe(x);
  await expect(panel(page).locator('[data-light="occupied"]').first()).toBeAttached();

  // At real time: ten seconds of the railway's take ten.
  const from = { railway: await clock(page), real: Date.now() };
  await expect.poll(() => clock(page), { timeout: 20_000 }).toBeGreaterThan(from.railway + 10);
  const took = (Date.now() - from.real) / 1_000;
  expect(took).toBeGreaterThan(9);
  expect(took).toBeLessThan(14);

  // What a real cluster can't do isn't offered.
  for (const name of ['Pause', '1×', '4×', 'Backstage', 'Replay a line', 'Kill node-1']) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(page.locator('.timeline')).toHaveCount(0);
  await expect(page.locator('[data-node="node-2"] code')).toHaveText(
    'npm run cluster:kill -- node-2',
  );
  // It loads nothing from anywhere else.
  const origins = await page.evaluate(() =>
    performance.getEntriesByType('resource').map((r) => new URL(r.name).origin),
  );
  expect([...new Set(origins)]).toEqual([new URL(panelUrl(railway)).origin]);
});

test('sets a route by hand, which a train takes', async () => {
  await page.getByRole('switch', { name: 'Dispatcher' }).click();
  await expect(lines('Dispatcher off')).toHaveCount(1);
  // 2W00 starts from T_S4 a minute in, and with the dispatcher off, nothing else sets its route.
  await expect(signal(page, 'T_S4')).toHaveAttribute('data-lamp', 'danger');
  await signal(page, 'T_S4').click();
  await signal(page, 'L_S8').click();
  await expect(signal(page, 'T_S4')).toHaveAttribute('data-lamp', 'proceed', { timeout: 20_000 });
  await expect(trainOf(page, '2W00')).toHaveAttribute('data-moving', '', { timeout: 90_000 });
  await page.getByRole('switch', { name: 'Dispatcher' }).click();
  await expect(lines('Dispatcher on')).toHaveCount(1);
});

test('picks up where it was after the connection drops and comes back', async ({ browser }) => {
  const way = await wayTo(railway);
  const other = await openPanel(browser, way.url);
  const own = log(other);
  await expect(own.filter({ hasText: 'Dispatcher on' })).toHaveCount(1);
  // The page's own note, which a page that started over wouldn't have: the plant never had it.
  await other.evaluate(() => {
    (globalThis as { kept?: boolean }).kept = true;
  });
  const before = await own.allTextContents();

  await way.cut();
  const lost = other.locator('.lost');
  await expect(lost).toHaveText(/The railway can’t be reached. This is how it last was/);
  const stoppedAt = await clock(other);
  // Meanwhile, the railway runs on, and something is told.
  await page.getByRole('switch', { name: 'Dispatcher' }).click();
  await expect(lines('Dispatcher off')).toHaveCount(2);
  await page.getByRole('switch', { name: 'Dispatcher' }).click();
  await expect(lines('Dispatcher on')).toHaveCount(2);
  expect(await clock(other)).toBe(stoppedAt);
  await expect(panel(other)).toBeVisible();

  await way.mend();
  await expect(lost).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(() => clock(other)).toBeGreaterThan(stoppedAt);
  // Every line it had, and each one it missed, once: just what the page that was never cut off has.
  await expect(own.filter({ hasText: 'Dispatcher on' })).toHaveCount(2);
  const after = await own.allTextContents();
  for (const line of before) expect(after).toContain(line);
  await expect
    .poll(async () => {
      const [cutOff, never] = await Promise.all([
        own.allTextContents(),
        log(page).allTextContents(),
      ]);
      return cutOff.join('\n') === never.join('\n');
    })
    .toBe(true);
  expect(await other.evaluate(() => (globalThis as { kept?: boolean }).kept)).toBe(true);
  await other.close();
  await way.cut();
});

test('a train whose radio is cut stops, and runs on once it is restored', async () => {
  const train = trainOf(page, '1T01');
  await expect(train).toHaveAttribute('data-moving', '', { timeout: 90_000 });
  const press = async (action: 'cut' | 'restore') => {
    await train.dispatchEvent('click');
    const dialog = page.getByRole('dialog', { name: 'Train radio' });
    await dialog.locator(`[data-radio="${action}"]`).click();
  };
  await press('cut');
  await expect(train).toHaveAttribute('data-radio-cut', '');
  await expect(train).not.toHaveAttribute('data-moving', { timeout: 60_000 });
  await press('restore');
  await expect(train).not.toHaveAttribute('data-radio-cut');
  await expect(train).toHaveAttribute('data-moving', '', { timeout: 60_000 });
});

test("shows a killed node unreachable, then dead, and its areas' signals at danger until they're back", async () => {
  const cleared = panel(page).locator('[data-signal][data-lamp="proceed"]').first();
  await expect(cleared).toBeAttached({ timeout: 90_000 });
  const id = (await cleared.getAttribute('data-signal')) ?? '';
  // A signal stands in one area and may be another's, by the letter its name starts with.
  const area = { J: 'junction', L: 'single', T: 'terminus' }[id[0] ?? ''] ?? '';
  const label = panel(page).locator(`[data-area-label="${area}"]`);
  const victim = (await label.locator('.area-node').textContent()) ?? '';
  const node = railway.nodes.find((n) => n.name === victim);
  if (node === undefined) throw new Error(`No node ${victim}`);

  const item = page.locator(`[data-node="${victim}"]`);
  const seen = Promise.all([
    expect(signal(page, id)).toHaveAttribute('data-dropped', '', { timeout: 20_000 }),
    expect(item).toHaveClass('unreachable', { timeout: 20_000 }),
    expect(label.locator('.area-node')).toHaveText(`${victim}, unreachable`, { timeout: 20_000 }),
  ]);
  await node.kill();
  await seen;
  await expect(signal(page, id)).toHaveAttribute('data-lamp', 'danger');
  await expect(item).toHaveClass('dead', { timeout: 20_000 });
  await expect(item.locator('code')).toHaveText(`npm run cluster:start -- ${victim}`);
  await expect(label.locator('.area-node')).toHaveText(/^node-\d$/, { timeout: 30_000 });
  expect(await label.locator('.area-node').textContent()).not.toBe(victim);
  await expect(lines(`${victim} is unreachable`)).toHaveCount(1);
  await expect(lines(`${victim} is out of the cluster`)).toHaveCount(1);
  // Its lease can run out, and another node take it, before the cluster gives the node up.
  await expect(
    lines(/interlocking (moved from node-\d|failed over) to node-\d/).first(),
  ).toBeAttached();

  node.start();
  await expect(item).toHaveClass('alive', { timeout: 30_000 });
  await expect(lines(`${victim} is in the cluster again`)).toHaveCount(1);
  await expect(page.locator('.incidents')).toHaveText('No incidents');
});

test('the plant kept its ticks all the while, and nothing went wrong', async () => {
  // Stopped, it tells its last minute's too.
  expect(await railway.plant.stop()).toBe(0);
  const ticks = ticksOf(railway);
  console.log(
    `${String(ticks.count)} ticks, ${String(ticks.late)} late, worst ${String(ticks.worstMs)} ms`,
  );
  // No more than 1 in 1,000, rounded up, since this is only a minute or two of them.
  expect(ticks.count).toBeGreaterThan(600);
  expect(ticks.late).toBeLessThanOrEqual(Math.ceil(ticks.count / 1_000));
  await expect(page.locator('.lost')).toBeVisible();
  expect(errors).toEqual([]);
  expect(railway.problems()).toEqual([]);
});
