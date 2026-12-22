import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { UNIT_TRIANGLES, signatureOf, unitOf } from '../site/src/scene/model/unit.ts';

// The 3D close-up under the panel (milestone 6, T2, T3). The page draws the panel first, and only
// then loads the scene's chunk, with Three.js in it, which draws a board. Building and dropping a
// board leaves nothing behind on the GPU, by the renderer's own counts, and a board drawn from the
// same seed, with the scene's own time held, gives the same picture every time. This project draws
// in SwiftShader, at the scene's low quality, so it checks what the scene drew, never how fast
// (playwright.config.ts). `?scene-test` hangs the scene's probe on `window`. Each area's board,
// laid out in the layout's scene block and sent sampled in the worker's `ready`, draws its whole
// track: every section the area has, its points and its signals. And it draws the railway as the
// adapter says, from the views (T4): each train's cars on the board, its lights, the blades and the
// lamps. Its trains are units built from their ids, the same on every board and every time, with
// their headcodes in their displays, standing still, wheels and all, while paused (T5). An area's
// board is kept once built, the few real lights light what's nearest the camera, and each board at
// full quality, with as many units as a board ever holds, draws no more triangles than Little
// Railway's table.

/** What the probe in site/src/scene/render/scene.ts says. */
interface Info {
  readonly geometries: number;
  readonly textures: number;
  readonly programs: number;
  readonly triangles: number;
  readonly calls: number;
  readonly frames: number;
  readonly board: {
    readonly area: string | null;
    readonly sections: readonly (readonly [string, number])[];
    readonly points: number;
    readonly signals: number;
    readonly trains: readonly {
      readonly id: string;
      readonly cars: number;
      readonly head: boolean;
      readonly tail: boolean;
      readonly signature: string;
      readonly display: string;
      readonly turn: number;
    }[];
    readonly blades: Readonly<Record<string, number>>;
    readonly lamps: Readonly<Record<string, string>>;
    readonly count: Count;
  } | null;
  readonly lights: number;
  readonly lightSpots: number;
  readonly shadow: { readonly width: number; readonly height: number };
  readonly kept: readonly { readonly area: string; readonly bytes: number }[];
  readonly builds: number;
}
interface Count {
  readonly triangles: number;
  readonly shadows: number;
  readonly units: number;
}
/** What the adapter in site/src/scene/model/ said to draw, as far as these tests read it. */
interface Spot {
  readonly area: string;
}
interface Values {
  readonly trains: readonly {
    readonly id: string;
    readonly headcode: string;
    readonly length: number;
    readonly wheels: number;
    readonly cars: readonly (Spot & { readonly at: readonly [number, number] })[];
    readonly head: Spot | null;
    readonly tail: Spot | null;
  }[];
  readonly blades: Readonly<Record<string, number>>;
  readonly lamps: Readonly<Record<string, string>>;
}
interface Snapshot {
  readonly hash: string;
  readonly spread: number;
}
interface Probe {
  info(): Info;
  build(spec: { seed: number; size: readonly [number, number] }): void;
  drop(): void;
  hold(time: number | null): void;
  snapshot(): Snapshot;
  values(): Values | null;
  areas(): string[];
  buildArea(area: string): void;
  countArea(area: string, quality: 'full' | 'low'): Count;
}
type ProbeWindow = typeof globalThis & { signalBoxScene?: Probe };

const SCENE = '/?seed=1&speed=1&scene-quality=low&scene-test';
const SIZE = [110, 70] as const;

/** The demo network, as the site's worker loads it: each area's sections, points and signals. */
interface NetworkJson {
  readonly areas: readonly { readonly id: string }[];
  readonly scene: {
    readonly areas: Readonly<Record<string, { readonly board: readonly [number, number] }>>;
  };
  readonly sections: readonly { readonly id: string; readonly area: string }[];
  readonly points: readonly { readonly id: string; readonly joint: string }[];
  readonly signals: readonly { readonly id: string; readonly section: string }[];
}
const network = JSON.parse(
  readFileSync(new URL('../layouts/network.json', import.meta.url), 'utf8'),
) as NetworkJson;

