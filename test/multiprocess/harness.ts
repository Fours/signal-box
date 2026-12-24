// Real processes for the multi-process tests (milestone 7, T3): the plant and three nodes from
// cluster/, against dist/, on TCP over loopback and the test Postgres, each railway on a fresh
// schema. Every process writes JSON lines (cluster/log.ts), each with when it was written on the
// clock they all share, which is this process's too, near enough: they're on one machine.
//
// Tests wait for what a process says or the plant records, never for a fixed time. The only timers
// here are how often a wait looks again, and deadlines, after which it fails and says what for.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import type { InterlockingEvent, PlantRecord } from 'signal-box';
import { readRecord } from '../../cluster/record.ts';
import { freshSchema, postgresUrl, withPostgres } from './postgres.ts';

const ROOT = resolve(import.meta.dirname, '../..');
/** How often a wait looks again, in ms. */
const LOOK_MS = 100;

/** One line a process wrote, and who wrote it. */
export interface Line {
  readonly from: string;
  readonly ev: string;
  /** When it was written, in ms since the Unix epoch. */
  readonly at: number;
  readonly [key: string]: unknown;
}

/** An entity as a line names it, such as `area/J`. */
export type Entity = string;

/** Ports nothing is listening on now, picked together so none repeats. */
async function freePorts(count: number): Promise<number[]> {
  const servers = Array.from({ length: count }, () => createServer());
  const ports = await Promise.all(
    servers.map(
      (server) =>
        new Promise<number>((done, fail) => {
          server.once('error', fail);
          server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            if (address === null || typeof address === 'string') fail(new Error('no port'));
            else done(address.port);
          });
        }),
    ),
  );
  await Promise.all(servers.map((s) => new Promise((done) => s.close(done))));
  return ports;
}

/** One process at a fixed port, started and started again by the harness. */
export class Proc {
  readonly name: string;
  readonly address: string;
  readonly #script: string;
  readonly #env: Readonly<Record<string, string>>;
  readonly #lines: Line[];
  #child: ChildProcess | undefined;
  #exited: Promise<number | null> = Promise.resolve(null);
  stderr = '';
  /** How many lines there were when it last started: every later one of its own is this start's. */
  since = 0;

  constructor(
    name: string,
    address: string,
    script: string,
    env: Readonly<Record<string, string>>,
    lines: Line[],
  ) {
    this.name = name;
    this.address = address;
    this.#script = resolve(ROOT, 'cluster', script);
    this.#env = env;
    this.#lines = lines;
  }

  get pid(): number | undefined {
    return this.#child?.pid;
  }

  /** Starts it, with `env` on top of the railway's. */
  start(env: Readonly<Record<string, string>> = {}): void {
    if (this.#child !== undefined) throw new Error(`${this.name} is already running`);
    this.stderr = '';
    this.since = this.#lines.length;
    const child = spawn(process.execPath, [this.#script], {
      cwd: ROOT,
      env: { ...process.env, ...this.#env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.#child = child;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.stderr += chunk;
    });
    createInterface({ input: child.stdout }).on('line', (text) => {
      this.#lines.push({ ...(JSON.parse(text) as Line), from: this.name });
    });
    this.#exited = new Promise((done) => {
      // On close, not exit, so everything it wrote has been read.
      child.once('close', (code) => {
        this.#child = undefined;
        done(code);
      });
    });
  }

  /** `kill -9`: no goodbye, no handing over. Resolves once it has gone. */
  async kill(): Promise<void> {
    this.#child?.kill('SIGKILL');
    await this.#exited;
  }

  /** SIGTERM. Resolves with its exit code once it has gone. */
  stop(): Promise<number | null> {
    this.#child?.kill('SIGTERM');
    return this.#exited;
  }

  /** Resolves with its exit code once it has gone of itself. */
  exited(): Promise<number | null> {
    return this.#exited;
  }
}

/** What the judge said of a run. */
export interface Verdict {
  readonly code: number | null;
  readonly text: string;
}

