import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { ToWorker, FromWorker, PanelView } from 'signal-box';
import { at, hideOnTheJunction, open, panel, section, signal, speed, trainOf } from './railway.ts';

// The scene beside the panel (milestone 6, T6), in Chromium: the two show one railway. A click on
// an area's name on the panel brings its board into view; a train held at a red signal is held in
// both; a followed train goes from one board to the next; a lie made on the panel leaves the train
// it hides standing in the scene, on track the overlay tints as believed clear; and moving about
// the scene leaves the plant's record as it was. It draws in SwiftShader, at the scene's low
// quality, as e2e/scene.spec.ts does, and checks what was drawn, never how fast. The page without
// WebGL is e2e/panel.spec.ts's, in the project that turns it off.

interface Tint {
  readonly tint: string;
  readonly hides: boolean;
}
interface Spot {
  readonly area: string;
  readonly at: readonly [number, number];
}
/** The probe, as far as these tests read it: site/src/scene/render/scene.ts has it whole. */
interface Probe {
  info(): {
    readonly frames: number;
    readonly board: {
      readonly area: string | null;
      readonly lamps: Readonly<Record<string, string>>;
      readonly trains: readonly { readonly id: string; readonly cars: number }[];
      readonly tints: Readonly<Record<string, Tint>> | null;
    } | null;
  };
  values(): {
    readonly trains: readonly {
      readonly id: string;
      readonly headcode: string;
      readonly speed: number;
      readonly cars: readonly Spot[];
      readonly head: Spot | null;
    }[];
  } | null;
  camera(): {
    readonly distance: number;
    readonly whole: number;
    readonly at: readonly [number, number];
    readonly round: number;
  };
  onPage(point: readonly [number, number, number]): readonly [number, number];
}
type ProbeWindow = typeof globalThis & { signalBoxScene?: Probe };

const QUERY = '&scene-quality=low&scene-test';
const scene = (page: Page) => page.locator('.scene');

/** Each signal's section and joint, and each area's joints on its board, from the layout. */
const network = JSON.parse(
  readFileSync(new URL('../layouts/network.json', import.meta.url), 'utf8'),
) as {
  readonly signals: readonly { readonly id: string; readonly end: string }[];
  readonly scene: {
    readonly areas: Readonly<
      Record<
        string,
        { readonly joints: Readonly<Record<string, { readonly at: readonly [number, number] }>> }
      >
    >;
  };
};

/** What the scene is drawing, once it has drawn a frame since it was asked. */
async function drawn(page: Page) {
  await scene(page).scrollIntoViewIfNeeded();
  const frames = () =>
    page.evaluate(() => (globalThis as ProbeWindow).signalBoxScene?.info().frames ?? 0);
  const from = await frames();
  await expect.poll(frames, { timeout: 30_000 }).toBeGreaterThan(from + 1);
  return page.evaluate(() => {
    const probe = (globalThis as ProbeWindow).signalBoxScene;
    if (probe === undefined) throw new Error('No probe');
    return { board: probe.info().board, values: probe.values(), camera: probe.camera() };
  });
}
type Drawn = Awaited<ReturnType<typeof drawn>>;
const trainIn = (d: Drawn, headcode: string) =>
  d.values?.trains.find((t) => t.headcode === headcode);

/**
 * Opens the page paused, and waits for the scene: in software it can take a minute to start, and
 * the railway mustn't run on meanwhile.
 */
async function openScene(page: Page, errors: string[]): Promise<void> {
  await open(page, errors, '0', QUERY);
  await expect(scene(page)).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
}

/**
 * Opens the page at `at`×, takes the railway to the moment `reach` leaves it paused at, and only
 * then lets the scene's code load. Drawing in software can hold the page up for most of a minute,
 * minutes of the railway's, so nothing here has to be pressed in time once the scene is drawing.
 */
async function openSceneAt<T>(
  page: Page,
  errors: string[],
  at: string,
  reach: () => Promise<T>,
): Promise<T> {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/assets\/scene-[^/]*\.js$/, async (route) => {
    await held;
    await route.continue();
  });
  await open(page, errors, at, QUERY);
  const reached = await reach();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  release();
  await expect(scene(page)).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  return reached;
}

/** Follows a train from its menu on the panel. */
async function follow(page: Page, headcode: string): Promise<void> {
  await trainOf(page, headcode).dispatchEvent('click');
  await page
    .getByRole('dialog', { name: 'Train radio' })
    .getByRole('button', { name: 'Follow it up close' })
    .click();
}

// A guard against a hang, not a budget: these check what's drawn, never how fast, and CI draws in
// software, on four cores, at half this Mac's speed or less.
test.describe.configure({ timeout: 300_000 });

