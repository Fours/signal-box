import { defineConfig, devices } from '@playwright/test';

// The built demo site in Chromium, served by `vite preview`. `npm run test:e2e` builds it first.
// `npm run measure:rate` adds the `rate` project, which measures the fastest rate the worker keeps
// up with, for decision 0016.
const PORT = 4180;
const CI = process.env.CI !== undefined;

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: CI,
  retries: 0,
  reporter: CI ? [['list'], ['github']] : 'list',
  use: { baseURL: `http://localhost:${String(PORT)}/` },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: /rate\.spec/ },
    ...(process.env.MEASURE_RATE === undefined
      ? []
      : [{ name: 'rate', use: { ...devices['Desktop Chrome'] }, testMatch: /rate\.spec/ }]),
  ],
  webServer: {
    command: `npm run site:preview -- --port ${String(PORT)} --strictPort`,
    url: `http://localhost:${String(PORT)}/`,
    reuseExistingServer: !CI,
    timeout: 30_000,
  },
});
