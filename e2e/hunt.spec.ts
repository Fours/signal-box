import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// The /hunt/ page in Chromium (milestone 4, T9). Every "Watch it" opens the panel on its recorded
// run, which plays to its violation and stops there, with what it's about drawn as broken. A bug's run and a planted
// bug's, followed from the page, stop at their violation, drawn where it happened. The line the
// page offers to paste, u2 braking late by twice the shortest overlap, stops at the overrun on the
// code the site runs. Against the deployed site, `npm run test:e2e:live`, this is T9's check that
// every entry plays.
//
// Milestone 5, T9: "Wrong-side failures". Each baseline lie's run again on the fixed code plays to
// its end with nothing broken, and draws what the fix did. Each limit's run stops at its violation,
// and the log says the site's invariants expect it, and why.

test.describe.configure({ timeout: 90_000 });

/** Each entry's "Watch it", as the page in the repo links it: the same page the site serves. */
const page = readFileSync(new URL('../site/hunt/index.html', import.meta.url), 'utf8');
const recorded = [
  ...page.matchAll(/href="(\/(?:little-railway\/)?\?speed=16#recorded=([a-z0-9-]+))"/g),
].map((m) => ({
  href: m[1] ?? '',
  name: m[2] ?? '',
}));

/** The names of the runs in one of milestone 5's folders, from its index. */
const namesIn = (folder: string): Set<string> =>
  new Set(
    (
      JSON.parse(
        readFileSync(
          new URL(`../docs/decisions/data/${folder}/index.json`, import.meta.url),
          'utf8',
        ),
      ) as { name: string }[]
    ).map((e) => e.name),
  );
const after = namesIn('0026-after');
// With Little Railway's run of one, which is among its bugs' (milestone 7, T1).
const limits = namesIn('0026-limits').add('tree-cleared-by-report');

/** What each run again on the fixed code draws once it has played. */
const fixed: Record<string, string> = {
  'track-circuit-clear-unnoticed-after': '[data-section="L_T5"][data-suspect]',
  'detection-stuck-unnoticed-after': '[data-points="T_P4"][data-out-of-correspondence]',
  'obstruction-struck-after': '[data-train="u2"][data-emergency]',
  'detection-stuck-authority-after': '[data-points="L_P3"][data-hidden]',
};

const timeline = (p: Page) => p.getByRole('region', { name: 'Timeline' });
const log = (p: Page) => p.getByRole('region', { name: 'Log' });
const drawing = (p: Page) =>
  p.locator(
    `svg[aria-label="Signalling panel: ${p.url().includes('/little-railway/') ? 'Little Railway' : 'Demo network'}"]`,
  );

/** Seconds of railway time, from the clock. */
async function clock(p: Page): Promise<number> {
  const [h = '0', m = '0', s = '0'] = ((await p.getByLabel('Railway time').textContent()) ?? '')
    .split(':')
    .map(String);
  return Number(h) * 3_600 + Number(m) * 60 + Number(s) - 7 * 3_600;
}