/** Opens the page and waits for the scene to start, with its probe. */
async function openScene(page: Page, url = SCENE): Promise<void> {
  await page.goto(url);
  await expect(page.locator('.scene')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  await page.waitForFunction(() => (globalThis as ProbeWindow).signalBoxScene !== undefined);
}

// A guard against a hang, not a budget: these check what's drawn, never how fast, and CI draws in
// software, on four cores, at half this Mac's speed or less.
test.describe.configure({ timeout: 300_000 });

test('draws the panel first, then loads the scene, which draws a board', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const panel = page.getByRole('group', { name: 'Signalling panel: Demo network' });
  // The scene's chunk is held until the test lets it go, and the panel must be up when it's asked.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const asked: boolean[] = [];
  await page.route(/\/assets\/scene-[^/]*\.js$/, async (route) => {
    asked.push(await panel.isVisible());
    await held;
    await route.continue();
  });
  await page.goto(SCENE);
  await expect(panel).toBeVisible();
  await expect.poll(() => asked).toEqual([true]);
  await expect(page.locator('.scene')).toHaveAttribute('data-state', 'loading');
  await expect(page.locator('.scene-note')).toHaveText('Building the close-up…');
  release();

  await expect(page.locator('.scene')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  await page.locator('.scene').scrollIntoViewIfNeeded();
  // It draws on its own once it's on screen.
  await expect
    .poll(
      () => page.evaluate(() => (globalThis as ProbeWindow).signalBoxScene?.info().frames ?? 0),
      {
        timeout: 30_000,
      },
    )
    .toBeGreaterThan(1);
  const drawn = await page.evaluate(() => {
    const probe = (globalThis as ProbeWindow).signalBoxScene;
    if (probe === undefined) throw new Error('No probe');
    probe.hold(4);
    return { snapshot: probe.snapshot(), info: probe.info() };
  });
  // A board, not an empty frame: hundreds of thousands of triangles, and a picture that varies.
  expect(drawn.info.triangles).toBeGreaterThan(200_000);
  expect(drawn.snapshot.spread).toBeGreaterThan(8);
  await expect(page.locator('.scene canvas')).toBeVisible();
  expect(errors).toEqual([]);
});

test('building and dropping a board ten times, with track or without, leaves nothing behind', async ({
  page,
}) => {
  await openScene(page);
  const counts = await page.evaluate((size) => {
    const probe = (globalThis as ProbeWindow).signalBoxScene;
    if (probe === undefined) throw new Error('No probe');
    probe.hold(0);
    // What the scene holds with no board, once it has compiled what it keeps for good: the shadow
    // map's depth programs, which three keeps for the renderer's life once a board has needed
    // them, so a board of each kind is drawn and dropped first.
    for (const build of [
      () => {
        probe.build({ seed: 99, size });
      },
      () => {
        probe.buildArea('single');
      },
    ]) {
      build();
      probe.snapshot();
      probe.drop();
    }
    probe.snapshot();
    const before = probe.info();
    const most = { geometries: 0, textures: 0 };
    for (let i = 0; i < 10; i++) {
      // Plain boards and the areas' boards, with their track, in turn.
      if (i % 2 === 0) probe.build({ seed: i + 1, size });
      else probe.buildArea(probe.areas()[i % 3] ?? 'junction');
      probe.snapshot();
      const built = probe.info();
      most.geometries = Math.max(most.geometries, built.geometries);
      most.textures = Math.max(most.textures, built.textures);
      probe.drop();
      probe.snapshot();
    }
    return { before, most, after: probe.info() };
  }, SIZE);
  // Each board put plenty on the GPU, so the counts would show any of it left behind.
  expect(counts.most.geometries).toBeGreaterThan(counts.before.geometries + 50);
  expect(counts.most.textures).toBeGreaterThan(counts.before.textures + 10);
  expect({
    geometries: counts.after.geometries,
    textures: counts.after.textures,
    programs: counts.after.programs,
  }).toEqual({
    geometries: counts.before.geometries,
    textures: counts.before.textures,
    programs: counts.before.programs,
  });
});

test('a board drawn from the same seed, held, gives the same picture twice', async ({ page }) => {
  await openScene(page);
  const shots = await page.evaluate((size) => {
    const probe = (globalThis as ProbeWindow).signalBoxScene;
    if (probe === undefined) throw new Error('No probe');
    probe.hold(12.5);
    probe.build({ seed: 7, size });
    const first = probe.snapshot();
    probe.drop();
    probe.snapshot();
    probe.build({ seed: 7, size });
    const again = probe.snapshot();
    probe.build({ seed: 8, size });
    const other = probe.snapshot();
    return { first, again, other };
  }, SIZE);
  expect(shots.first.spread).toBeGreaterThan(8);
  expect(shots.again).toEqual(shots.first);
  // A different seed is a different board, so the hash isn't the same for any picture.
  expect(shots.other.hash).not.toBe(shots.first.hash);
});

test("each area's board draws its whole track", async ({ page }) => {
  await openScene(page);
  // The page opens on the first area's board, the junction's.
  const opened = await page.evaluate(
    () => (globalThis as ProbeWindow).signalBoxScene?.info().board,
  );
  expect(opened?.area).toBe('junction');
  const drawn = await page.evaluate(() => {
    const probe = (globalThis as ProbeWindow).signalBoxScene;
    if (probe === undefined) throw new Error('No probe');
    probe.hold(3);
    return probe.areas().map((area) => {
      probe.buildArea(area);
      const shot = probe.snapshot();
      return { area, board: probe.info().board, spread: shot.spread };
    });
  });
  expect(drawn.map((d) => d.area)).toEqual(network.areas.map((a) => a.id));
  for (const { area, board, spread } of drawn) {
    const sections = network.sections.filter((s) => s.area === area).map((s) => s.id);
    const own = new Set(sections);
    expect(board?.area).toBe(area);
    expect(board?.sections.map(([id]) => id)).toEqual(sections);
    // Every section's path was swept through its samples, at least a start and an end.
    for (const [id, samples] of board?.sections ?? []) {
      expect(samples, `${id}'s samples`).toBeGreaterThan(1);
    }
    // Every signal standing in one of the area's sections, and some points: each area has them.
    expect(board?.signals).toBe(network.signals.filter((s) => own.has(s.section)).length);
    expect(board?.points).toBeGreaterThan(0);
    expect(spread).toBeGreaterThan(8);
  }
  // Every one of the network's points and signals is drawn on one board or another.
  expect(drawn.reduce((n, d) => n + (d.board?.points ?? 0), 0)).toBe(network.points.length);
  expect(drawn.reduce((n, d) => n + (d.board?.signals ?? 0), 0)).toBe(network.signals.length);
});

test('the junction draws the trains, blades and lamps the adapter gives it', async ({ page }) => {
  await openScene(page, '/?seed=1&speed=16&scene-quality=low&scene-test');
  await page.locator('.scene').scrollIntoViewIfNeeded();
  // Once a train has a car on the junction's board, drawn and read in the same call: in two, at 16×
  // it can have left between them.
  const drawing = await page.waitForFunction(
    () => {
      const probe = (globalThis as ProbeWindow).signalBoxScene;
      const onBoard = () =>
        probe?.values()?.trains.some((t) => t.cars.some((c) => c.area === 'junction')) ?? false;
      if (probe === undefined || !onBoard()) return null;
      probe.hold(3);
      probe.snapshot();
      if (onBoard()) return { values: probe.values(), board: probe.info().board };
      // It left between the last frame and this one. Let the scene run on, until the next comes.
      probe.hold(null);
      return null;
    },
    undefined,
    { timeout: 60_000, polling: 250 },
  );
  const drawn = await drawing.jsonValue();
  if (drawn === null) throw new Error('No train on the junction');
  const { values, board } = drawn;
  if (values === null || board === null) throw new Error('Nothing drawn');
  const here = values.trains.filter((t) => t.cars.some((c) => c.area === 'junction'));
  expect(here.length).toBeGreaterThan(0);
  for (const t of here) {
    const unit = board.trains.find((d) => d.id === t.id);
    expect(unit?.cars).toBe(t.cars.filter((c) => c.area === 'junction').length);
    expect(unit?.head).toBe(t.head?.area === 'junction');
    expect(unit?.tail).toBe(t.tail?.area === 'junction');
  }
  // Every train drawn is one the adapter put here.
  for (const d of board.trains.filter((x) => x.cars > 0)) {
    expect(here.map((t) => t.id)).toContain(d.id);
  }
  const own = new Set(network.sections.filter((s) => s.area === 'junction').map((s) => s.id));
  const signals = network.signals.filter((s) => own.has(s.section)).map((s) => s.id);
  expect(Object.keys(board.lamps).sort()).toEqual([...signals].sort());
  for (const id of signals) expect(board.lamps[id]).toBe(values.lamps[id]);
  for (const [id, blade] of Object.entries(board.blades)) expect(blade).toBe(values.blades[id]);
});

/** Waits until some train has a car on `area`'s board, as the adapter says. */
async function untilTrainOn(page: Page, area: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          (a) =>
            (globalThis as ProbeWindow).signalBoxScene
              ?.values()
              ?.trains.some((t) => t.cars.some((c) => c.area === a)) ?? false,
          area,
        ),
      { timeout: 60_000 },
    )
    .toBe(true);
}

