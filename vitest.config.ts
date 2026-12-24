import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

const source = (file: string): string => fileURLToPath(new URL(`./src/${file}`, import.meta.url));

export default defineConfig({
  resolve: {
    // examples/, cluster/, dev/ and site/ import the app by its own name. Under test that's the
    // source, not dist/. Matched whole, since a plain name would also match its other entries.
    alias: [
      { find: /^signal-box$/, replacement: source('index.ts') },
      { find: /^signal-box\/rehearsal$/, replacement: source('rehearsal/index.ts') },
      { find: /^signal-box\/replay$/, replacement: source('replay.ts') },
    ],
  },
  test: {
    include: ['test/**/*.test.ts', 'dev/**/*.test.tsx', 'site/**/*.test.{ts,tsx}'],
    // Real processes on Postgres, which npm run test:cluster runs (milestone 7, T3).
    exclude: [...configDefaults.exclude, 'test/multiprocess/**'],
    passWithNoTests: true,
    // Vitest hands CSS back empty, but the scene's palette reads the panel's tokens (milestone 6).
    css: { include: [/tokens\.css/] },
    // Every plant a test makes is judged by the safety invariants when the test ends (milestone 4, T3).
    setupFiles: ['test/setup/every-plant.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // Entry points only re-export, so they have no lines worth measuring. The pattern above also
      // matches site/src/, whose scene is drawn and measured in Chromium, not here (milestone 6).
      exclude: ['src/index.ts', 'src/**/*.d.ts', 'site/**'],
      thresholds: { lines: 90 },
    },
  },
});
