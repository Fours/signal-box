import process from 'node:process';
import { defineConfig } from 'vitest/config';
import base from './vitest.config.ts';

// npm run mutate (milestone 7, T7; decision 0034). scripts/mutate.ts picks a target's test files and
// passes them in SIGNAL_BOX_MUTATE_TESTS, which Stryker's worker processes inherit, so the list of
// targets lives in one place. The setup file is the main config's, since a target asks what
// `npm test` would notice, and that judges every plant a test makes.
const tests = process.env['SIGNAL_BOX_MUTATE_TESTS'];
if (tests === undefined) {
  throw new Error('vitest.mutate.config.ts is run by scripts/mutate.ts (npm run mutate).');
}

export default defineConfig({
  ...(base.resolve === undefined ? {} : { resolve: base.resolve }),
  test: { include: tests.split(','), setupFiles: ['test/setup/every-plant.ts'] },
});
