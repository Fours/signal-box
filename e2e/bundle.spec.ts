import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { LOCAL } from './site.ts';

// The page imports only types from the app, so its main chunk holds no Troupe core, no Zod and no
// simulation: they load in the worker only (milestone 3, "Repo shape"). The site's build lists
// which modules went into which chunk in site/dist/.vite/chunks.json. Backstage's UI, with React
// inside it, is a chunk of its own, which the page loads only when Backstage is opened (T8). The
// how-it-works, hunt and design pages load none of the panel, and posthog-js is a chunk of its own (T9).
// Three.js and the scene's render/ are a chunk of their own, which the page loads after the panel's
// first render (milestone 6). The chunk list is the local build's, so against the live site there's
// nothing here to check.

test.skip(!LOCAL, "the chunk list is the local build's");

interface ChunkList {
  readonly build: 'page' | 'worker';
  readonly file: string;
  readonly entry: boolean;
  readonly imports: readonly string[];
  readonly modules: readonly string[];
}

const chunks = JSON.parse(
  readFileSync(new URL('../site/dist/.vite/chunks.json', import.meta.url), 'utf8'),
) as ChunkList[];

/** Every module a page loads at once: its entry's, and those of each chunk it imports statically. */
function loadedBy(entry: string): string[] {
  const seen = new Set<ChunkList>();
  const load = (c: ChunkList | undefined) => {
    if (c === undefined || seen.has(c)) return;
    seen.add(c);
    for (const file of c.imports) load(chunks.find((x) => x.build === 'page' && x.file === file));
  };
  load(chunks.find((c) => c.build === 'page' && c.entry && c.file.startsWith(`assets/${entry}-`)));
  return [...seen].flatMap((c) => c.modules);
}
/** The pages that draw the panel: the demo network's, and Little Railway's (milestone 6, T8). */
const PANELS = ['index', 'littleRailway'] as const;

const troupeCore = (m: string) =>
  m.startsWith('node_modules/@kylewillett/troupe/') && !m.includes('/backstage/ui');
const zod = (m: string) => m.startsWith('node_modules/zod/');
const app = (m: string) => m.startsWith('src/');

test('the pages with the panel load no Troupe core, no Zod and no simulation', () => {
  for (const page of PANELS) {
    const modules = loadedBy(page);
    expect(modules.filter(troupeCore)).toEqual([]);
    expect(modules.filter(zod)).toEqual([]);
    expect(modules.filter(app)).toEqual([]);
    expect(modules).toContain('site/src/panel/Panel.tsx');
  }
});

test("Little Railway's page loads what the demo network's does, and nothing more", () => {
  const code = (page: string) => loadedBy(page).filter((m) => !m.endsWith('.html'));
  expect(code('littleRailway').sort()).toEqual(code('index').sort());
});

test('the how-it-works, hunt and design pages load none of the panel, nor React', () => {
  const entries = chunks.filter((c) => c.build === 'page' && c.entry);
  expect(entries.map((c) => c.file).sort()).toEqual([
    expect.stringMatching(/^assets\/design-.*\.js$/) as unknown,
    expect.stringMatching(/^assets\/howItWorks-.*\.js$/) as unknown,
    expect.stringMatching(/^assets\/hunt-.*\.js$/) as unknown,
    expect.stringMatching(/^assets\/index-.*\.js$/) as unknown,
    expect.stringMatching(/^assets\/littleRailway-.*\.js$/) as unknown,
  ]);
  for (const [name, folder] of [
    ['howItWorks', 'how-it-works'],
    ['hunt', 'hunt'],
    ['design', 'design'],
  ] as const) {
    const modules = loadedBy(name);
    expect(modules).toContain(`site/src/${folder}/main.ts`);
    expect(modules.filter((m) => m.startsWith('node_modules/'))).toEqual([]);
    expect(modules.filter((m) => m.includes('/panel/'))).toEqual([]);
  }
});