test("a click on an area's name on the panel puts that area's board in view", async ({ page }) => {
  const errors: string[] = [];
  await openScene(page, errors);
  await speed(page, '1×');
  expect((await drawn(page)).board?.area).toBe('junction');
  const label = (area: string) => panel(page).locator(`[data-area-label="${area}"]`);
  await expect(label('junction')).toHaveAttribute('data-in-view', '');
  for (const [area, name] of [
    ['terminus', 'Terminus'],
    ['single', 'Single line'],
  ] as const) {
    await label(area).click();
    await expect(scene(page)).toHaveAttribute('data-area', area);
    await expect(scene(page).getByRole('heading')).toHaveText(name);
    await expect(label(area)).toHaveAttribute('data-in-view', '');
    await expect(panel(page).locator('[data-in-view]')).toHaveCount(1);
    expect((await drawn(page)).board?.area).toBe(area);
  }
  // The camera ends up where the whole board is in the frame.
  await expect
    .poll(
      async () => {
        const { distance, whole } = (await drawn(page)).camera;
        return distance / whole;
      },
      { timeout: 60_000 },
    )
    .toBeCloseTo(1, 1);
  expect(errors).toEqual([]);
});

test('a train held at a red signal is held in both views', async ({ page }) => {
  const errors: string[] = [];
  // 1T01 waits at L3, at L_T5's far end, from about 07:03 to 07:06.
  await openSceneAt(page, errors, '16', () => at(page, 200, 'Pause'));
  await speed(page, '¼×');
  await panel(page).locator('[data-area-label="single"]').click();
  await expect(signal(page, 'L_S3')).toHaveAttribute('data-lamp', 'danger');
  await expect(section(page, 'L_T5')).toHaveAttribute('data-light', 'occupied');
  const train = trainOf(page, '1T01');
  await expect(train).not.toHaveAttribute('data-moving');
  // On the panel, its box ends short of the signal's joint, whose signal is drawn beside it.
  const box = await train.boundingBox();
  const mast = await signal(page, 'L_S3').boundingBox();
  if (box === null || mast === null) throw new Error('Not on the panel');
  const across = await panel(page).boundingBox();
  const signalAt = mast.x + mast.width / 2;
  expect(box.x).toBeLessThan(signalAt);
  expect(signalAt - (box.x + box.width / 2)).toBeLessThan((across?.width ?? 0) * 0.08);

  // In the scene, its head is on the same board, a little short of that joint, and stays there.
  const first = await drawn(page);
  const again = await drawn(page);
  const head = trainIn(first, '1T01')?.head;
  expect(head?.area).toBe('single');
  expect(first.board?.lamps['L_S3']).toBe('danger');
  expect(trainIn(first, '1T01')?.speed).toBe(0);
  expect(trainIn(again, '1T01')?.head).toEqual(head);
  const joint =
    network.scene.areas['single']?.joints[network.signals.find((s) => s.id === 'L_S3')?.end ?? '']
      ?.at;
  const cars = trainIn(first, '1T01')?.cars ?? [];
  if (head == null || joint === undefined || cars.length === 0) throw new Error('Not in the scene');
  const off = (p: readonly [number, number]) => Math.hypot(p[0] - joint[0], p[1] - joint[1]);
  // Short of it, by less than a car or two: every car is further from the joint than its head.
  expect(off(head.at)).toBeGreaterThan(0);
  expect(off(head.at)).toBeLessThan(6);
  for (const car of cars) expect(off(car.at)).toBeGreaterThan(off(head.at));
  expect(errors).toEqual([]);
});

