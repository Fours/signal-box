// Postgres for the multi-process tests: where it is, and fresh schemas.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { DEFAULT_POSTGRES_URL } from '../../cluster/env.ts';

/**
 * `TROUPE_POSTGRES_URL`, or the database from docker-compose.test.yml. In CI the variable is
 * required, so a misconfigured run fails instead of reaching some other database.
 */
export function postgresUrl(env: Readonly<Record<string, string | undefined>>): string {
  const url = env['TROUPE_POSTGRES_URL'];
  if (url !== undefined && url !== '') return url;
  const ci = env['CI'];
  if (ci !== undefined && ci !== '' && ci !== 'false') {
    throw new Error('TROUPE_POSTGRES_URL must be set when CI is set: test:cluster needs Postgres');
  }
  return DEFAULT_POSTGRES_URL;
}

/** Runs `work` on a connection to the test database. */
export async function withPostgres<T>(work: (pool: pg.Pool) => Promise<T>): Promise<T> {
  const pool = new pg.Pool({
    connectionString: postgresUrl(process.env),
    connectionTimeoutMillis: 5_000,
    max: 1,
  });
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}

/** A schema name no other test uses. */
export function freshSchema(): string {
  return `signalbox_test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
}
