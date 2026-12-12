import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { expect, test } from '@playwright/test';

// `npm run measure:rate`: the fastest rate the worker keeps up with, on network-hour in Chromium,
// which sets the page's top speed (decision 0016). It asks for the most the worker accepts, so the
// rate is however fast the worker can go, samples the rate the page shows every second over an
// hour of railway time, and writes what it found to docs/decisions/data/.

/** How long it samples for at most, in ms of real time. */
const MAX_REAL_MS = 240_000;
/** How much railway time it samples over, in s. */
const RAILWAY_S = 3_600;

const seconds = (shown: string | null): number => {
  const [h = '0', m = '0', s = '0'] = (shown ?? '').split(':');
  return Number(h) * 3_600 + Number(m) * 60 + Number(s);
};

test('measures the fastest rate the worker keeps up with', async ({ page, browser }) => {
  test.setTimeout(MAX_REAL_MS + 60_000);
  await page.goto('/?seed=1&speed=10000');
  const time = page.getByLabel('Railway time');
  const rate = page.getByLabel('Rate');
  await expect.poll(async () => seconds(await time.textContent())).toBeGreaterThan(7 * 3_600);
  const startedAt = seconds(await time.textContent());
  const started = Date.now();
  const samples: number[] = [];
  while (Date.now() - started < MAX_REAL_MS) {
    await page.waitForTimeout(1_000);
    samples.push(Number(await rate.textContent()));
    if (seconds(await time.textContent()) - startedAt >= RAILWAY_S) break;
  }
  const realS = (Date.now() - started) / 1_000;
  const railwayS = seconds(await time.textContent()) - startedAt;
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  const result = {
    date: new Date().toISOString().slice(0, 10),
    machine: cpus()[0]?.model ?? 'unknown',
    browser: `Chromium ${browser.version()}`,
    command: 'npm run measure:rate',
    asked: 10_000,
    railwaySeconds: railwayS,
    realSeconds: Math.round(realS * 10) / 10,
    mean: Math.round((railwayS / realS) * 10) / 10,
    min: at(0),
    p10: at(0.1),
    median: at(0.5),
    max: at(1),
    samples,
  };
  console.log(JSON.stringify({ ...result, samples: undefined }, null, 2));
  const dir = new URL('../docs/decisions/data/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    new URL(`0016-rate-${result.date}.json`, dir),
    `${JSON.stringify(result, null, 2)}\n`,
  );
  expect(samples.length).toBeGreaterThan(0);
});