test('a followed train leaves one board through its portal, and is picked up on the next', async ({
  page,
}) => {
  const errors: string[] = [];
  // 1T01 is on the junction from the start until about 07:01:15.
  await openSceneAt(page, errors, '4', () => at(page, 20, 'Pause'));
  await follow(page, '1T01');
  await expect(trainOf(page, '1T01')).toHaveAttribute('data-followed', '');
  await expect(scene(page)).toHaveAttribute('data-following', /./);
  await expect(scene(page)).toHaveAttribute('data-area', 'junction');
  const before = await drawn(page);
  const id = trainIn(before, '1T01')?.id ?? '';
  const carsOf = (d: Drawn) => d.board?.trains.find((t) => t.id === id)?.cars ?? 0;
  expect(before.board?.area).toBe('junction');
  expect(carsOf(before)).toBeGreaterThan(0);

  // Out through the junction's portal, with nothing pressed but the speed.
  await speed(page, '16×');
  await expect(scene(page)).toHaveAttribute('data-area', 'single', { timeout: 60_000 });
  await speed(page, '¼×');
  await expect(panel(page).locator('[data-area-label="single"]')).toHaveAttribute(
    'data-in-view',
    '',
  );
  await expect(scene(page)).toHaveAttribute('data-following', id);
  const after = await drawn(page);
  expect(after.board?.area).toBe('single');
  expect(trainIn(after, '1T01')?.head?.area).toBe('single');
  await speed(page, '4×');
  await expect.poll(async () => carsOf(await drawn(page)), { timeout: 60_000 }).toBeGreaterThan(0);
  // The camera has it: near by, and looking at where its cars are.
  await speed(page, 'Pause');
  await expect
    .poll(
      async () => {
        const d = await drawn(page);
        const cars = (trainIn(d, '1T01')?.cars ?? []).filter((c) => c.area === 'single');
        const [x, y] = d.camera.at;
        return Math.min(...cars.map((c) => Math.hypot(c.at[0] - x, c.at[1] - y)));
      },
      { timeout: 60_000 },
    )
    .toBeLessThan(8);
  const { camera } = await drawn(page);
  expect(camera.distance).toBeLessThan(camera.whole * 0.6);

  // Let go, the camera stays with the board.
  await page.getByRole('button', { name: 'Stop following 1T01' }).click();
  await expect(scene(page)).not.toHaveAttribute('data-following');
  await expect(scene(page)).toHaveAttribute('data-area', 'single');
  expect(errors).toEqual([]);
});

test('a lie hides a train from the interlocking, not the scene, whose track is tinted clear', async ({
  page,
}) => {
  const errors: string[] = [];
  const train = await openSceneAt(page, errors, '64', () => hideOnTheJunction(page));
  await expect(train).toHaveAttribute('data-unseen', '');
  await expect(section(page, 'J_T6')).toHaveAttribute('data-hidden', '');
  await expect(scene(page)).toHaveAttribute('data-area', 'junction');

  // The scene draws 1T01 where it is, whatever is believed.
  const truth = await drawn(page);
  const id = trainIn(truth, '1T01')?.id;
  expect(truth.board?.trains.find((t) => t.id === id)?.cars).toBeGreaterThan(0);
  expect(truth.board?.tints).toBeNull();

  // The overlay lays the panel's belief under it: clear, and white since a route has it locked,
  // never red, with the lie's mark down each side.
  await page.getByRole('switch', { name: 'Show what the interlocking believes' }).check();
  const believed = await drawn(page);
  await expect(section(page, 'J_T6')).toHaveAttribute('data-light', 'locked');
  expect(believed.board?.tints?.['J_T6']).toEqual({ tint: 'locked', hides: true });
  expect(believed.board?.trains.find((t) => t.id === id)?.cars).toBeGreaterThan(0);
  // And every other section on the board, as the panel lights it.
  const tints = Object.entries((await drawn(page)).board?.tints ?? {});
  expect(tints.length).toBeGreaterThan(5);
  for (const [name, { tint }] of tints) {
    const on = section(page, name);
    const suspect = (await on.getAttribute('data-suspect')) !== null;
    expect(tint, name).toBe(suspect ? 'suspect' : await on.getAttribute('data-light'));
  }
  expect(errors).toEqual([]);
});

/** A web worker, as far as these tests use one: the e2e tests are typed without the DOM. */
interface PageWorker {
  postMessage(message: ToWorker): void;
  addEventListener(type: 'message', heard: (event: { data: FromWorker }) => void): void;
}
/** What the page and its worker say to each other, kept by the page's own `Worker`, wrapped. */
type WireWindow = typeof globalThis & {
  Worker: new (url: unknown, options?: unknown) => PageWorker;
  wire: {
    worker: PageWorker | null;
    sent: ToWorker[];
    past: Map<number, PanelView>;
  };
};

async function tapWorker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const page = globalThis as WireWindow;
    const wire: WireWindow['wire'] = { worker: null, sent: [], past: new Map() };
    page.wire = wire;
    page.Worker = class extends page.Worker {
      constructor(url: unknown, options?: unknown) {
        super(url, options);
        wire.worker = this;
        this.addEventListener('message', ({ data }) => {
          if (data.type === 'past') wire.past.set(data.ask, data.view);
        });
      }
      override postMessage(message: ToWorker): void {
        wire.sent.push(message);
        super.postMessage(message);
      }
    };
  });
}

/** How much of the run is compared, in seconds of railway time. */
const COMPARED_S = 240;

/**
 * The plant's side of the run's history, a moment a second: what stands where, how the points lie,
 * what the lamps show, and what went wrong. What the control system had running where is left out,
 * and so are the page's own speeds.
 */
