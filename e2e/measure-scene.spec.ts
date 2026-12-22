import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { expect, test, type Page } from '@playwright/test';

// `npm run measure:scene`: the scene's frame budget (milestone 6, T5 and T6, decision 0008), on this
// machine's GPU, at full quality, in the space under the panel. Only it runs this, in the
// `measure-scene` project, with vsync and Chromium's frame-rate limit off as T1 measured, so the
// frame rate shows the room left, not the display's (playwright.config.ts). CI has no GPU, and
// never times the scene.
//
// With the panel drawing at 4×, it builds each area's board in turn, timing the build, and then
// watches 15 s of frames on it: the frame rate, each frame's time, Chromium's long-animation-frame
// entries of 50 ms or more, and what the renderer drew. Once all three are built, it moves back to
// each and watches the frames as it does, since a board kept is drawn again with nothing built.
// Then it follows a train with the overlay on, the camera close in, as T6 lets a visitor. Then at
// 256×, the top speed, with the busiest board drawing, it samples the rate the worker keeps. Then it
// does the same for Little Railway's board, on its own page, at 4× and at 256× (T9). It writes what
// it found to docs/decisions/data/0008-t9/, a file a run. T5's and T6's runs are in 0008-t5/ and
// 0008-t6/.

const OUT = new URL('../docs/decisions/data/0008-t9/', import.meta.url);
/** How long it watches each board, in ms of real time, after letting it settle. */
const WATCH_MS = 15_000;
const SETTLE_MS = 3_000;

const seconds = (shown: string | null): number => {
  const [h = '0', m = '0', s = '0'] = (shown ?? '').split(':');
  return Number(h) * 3_600 + Number(m) * 60 + Number(s);
};

interface Count {
  readonly triangles: number;
  readonly shadows: number;
  readonly meshes: number;
  readonly units: number;
}
interface Info {
  readonly triangles: number;
  readonly calls: number;
  readonly lights: number;
  readonly shadow: { readonly width: number; readonly height: number };
  readonly kept: readonly { readonly area: string; readonly bytes: number }[];
  readonly builds: number;
  readonly buildMs: number;
  readonly board: {
    readonly count: Count;
    readonly trains: readonly { readonly cars: number }[];
  } | null;
}
interface Probe {
  info(): Info;
  areas(): string[];
  buildArea(area: string): void;
  countArea(area: string, quality: 'full' | 'low'): Count;
}
type ProbeWindow = typeof globalThis & {
  signalBoxScene?: Probe;
  frameTimes?: number[];
  longFrames?: [number, number][];
};

// In the page's own words, since the e2e config has no DOM types: every frame's time, from one
// animation frame to the next, and each long one's start and length, in ms.
const WATCH = `
  window.frameTimes = [];
  window.longFrames = [];
  window.watchStart = performance.now();
  let last = performance.now();
  const count = (now) => { window.frameTimes.push(now - last); last = now; requestAnimationFrame(count); };
  requestAnimationFrame(count);
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      window.longFrames.push([Math.round(entry.startTime - window.watchStart), Math.round(entry.duration)]);
    }
  }).observe({ type: 'long-animation-frame' });
`;
const RESET = `window.frameTimes = []; window.longFrames = []; window.watchStart = performance.now();`;

const probe = (page: Page) => ({
  info: () => page.evaluate(() => (globalThis as ProbeWindow).signalBoxScene?.info() ?? null),
  build: (area: string) =>
    page.evaluate((a) => {
      (globalThis as ProbeWindow).signalBoxScene?.buildArea(a);
    }, area),
});

const stats = (times: readonly number[]) => {
  const sorted = [...times].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  const total = times.reduce((a, b) => a + b, 0);
  return {
    frames: times.length,
    fps: Math.round((times.length / (total / 1_000)) * 10) / 10,
    meanMs: Math.round((total / Math.max(1, times.length)) * 10) / 10,
    p99Ms: Math.round(at(0.99) * 10) / 10,
    worstMs: Math.round(at(1) * 10) / 10,
  };
};

