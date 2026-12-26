import { expect, test, type Page } from '@playwright/test';

// T9, on a phone (the `phone` project: 375 × 812, touch only). The panel needs a wide screen and a
// pointer, so its page shows a notice instead, and the railway's worker never starts. The notice
// links to the how-it-works page, which reads on a phone: one column, nothing wider than the
// screen, and text at a readable size (milestone 3, open question 7). So do the hunt page, whose
// "Watch it" links say the panel needs a wider screen (milestone 4, T9), and the write-up, whose
// pictures and drawing are read at a phone's width too (milestone 7, T9).

/** Every worker the page starts, and every error it throws. */
function watch(page: Page) {
  const workers: string[] = [];
  const errors: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  page.on('pageerror', (error) => errors.push(error.message));
  return { workers, errors };
}

// In the page's own words, since the e2e config has no DOM types.
/** How much wider than the screen the page is, in CSS pixels. */
const overflow = (page: Page) =>
  page.evaluate<number>('document.documentElement.scrollWidth - window.innerWidth');

/** Body text's sizes in px, and how many blocks of text reach outside the screen. */
const TEXT = `(() => {
  const text = [...document.querySelectorAll('main p, main li, main dd')];
  const blocks = [...document.querySelectorAll('main p, main li, main dd, main h2')];
  return {
    sizes: text.map((el) => Number.parseFloat(getComputedStyle(el).fontSize)),
    outside: blocks.filter((el) => {
      const box = el.getBoundingClientRect();
      return box.left < 0 || box.right > window.innerWidth;
    }).length,
  };
})()`;

test('the panel page shows the notice, starts no railway, and links to how it works', async ({
  page,
}) => {
  const seen = watch(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Signal Box', level: 1 })).toBeVisible();
  await expect(page.getByText(/needs a wider screen and a mouse/)).toBeVisible();
  await expect(page.getByRole('group', { name: /^Signalling panel/ })).toHaveCount(0);
  await expect(page.getByText('Starting the railway…')).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  // Long enough for the panel's worker to have started, had it been going to.
  await page.waitForTimeout(1_000);
  expect(seen.workers).toEqual([]);

  await page.getByRole('link', { name: 'Read how it works' }).click();
  await expect(page).toHaveURL(/\/how-it-works\/$/);
  await expect(page.getByRole('heading', { name: 'How Signal Box works' })).toBeVisible();
  expect(seen.errors).toEqual([]);
});

test('the how-it-works page reads on a phone', async ({ page }) => {
  const seen = watch(page);
  await page.goto('/how-it-works/');
  await expect(page.getByRole('heading', { name: 'How Signal Box works' })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // Body text at 16 px or more, and every paragraph inside the screen.
  const { sizes, outside } = await page.evaluate<{ sizes: number[]; outside: number }>(TEXT);
  expect(sizes.length).toBeGreaterThan(20);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(16);
  expect(outside).toBe(0);

  // The close-up's picture loads, and fits the column.
  const picture = page.getByRole('figure').getByRole('img');
  await picture.scrollIntoViewIfNeeded();
  await expect
    .poll(() => picture.evaluate((img: { naturalWidth: number }) => img.naturalWidth))
    .toBeGreaterThan(0);
  expect((await picture.boundingBox())?.width).toBeLessThanOrEqual(375);

  // The key and the glossary, and a way back to the panel.
  await expect(page.getByRole('heading', { name: 'Reading the panel' })).toBeVisible();
  await expect(page.locator('.key li')).toHaveCount(14);
  await expect(page.getByRole('heading', { name: 'Glossary' })).toBeVisible();
  await expect(page.getByRole('link', { name: '← The signalling panel' })).toHaveAttribute(
    'href',
    '/',
  );
  expect(seen.workers).toEqual([]);
  expect(seen.errors).toEqual([]);
});

test('the hunt page reads on a phone, and each "Watch it" says the panel needs a wider screen', async ({
  page,
}) => {
  const seen = watch(page);
  await page.goto('/hunt/');
  await expect(page.getByRole('heading', { name: 'What the hunt found', level: 1 })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  const { sizes, outside } = await page.evaluate<{ sizes: number[]; outside: number }>(TEXT);
  expect(sizes.length).toBeGreaterThan(100);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(16);
  expect(outside).toBe(0);

  const watches = page.locator('.watch');
  await expect(watches).toHaveCount(99);
  for (const watching of await watches.all()) {
    await expect(watching.getByRole('link', { name: 'Watch it' })).toBeVisible();
    await expect(watching).toContainText('the panel needs a wider screen');
  }
  // Followed on a phone, it lands on the notice, and starts no railway.
  await page.locator('.watch a').first().click();
  await expect(page.getByText(/needs a wider screen and a mouse/)).toBeVisible();
  await page.waitForTimeout(1_000);
  expect(seen.workers).toEqual([]);
  expect(seen.errors).toEqual([]);
});

test('the write-up reads on a phone, its tables, pictures and drawing too', async ({ page }) => {
  const seen = watch(page);
  await page.goto('/design/');
  await expect(
    page.getByRole('heading', { name: 'Permission that runs out', level: 1 }),
  ).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  const { sizes, outside } = await page.evaluate<{ sizes: number[]; outside: number }>(TEXT);
  expect(sizes.length).toBeGreaterThan(40);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(16);
  expect(outside).toBe(0);

  for (const table of await page.getByRole('table').all()) {
    const box = await table.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375);
  }
  const pictures = page.getByRole('figure').locator('img');
  expect(await pictures.count()).toBeGreaterThan(3);
  for (const picture of await pictures.all()) {
    await picture.scrollIntoViewIfNeeded();
    await expect
      .poll(() => picture.evaluate((img: { naturalWidth: number }) => img.naturalWidth))
      .toBeGreaterThan(0);
    expect((await picture.boundingBox())?.width).toBeLessThanOrEqual(375);
  }
  // The two leases: every word of the drawing inside it, and no two over each other.
  const drawing = page.getByRole('img', { name: /^Two bars on one timeline/ });
  const within = await drawing.boundingBox();
  const words = await Promise.all(
    (await drawing.locator('text').all()).map(async (text) => ({
      says: await text.textContent(),
      box: await text.boundingBox(),
    })),
  );
  expect(words.length).toBeGreaterThan(8);
  for (const [i, { says, box }] of words.entries()) {
    if (within === null || box === null) throw new Error(`No box for ${says ?? ''}`);
    expect(box.x, says ?? '').toBeGreaterThanOrEqual(within.x);
    expect(box.x + box.width, says ?? '').toBeLessThanOrEqual(within.x + within.width);
    expect(box.height, says ?? '').toBeGreaterThanOrEqual(12);
    for (const other of words.slice(i + 1)) {
      if (other.box === null) continue;
      const apart =
        box.x + box.width <= other.box.x ||
        other.box.x + other.box.width <= box.x ||
        // A line's box is taller than its letters, so lines one under the other overlap a little.
        box.y + box.height <= other.box.y + 3 ||
        other.box.y + other.box.height <= box.y + 3;
      expect(apart, `${says ?? ''} and ${other.says ?? ''}`).toBe(true);
    }
  }

  await page.locator('.watch a').first().click();
  await expect(page.getByText(/needs a wider screen and a mouse/)).toBeVisible();
  await page.waitForTimeout(1_000);
  expect(seen.workers).toEqual([]);
  expect(seen.errors).toEqual([]);
});