test("a train's unit is the same on every board and every build, its headcode in its display", async ({
  page,
}) => {
  await openScene(page, '/?seed=1&speed=64&scene-quality=low&scene-test');
  await page.locator('.scene').scrollIntoViewIfNeeded();
  await untilTrainOn(page, 'junction');
  const seen = new Map<string, string>();
  let drawn = 0;
  // Each area's board in turn, again and again as the railway runs, and dropped and rebuilt.
  for (let round = 0; round < 3; round++) {
    const boards = await page.evaluate((r) => {
      const probe = (globalThis as ProbeWindow).signalBoxScene;
      if (probe === undefined) throw new Error('No probe');
      if (r === 1) probe.drop();
      return probe.areas().map((area) => {
        probe.buildArea(area);
        probe.snapshot();
        return { values: probe.values(), board: probe.info().board };
      });
    }, round);
    for (const { values, board } of boards) {
      for (const t of board?.trains ?? []) {
        if (t.cars === 0) continue;
        const value = values?.trains.find((v) => v.id === t.id);
        if (value === undefined) throw new Error(`${t.id} drawn with no value`);
        expect(t.signature).toBe(signatureOf(unitOf(t.id, value.length)));
        expect(t.display).toBe(value.headcode);
        const known = seen.get(t.id);
        if (known !== undefined) expect(t.signature).toBe(known);
        seen.set(t.id, t.signature);
        drawn++;
      }
    }
    await page.waitForTimeout(4_000);
  }
  expect(drawn).toBeGreaterThan(2);
});

