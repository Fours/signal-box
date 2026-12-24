// What a process of the railway says: one JSON object per line on stdout, with `ev`, what happened,
// and `at`, when, on the clock every process shares, so the lines of several can be put in order.
// People can read it, and the process tests and the narrator parse it.
import type { ActorSystem, Logger, Scheduler, SystemEvent } from '@kylewillett/troupe';
import { DISPATCHER_LOG } from 'signal-box';

/** An error's name and message, which is all a line needs and all JSON can carry. */
export function describeError(error: unknown): { name: string; message: string } {
  if (error instanceof Error) return { name: error.name, message: error.message };
  return { name: typeof error, message: String(error) };
}

function fieldsOf(fields: Record<string, unknown> | undefined): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields ?? {}).map(([k, v]) => [k, v instanceof Error ? describeError(v) : v]),
  );
}

/** A process's own log. */
export interface Log {
  /** Writes one line. */
  emit(ev: string, fields?: Readonly<Record<string, unknown>>): void;
  /**
   * Troupe's warnings and errors, as `log` lines, and each route the dispatcher asked for and wasn't
   * given, as a `refused` line. It asks again every second, so a refusal is told when it changes.
   */
  readonly logger: Logger;
  /** Writes each of a system's events about the cluster and its entities as a line. */
  follow(system: ActorSystem): void;
}

const CLUSTER_EVENTS = new Set<SystemEvent['type']>([
  'memberUp',
  'memberLeaving',
  'memberDown',
  'memberRemoved',
  'reachability',
  'shardAcquired',
  'shardReleased',
]);

/** The entity an actor's path is, such as `area/J`, or null for any other actor. */
export function entityAt(path: string): string | null {
  const [, type, id] = /^\/system\/sharding\/([^/]+)\/\d+\/([^/]+)$/.exec(path) ?? [];
  return type === undefined || id === undefined ? null : `${type}/${id}`;
}

export function processLog(scheduler: Scheduler): Log {
  const emit = (ev: string, fields: Readonly<Record<string, unknown>> = {}): void => {
    process.stdout.write(`${JSON.stringify({ ...fields, ev, at: scheduler.now() })}\n`);
  };
  const at =
    (level: string) =>
    (msg: string, fields?: Record<string, unknown>): void => {
      emit('log', { level, msg, ...fieldsOf(fields) });
    };
  /** The last refusal told for each working's route. */
  const refusals = new Map<string, string>();
  const logger: Logger = {
    debug(msg, fields = {}) {
      if (msg !== DISPATCHER_LOG.refused) return;
      const { working, route, reply } = fields;
      const key = `${String(working)} ${String(route)}`;
      const told = JSON.stringify(reply);
      if (refusals.get(key) === told) return;
      refusals.set(key, told);
      emit('refused', { working, route, reply });
    },
    info: () => undefined,
    warn: at('warn'),
    error: at('error'),
  };
  return {
    emit,
    logger,
    follow(system) {
      system.events.subscribe((event) => {
        if (CLUSTER_EVENTS.has(event.type)) {
          emit(event.type, event);
          return;
        }
        if (event.type === 'failed') {
          const { path, directive, error } = event;
          emit('failed', { path, directive, error: describeError(error) });
          return;
        }
        if (event.type !== 'spawned' && event.type !== 'stopped') return;
        const entity = entityAt(event.path);
        if (entity !== null) {
          emit(event.type === 'spawned' ? 'entityStarted' : 'entityStopped', { entity });
        }
      });
    },
  };
}

/** Runs a process's `main`, and if it can't start, says why in words and exits 1. */
export function runMain(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}

/** Stops gracefully on SIGTERM or SIGINT, then exits. */
export function stopOnSignals(log: Log, stop: () => Promise<void>): void {
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      if (stopping) return;
      stopping = true;
      log.emit('leaving');
      stop().then(
        () => {
          log.emit('left');
          process.exit(0);
        },
        (error: unknown) => {
          log.emit('log', { level: 'error', msg: 'stop failed', error: describeError(error) });
          process.exit(1);
        },
      );
    });
  }
}
