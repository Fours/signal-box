// How a process of the railway is configured: environment variables only, so the same files run under
// `npm run test:cluster` and Docker Compose (milestone 7).
//
// Every process that joins the cluster reads:
//
//   CLUSTER_SECRET       required: the shared secret every member proves (Troupe's 0027)
//   SEEDS                required: every member's address, comma-separated, the plant's first. The
//                        same list on each. The timetable starts once they're all up
//   NODE_PORT            default 2552
//   NODE_HOST            the interface to listen on, default 127.0.0.1
//   NODE_ADVERTISE       the address other members dial, default <NODE_HOST>:<NODE_PORT>
//   TIMINGS              JSON, optional: joinCluster's heartbeatMs, unreachableAfterMs,
//                        downAfterMs, seedTimeoutMs and leases. Leave it out for the defaults
//   BACKSTAGE_PORT       serve Backstage on this port, optional: left out, there's none
//   BACKSTAGE_HOST       the interface Backstage listens on, default 127.0.0.1
//
// and, with the judge:
//
//   TROUPE_POSTGRES_URL  default the test database from docker-compose.test.yml
//   TROUPE_SCHEMA        the schema for the journal, the leases and the run, default signal_box
//
// A node also reads:
//
//   NODE_NAME            what its entities say they run on, default its address
//
// The plant also reads:
//
//   RECORD_FILE          required, by the judge too: the file it writes the plant's record to
//   TIMETABLE            a file's name in timetables/, default network-hour
//   SEED                 what the plant draws its chance from, default 1
//   COMMIT               the commit the processes were built from, default unknown
//   PANEL_PORT           serve the panel on this port, optional: left out, there's none
//   PANEL_HOST           the interface the panel listens on, default 127.0.0.1
//   NODE_NAMES           what the panel calls the nodes, in SEEDS's order, default their hosts
//   BACKSTAGE_PORTS      the port each member's Backstage is opened on, in SEEDS's order, for the
//                        panel to link to. Left out, it links to none
import { PLANT_MEMBER } from 'signal-box';

/** The database from docker-compose.test.yml. */
export const DEFAULT_POSTGRES_URL = 'postgres://signalbox:signalbox@localhost:5442/signalbox';

const TIMINGS = new Set([
  'heartbeatMs',
  'unreachableAfterMs',
  'downAfterMs',
  'seedTimeoutMs',
  'leases',
]);

/** Where the run is kept. */
export interface DatabaseEnv {
  readonly postgresUrl: string;
  readonly schema: string;
}

/** What every member reads. */
export interface MemberEnv extends DatabaseEnv {
  readonly secret: string;
  readonly port: number;
  readonly host: string;
  readonly advertise: string;
  /** Every member's address, the plant's first. */
  readonly seeds: readonly string[];
  /** Passed to `joinCluster` as they are, so its own checks reject bad values. */
  readonly timings: Readonly<Record<string, unknown>>;
  /** Where to serve Backstage, or `undefined` for none. */
  readonly backstage: { readonly port: number; readonly host: string } | undefined;
}

export interface NodeEnv extends MemberEnv {
  readonly name: string;
}

export interface PlantEnv extends MemberEnv {
  readonly recordFile: string;
  readonly timetable: string;
  readonly seed: number;
  readonly commit: string;
  /** Where to serve the panel, or `undefined` for none. */
  readonly panel: PanelEnv | undefined;
}

export interface PanelEnv {
  readonly port: number;
  readonly host: string;
  /** Each node, as the panel names it, and its address. */
  readonly nodes: readonly { readonly name: string; readonly address: string }[];
  /** The port each member serves Backstage on, by its name. Empty for none to link to. */
  readonly backstage: Readonly<Record<string, number>>;
}

export interface JudgeEnv extends DatabaseEnv {
  readonly recordFile: string;
}

type Env = Readonly<Record<string, string | undefined>>;

/** A variable, or its fallback if it's missing or empty. */
function text(env: Env, key: string, fallback?: string): string {
  const value = env[key];
  if (value !== undefined && value !== '') return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`${key} must be set`);
}

function int(env: Env, key: string, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  const given = text(env, key, String(fallback));
  const value = /^\d+$/.test(given) ? Number(given) : Number.NaN;
  if (!Number.isSafeInteger(value) || value > max) {
    const most = max === Number.MAX_SAFE_INTEGER ? '' : ` up to ${String(max)}`;
    throw new Error(`${key} must be a whole number${most}, got ${given}`);
  }
  return value;
}

