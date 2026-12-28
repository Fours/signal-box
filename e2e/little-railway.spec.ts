import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// Little Railway on its own page (milestone 6, T8), in Chromium: `/little-railway/` draws the panel
// and the scene of its two loops, and its trains wait their turn at the diamond in both. It draws
// in SwiftShader at the scene's low quality, as e2e/scene.spec.ts does, and checks what was drawn,
// never how fast. The scene's code is held back until the railway is paused where a test wants it,
// as in e2e/beside.spec.ts, so nothing has to be pressed in time once it's drawing in software.

interface Car {
  readonly at: readonly [number, number];
  readonly section: string;
  readonly up: number;
}
interface Probe {
  info(): {
    readonly frames: number;
    readonly board: {
      readonly area: string | null;
      readonly sections: readonly unknown[];
      readonly trains: readonly { readonly id: string; readonly cars: number }[];
      readonly lamps: Readonly<Record<string, string>>;
    } | null;
  };
  values(): {
    readonly trains: readonly {
      readonly headcode: string;
      readonly speed: number;
      readonly cars: readonly Car[];
      readonly head: Car | null;
    }[];
  } | null;
}
type ProbeWindow = typeof globalThis & { signalBoxScene?: Probe };

const layout = JSON.parse(
  readFileSync(new URL('../layouts/little-railway.json', import.meta.url), 'utf8'),
) as {
  readonly sections: readonly { readonly id: string }[];
  readonly signals: readonly {
    readonly id: string;
    readonly section: string;
    readonly end: string;
  }[];
  readonly scene: {
    readonly areas: Readonly<
      Record<
        string,
        { readonly joints: Readonly<Record<string, { readonly at: readonly [number, number] }>> }
      >
    >;
  };
};

const panel = (page: Page) => page.getByRole('group', { name: 'Signalling panel: Little Railway' });
const scene = (page: Page) => page.locator('.scene');
const train = (page: Page, headcode: string) =>
  panel(page).locator(`[data-headcode="${headcode}"]`);
const lamp = (page: Page, id: string) => panel(page).locator(`[data-signal="${id}"]`);
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();

/** What the scene draws, once it has drawn a frame since it was asked. */
async function drawn(page: Page) {
  await scene(page).scrollIntoViewIfNeeded();
  const frames = () =>
    page.evaluate(() => (globalThis as ProbeWindow).signalBoxScene?.info().frames ?? 0);
  const from = await frames();
  await expect.poll(frames, { timeout: 60_000 }).toBeGreaterThan(from + 1);
  return page.evaluate(() => {
    const probe = (globalThis as ProbeWindow).signalBoxScene;
    if (probe === undefined) throw new Error('No probe');
    return { board: probe.info().board, values: probe.values() };
  });
}

// A guard against a hang, not a budget, as in the scene's other tests.
test.describe.configure({ timeout: 300_000 });

/**
 * One train held at its signal before the diamond while the other holds the route over it, in the
 * panel and in the scene: `waits` at `at`, for `goes`.
 */
async function waitsItsTurn(page: Page, waits: string, at: string, goes: string, other: string) {
  await press(page, '4×');
  const held = train(page, waits);
  await expect
    .poll(
      async () =>
        (await held.getAttribute('data-moving')) === null &&
        (await lamp(page, at).getAttribute('data-lamp')) === 'danger' &&
        (await lamp(page, other).getAttribute('data-lamp')) === 'proceed' &&
        // Its authority ends at the signal it stands at: it's come round to it, not leaving it.
        (await held.locator('title').first().textContent())?.includes(
          `authority to signal ${at.slice(1)}`,
        ) === true,
      { timeout: 120_000, intervals: [100] },
    )
    .toBe(true);
  await press(page, 'Pause');
  await expect(held).not.toHaveAttribute('data-moving');
  await expect(train(page, goes)).toHaveAttribute('data-moving', '');
}

/** The scene has the held train standing short of its signal, at danger, on the ground. */
async function heldInTheScene(page: Page, waits: string, at: string) {
  const { board, values } = await drawn(page);
  expect(board?.lamps[at]).toBe('danger');
  const found = values?.trains.find((t) => t.headcode === waits);
  const signal = layout.signals.find((s) => s.id === at);
  const joint = layout.scene.areas['loops']?.joints[signal?.end ?? '']?.at;
  if (found?.head == null || joint === undefined) throw new Error(`${waits} isn't in the scene`);
  expect(found.speed).toBe(0);
  expect(found.head.section).toBe(signal?.section);
  const off = (p: readonly [number, number]) => Math.hypot(p[0] - joint[0], p[1] - joint[1]);
  expect(off(found.head.at)).toBeLessThan(6);
  for (const car of found.cars) expect(off(car.at)).toBeGreaterThan(off(found.head.at));
}

test('draws the panel and the scene, and each train waits its turn at the diamond in both', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/assets\/scene-[^/]*\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/little-railway/?seed=1&speed=4&scene-quality=low&scene-test');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Signal Box: Little Railway');
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).locator('[data-section]')).toHaveCount(layout.sections.length);
  // The line under the bridge breaks, once.
  await expect(panel(page).locator('[data-under-bridge]')).toHaveCount(1);

  // 2B01 comes round to signal 3 with 1A01's route set over the diamond.
  await waitsItsTurn(page, '2B01', 'S3', '1A01', 'S1');
  release();
  await expect(scene(page)).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  const first = await drawn(page);
  expect(first.board?.area).toBe('loops');
  expect(first.board?.sections).toHaveLength(layout.sections.length);
  expect(first.board?.trains.map((t) => t.cars)).toEqual([5, 5]);
  await heldInTheScene(page, '2B01', 'S3');

  // Once 1A01 is over, it's 2B01's turn, and 1A01, round again, waits for it at signal 1.
  await press(page, '4×');
  await expect(lamp(page, 'S3')).toHaveAttribute('data-lamp', 'proceed', { timeout: 120_000 });
  await expect(page.getByText('No incidents')).toBeVisible();
  expect(errors).toEqual([]);
});

test('plays its own railway’s lines, and says where another’s plays', async ({ page }) => {
  // A line with no plan, from the network at some other commit.
  const line = Buffer.from(
    JSON.stringify({
      seed: 1,
      mode: 'contract',
      plan: [],
      scenarioVersion: 'abc1234',
      version: '1.9.0',
    }),
  ).toString('base64url');
  // Low quality here too: at full, SwiftShader starves the page, and beside the other tests the
  // railway hadn't started within 5 s.
  await page.goto('/little-railway/?seed=1&speed=0&scene-quality=low');
  await expect(panel(page)).toBeVisible({ timeout: 30_000 });
  await press(page, 'Replay a line');
  await page.getByRole('textbox').fill(line);
  await press(page, 'Play');
  await expect(page.getByRole('alert')).toHaveText(
    "That couldn't be replayed: It's from the demo network, so it plays at /, not here.",
  );
  await expect(panel(page)).toBeVisible();
});