test('paused, every train stands still, its wheels too', async ({ page }) => {
  await openScene(page, '/?seed=1&speed=4&scene-quality=low&scene-test');
  await page.locator('.scene').scrollIntoViewIfNeeded();
  const sample = () =>
    page.evaluate(() => {
      const probe = (globalThis as ProbeWindow).signalBoxScene;
      const values = probe?.values();
      return {
        trains: (values?.trains ?? []).map((t) => ({ id: t.id, wheels: t.wheels, cars: t.cars })),
        drawn: (probe?.info().board?.trains ?? []).map((t) => [t.id, t.turn, t.cars]),
        frames: probe?.info().frames ?? 0,
      };
    });
  // Running, some train's wheels turn.
  await expect
    .poll(
      async () => {
        const a = await sample();
        await page.waitForTimeout(500);
        const b = await sample();
        return b.trains.some((t) => {
          const was = a.trains.find((x) => x.id === t.id);
          return was !== undefined && t.wheels > was.wheels;
        });
      },
      { timeout: 60_000 },
    )
    .toBe(true);
  await page.getByRole('button', { name: 'Pause' }).click();
  // The button is at the top, and the scene draws only while it's on screen.
  await page.locator('.scene').scrollIntoViewIfNeeded();
  await page.waitForTimeout(1_000);
  const first = await sample();
  // The scene draws on, slowly in software beside other browsers, and draws the same railway.
  await expect
    .poll(async () => (await sample()).frames, { timeout: 30_000 })
    .toBeGreaterThanOrEqual(first.frames + 3);
  const later = await sample();
  expect(first.trains.length).toBeGreaterThan(0);
  expect(later.trains).toEqual(first.trains);
  expect(later.drawn).toEqual(first.drawn);
});

