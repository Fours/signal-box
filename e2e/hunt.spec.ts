import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// The /hunt/ page in Chromium (milestone 4, T9). Every "Watch it" opens the panel on its recorded
// run, which plays to its violation and stops there, with what it's about drawn as broken. A bug's run and a planted
// bug's, followed from the page, stop at their violation, drawn where it happened. The line the
// page offers to paste, u2 braking late by twice the shortest overlap, stops at the overrun on the
// code the site runs. Against the deployed site, `npm run test:e2e:live`, this is T9's check that
// every entry plays.

test.describe.configure({ timeout: 90_000 });

/** Each entry's "Watch it", as the page in the repo links it: the same page the site serves. */
const page = readFileSync(new URL('../site/hunt/index.html', import.meta.url), 'utf8');
const recorded = [...page.matchAll(/href="(\/\?speed=16#recorded=([a-z0-9-]+))"/g)].map((m) => ({
  href: m[1] ?? '',
  name: m[2] ?? '',
}));

const timeline = (p: Page) => p.getByRole('region', { name: 'Timeline' });
const log = (p: Page) => p.getByRole('region', { name: 'Log' });
const drawing = (p: Page) => p.locator('svg[aria-label="Signalling panel: Demo network"]');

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
 * Waits for the run to stop at its first violation, paused. The panel draws the last sample at or
 * before it, and the world samples each second, so the clock may read up to a second before it.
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
  const stopped = await clock(p);
  expect(stopped).toBeLessThanOrEqual(first);
  expect(stopped).toBeGreaterThanOrEqual(Math.floor(first) - 1);
}

test('lists every recorded run, with no small-screen note on a desktop', async ({ page: p }) => {
  await p.goto('/hunt/');
  await expect(p.getByRole('heading', { name: 'What the hunt found', level: 1 })).toBeVisible();
  await expect(p.locator('article.bug')).toHaveCount(recorded.length);
  expect(recorded.length).toBe(32);
  await expect(p.getByRole('link', { name: 'Watch it' })).toHaveCount(recorded.length + 1);
  await expect(p.locator('.wide').first()).toBeHidden();
});

for (const { href, name } of recorded) {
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
