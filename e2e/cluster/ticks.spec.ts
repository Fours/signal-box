import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { expect, test } from '@playwright/test';
import { TestRailway } from '../../test/multiprocess/harness.ts';
import { panel } from '../railway.ts';
import { panelUrl, ticksOf, type Ticks } from './cluster.ts';

// `npm run measure:ticks`: whether the plant's process keeps its ticks over half an hour of
// network-hour, with two pages open, on real processes (milestone 7, T5). No more than 1 in 1,000 may
// come over 200 ms late. It writes what it found to docs/decisions/data/, for decision 0032.
// TICKS_MINUTES makes it shorter, to try it, and then it writes nothing.
const FULL = 30;
const minutes = Number(process.env.TICKS_MINUTES ?? FULL);

test('the plant keeps its ticks with two pages open', async ({ browser }) => {
  test.setTimeout((minutes + 5) * 60_000);
  const railway = await TestRailway.create({ panel: true });
  try {
    await railway.start();
    const pages = await Promise.all([browser.newPage(), browser.newPage()]);
    for (const page of pages) {
      await page.goto(panelUrl(railway));
      await expect(panel(page)).toBeVisible();
    }
    // What came before both were open doesn't count.
    const from = railway.said('ticks').length;
    await railway.waitFor(
      `${String(minutes)} minutes of ticks`,
      () => railway.said('ticks').length >= from + 1 + minutes,
      (minutes + 3) * 60_000,
    );
    for (const page of pages) await expect(page.locator('.lost')).toHaveCount(0);
    const told = railway.said('ticks').slice(from + 1);
    const each = told.map(({ count, late, worstMs }) => ({ count, late, worstMs }) as Ticks);
    const all = ticksOf({ said: () => told } as unknown as TestRailway);
    const result = {
      date: new Date().toISOString().slice(0, 10),
      machine: cpus()[0]?.model ?? 'unknown',
      node: process.version,
      browser: `Chromium ${browser.version()}`,
      command: 'npm run measure:ticks',
      pages: pages.length,
      minutes: each.length,
      ...all,
      each,
    };
    console.log(JSON.stringify({ ...result, each: undefined }, null, 2));
    if (minutes === FULL) {
      const dir = new URL('../../docs/decisions/data/', import.meta.url);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        new URL(`0032-ticks-${result.date}.json`, dir),
        `${JSON.stringify(result, null, 2)}\n`,
      );
    }
    expect(all.late).toBeLessThanOrEqual(all.count / 1_000);
    expect(railway.problems()).toEqual([]);
  } finally {
    await railway.close();
  }
});
