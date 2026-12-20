import { defineConfig, devices } from '@playwright/test';
import { BASE_URL, LOCAL, PORT } from './e2e/site.ts';

// The built demo site in Chromium, served by `vite preview`. `npm run test:e2e` builds it first.
// With E2E_BASE_URL set, as `npm run test:e2e:live` does, the tests run against the deployed site
// instead, and nothing is served locally. `npm run measure:rate` adds the `rate` project, which
// measures the fastest rate the worker keeps up with, for decision 0016.
const CI = process.env.CI !== undefined;

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: CI,
  retries: 0,
  reporter: CI ? [['list'], ['github']] : 'list',
  use: { baseURL: BASE_URL },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: [/rate\.spec/, /phone\.spec/, /frames\.spec/, /replay-budget\.spec/],
    },
    // The frame budget, once every other test has finished, so no second browser shares the
    // machine while it measures. On GitHub's four-core runner, Playwright's two workers had it
    // timing frames beside a fault test's railway, and it timed the neighbour as much as the page.
    {
      name: 'frames',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /frames\.spec/,
      dependencies: ['chromium', 'phone'],
    },
    // The replay budget, alone after the frames, for the same reason: beside the hunt page's
    // replays on that runner it timed them too (milestone 5, T9).
    {
      name: 'replay-budget',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /replay-budget\.spec/,
      dependencies: ['frames'],
    },
    // A phone: narrow, and touch only, where the panel page shows its notice (T9).
    {
      name: 'phone',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 375, height: 812 },
        isMobile: true,
        hasTouch: true,
      },
      testMatch: /phone\.spec/,
    },
    ...(process.env.MEASURE_RATE === undefined
      ? []
      : [{ name: 'rate', use: { ...devices['Desktop Chrome'] }, testMatch: /rate\.spec/ }]),
  ],
  webServer: LOCAL
    ? {
        command: `npm run site:preview -- --port ${String(PORT)} --strictPort`,
        url: BASE_URL,
        reuseExistingServer: !CI,
        timeout: 30_000,
      }
    : [],
});