async function plantRecord(page: Page): Promise<string[]> {
  return page.evaluate(async (seconds) => {
    const { wire } = globalThis as WireWindow;
    wire.past.clear();
    // Far from any number the page's own timeline asks under.
    const first = 1_000_000;
    for (let s = 0; s <= seconds; s++) {
      wire.worker?.postMessage({ type: 'viewAt', at: s * 1_000, ask: first + s });
    }
    while (wire.past.size <= seconds) await new Promise((done) => setTimeout(done, 20));
    return Array.from({ length: seconds + 1 }, (_, s) => {
      const view = wire.past.get(first + s);
      if (view === undefined) throw new Error(`No view at ${String(s)} s`);
      return JSON.stringify({
        at: view.at,
        sections: Object.entries(view.sections).map(([id, x]) => [
          id,
          x.occupied,
          x.failed,
          x.faults,
          x.hidden,
          x.obstruction,
        ]),
        points: Object.entries(view.points).map(([id, x]) => [id, x.lying]),
        lamps: Object.entries(view.signals).map(([id, x]) => [id, x.lamp]),
        trains: view.trains.map((t) => [t.id, t.sections, t.direction, t.offset, t.speed]),
        incidents: view.incidents,
      });
    });
  }, COMPARED_S);
}

/** Opens seed 1 paused, and puts the same script in at its start: a failed track circuit, and a lying one. */
async function script(page: Page, errors: string[]): Promise<void> {
  await tapWorker(page);
  await open(page, errors, '0', QUERY);
  await page.evaluate(() => {
    const { worker } = (globalThis as WireWindow).wire;
    const commands: Extract<ToWorker, { type: 'command' }>['command'][] = [
      { type: 'failTrackCircuit', section: 'L_T8', failed: true },
      { type: 'fault', fault: { kind: 'trackCircuitClear', section: 'J_T4' }, on: true },
    ];
    for (const command of commands) worker?.postMessage({ type: 'command', command });
  });
}

test('moving about the scene leaves the plant’s record as it is with the scene closed', async ({
  browser,
}) => {
  // The whole of it twice over, once with every key and drag waiting on a frame drawn in software.
  test.setTimeout(600_000);
  const errors: string[] = [];
  // Closed: the scene's chunk never loads, so nothing is drawn, and the page says so.
  const closed = await browser.newPage();
  await closed.route(/\/assets\/scene-[^/]*\.js$/, (route) => route.abort());
  await script(closed, errors);
  await expect(scene(closed)).toHaveAttribute('data-state', 'failed');
  await speed(closed, '16×');
  await at(closed, COMPARED_S + 1, 'Pause');
  const without = await plantRecord(closed);
  await closed.close();

  // Open, and moved about all the while: every area, the camera, the overlay, a train followed.
  const page = await browser.newPage();
  await script(page, errors);
  await expect(scene(page)).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  await speed(page, '16×');
  await expect(trainOf(page, '1T01')).toBeAttached({ timeout: 60_000 });
  const sent = () => page.evaluate(() => (globalThis as WireWindow).wire.sent.length);
  const before = await sent();
  await scene(page).scrollIntoViewIfNeeded();
  await page.getByRole('switch', { name: 'Show what the interlocking believes' }).check();
  for (const area of ['terminus', 'single', 'junction']) {
    await panel(page).locator(`[data-area-label="${area}"]`).click();
    const view = page.locator('.scene-view');
    await view.focus();
    for (const key of ['ArrowRight', 'ArrowUp', '+', '+', 'ArrowLeft', '-', 'ArrowDown']) {
      await page.keyboard.press(key);
    }
    const box = await view.boundingBox();
    if (box === null) throw new Error('No scene');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 20, { steps: 4 });
    await page.mouse.up();
    await page.mouse.click(box.x + box.width / 3, box.y + box.height / 2);
  }
  await follow(page, '1T01');
  await expect(scene(page)).toHaveAttribute('data-following', /./);
  // None of it was a word to the worker, so none of it is in the run's script.
  expect(await sent()).toBe(before);
  await at(page, COMPARED_S + 1, 'Pause');
  expect((await drawn(page)).values?.trains.length).toBeGreaterThan(0);
  const beside = await plantRecord(page);
  await page.close();

  // The railway moved, so the same record is worth something: trains ran, and the script
  // is in it.
  expect(new Set(without).size).toBeGreaterThan(COMPARED_S * 0.9);
  expect(without.at(-1)).toContain('["L_T8",false,true');
  expect(without.at(-1)).toContain('["J_T4",false,false,["trackCircuitClear"]');
  expect(beside).toEqual(without);
  expect(errors).toEqual([]);
});
