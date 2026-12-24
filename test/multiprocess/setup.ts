import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { withPostgres } from './postgres.ts';

/**
 * Runs once before the multi-process tests: they need Postgres, and the processes they start run
 * cluster/ against dist/. `npm run test:cluster` builds first.
 */
export default async function setup(): Promise<void> {
  if (!existsSync(resolve(import.meta.dirname, '../../dist/index.js'))) {
    throw new Error(
      'The multi-process tests run against dist/: npm run build, or npm run test:cluster',
    );
  }
  try {
    await withPostgres((pool) => pool.query('SELECT 1'));
  } catch (error) {
    throw new Error(
      'test:cluster needs Postgres: npm run postgres:up, or set TROUPE_POSTGRES_URL',
      { cause: error },
    );
  }
}
