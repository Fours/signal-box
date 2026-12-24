import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { LOCAL } from './site.ts';

// The page for the real cluster (milestone 7, T5) is built for the plant's process to serve, by
// `npm run cluster:page`, and never by the site's build: it would have nothing to connect to there.
test.skip(!LOCAL, "what was built is the local build's");

const DIST = new URL('../site/dist/', import.meta.url);

test("the site's build has no page for the real cluster", async ({ request }) => {
  expect(existsSync(new URL('cluster/', DIST))).toBe(false);
  const pages = readdirSync(DIST, { recursive: true, encoding: 'utf8' }).filter((f) =>
    f.endsWith('.html'),
  );
  expect(pages).toContain('index.html');
  for (const page of pages) {
    expect(readFileSync(new URL(page, DIST), 'utf8')).not.toContain('The real cluster');
  }
  expect(readFileSync(new URL('.vite/chunks.json', DIST), 'utf8')).not.toContain('site/cluster/');
  // The preview answers with the panel's page for any address it doesn't know, as the site does.
  const answer = await request.get('/cluster/');
  expect(await answer.text()).not.toContain('The real cluster');
});
