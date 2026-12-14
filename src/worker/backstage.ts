// Backstage over the worker's boundary (milestone 3, "Backstage beside the panel"). A source is
// attached to one system at a time, the one the page is inspecting, since a source turns message
// events on there (Troupe's 0020). Its frames are JSON already (Troupe's 0021), so they cross as
// they are, gathered into one message a pace and thinned by coalesceFrames() to what Backstage
// shows (Troupe's 0058), and its requests come back and are answered by it.
//
// Each of the page's connections follows its system by name: when the node dies its source closes
// and the page hears that it's dead, and when the node starts again, or a fresh run begins, the
// bridge attaches to the new system and the connection gets a new `hello`, which is how Backstage
// knows a new system (Troupe's 0045). Backstage only watches, so nothing here is in the run's
// script: a run inspected or not is the same run.
import type { ActorSystem } from '@kylewillett/troupe';
import {
  backstage,
  coalesceFrames,
  type BackstageSource,
  type Frame,
} from '@kylewillett/troupe/backstage';
import type { BackstageWorkerFrame, BackstageWorkerRequest } from './protocol.js';

/** A system the page can inspect, as the run has it now. */
export interface Inspectable {
  readonly system: ActorSystem;
  /** False once its node is killed. */
  readonly alive: boolean;
}

export interface BackstageBridgeOptions {
  /** Sends a message to the page. */
  readonly post: (frame: BackstageWorkerFrame) => void;
  /** The system by that name in the run going now, or null for none. */
  readonly systemOf: (name: string) => Inspectable | null;
}

export interface BackstageBridge {
  /**
   * Takes a request from the page. A connection is attached at once, so its `hello` is the
   * system's at that moment.
   * @returns Why it couldn't be done, or undefined.
   */
  receive(request: BackstageWorkerRequest): string | undefined;
  /**
   * Attaches again where a system the page is connected to has died or been replaced: after node
   * commands, and when a run starts. Then sends what was heard.
   */
  follow(): void;
  /** Sends the frames heard since the last flush, one message per connection. */
  flush(): void;
  /** Whether any connection is open, so a source is attached. */
  readonly inspecting: boolean;
}

interface Attached {
  readonly system: ActorSystem;
  readonly source: BackstageSource;
}

interface Connection {
  readonly system: string;
  /** Ends its connection to the source attached now, if one is. */
  end: (() => void) | null;
  /** Frames heard since the last flush. */
  frames: Frame[];
  /**
   * Thins each flush to what Backstage shows: every actor's last few messages and its deepest, and
   * a count of the rest (Troupe's 0058). At 256× a node sends about 1,000 frames a pace.
   */
  readonly coalesce: (frames: readonly Frame[]) => Frame[];
  /** Whether the page has been told its system is dead, since it was last attached. */
  dead: boolean;
}

const closed = (system: string) => ({
  ok: false as const,
  error: { name: 'ClosedError', message: `${system} is not running` },
});

/** Bridges Backstage to the page, attached to nothing until the page connects. */
export function backstageBridge(options: BackstageBridgeOptions): BackstageBridge {
  const { post, systemOf } = options;
  const connections = new Map<number, Connection>();
  /** The source attached to each system the page is connected to, by name. */
  const attached = new Map<string, Attached>();

  const detach = (name: string): void => {
    attached.get(name)?.source.close();
    attached.delete(name);
    for (const c of connections.values()) if (c.system === name) c.end = null;
  };

  const connectTo = (id: number, c: Connection, source: BackstageSource): void => {
    c.dead = false;
    c.end = source.connect((frame) => {
      c.frames.push(frame);
    });
    // The hello is heard at once: the page shouldn't wait a pace for it.
    flushOne(id, c);
  };

  /** Tells each of a system's connections, once, that it isn't running. */
  const died = (name: string, mine: readonly (readonly [number, Connection])[]): void => {
    for (const [id, c] of mine) {
      if (c.dead) continue;
      c.dead = true;
      post({ type: 'dead', connection: id, system: name });
    }
  };

  /** Attaches to a system by name if it's alive and not attached, and connects its connections. */
  const attach = (name: string): void => {
    const now = systemOf(name);
    const running = now !== null && now.alive;
    const mine = [...connections].filter(([, c]) => c.system === name);
    const was = attached.get(name);
    if (was !== undefined && (!running || now.system !== was.system)) {
      // Anything heard before it went is still the page's.
      for (const [id, c] of mine) flushOne(id, c);
      detach(name);
    }
    if (!running) {
      died(name, mine);
      return;
    }
    if (mine.length === 0) return;
    let here = attached.get(name);
    if (here === undefined) {
      // One system at a time: the page shows one, and every source costs its system.
      for (const other of [...attached.keys()]) if (other !== name) detach(other);
      here = { system: now.system, source: backstage(now.system) };
      attached.set(name, here);
    }
    for (const [id, c] of mine) if (c.end === null) connectTo(id, c, here.source);
  };

  const flushOne = (id: number, c: Connection): void => {
    if (c.frames.length === 0) return;
    const frames = c.coalesce(c.frames);
    c.frames = [];
    post({ type: 'frames', connection: id, frames });
  };

  return {
    receive(request) {
      switch (request.type) {
        case 'connect': {
          const { connection: id, system } = request;
          if (!Number.isSafeInteger(id) || connections.has(id)) {
            return `Connection ${String(id)} isn't a new connection`;
          }
          if (typeof system !== 'string') return 'A system is named by a string';
          if (systemOf(system) === null) return `There is no system ${system} to inspect`;
          connections.set(id, {
            system,
            end: null,
            frames: [],
            dead: false,
            coalesce: coalesceFrames(),
          });
          attach(system);
          return undefined;
        }
        case 'disconnect': {
          const c = connections.get(request.connection);
          if (c === undefined) return `Connection ${String(request.connection)} isn't open`;
          c.end?.();
          connections.delete(request.connection);
          // Nobody watching: message events go off again.
          if (![...connections.values()].some((o) => o.system === c.system)) detach(c.system);
          return undefined;
        }
        case 'request': {
          const { id, system } = request;
          const here = attached.get(system);
          const answer = (
            response: Extract<BackstageWorkerFrame, { type: 'answer' }>['response'],
          ) => {
            post({ type: 'answer', id, response });
          };
          if (here === undefined) answer(closed(system));
          else void here.source.request(request.request).then(answer);
          return undefined;
        }
        default:
          return 'Not a Backstage request the worker knows';
      }
    },
    follow() {
      for (const name of new Set([...connections.values()].map((c) => c.system))) attach(name);
    },
    flush() {
      for (const [id, c] of connections) flushOne(id, c);
    },
    get inspecting() {
      return attached.size > 0;
    },
  };
}
