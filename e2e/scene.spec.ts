import { expect, test, type Page } from '@playwright/test';

// The 3D close-up under the panel (milestone 6, T2). The page draws the panel first, and only
// then loads the scene's chunk, with Three.js in it, which draws a board. Building and dropping a
// board leaves nothing behind on the GPU, by the renderer's own counts, and a board drawn from the
// same seed, with the scene's own time held, gives the same picture every time. This project draws
// in SwiftShader, at the scene's low quality, so it checks what the scene drew, never how fast
// (playwright.config.ts). `?scene-test` hangs the scene's probe on `window`.

/** What the probe in site/src/scene/render/scene.ts says. */
interface Info {
  readonly geometries: number;
  readonly textures: number;
  readonly programs: number;
  readonly triangles: number;
  readonly calls: number;
  readonly frames: number;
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
}
type ProbeWindow = typeof globalThis & { signalBoxScene?: Probe };

const SCENE = '/?seed=1&speed=1&scene-quality=low&scene-test';
const SIZE = [110, 70] as const;

/** Opens the page and waits for the scene to start, with its probe. */
async function openScene(page: Page): Promise<void> {
  await page.goto(SCENE);
  await expect(page.locator('.scene')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  await page.waitForFunction(() => (globalThis as ProbeWindow).signalBoxScene !== undefined);
}

test.describe.configure({ timeout: 120_000 });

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

test('building and dropping a board ten times leaves nothing behind', async ({ page }) => {
  await openScene(page);
  const counts = await page.evaluate((size) => {
    const probe = (globalThis as ProbeWindow).signalBoxScene;
    if (probe === undefined) throw new Error('No probe');
    probe.hold(0);
    // What the scene holds with no board, once an empty frame has compiled what it needs.
    probe.drop();
    probe.snapshot();
    const before = probe.info();
    const most = { geometries: 0, textures: 0 };
    for (let i = 0; i < 10; i++) {
      probe.build({ seed: i + 1, size });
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
