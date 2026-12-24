import { defineConfig, devices } from '@playwright/test';

// The panel on the real cluster (milestone 7, T5), in Chromium: each file starts the plant and three
// nodes as processes, on Postgres and at real time (test/multiprocess/harness.ts), and opens the page
// the plant serves. `npm run test:e2e:cluster` builds the app and the page first. Apart from the
// site's tests, which need no Postgres.
//
// One file at a time, since the panel's checks that the plant keeps its ticks. `close-up` draws in
// SwiftShader, which takes every core it's given, so it's last, and checks no ticks.
// `npm run measure:ticks` adds `ticks`, half an hour of the timetable, for decision 0032.
const CI = process.env.CI !== undefined;
const noWebGL = { launchOptions: { args: ['--disable-3d-apis'] } };

export default defineConfig({
  testDir: 'e2e/cluster',
  globalSetup: './test/multiprocess/setup.ts',
  forbidOnly: CI,
  retries: 0,
  workers: 1,
  reporter: CI ? [['list'], ['github']] : 'list',
  projects: [
    {
      name: 'panel',
      use: { ...devices['Desktop Chrome'], ...noWebGL },
      testMatch: /panel\.spec/,
    },
    {
      name: 'close-up',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
      },
      testMatch: /close-up\.spec/,
      dependencies: ['panel'],
    },
    ...(process.env.MEASURE_TICKS === undefined
      ? []
      : [
          {
            name: 'ticks',
            use: { ...devices['Desktop Chrome'], ...noWebGL },
            testMatch: /ticks\.spec/,
          },
        ]),
  ],
});