test('posthog-js is a chunk of its own, which no page loads at once', () => {
  const posthog = (m: string) => m.startsWith('node_modules/posthog-js/');
  const own = chunks.filter((c) => c.build === 'page' && c.modules.some(posthog));
  expect(own.map((c) => [c.file, c.entry])).toEqual([
    [expect.stringMatching(/^assets\/posthog-.*\.js$/) as unknown, false],
  ]);
  expect(own[0]?.modules.every(posthog)).toBe(true);
  for (const page of [...PANELS, 'howItWorks', 'hunt', 'design']) {
    expect(loadedBy(page).filter(posthog)).toEqual([]);
  }
});

test("Backstage's UI is a chunk of its own, loaded only once it's opened", () => {
  const ui = (m: string) =>
    m.includes('node_modules/@kylewillett/troupe/') && m.includes('/backstage/ui');
  for (const page of PANELS) expect(loadedBy(page).filter(ui)).toEqual([]);
  const own = chunks.filter((c) => c.build === 'page' && !c.entry && c.modules.some(ui));
  expect(own.map((c) => c.file)).toEqual([expect.stringMatching(/^assets\/ui-.*\.js$/) as unknown]);
});

test('Three.js and the scene are a chunk of their own, in no other', () => {
  const three = (m: string) => m.startsWith('node_modules/three/');
  const render = (m: string) => m.startsWith('site/src/scene/render/');
  const page = chunks.filter((c) => c.build === 'page');
  for (const name of PANELS) {
    const modules = loadedBy(name);
    expect(modules.filter(three)).toEqual([]);
    expect(modules.filter(render)).toEqual([]);
    // The shell that loads it comes with the page.
    expect(modules).toContain('site/src/scene/Scene.tsx');
  }
  const own = page.filter((c) => c.modules.some((m) => three(m) || render(m)));
  expect(own.map((c) => [c.file, c.entry])).toEqual([
    [expect.stringMatching(/^assets\/scene-.*\.js$/) as unknown, false],
  ]);
  // With the panel's tokens, which the scene's palette reads as text.
  const modules = own[0]?.modules ?? [];
  expect(modules.filter((m) => !three(m) && !render(m))).toEqual(['site/src/tokens.css?raw']);
  expect(modules).toContain('site/src/scene/render/scene.ts');
  expect(modules.some(three)).toBe(true);
  expect(
    chunks
      .filter((c) => c.build === 'worker')
      .flatMap((c) => c.modules)
      .filter(three),
  ).toEqual([]);
});

test("the worker's chunk holds all three, so the check above would see them", () => {
  const modules = chunks.filter((c) => c.build === 'worker').flatMap((c) => c.modules);
  expect(modules.some(troupeCore)).toBe(true);
  expect(modules.some(zod)).toBe(true);
  expect(modules).toContain('src/worker/live-run.ts');
  expect(modules).toContain('site/src/worker.ts');
});

test('Rehearsal is a worker chunk of its own, loaded only when a run is replayed', () => {
  const rehearsal = (m: string) => m.startsWith('node_modules/@kylewillett/troupe/dist/rehearsal/');
  const worker = chunks.filter((c) => c.build === 'worker');
  const entry = worker.filter((c) => c.entry).flatMap((c) => c.modules);
  expect(entry.filter(rehearsal)).toEqual([]);
  expect(entry.filter((m) => m.startsWith('src/rehearsal/'))).toEqual([]);
  const own = worker.filter((c) => !c.entry && c.modules.some(rehearsal));
  expect(own.map((c) => c.file)).toEqual([
    expect.stringMatching(/^assets\/replay-.*\.js$/) as unknown,
  ]);
  expect(own[0]?.modules).toContain('src/worker/replay-run.ts');
  const page = chunks.filter((c) => c.build === 'page').flatMap((c) => c.modules);
  expect(page.filter(rehearsal)).toEqual([]);
});
