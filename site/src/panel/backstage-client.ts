// Backstage's clients on the page, over the worker's boundary (milestone 3, "Backstage beside the
// panel"). The worker attaches a source to the system the page connects to, and sends its frames
// and answers back. Here each system the visitor picks gets a `BackstageClient`, which Backstage's
// UI draws from as it would from the source itself (Troupe's 0045). A client follows its system by
// name: a killed node says it's dead, and one started again, or a fresh run, sends a new `hello`,
// which is how Backstage starts over.
import type {
  BackstageClient,
  BackstageRequest,
  BackstageResponse,
  Frame,
} from '@kylewillett/troupe/backstage';
import type { BackstageWorkerFrame, BackstageWorkerRequest } from 'signal-box';

/** The entity types the panel selects in Backstage's tree. */
export type EntityKind = 'area' | 'train';

/** One system's Backstage, over the worker. */
export interface SystemClient extends BackstageClient {
  /** The system's name: a node, or the plant's member. */
  readonly system: string;
  /** Whether the worker last said the system isn't running. */
  dead(): boolean;
  /** Whether a `hello` has come yet, since connecting or since the system was last dead. */
  greeted(): boolean;
  /**
   * The path of an entity's actor on this system, from the last `hello` and the events since, or
   * undefined if it isn't running here.
   */
  entityPath(kind: EntityKind, id: string): string | undefined;
}

/** Every client on the page, over one worker. */
export interface WorkerBackstage {
  /** Takes a Backstage message from the worker. */
  receive(frame: BackstageWorkerFrame): void;
  /** A new client for a system. A new system, or a new pick, is a new client (Troupe's 0045). */
  client(system: string): SystemClient;
  /** Calls `listener` when any client's dead, greeted or entities change. */
  readonly subscribe: (listener: () => void) => () => void;
}

const SHARDING = '/system/sharding/';

/**
 * The entity an actor's path names, or null if it isn't one: an entity's actor is at
 * `/system/sharding/<type>/<shard>/<id>`.
 */
export function entityOf(path: string): { readonly kind: string; readonly id: string } | null {
  if (!path.startsWith(SHARDING)) return null;
  const parts = path.slice(SHARDING.length).split('/');
  const [kind, shard, id] = parts;
  if (parts.length !== 3 || kind === undefined || shard === undefined || id === undefined) {
    return null;
  }
  return { kind, id };
}

/** Backstage over a worker, sending its requests with `send`. */
export function workerBackstage(send: (request: BackstageWorkerRequest) => void): WorkerBackstage {
  let next = 1;
  const connections = new Map<number, (frame: BackstageWorkerFrame) => void>();
  const answers = new Map<number, (response: BackstageResponse) => void>();
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };

  const client = (system: string): SystemClient => {
    let dead = false;
    let greeted = false;
    /** The live actors' paths under `/system/sharding`, by the entity each is. */
    const entities = new Map<string, string>();
    const key = (kind: string, id: string) => `${kind}/${id}`;
    const spawned = (path: string) => {
      const entity = entityOf(path);
      if (entity === null) return false;
      entities.set(key(entity.kind, entity.id), path);
      return true;
    };
    const stopped = (path: string) => {
      const entity = entityOf(path);
      if (entity === null || entities.get(key(entity.kind, entity.id)) !== path) return false;
      entities.delete(key(entity.kind, entity.id));
      return true;
    };
    /** Takes what a frame says of the system, and says whether anything the page shows changed. */
    const hear = (frame: Frame): boolean => {
      if (frame.type === 'hello') {
        entities.clear();
        for (const actor of frame.actors) spawned(actor.path);
        dead = false;
        greeted = true;
        return true;
      }
      if (frame.type !== 'event') return false;
      const { event } = frame;
      if (event.type === 'spawned') return spawned(event.path);
      if (event.type === 'stopped') return stopped(event.path);
      return false;
    };

    return {
      system,
      dead: () => dead,
      greeted: () => greeted,
      entityPath: (kind, id) => entities.get(key(kind, id)),
      connect(listener) {
        const connection = next++;
        connections.set(connection, (message) => {
          if (message.type === 'dead') {
            dead = true;
            greeted = false;
            changed();
            return;
          }
          if (message.type !== 'frames') return;
          let any = false;
          for (const frame of message.frames) {
            if (hear(frame)) any = true;
            listener(frame);
          }
          if (any) changed();
        });
        send({ type: 'connect', connection, system });
        return () => {
          if (!connections.delete(connection)) return;
          send({ type: 'disconnect', connection });
        };
      },
      request(request: BackstageRequest) {
        const id = next++;
        return new Promise<BackstageResponse>((resolve) => {
          answers.set(id, resolve);
          send({ type: 'request', id, system, request });
        });
      },
    };
  };

  return {
    receive(frame) {
      if (frame.type === 'answer') {
        answers.get(frame.id)?.(frame.response);
        answers.delete(frame.id);
        return;
      }
      connections.get(frame.connection)?.(frame);
    },
    client,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