/** Follows the "Watch it" in the entry `id`, at 256× so the test needn't wait at 16×. */
async function watch(p: Page, id: string) {
  await p.goto('/hunt/');
  const link = p.locator(`#${id} .watch a`);
  await expect(link).toHaveText('Watch it');
  const href = (await link.getAttribute('href')) ?? '';
  expect(href).toMatch(/^\/\?speed=16#/);
  await link.click();
  await expect(timeline(p)).toHaveClass(/replay/, { timeout: 60_000 });
  await p.goto(href.replace('speed=16', 'speed=256'));
  await expect(timeline(p)).toHaveClass(/replay/, { timeout: 60_000 });
}

/**
 * Waits for the run to stop at its first violation, paused, drawn at that very moment, though the
 * run is sampled each second (milestone 6, T7).
 */
async function stopsAtViolation(p: Page): Promise<void> {
  const violations = timeline(p).locator('[data-mark="violation"]');
  await expect(violations).not.toHaveCount(0);
  const first = Number(await violations.first().getAttribute('data-at')) / 1_000;
  await expect(p.getByRole('button', { name: 'Pause', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
    {
      timeout: 30_000,
    },
  );
  // Paused, the page still draws the last view it asked for when that comes.
  await expect.poll(() => clock(p)).toBe(Math.floor(first));
}

test('lists every recorded run, with no small-screen note on a desktop', async ({ page: p }) => {
  await p.goto('/hunt/');
  await expect(p.getByRole('heading', { name: 'What the hunt found', level: 1 })).toBeVisible();
  await expect(p.locator('article.bug')).toHaveCount(recorded.length);
  expect(recorded.length).toBe(98);
  expect(Object.keys(fixed).sort()).toEqual([...after].sort());
  await expect(p.getByRole('link', { name: 'Watch it' })).toHaveCount(recorded.length + 1);
  await expect(p.locator('.wide').first()).toBeHidden();
});

/** Waits for the run to stop at its end, paused, with no violation. */
async function stopsAtEnd(p: Page): Promise<void> {
  await expect(p.getByRole('button', { name: 'Pause', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 60_000 },
  );
  await expect(timeline(p).locator('[data-mark="violation"]')).toHaveCount(0);
  await expect(drawing(p).locator('[data-violation]')).toHaveCount(0);
}

for (const { href, name } of recorded.filter((r) => after.has(r.name))) {
  test(`${name}'s "Watch it" plays its run on the fixed code to its end, nothing broken`, async ({
    page: p,
  }) => {
    const errors: string[] = [];
    p.on('pageerror', (error) => errors.push(error.message));
    await p.goto(href.replace('speed=16', 'speed=256'));
    await expect(timeline(p)).toHaveClass(/replay/, { timeout: 60_000 });
    await expect(log(p)).toContainText(`Playing the recorded run ${name}`);
    await stopsAtEnd(p);
    await expect(drawing(p).locator(fixed[name] ?? 'nothing')).not.toHaveCount(0);
    await expect(log(p)).not.toContainText('Violation: ');
    await expect(log(p)).not.toContainText("didn't happen here");
    expect(errors).toEqual([]);
  });
}

for (const { href, name } of recorded.filter((r) => !after.has(r.name))) {
  test(`${name}'s "Watch it" plays its recorded run to its violation, drawn`, async ({
    page: p,
  }) => {
    const errors: string[] = [];
    p.on('pageerror', (error) => errors.push(error.message));
    await p.goto(href.replace('speed=16', 'speed=256'));
    await expect(timeline(p)).toHaveClass(/replay/, { timeout: 60_000 });
    await expect(log(p)).toContainText(`Playing the recorded run ${name}`);
    await expect(drawing(p)).toHaveAttribute('role', 'img');
    await stopsAtViolation(p);
    // A section is a line, which Playwright counts as hidden, having no height: counted instead.
    await expect(drawing(p).locator('[data-violation]')).not.toHaveCount(0);
    await expect(log(p)).toContainText('Violation: ');
    if (limits.has(name)) {
      await expect(log(p)).toContainText("The site's invariants expect this one: ");
      await expect(log(p)).not.toContainText("didn't happen here");
    }
    expect(errors).toEqual([]);
  });
}

test("a bug's run, followed from the page, stops at its violation, drawn", async ({ page: p }) => {
  await watch(p, 'blank-cab');
  await stopsAtViolation(p);
  await expect(drawing(p).locator('[data-train="u2"][data-violation]')).toBeVisible();
  await expect(log(p)).toContainText(
    'Violation: noOverrun: Train u2 moved with no authority on its cab',
  );
});

test("a planted bug's run, followed from the page, stops at its violation", async ({ page: p }) => {
  await watch(p, 'clears-on-occupied');
  await stopsAtViolation(p);
  await expect(drawing(p).locator('[data-train="b1"][data-violation]')).toBeVisible();
  await expect(log(p)).toContainText('Violation: noUnsafeAuthority: Train b1');
});

test('the line to paste stops at the overrun on the code the site runs', async ({ page: p }) => {
  await p.goto('/hunt/');
  const line = (await p.locator('.line code').textContent())?.trim() ?? '';
  expect(line).not.toBe('');
  await p.goto('/?speed=256');
  await expect(drawing(p)).toHaveAttribute('role', 'group');
  await p.getByRole('button', { name: 'Replay a line' }).click();
  const form = p.getByRole('form', { name: 'Replay a line' });
  await form.getByRole('textbox').fill(line);
  await form.getByRole('button', { name: 'Play' }).click();
  await expect(timeline(p)).toHaveClass(/replay/, { timeout: 60_000 });
  await expect(p.getByLabel('Seed')).toHaveText('1');
  await stopsAtViolation(p);
  await expect(drawing(p).locator('[data-train="u2"][data-violation]')).toBeVisible();
  await expect(log(p)).toContainText(
    'Violation: noOverrun: Train u2 passed the end of its authority, signal L_S8',
  );
  await expect(p.locator('.replay-notice')).toHaveCount(0);
});
