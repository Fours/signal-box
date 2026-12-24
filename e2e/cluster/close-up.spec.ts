import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { TestRailway } from '../../test/multiprocess/harness.ts';
import { panel } from '../railway.ts';
import { panelUrl } from './cluster.ts';

// The 3D close-up on the real cluster (milestone 7, T5): it draws the same train the panel does, in
// the area where the panel has it. Drawn in SwiftShader, at the scene's low quality, as the site's
// scene tests are (e2e/scene.spec.ts).
test.setTimeout(240_000);

type Point = readonly [number, number];
/** What the page draws at one moment, on the panel and on the close-up's board. */
interface Seen {
  /** How much the close-up's picture varies: next to nothing if it's an empty frame. */
  readonly spread: number;
  readonly board: {
    readonly area: string | null;
    readonly trains: readonly {
      readonly id: string;
      readonly cars: number;
      readonly display: string;
    }[];
  };
  readonly sections: readonly { readonly id: string; readonly points: readonly Point[] }[];
  readonly trains: readonly {
    readonly id: string;
    readonly headcode: string;
    readonly at: Point;
  }[];
}

/** Run in the page, all at once, so both are of the same moment. Text, since no test has DOM types. */
const LOOK = `(() => {
  const probe = window.signalBoxScene;
  if (probe === undefined || probe.info().board === null) return null;
  const all = (selector) => [...document.querySelectorAll('.panel ' + selector)];
  const { spread } = probe.snapshot();
  return {
    spread,
    board: probe.info().board,
    sections: all('polyline[data-section]').map((line) => ({
      id: line.dataset.section,
      points: [...line.points].map((p) => [p.x, p.y]),
    })),
    trains: all('[data-train]').map((train) => {
      const { x, y, width, height } = train.querySelector('rect.box').getBBox();
      const { id = train.dataset.train, headcode } = train.dataset;
      return { id, headcode, at: [x + width / 2, y + height / 2] };
    }),
  };
})()`;

/** How far a point is from a line. */
function distance([x, y]: Point, line: readonly Point[]): number {
  const aways = line.slice(1).map(([bx, by], i) => {
    const [ax, ay] = line[i] ?? [bx, by];
    const length = (bx - ax) ** 2 + (by - ay) ** 2;
    const along = length === 0 ? 0 : ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length;
    const t = Math.min(1, Math.max(0, along));
    return Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y);
  });
  return Math.min(...aways);
}

const network = JSON.parse(
  readFileSync(new URL('../../layouts/network.json', import.meta.url), 'utf8'),
) as { readonly sections: readonly { readonly id: string; readonly area: string }[] };
const areas = Object.fromEntries(network.sections.map((s) => [s.id, s.area]));

let railway: TestRailway;
test.beforeAll(async () => {
  railway = await TestRailway.create({ panel: true });
  await railway.start();
});
test.afterAll(async () => {
  await railway.close();
});

test('the close-up draws the same train where the panel does', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${panelUrl(railway)}?scene-quality=low&scene-test`);
  await expect(panel(page).locator('[data-train]').first()).toBeAttached({ timeout: 30_000 });
  await expect(page.locator('.scene')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  await page.locator('.scene').scrollIntoViewIfNeeded();
  await expect(panel(page).locator('[data-in-view]')).toHaveAttribute(
    'data-area-label',
    'junction',
  );

  const look = async () => {
    const seen = await page.evaluate<Seen | null>(LOOK);
    if (seen === null) return null;
    const near = (at: Point) =>
      seen.sections
        .map(({ id, points }) => ({ id, away: distance(at, points) }))
        .reduce((best, s) => (s.away < best.away ? s : best)).id;
    const { board } = seen;
    return {
      spread: seen.spread,
      area: board.area,
      panel: seen.trains
        .filter((t) => areas[near(t.at)] === board.area)
        .map((t) => `${t.id} ${t.headcode}`),
      scene: board.trains.filter((t) => t.cars > 0).map((t) => `${t.id} ${t.display}`),
    };
  };
  let last: Awaited<ReturnType<typeof look>> = null;
  await expect
    .poll(
      async () => {
        last = await look();
        return last !== null && last.panel.length > 0 && last.panel.join() === last.scene.join();
      },
      { timeout: 90_000, message: 'the same trains on the panel and in the close-up' },
    )
    .toBe(true);
  console.log(JSON.stringify(last));
  expect((last as { readonly spread: number } | null)?.spread).toBeGreaterThan(8);
  expect(errors).toEqual([]);
});