test("an area's board is kept once built, and moving back to it builds nothing", async ({
  page,
}) => {
  await openScene(page);
  const steps = await page.evaluate(() => {
    const probe = (globalThis as ProbeWindow).signalBoxScene;
    if (probe === undefined) throw new Error('No probe');
    probe.hold(1);
    const out: { builds: number; geometries: number; kept: string[] }[] = [];
    for (const area of ['junction', 'single', 'terminus', 'junction', 'single', 'terminus']) {
      probe.buildArea(area);
      probe.snapshot();
      const info = probe.info();
      out.push({
        builds: info.builds,
        geometries: info.geometries,
        kept: info.kept.map((k) => k.area).sort(),
      });
    }
    return out;
  });
  const [, , built, ...back] = steps;
  expect(built?.kept).toEqual(['junction', 'single', 'terminus']);
  for (const step of back) {
    expect(step.builds).toBe(built?.builds);
    expect(step.geometries).toBe(built?.geometries);
  }
});

test('lights only the few nearest the camera, and fits the shadows to the board', async ({
  page,
}) => {
  await openScene(page);
  const boards = await page.evaluate(() => {
    const probe = (globalThis as ProbeWindow).signalBoxScene;
    if (probe === undefined) throw new Error('No probe');
    probe.hold(1);
    return probe.areas().map((area) => {
      probe.buildArea(area);
      probe.snapshot();
      const info = probe.info();
      return { area, lights: info.lights, spots: info.lightSpots, shadow: info.shadow };
    });
  });
  // Some board has more lamps than real lights, and none lights more than four.
  expect(Math.max(...boards.map((b) => b.spots))).toBeGreaterThan(4);
  for (const b of boards) expect(b.lights).toBe(Math.min(4, b.spots));
  for (const b of boards) {
    const size = network.scene.areas[b.area]?.board ?? [0, 0];
    expect(b.shadow.width, b.area).toBeGreaterThan(size[1]);
    expect(Math.max(b.shadow.width, b.shadow.height), b.area).toBeLessThan(
      Math.hypot(...size) + 30,
    );
  }
});

/** Little Railway's table, by T1's count (decision 0007): its triangles, and those casting shadows. */
const TABLE = { triangles: 3_100_000, shadows: 2_600_000 };
/** The most units a board holds at once, which test/scene/unit.test.ts checks over network-hour. */
const MOST_UNITS = 8;

test("each area's board, with its units, draws no more triangles than Little Railway's table", async ({
  page,
}) => {
  await openScene(page);
  const counts = await page.evaluate(() => {
    const probe = (globalThis as ProbeWindow).signalBoxScene;
    if (probe === undefined) throw new Error('No probe');
    return probe.areas().map((area) => ({ area, count: probe.countArea(area, 'full') }));
  });
  test.info().annotations.push({ type: 'counts', description: JSON.stringify(counts) });
  for (const { area, count } of counts) {
    expect(count.triangles, area).toBeGreaterThan(1_000_000);
    expect(count.triangles + MOST_UNITS * UNIT_TRIANGLES, area).toBeLessThanOrEqual(
      TABLE.triangles,
    );
    expect(count.shadows + MOST_UNITS * UNIT_TRIANGLES, area).toBeLessThanOrEqual(TABLE.shadows);
  }
});