/** Watches the page's frames for `ms`, sampling the probe each second. */
async function watch(page: Page, ms: number) {
  await page.evaluate(RESET);
  const samples: Info[] = [];
  const started = Date.now();
  while (Date.now() - started < ms) {
    await page.waitForTimeout(1_000);
    const info = await probe(page).info();
    if (info !== null) samples.push(info);
  }
  const times = await page.evaluate(() => (globalThis as ProbeWindow).frameTimes ?? []);
  const long = await page.evaluate(() => (globalThis as ProbeWindow).longFrames ?? []);
  const most = (f: (i: Info) => number) => Math.max(0, ...samples.map(f));
  return {
    ...stats(times),
    longFrames: long,
    drawn: {
      triangles: most((i) => i.triangles),
      calls: most((i) => i.calls),
      boardTriangles: most((i) => i.board?.count.triangles ?? 0),
      boardShadows: most((i) => i.board?.count.shadows ?? 0),
      unitTriangles: most((i) => i.board?.count.units ?? 0),
      units: most((i) => i.board?.trains.filter((t) => t.cars > 0).length ?? 0),
      lights: most((i) => i.lights),
      shadow: samples.at(-1)?.shadow ?? null,
    },
  };
}

/** The frames, and the rate the worker keeps each second, on a page already running at 256×. */
async function atTopSpeed(page: Page) {
  const rate = page.getByLabel('Rate');
  const rates: number[] = [];
  await page.evaluate(RESET);
  const started = Date.now();
  while (Date.now() - started < WATCH_MS) {
    await page.waitForTimeout(1_000);
    rates.push(Number(await rate.textContent()));
  }
  return {
    asked: 256,
    rates,
    min: Math.min(...rates),
    median: [...rates].sort((a, b) => a - b)[Math.floor(rates.length / 2)],
    ...stats(await page.evaluate(() => (globalThis as ProbeWindow).frameTimes ?? [])),
    longFrames: await page.evaluate(() => (globalThis as ProbeWindow).longFrames ?? []),
  };
}

