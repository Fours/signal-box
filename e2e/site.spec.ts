import { expect, test, type Page } from '@playwright/test';
import { LOCAL, SITE_HOST } from './site.ts';

// T9: every page as the deployed site serves them, the hunt page since milestone 4's T9 and
// the write-up since milestone 7's. Each names its own URL on
// signalbox.kylewillett.com for search engines and link previews. PostHog is a chunk of its own
// that neither page waits for: not among the page's scripts or preloads, but imported once the
// page is idle, after the first render (site/src/analytics.ts). Under automation it never loads,
// so the tests, here and against the live site, count no visits.

const SITE = 'https://signalbox.kylewillett.com/';
const PAGES = [
  {
    path: '/',
    url: SITE,
    ready: (page: Page) => page.getByRole('group', { name: /^Signalling panel/ }),
  },
  {
    path: '/little-railway/',
    url: `${SITE}little-railway/`,
    ready: (page: Page) => page.getByRole('group', { name: /^Signalling panel: Little Railway/ }),
  },
  {
    path: '/how-it-works/',
    url: `${SITE}how-it-works/`,
    ready: (page: Page) => page.getByRole('heading', { name: 'How Signal Box works' }),
  },
  {
    path: '/hunt/',
    url: `${SITE}hunt/`,
    ready: (page: Page) => page.getByRole('heading', { name: 'What the hunt found' }),
  },
  {
    path: '/design/',
    url: `${SITE}design/`,
    ready: (page: Page) =>
      page.getByRole('heading', { name: 'Permission that runs out', level: 1 }),
  },
];

/** Opens a page with nothing leaving the site, and returns every URL it requested. */
async function open(page: Page, path: string, ready: (page: Page) => ReturnType<Page['locator']>) {
  const requested: string[] = [];
  const offsite: string[] = [];
  await page.route(
    (url) => url.hostname !== SITE_HOST,
    async (route) => {
      offsite.push(route.request().url());
      await route.abort();
    },
  );
  page.on('request', (request) => requested.push(request.url()));
  await page.goto(path);
  await expect(ready(page)).toBeVisible();
  return { requested, offsite };
}

for (const { path, url, ready } of PAGES) {
  test(`${path} names its own URL in its canonical link and og:url`, async ({ page }) => {
    await open(page, path, ready);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', url);
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', url);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /\S/);
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute('content', /\S/);
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon.svg');
  });

  test(`${path} loads PostHog's chunk lazily, and not at all under automation`, async ({
    page,
    request,
  }) => {
    const { requested, offsite } = await open(page, path, ready);
    // Past the idle callback's 2 s timeout, when PostHog would have started.
    await page.waitForTimeout(2_500);
    expect(requested.filter((u) => u.includes('posthog'))).toEqual([]);
    expect(offsite).toEqual([]);

    // The page preloads only what it runs at once, so PostHog isn't among its scripts or preloads.
    // In the page's own words, since the e2e config has no DOM types.
    const scripts = await page.evaluate<string[]>(
      `[...document.querySelectorAll('script[src], link[rel="modulepreload"]')].map((el) => el.getAttribute('src') ?? el.getAttribute('href'))`,
    );
    expect(scripts.filter((s) => s.includes('posthog'))).toEqual([]);

    // The chunk both pages share imports it dynamically.
    const shared = scripts.find((s) => /\/assets\/browser-analytics-[\w-]+\.js$/.test(s));
    expect(shared, 'the shared analytics chunk').toBeDefined();
    const code = await (await request.get(shared ?? '')).text();
    expect(code).toMatch(/import\(`\.\/posthog-[\w-]+\.js`\)/);
    // The deployed site was built with site/.env.local, so it counts visits. Local and CI builds
    // may have no key.
    if (!LOCAL) expect(code).toContain('phc_');
  });
}

test('the panel links to each page there is to read', async ({ page }) => {
  await open(page, '/', (p) => p.getByRole('group', { name: /^Signalling panel/ }));
  const links = page.getByRole('navigation', { name: 'About Signal Box' }).getByRole('link');
  const to = await links.evaluateAll((all: { getAttribute(name: string): string }[]) =>
    all.map((a) => a.getAttribute('href')),
  );
  expect(to).toEqual(['/how-it-works/', '/hunt/', '/design/']);
});

test('the favicon is served', async ({ request }) => {
  const response = await request.get('/favicon.svg');
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain('<svg');
});
