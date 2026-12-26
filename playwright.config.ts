import { defineConfig, devices } from '@playwright/test';
import { BASE_URL, LOCAL, PORT } from './e2e/site.ts';

// The built demo site in Chromium, served by `vite preview`. `npm run test:e2e` builds it first.
// With E2E_BASE_URL set, as `npm run test:e2e:live` does, the tests run against the deployed site
// instead, and nothing is served locally. `npm run measure:rate` adds the `rate` project, which
// measures the fastest rate the worker keeps up with, for decision 0016.
//
// The 3D scene under the panel (milestone 6) needs WebGL, which CI's runner has only in software.
// Every project but `scene` turns WebGL off, so the scene says it couldn't start and draws
// nothing, and no test times a page with a software renderer drawing beside it. `scene` draws it
// in SwiftShader, here as on CI, at its low quality, and checks what it drew, never how fast.
// SwiftShader takes every core it's given, so on CI `scene` has a job and a runner of its own, one
// test at a time: beside them, other tests were starved, and read the page before it caught up.
// `SCENE_SHOT=1` adds `scene-shot`, which draws it on this machine's GPU for decision 0030's
// screenshot, and the panel's pictures in the write-up (`npm run shot:design`).
const CI = process.env.CI !== undefined;
const noWebGL = { launchOptions: { args: ['--disable-3d-apis'] } };

export default defineConfig({
  testDir: 'e2e',
  // The real cluster's page has a config of its own, playwright.cluster.config.ts.
  testIgnore: /[\\/]e2e[\\/]cluster[\\/]/,
  forbidOnly: CI,
  retries: 0,
  reporter: CI ? [['list'], ['github']] : 'list',
  use: { baseURL: BASE_URL },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], ...noWebGL },
      testIgnore: [
        /[\\/]e2e[\\/]cluster[\\/]/,
        /rate\.spec/,
        /phone\.spec/,
        /frames\.spec/,
        /replay-budget\.spec/,
        /scene\.spec/,
        /beside\.spec/,
        /incidents\.spec/,
        /little-railway\.spec/,
        /(scene|design)-shot\.spec/,
        /measure-scene\.spec/,
      ],
    },
    {
      name: 'scene',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
      },
      testMatch: /[\\/](scene|beside|incidents|little-railway)\.spec\.ts$/,
      ...(CI ? { workers: 1 } : {}),
    },
    // The frame budget, once every other test has finished, so no second browser shares the
    // machine while it measures. On GitHub's four-core runner, Playwright's two workers had it
    // timing frames beside a fault test's railway, and it timed the neighbour as much as the page.
    {
      name: 'frames',
      use: { ...devices['Desktop Chrome'], ...noWebGL },
      testMatch: /frames\.spec/,
      // On CI the scene has another runner, so there's nothing of it to wait for.
      dependencies: CI ? ['chromium', 'phone'] : ['chromium', 'phone', 'scene'],
    },
    // The replay budget, alone after the frames, for the same reason: beside the hunt page's
    // replays on that runner it timed them too (milestone 5, T9).
    {
      name: 'replay-budget',
      use: { ...devices['Desktop Chrome'], ...noWebGL },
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
        ...noWebGL,
      },
      testMatch: /phone\.spec/,
    },
    ...(process.env.MEASURE_RATE === undefined
      ? []
      : [
          {
            name: 'rate',
            use: { ...devices['Desktop Chrome'], ...noWebGL },
            testMatch: /rate\.spec/,
          },
        ]),
    // `npm run measure:scene`: the scene's frame budget on this machine's GPU, with vsync and the
    // frame-rate limit off, so the frame rate shows the room left (decision 0008).
    ...(process.env.MEASURE_SCENE === undefined
      ? []
      : [
          {
            name: 'measure-scene',
            use: {
              ...devices['Desktop Chrome'],
              viewport: { width: 1600, height: 1100 },
              deviceScaleFactor: 2,
              launchOptions: {
                args: [
                  '--use-angle=metal',
                  '--enable-gpu',
                  '--ignore-gpu-blocklist',
                  '--disable-gpu-vsync',
                  '--disable-frame-rate-limit',
                ],
              },
            },
            testMatch: /measure-scene\.spec/,
          },
        ]),
    ...(process.env.SCENE_SHOT === undefined
      ? []
      : [
          {
            name: 'scene-shot',
            use: {
              ...devices['Desktop Chrome'],
              viewport: { width: 1600, height: 1100 },
              deviceScaleFactor: 2,
              launchOptions: {
                args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
              },
            },
            testMatch: /(scene|design)-shot\.spec/,
          },
        ]),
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
