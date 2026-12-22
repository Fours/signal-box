import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { at, open, panel } from './railway.ts';

// Replays, the timeline and incidents in both views (milestone 6, T7), in Chromium: the panel and the
// scene draw the same moment. A scrub draws the scene at the moment scrubbed to, read only; a
// replay line stops both where it went wrong, however fast it plays; and a recorded run that ends
// in a collision ends with the scene on it. Every recorded run's end is checked in Node
// (test/scene/incidents.test.ts), and so are two trains meeting and points moved under one, which
// no recorded run has. Drawn in software at low quality, as e2e/beside.spec.ts is.

interface Spot {
  readonly area: string;
  readonly section: string;
  readonly at: readonly [number, number];
}
/** The probe, as far as these tests read it: site/src/scene/render/scene.ts has it whole. */
interface Probe {
  info(): {
    readonly frames: number;
    readonly board: { readonly area: string | null; readonly fallen: readonly string[] } | null;
  };
  values(): {
    readonly at: number;
    readonly trains: readonly {
      readonly id: string;
      readonly speed: number;
      readonly head: Spot | null;
    }[];
    readonly obstructions: readonly Spot[];
    readonly incidents: readonly { readonly kind: string; readonly at: Spot['at'] }[];
  } | null;
  camera(): { readonly at: readonly [number, number] };
  onPage(point: readonly [number, number, number]): readonly [number, number];
}
type ProbeWindow = typeof globalThis & { signalBoxScene?: Probe };

const QUERY = '&scene-quality=low&scene-test';
const scene = (page: Page) => page.locator('.scene');
const timeline = (page: Page) => page.getByRole('region', { name: 'Timeline' });
const picture = (page: Page) => page.locator('svg[aria-label="Signalling panel: Demo network"]');
const pause = (page: Page) => page.getByRole('button', { name: 'Pause', exact: true });

/** What the scene is drawing, with frames of its own drawn since it was asked. */
async function drawn(page: Page) {
  await scene(page).scrollIntoViewIfNeeded();
  const frames = () =>
    page.evaluate(() => (globalThis as ProbeWindow).signalBoxScene?.info().frames ?? 0);
  const from = await frames();
  await expect.poll(frames, { timeout: 30_000 }).toBeGreaterThan(from + 1);
  return page.evaluate(() => {
    const probe = (globalThis as ProbeWindow).signalBoxScene;
    const values = probe?.values();
    if (probe === undefined || values == null) throw new Error('Nothing drawn');
    return { board: probe.info().board, values, camera: probe.camera() };
  });
}
const sceneAt = async (page: Page) => (await drawn(page)).values.at;

/** Every train on the panel, with the section its head is on, as it's drawn there. */
const onPanel = (page: Page) =>
  picture(page)
    .locator('[data-train]')
    .evaluateAll((trains) =>
      trains.map((t) => (t as unknown as { dataset: { train: string } }).dataset.train).sort(),
    );

const ready = (page: Page) =>
  expect(scene(page)).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });

/** When a replay's first violation is, from its mark on the timeline, in ms. */
async function violationAt(page: Page): Promise<number> {
  const marks = timeline(page).locator('[data-mark="violation"]');
  await expect(marks).not.toHaveCount(0);
  return Number(await marks.first().getAttribute('data-at'));
}

/** Whether the camera has come to within `units` of a point of the board. */
const lookingAt = (page: Page, [x, y]: Spot['at'], units: number) =>
  expect
    .poll(
      async () => {
        const { camera } = await drawn(page);
        return Math.hypot(camera.at[0] - x, camera.at[1] - y);
      },
      { timeout: 60_000 },
    )
    .toBeLessThan(units);

// A guard against a hang, not a budget, as in e2e/beside.spec.ts.
test.describe.configure({ timeout: 300_000 });

