import { defineConfig } from 'vitest/config';

// npm run test:cluster: real processes from cluster/, against dist/, on TCP and Postgres, at real
// time (milestone 7, T3). The files run at once, each on ports and a schema of its own: a railway at
// real time leaves its processes idle nearly all the while, and a failover takes as long beside
// another as alone. No alias: `signal-box` is the build, as it is for the processes the tests start.
export default defineConfig({
  test: {
    include: ['test/multiprocess/**/*.test.ts'],
    globalSetup: ['test/multiprocess/setup.ts'],
    // Each test prints what the kill or the leave cost, which CI's log should keep.
    reporters: ['verbose'],
  },
});
