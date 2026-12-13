import { expect, test, type Page } from '@playwright/test';

// Backstage beside the panel in Chromium (milestone 3, T8): its UI isn't loaded until it's opened;
// it shows each node's actor tree, and the plant's member's; a killed node says it's dead, and one
// started again starts over; clicking an area on the panel selects its entity on the node that
// holds it, and selecting a train's entity in Backstage marks the train on the panel.

test.describe.configure({ timeout: 90_000 });

const panel = (page: Page) => page.getByRole('group', { name: 'Signalling panel: Demo network' });
const pane = (page: Page) => page.getByRole('region', { name: 'Backstage', exact: true });
const tree = (page: Page) => page.getByRole('tree', { name: 'Actors' });
const row = (page: Page, name: string) =>
  tree(page).getByRole('treeitem', { name: new RegExp(`^${name}, `) });
const system = (page: Page) => pane(page).getByLabel('System');

/** Seconds after midnight, from the clock's \`hh:mm:ss\`. */
const seconds = (shown: string | null): number => {
  const [h = '0', m = '0', s = '0'] = (shown ?? '').split(':');
  return Number(h) * 3_600 + Number(m) * 60 + Number(s);
};

/** 07:00:10, by when the cluster has spread the shards over its nodes. */
const SETTLED = 7 * 3_600 + 10;

async function open(page: Page, errors: string[], speed = 16) {
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`/?seed=1&speed=${String(speed)}`);
  await expect(panel(page)).toBeVisible();
}

async function openBackstage(page: Page) {
  await page.getByRole('button', { name: 'Backstage', exact: true }).click();
  await expect(tree(page)).toBeVisible({ timeout: 15_000 });
}

/** This node's uid, as Backstage's cluster panel shows it: new on every start. */
async function uid(page: Page): Promise<string> {
  const self = page.getByRole('row').filter({ hasText: 'this node' });
  return ((await self.textContent()) ?? '').match(/#\d+/)?.[0] ?? '';
}

test("isn't loaded until it's opened", async ({ page }) => {
  const errors: string[] = [];
  const loaded: string[] = [];
  page.on('request', (request) => {
    if (/\/assets\/ui-[^/]*\.js$/.test(request.url())) loaded.push(request.url());
  });
  await open(page, errors);
  // Long enough for anything the page loads by itself.
  await page.waitForTimeout(2_000);
  expect(loaded).toEqual([]);
  await expect(pane(page)).toHaveCount(0);

  await openBackstage(page);
  expect(loaded).toHaveLength(1);
  // Closed and opened again, it isn't loaded twice.
  await page.getByRole('button', { name: 'Backstage', exact: true }).click();
  await expect(pane(page)).toHaveCount(0);
  await openBackstage(page);
  expect(loaded).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("shows each system's tree, says a killed node is dead, and starts over", async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors);
  await openBackstage(page);
  await expect(system(page).locator('option')).toHaveText(['node-1', 'node-2', 'node-3', 'plant']);
  for (const node of ['node-1', 'node-2', 'node-3']) {
    await system(page).selectOption(node);
    await expect(page.getByRole('heading', { name: `Cluster: ${node}` })).toBeVisible();
    // Every node routes to each type, and hosts some of its shards.
    for (const type of ['area', 'train', 'dispatcher']) await expect(row(page, type)).toBeVisible();
  }
  await system(page).selectOption('plant');
  for (const type of ['field', 'cab', 'radio']) await expect(row(page, type)).toBeVisible();

  await system(page).selectOption('node-3');
  await expect(row(page, 'area')).toBeVisible();
  const before = await uid(page);
  expect(before).toMatch(/^#\d+$/);

  await page.getByRole('button', { name: 'Kill node-3' }).click();
  await expect(pane(page).getByRole('status')).toHaveText(/node-3 is dead/);
  // It shows the node as it last was.
  await expect(row(page, 'area')).toBeVisible();

  await page.getByRole('button', { name: 'Start node-3' }).click();
  await expect(pane(page).getByRole('status')).toHaveCount(0);
  await expect.poll(() => uid(page), { timeout: 30_000 }).not.toBe(before);
  await expect(row(page, 'area')).toBeVisible();
  expect(errors).toEqual([]);
});

test('clicking an area selects its entity, and selecting a train marks it', async ({ page }) => {
  const errors: string[] = [];
  await open(page, errors);
  await openBackstage(page);

  // The single line's interlocking, on whichever node holds it.
  const label = panel(page).locator('[data-area-label="single"]');
  // Once the cluster has settled: on seed 1, the shards are placed on node-1 as it starts, and
  // spread over the nodes once all three have joined, the single line moving to node-2 at
  // 07:00:03. Ten seconds of railway time is past that however fast the runner keeps up.
  await expect
    .poll(async () => seconds(await page.getByLabel('Railway time').textContent()), {
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(SETTLED);
  await expect(label.locator('.area-node')).toHaveText(/^node-\d$/);
  const holder = (await label.locator('.area-node').textContent()) ?? '';
  await panel(page)
    .getByRole('button', { name: /^Single line: .*Backstage/ })
    .click();
  await expect(system(page)).toHaveValue(holder);
  await expect(page.getByRole('region', { name: 'Details: single' })).toBeVisible();
  await expect(row(page, 'single')).toHaveAttribute('aria-selected', 'true');
  await expect(label).toHaveAttribute('data-selected', '');

  // A train running now, found in the tree of the node whose computer drives it.
  const trains = panel(page).locator('[data-train]');
  await expect(trains.first()).toBeAttached({ timeout: 30_000 });
  const ids = await Promise.all(
    (await trains.all()).map(async (t) => (await t.getAttribute('data-train')) ?? ''),
  );
  let picked: string | null = null;
  for (const node of ['node-1', 'node-2', 'node-3']) {
    await system(page).selectOption(node);
    await expect(row(page, 'train')).toBeVisible();
    for (const id of ids) {
      if ((await row(page, id).count()) === 0) continue;
      await row(page, id).click();
      picked = id;
      break;
    }
    if (picked !== null) break;
  }
  if (picked === null) throw new Error(`No node runs any of ${ids.join(', ')}`);
  await expect(page.getByRole('region', { name: `Details: ${picked}` })).toBeVisible();
  await expect(panel(page).locator(`[data-train="${picked}"]`)).toHaveAttribute(
    'data-selected',
    '',
  );
  await expect(label).not.toHaveAttribute('data-selected', '');
  expect(errors).toEqual([]);
});
