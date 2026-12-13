import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// The page imports only types from the app, so its main chunk holds no Troupe core, no Zod and no
// simulation: they load in the worker only (milestone 3, "Repo shape"). The site's build lists
// which modules went into which chunk in site/dist/.vite/chunks.json. Backstage's UI, with React
// inside it, is a chunk of its own, which the page loads only when Backstage is opened (T8).

interface ChunkList {
  readonly build: 'page' | 'worker';
  readonly file: string;
  readonly entry: boolean;
  readonly modules: readonly string[];
}

const chunks = JSON.parse(
  readFileSync(new URL('../site/dist/.vite/chunks.json', import.meta.url), 'utf8'),
) as ChunkList[];

const troupeCore = (m: string) =>
  m.startsWith('node_modules/@kylewillett/troupe/') && !m.includes('/backstage/ui');
const zod = (m: string) => m.startsWith('node_modules/zod/');
const app = (m: string) => m.startsWith('src/');

test("the page's main chunk holds no Troupe core, no Zod and no simulation", () => {
  const main = chunks.filter((c) => c.build === 'page' && c.entry);
  expect(main.map((c) => c.file)).toEqual([
    expect.stringMatching(/^assets\/index-.*\.js$/) as unknown,
  ]);
  const modules = main.flatMap((c) => c.modules);
  expect(modules.filter(troupeCore)).toEqual([]);
  expect(modules.filter(zod)).toEqual([]);
  expect(modules.filter(app)).toEqual([]);
  expect(modules).toContain('site/src/panel/Panel.tsx');
});

test("Backstage's UI is a chunk of its own, loaded only once it's opened", () => {
  const ui = (m: string) =>
    m.includes('node_modules/@kylewillett/troupe/') && m.includes('/backstage/ui');
  const main = chunks.filter((c) => c.build === 'page' && c.entry).flatMap((c) => c.modules);
  expect(main.filter(ui)).toEqual([]);
  const own = chunks.filter((c) => c.build === 'page' && !c.entry && c.modules.some(ui));
  expect(own.map((c) => c.file)).toEqual([expect.stringMatching(/^assets\/ui-.*\.js$/) as unknown]);
});

test("the worker's chunk holds all three, so the check above would see them", () => {
  const modules = chunks.filter((c) => c.build === 'worker').flatMap((c) => c.modules);
  expect(modules.some(troupeCore)).toBe(true);
  expect(modules.some(zod)).toBe(true);
  expect(modules).toContain('src/worker/live-run.ts');
  expect(modules).toContain('site/src/worker.ts');
});