function timings(env: Env): Record<string, unknown> {
  const raw = text(env, 'TIMINGS', '{}');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`TIMINGS must be JSON, got ${raw}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`TIMINGS must be a JSON object, got ${raw}`);
  }
  for (const key of Object.keys(parsed)) {
    if (!TIMINGS.has(key)) throw new Error(`TIMINGS has an unknown key, ${key}`);
  }
  return parsed as Record<string, unknown>;
}

function databaseEnv(env: Env): DatabaseEnv {
  const schema = text(env, 'TROUPE_SCHEMA', 'signal_box');
  // Troupe's own rule, checked here too since the run's table is made beside Troupe's.
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) {
    throw new Error(
      `TROUPE_SCHEMA must be lower-case letters, digits and _, at most 63, got ${schema}`,
    );
  }
  return { postgresUrl: text(env, 'TROUPE_POSTGRES_URL', DEFAULT_POSTGRES_URL), schema };
}

function memberEnv(env: Env): MemberEnv {
  const port = int(env, 'NODE_PORT', 2552, 65_535);
  const host = text(env, 'NODE_HOST', '127.0.0.1');
  const seeds = text(env, 'SEEDS')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
  if (seeds.length < 2 || new Set(seeds).size !== seeds.length) {
    throw new Error(
      `SEEDS must be the plant's address and then each node's, none twice, got ${seeds.join(',')}`,
    );
  }
  return {
    ...databaseEnv(env),
    secret: text(env, 'CLUSTER_SECRET'),
    port,
    host,
    advertise: text(env, 'NODE_ADVERTISE', `${host}:${String(port)}`),
    seeds,
    timings: timings(env),
    backstage:
      text(env, 'BACKSTAGE_PORT', '') === ''
        ? undefined
        : {
            port: int(env, 'BACKSTAGE_PORT', 0, 65_535),
            host: text(env, 'BACKSTAGE_HOST', '127.0.0.1'),
          },
  };
}

/** A list, comma-separated, as long as it has to be, or `undefined` if it's missing or empty. */
function list(env: Env, key: string, length: number, of: string): string[] | undefined {
  const given = text(env, key, '');
  if (given === '') return undefined;
  const items = given.split(',').map((s) => s.trim());
  if (items.length !== length || items.includes('') || new Set(items).size !== length) {
    throw new Error(`${key} must be ${String(length)} different ${of}, got ${given}`);
  }
  return items;
}

function panelEnv(env: Env, seeds: readonly string[]): PanelEnv | undefined {
  if (text(env, 'PANEL_PORT', '') === '') return undefined;
  const addresses = seeds.slice(1);
  const hosts = addresses.map((a) => a.slice(0, a.lastIndexOf(':')));
  const names =
    list(env, 'NODE_NAMES', addresses.length, 'names, one for each node in SEEDS') ??
    // Nodes on one host are told apart by their whole address.
    (new Set(hosts).size === hosts.length ? hosts : addresses);
  if (names.includes(PLANT_MEMBER)) {
    throw new Error(`NODE_NAMES can't have ${PLANT_MEMBER}: that's the plant`);
  }
  const members = [PLANT_MEMBER, ...names];
  const ports = list(env, 'BACKSTAGE_PORTS', seeds.length, 'ports, one for each member in SEEDS');
  return {
    port: int(env, 'PANEL_PORT', 0, 65_535),
    host: text(env, 'PANEL_HOST', '127.0.0.1'),
    nodes: addresses.map((address, i) => ({ name: names[i] ?? address, address })),
    backstage: Object.fromEntries(
      (ports ?? []).map((port, i) => [
        members[i] ?? '',
        int({ BACKSTAGE_PORTS: port }, 'BACKSTAGE_PORTS', 0, 65_535),
      ]),
    ),
  };
}

/** Reads a node's configuration. Throws, naming the variable, for anything it can't use. */
export function nodeEnv(env: Env): NodeEnv {
  const member = memberEnv(env);
  const name = text(env, 'NODE_NAME', member.advertise);
  if (name === PLANT_MEMBER)
    throw new Error(`NODE_NAME can't be ${PLANT_MEMBER}: that's the plant`);
  if (member.seeds[0] === member.advertise) {
    throw new Error(
      `SEEDS starts with this node's own address, ${member.advertise}: the plant's goes first`,
    );
  }
  return { ...member, name };
}

/** Reads the plant's configuration. Throws, naming the variable, for anything it can't use. */
export function plantEnv(env: Env): PlantEnv {
  const member = memberEnv(env);
  if (member.seeds[0] !== member.advertise) {
    throw new Error(
      `SEEDS must start with the plant's own address, ${member.advertise}, got ${member.seeds.join(',')}`,
    );
  }
  const timetable = text(env, 'TIMETABLE', 'network-hour');
  if (!/^[a-z0-9-]+$/.test(timetable)) {
    throw new Error(`TIMETABLE must be a file's name in timetables/, got ${timetable}`);
  }
  return {
    ...member,
    recordFile: text(env, 'RECORD_FILE'),
    timetable,
    seed: int(env, 'SEED', 1),
    commit: text(env, 'COMMIT', 'unknown'),
    panel: panelEnv(env, member.seeds),
  };
}

/** Reads the judge's configuration. Throws, naming the variable, for anything it can't use. */
export function judgeEnv(env: Env): JudgeEnv {
  return { ...databaseEnv(env), recordFile: text(env, 'RECORD_FILE') };
}