/** The plant and three nodes, on one fresh schema, with none of them started. */
export class TestRailway {
  readonly schema = freshSchema();
  readonly plant: Proc;
  readonly nodes: readonly Proc[];
  /** Every line of every process, in the order they arrived. */
  readonly lines: Line[] = [];
  readonly #dir = mkdtempSync(join(tmpdir(), 'signal-box-'));
  readonly recordFile = join(this.#dir, 'record.jsonl');
  readonly #env: Readonly<Record<string, string>>;
  /** What tells the plant to serve the panel. */
  readonly #panelEnv: Readonly<Record<string, string>>;
  /** Where the plant serves the panel, if it was asked to. */
  readonly panelPort: number | undefined;

  private constructor(ports: readonly number[], panelPort?: number) {
    this.panelPort = panelPort;
    const addresses = ports.map((p) => `127.0.0.1:${String(p)}`);
    this.#env = {
      CLUSTER_SECRET: 'multiprocess-secret',
      SEEDS: addresses.join(','),
      TROUPE_POSTGRES_URL: postgresUrl(process.env),
      TROUPE_SCHEMA: this.schema,
      RECORD_FILE: this.recordFile,
    };
    const proc = (name: string, i: number, script: string): Proc => {
      const env = { ...this.#env, NODE_NAME: name, NODE_PORT: String(ports[i]) };
      return new Proc(name, addresses[i] ?? '', script, env, this.lines);
    };
    this.plant = proc('plant', 0, 'plant.ts');
    this.nodes = [1, 2, 3].map((i) => proc(`node-${String(i)}`, i, 'node.ts'));
    this.#panelEnv =
      panelPort === undefined
        ? {}
        : { PANEL_PORT: String(panelPort), NODE_NAMES: this.nodes.map((n) => n.name).join(',') };
  }

  /**
   * A railway on ports of its own, with the panel served too if asked. Given `firstPort`, they're the
   * five from it, the plant's first and the panel's last: Troupe places shards by the nodes'
   * addresses, so the same ports have each node hold the same things every time.
   */
  static async create({
    panel = false,
    firstPort,
  }: { panel?: boolean; firstPort?: number } = {}): Promise<TestRailway> {
    const ports =
      firstPort === undefined ? await freePorts(5) : [0, 1, 2, 3, 4].map((i) => firstPort + i);
    return new TestRailway(ports.slice(0, 4), panel ? ports[4] : undefined);
  }

  /** Starts every process, and waits for the timetable to start. */
  async start(): Promise<void> {
    this.plant.start(this.#panelEnv);
    for (const node of this.nodes) node.start();
    await this.waitFor('the timetable to start', () => this.said('timetable')[0], 60_000);
  }

  /** The lines with event `ev`, from line `since` on, of `from` alone if given. */
  said(ev: string, since = 0, from?: Proc): Line[] {
    return this.lines
      .slice(since)
      .filter((l) => l.ev === ev && (from === undefined || l.from === from.name));
  }

  /** What each running node holds now, by what each said it started and stopped. */
  held(): Map<Entity, Proc> {
    const held = new Map<Entity, Proc>();
    for (const node of this.nodes) {
      if (node.pid === undefined) continue;
      const mine = new Set<Entity>();
      for (const line of this.lines.slice(node.since)) {
        if (line.from !== node.name) continue;
        const entity = String(line['entity']);
        if (line.ev === 'entityStarted') mine.add(entity);
        else if (line.ev === 'entityStopped') mine.delete(entity);
      }
      for (const entity of mine) held.set(entity, node);
    }
    return held;
  }

  /** Waits until nothing has moved between nodes for 5 s: the shards are where they'll stay. */
  async settled(): Promise<void> {
    const moves = (): number =>
      this.said('shardAcquired').length + this.said('shardReleased').length;
    let seen = moves();
    let quietFrom = Date.now();
    await this.waitFor(
      'the shards to settle',
      () => {
        if (moves() !== seen) {
          seen = moves();
          quietFrom = Date.now();
        }
        return Date.now() - quietFrom > 5_000;
      },
      60_000,
    );
  }

  /** The plant's record so far. */
  record(): readonly PlantRecord[] {
    return readRecord(this.recordFile).entries;
  }

  /** An area's events so far, each with when it was stored. */
  async areaEvents(stream: string): Promise<{ at: number; event: InterlockingEvent }[]> {
    const { rows } = await withPostgres((pool) =>
      pool.query<{ timestamp: string; event: InterlockingEvent }>(
        `SELECT timestamp, event FROM "${this.schema}".events WHERE persistence_id = $1 ORDER BY seq`,
        [stream],
      ),
    );
    return rows.map((r) => ({ at: Number(r.timestamp), event: r.event }));
  }

  /** Runs the judge on the run so far, on another file than the plant's if given. */
  async judge(entries?: readonly PlantRecord[]): Promise<Verdict> {
    const env: Record<string, string> = {};
    if (entries !== undefined) {
      const { run } = readRecord(this.recordFile);
      env['RECORD_FILE'] = join(this.#dir, 'edited.jsonl');
      writeFileSync(
        env['RECORD_FILE'],
        [{ run }, ...entries].map((l) => `${JSON.stringify(l)}\n`).join(''),
      );
    }
    const child = spawn(process.execPath, [resolve(ROOT, 'cluster/judge.ts')], {
      cwd: ROOT,
      env: { ...process.env, ...this.#env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let text = '';
    for (const out of [child.stdout, child.stderr]) {
      out.setEncoding('utf8');
      out.on('data', (chunk: string) => {
        text += chunk;
      });
    }
    const code = await new Promise<number | null>((done) => child.once('close', done));
    return { code, text };
  }

  /**
   * Resolves with what `look` finds, looking again until it finds something. Fails after
   * `timeoutMs`, naming `what`, with the last lines and what each process wrote to stderr.
   */
  async waitFor<T>(
    what: string,
    look: () => T | undefined | false,
    timeoutMs = 30_000,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = look();
      if (found !== undefined && found !== false) return found;
      if (Date.now() > deadline) break;
      await sleep(LOOK_MS);
    }
    const tail = this.lines.slice(-30).map((l) => JSON.stringify(l));
    const stderr = [this.plant, ...this.nodes]
      .filter((p) => p.stderr !== '')
      .map((p) => `${p.name} stderr: ${p.stderr.slice(-2_000)}`);
    throw new Error(
      [`Timed out after ${String(timeoutMs)} ms waiting for ${what}`, ...tail, ...stderr].join(
        '\n',
      ),
    );
  }

  /**
   * Errors the processes logged, and actors that failed. Not the dispatcher's starts before the
   * timetable's time 0, which are refused, and harmless (decision 0031).
   */
  problems(): Line[] {
    const early = (l: Line): boolean =>
      (l['error'] as { message?: string } | undefined)?.message === 'The timetable has not started';
    return this.lines.filter(
      (l) => (l.ev === 'log' && l['level'] === 'error' && !early(l)) || l.ev === 'failed',
    );
  }

  /** Kills whatever still runs, and removes the schema and the record. */
  async close(): Promise<void> {
    await Promise.all([this.plant, ...this.nodes].map((p) => p.kill()));
    await withPostgres((pool) => pool.query(`DROP SCHEMA IF EXISTS "${this.schema}" CASCADE`));
    rmSync(this.#dir, { recursive: true, force: true });
  }
}