test('a scrub draws the scene at the moment scrubbed to, read only', async ({ page }) => {
  const errors: string[] = [];
  // The scene's code waits until the railway has run and stands paused, since software drawing
  // holds the page up for minutes of the railway's time.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/assets\/scene-[^/]*\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await open(page, errors, '64', QUERY);
  await at(page, 900, 'Pause');
  release();
  await ready(page);
  const live = (await drawn(page)).values;
  // Live, the panel has its signals and more to press.
  expect(await picture(page).getByRole('button').count()).toBeGreaterThan(3);

  const slider = timeline(page).getByRole('slider');
  const seen: string[] = [];
  for (const moment of [600_000, 300_000, 720_000]) {
    await slider.fill(String(moment));
    await expect.poll(() => sceneAt(page), { timeout: 60_000 }).toBeLessThanOrEqual(moment);
    await expect.poll(() => sceneAt(page), { timeout: 60_000 }).toBeGreaterThan(moment - 1_100);
    const { values } = await drawn(page);
    expect(values.trains.map((t) => t.id).sort()).toEqual(await onPanel(page));
    seen.push(JSON.stringify(values.trains.map((t) => t.head?.at)));
    // Read only: all there is to press on the panel is each area's name, for its board.
    await expect(page.locator('.desk.past')).toBeVisible();
    const names = await picture(page)
      .getByRole('button')
      .evaluateAll((all) =>
        all.map((b) =>
          (b as unknown as { getAttribute(n: string): string }).getAttribute('aria-label'),
        ),
      );
    expect(names).toHaveLength(3);
    for (const name of names) expect(name).toMatch(/Click to see it up close/);
  }
  expect(new Set(seen).size).toBe(3);

  await timeline(page).getByRole('button', { name: 'Back to live' }).click();
  await expect(panel(page)).toBeVisible();
  await expect.poll(() => sceneAt(page), { timeout: 60_000 }).toBe(live.at);
  // Looking back changed nothing: the trains are where they were left.
  expect((await drawn(page)).values.trains).toEqual(live.trains);
  expect(errors).toEqual([]);
});

test('a replay line stops both views where it went wrong, at 256× and at 4×', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // The line /hunt/ offers to paste: u2 brakes late, and passes the end of its authority.
  const hunt = readFileSync(new URL('../site/hunt/index.html', import.meta.url), 'utf8');
  const line = /href="\/\?speed=16#replay=([\w-]+)"/.exec(hunt)?.[1] ?? '';
  expect(line).not.toBe('');
  const heads: Spot[] = [];
  for (const speed of ['256', '4']) {
    // From another page, so the line is run again, not only its fragment changed.
    await page.goto('about:blank');
    await page.goto(`/?speed=${speed}${QUERY}#replay=${line}`);
    await expect(timeline(page)).toHaveClass(/replay/, { timeout: 120_000 });
    await ready(page);
    const moment = await violationAt(page);
    await expect(pause(page)).toHaveAttribute('aria-pressed', 'true', { timeout: 120_000 });
    await expect.poll(() => sceneAt(page), { timeout: 60_000 }).toBe(moment);
    await expect(picture(page).locator('[data-train="u2"][data-violation]')).toBeVisible();
    const { values, board } = await drawn(page);
    const head = values.trains.find((t) => t.id === 'u2')?.head;
    if (head == null) throw new Error('u2 is not on the railway');
    // On its board, looking at it: the camera opened there.
    await expect(scene(page)).toHaveAttribute('data-area', head.area);
    expect(board?.area).toBe(head.area);
    await lookingAt(page, head.at, 3);
    heads.push(head);
  }
  expect(heads[1]).toEqual(heads[0]);
  expect(errors).toEqual([]);
});

test('a recorded run that ends in a collision ends with the scene on it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`/?speed=256${QUERY}#recorded=obstruction-struck`);
  await expect(timeline(page)).toHaveClass(/replay/, { timeout: 60_000 });
  await ready(page);
  const moment = await violationAt(page);
  await expect.poll(() => sceneAt(page), { timeout: 120_000 }).toBe(moment);
  await expect(scene(page)).toHaveAttribute('data-area', 'junction');
  const { board, values } = await drawn(page);
  const [lies] = values.obstructions;
  if (lies === undefined) throw new Error('Nothing on the line');
  // A tree is drawn there, and the train stands with its head at it.
  expect(board).toMatchObject({ area: 'junction', fallen: ['J_T15'] });
  expect(values.incidents).toMatchObject([{ kind: 'obstructionStruck', at: lies.at }]);
  const struck = values.trains.find((t) => t.id === 'u2');
  expect(struck?.speed).toBe(0);
  expect(struck?.head?.section).toBe('J_T15');
  const [x = 0, y = 0] = struck?.head?.at ?? [];
  expect(Math.hypot(x - lies.at[0], y - lies.at[1])).toBeLessThan(1);
  await lookingAt(page, lies.at, 3);

  // Hovering it says what's there, in the panel's words. A little way along the tree, clear of the
  // train's end.
  const box = await scene(page).locator('.scene-view').boundingBox();
  const [px, py] = await page.evaluate(
    ([ox, oy]) =>
      (globalThis as ProbeWindow).signalBoxScene?.onPage([ox ?? 0, 0.8, (oy ?? 0) + 1.6]) ?? [0, 0],
    [...lies.at],
  );
  await page.mouse.move((box?.x ?? 0) + px, (box?.y ?? 0) + py);
  await expect(scene(page).locator('.scene-words')).toHaveText(
    /^Something lies on the line, \d+ m along section J_T15\. A train has struck it\.$/,
  );
  expect(errors).toEqual([]);
});
