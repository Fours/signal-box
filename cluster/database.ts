// What a process keeps in Postgres: the journal and the shard leases, as Troupe has them, and the
// run's row, beside them in one schema. The row holds the facts a node in its own process can't
// read from the world (milestone 7, "What sharing a process has hidden").
import pg from 'pg';
import type { Scheduler } from '@kylewillett/troupe';
import { postgresShardStore, type PostgresShardStore } from '@kylewillett/troupe/cluster/postgres';
import {
  postgresPersistence,
  type PostgresPersistence,
} from '@kylewillett/troupe/persistence/postgres';
import type { ReadDatabaseClock } from './clock.ts';
import type { DatabaseEnv } from './env.ts';
import { describeError, type Log } from './log.ts';

/** A run's facts, written once by the plant's process as it starts. */
export interface RunFacts {
  readonly id: string;
  /** What the plant draws its chance from. */
  readonly seed: number;
  /** The commit the processes were built from. */
  readonly commit: string;
  /** The timetable's file in `timetables/`, which names its layout. */
  readonly timetable: string;
  /** How long a train's computer may go without hearing its cab, in ms: the plant's to say. */
  readonly holdMs: number;
}

/** The run's row. */
export interface Run extends RunFacts {
  /** The timetable's time 0, in ms since the Unix epoch, or null until every member is up. */
  readonly startsAt: number | null;
}

/** An event as the journal holds it, with when it was stored, by the storing process's clock. */
export interface StoredEvent {
  readonly persistenceId: string;
  readonly seq: number;
  readonly time: number;
  readonly event: unknown;
}

/** The database has a run in it already, so the plant can't start another there. */
export class RunExistsError extends Error {
  override readonly name = 'RunExistsError';
  constructor(run: Run | null) {
    const which = run === null ? 'a run' : `run ${run.id}, on ${run.timetable},`;
    super(
      `The database has ${which} in it already, and the railway it was on went with the plant's ` +
        `process: its journals describe trains that no longer exist. Run npm run cluster:down to ` +
        `remove it, then start again.`,
    );
  }
}

export interface Database {
  readonly persistence: PostgresPersistence;
  readonly shards: PostgresShardStore;
  /** Postgres's clock, in ms since the Unix epoch. */
  readonly readClock: ReadDatabaseClock;
  /** Creates whatever tables are missing. Safe on every start, from every process at once. */
  setup(): Promise<void>;
  /**
   * Writes the run's row, for the plant's process alone.
   * @throws RunExistsError if there's one already, whoever wrote it.
   */
  createRun(run: RunFacts): Promise<void>;
  /** Says when the timetable's time 0 is. */
  startRun(startsAt: number): Promise<void>;
  /** The run's row, or null before the plant has written it. */
  readRun(): Promise<Run | null>;
  /** Every event in the journal, in the order stored. */
  readEvents(): Promise<StoredEvent[]>;
  close(): Promise<void>;
}

interface RunRow {
  readonly id: string;
  readonly seed: string;
  readonly commit: string;
  readonly timetable: string;
  readonly hold_ms: number;
  readonly starts_at: string | null;
}

/** An advisory lock of this file's own, so processes starting at once don't race to make a table. */
const RUN_LOCK = 7_031;

/**
 * The database, on a pool of its own. Every timestamp in the journal is read from `scheduler`, the
 * clock the process runs on, so it can be compared with the plant's record (decision 0003).
 * @param max The most connections it opens. Default 10.
 */
export function openDatabase(env: DatabaseEnv, scheduler: Scheduler, log: Log, max = 10): Database {
  const pool = new pg.Pool({
    connectionString: env.postgresUrl,
    max,
    connectionTimeoutMillis: 5_000,
  });
  pool.on('error', (error) => {
    log.emit('log', { level: 'error', msg: 'postgres pool error', error: describeError(error) });
  });
  const { schema } = env;
  const clock = (): number => scheduler.now();
  const persistence = postgresPersistence({ pool, schema, clock });
  const shards = postgresShardStore({ pool, schema });
  const run = `"${schema}".run`;

  /** One row at most: its key can only be true. */
  const createTable = async (): Promise<void> => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [RUN_LOCK]);
      await client.query(`CREATE TABLE IF NOT EXISTS ${run} (
        only_one BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (only_one),
        id TEXT NOT NULL,
        seed BIGINT NOT NULL,
        commit TEXT NOT NULL,
        timetable TEXT NOT NULL,
        hold_ms INTEGER NOT NULL,
        starts_at BIGINT
      )`);
      await client.query('COMMIT');
      client.release();
    } catch (error) {
      // Discarded, so the pool never hands out a connection left inside a transaction.
      client.release(true);
      throw error;
    }
  };

  const readRun = async (): Promise<Run | null> => {
    const { rows } = await pool.query<RunRow>(
      `SELECT id, seed, commit, timetable, hold_ms, starts_at FROM ${run}`,
    );
    const row = rows[0];
    if (row === undefined) return null;
    return {
      id: row.id,
      seed: Number(row.seed),
      commit: row.commit,
      timetable: row.timetable,
      holdMs: row.hold_ms,
      startsAt: row.starts_at === null ? null : Number(row.starts_at),
    };
  };

  return {
    persistence,
    shards,
    async readClock() {
      const { rows } = await pool.query<{ ms: string }>(
        'SELECT extract(epoch FROM clock_timestamp()) * 1000 AS ms',
      );
      return Number(rows[0]?.ms);
    },
    async setup() {
      await persistence.setup();
      await shards.setup();
      await createTable();
    },
    async createRun({ id, seed, commit, timetable, holdMs }) {
      const { rows } = await pool.query(
        `INSERT INTO ${run} (id, seed, commit, timetable, hold_ms) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING RETURNING id`,
        [id, seed, commit, timetable, holdMs],
      );
      if (rows.length === 0) throw new RunExistsError(await readRun());
    },
    async startRun(startsAt) {
      await pool.query(`UPDATE ${run} SET starts_at = $1`, [startsAt]);
    },
    readRun,
    async readEvents() {
      const { rows } = await pool.query<{
        persistence_id: string;
        seq: string;
        timestamp: string;
        event: unknown;
      }>(
        `SELECT persistence_id, seq, timestamp, event FROM "${schema}".events ORDER BY global_offset`,
      );
      return rows.map((r) => ({
        persistenceId: r.persistence_id,
        seq: Number(r.seq),
        time: Number(r.timestamp),
        event: r.event,
      }));
    },
    close: () => pool.end(),
  };
}