/** Opens the page at 256× and waits until the railway is busy. */
async function open(page: Page, path = '/') {
  await page.goto(`${path}?seed=1&speed=256&scene-test`);
  await expect(page.locator('.scene')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  await page.waitForFunction(() => (globalThis as ProbeWindow).signalBoxScene !== undefined);
  await page.locator('.scene').scrollIntoViewIfNeeded();
  // Past the first trains, so the railway is busy.
  const time = page.getByLabel('Railway time');
  await expect
    .poll(async () => seconds(await time.textContent()), { timeout: 60_000, intervals: [100] })
    .toBeGreaterThan(7 * 3_600 + 15 * 60);
  await page.evaluate(WATCH);
}

test('measures the scene beside the panel', async ({ page, browser }) => {
  test.setTimeout(900_000);
  await open(page);
  await page.getByRole('button', { name: '4×', exact: true }).click();
  await page.locator('.scene').scrollIntoViewIfNeeded();
  const size = await page.evaluate(() => {
    const doc = (
      globalThis as unknown as { document: { querySelector(s: string): Canvasish | null } }
    ).document;
    const c = doc.querySelector('.scene canvas');
    const gl = c?.getContext('webgl2') as WebGLish | null;
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return {
      css: [c?.clientWidth ?? 0, c?.clientHeight ?? 0],
      drawn: [c?.width ?? 0, c?.height ?? 0],
      renderer: gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown',
    };
  });

  const areas = await page.evaluate(
    () => (globalThis as ProbeWindow).signalBoxScene?.areas() ?? [],
  );
  const counts = await page.evaluate(
    (list) =>
      list.map((area) => ({
        area,
        full: (globalThis as ProbeWindow).signalBoxScene?.countArea(area, 'full') ?? null,
      })),
    areas,
  );

  // Each area's board, built, then watched.
  const boards: (Awaited<ReturnType<typeof watch>> & {
    readonly area: string;
    readonly buildMs: number;
    readonly buildLongFrames: [number, number][];
  })[] = [];
  for (const area of areas) {
    await page.evaluate(RESET);
    await probe(page).build(area);
    await page.waitForTimeout(1_000);
    const built = await probe(page).info();
    const buildFrames = await page.evaluate(() => (globalThis as ProbeWindow).longFrames ?? []);
    await page.waitForTimeout(SETTLE_MS);
    boards.push({
      area,
      buildMs: Math.round(built?.buildMs ?? 0),
      buildLongFrames: buildFrames,
      ...(await watch(page, WATCH_MS)),
    });
  }

  // Back to each, kept: the frames as it moves, and nothing built.
  const before = (await probe(page).info())?.builds ?? 0;
  const moves: Record<string, unknown>[] = [];
  for (const area of [...areas, ...areas]) {
    await page.evaluate(RESET);
    await probe(page).build(area);
    await page.waitForTimeout(2_000);
    const times = await page.evaluate(() => (globalThis as ProbeWindow).frameTimes ?? []);
    const long = await page.evaluate(() => (globalThis as ProbeWindow).longFrames ?? []);
    moves.push({ area, worstMs: Math.round(Math.max(0, ...times) * 10) / 10, longFrames: long });
  }
  const after = await probe(page).info();

  // On a train, close in, with the overlay on. The page brings its own board back first, since
  // the boards above were the probe's.
  for (const area of ['terminus', 'junction']) {
    await page.locator(`[data-area-label="${area}"]`).click();
  }
  await page.getByRole('switch', { name: 'Show what the interlocking believes' }).check();
  await page.locator('[data-train]').first().dispatchEvent('click');
  await page.getByRole('button', { name: 'Follow it up close', exact: true }).click();
  await page.locator('.scene').scrollIntoViewIfNeeded();
  await page.waitForTimeout(SETTLE_MS);
  const following = {
    area: await page.locator('.scene').getAttribute('data-area'),
    ...(await watch(page, WATCH_MS)),
  };

  // At 256×, on the busiest board.
  const busiest = [...boards].sort((a, b) => b.drawn.units - a.drawn.units)[0]?.area ?? 'junction';
  await open(page);
  await probe(page).build(busiest);
  await page.waitForTimeout(SETTLE_MS);
  const fast = { area: busiest, ...(await atTopSpeed(page)) };

  // Little Railway's one board, on its own page, with both its trains lapping.
  await open(page, '/little-railway/');
  await page.getByRole('button', { name: '4×', exact: true }).click();
  await page.locator('.scene').scrollIntoViewIfNeeded();
  await page.waitForTimeout(SETTLE_MS);
  const lapping = {
    area: await page.locator('.scene').getAttribute('data-area'),
    buildMs: Math.round((await probe(page).info())?.buildMs ?? 0),
    ...(await watch(page, WATCH_MS)),
  };
  await open(page, '/little-railway/');
  await page.waitForTimeout(SETTLE_MS);
  const littleRailway = { ...lapping, fast: await atTopSpeed(page) };

  const result = {
    date: new Date().toISOString().slice(0, 10),
    machine: cpus()[0]?.model ?? 'unknown',
    browser: `Chromium ${browser.version()}`,
    command: 'npm run measure:scene',
    size,
    counts,
    boards,
    moves,
    following,
    kept: after?.kept ?? [],
    builtOnMoving: (after?.builds ?? 0) - before,
    fast,
    littleRailway,
  };
  console.log(
    JSON.stringify(
      { ...result, boards: boards.map((b) => ({ ...b, longFrames: undefined })) },
      null,
      2,
    ),
  );
  mkdirSync(OUT, { recursive: true });
  const n = readdirSync(OUT).filter((f) => f.startsWith('run-')).length + 1;
  writeFileSync(new URL(`run-${String(n)}.json`, OUT), `${JSON.stringify(result, null, 2)}\n`);
  expect(boards.length).toBe(areas.length);
  expect(littleRailway.drawn.units).toBe(2);
});

/** The little of a canvas this needs, since e2e/ has no DOM types. */
interface Canvasish {
  readonly clientWidth: number;
  readonly clientHeight: number;
  readonly width: number;
  readonly height: number;
  getContext(name: string): unknown;
}
interface WebGLish {
  getExtension(n: string): { readonly UNMASKED_RENDERER_WEBGL: number } | null;
  getParameter(n: number): unknown;
}
