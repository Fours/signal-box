import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // examples/, dev/ and site/ import the app by its own name. Under test that's the source, not dist/.
    alias: { 'signal-box': fileURLToPath(new URL('./src/index.ts', import.meta.url)) },
  },
  test: {
    include: ['test/**/*.test.ts', 'dev/**/*.test.tsx', 'site/**/*.test.{ts,tsx}'],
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
