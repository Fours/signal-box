// What the page's commands do to the railway itself: routes, the dispatcher, radios, track circuits
// and the faults a visitor makes. A live run and a watched one work the railway with this, so a
// command does the same on either. The cluster's nodes aren't the railway: each run has its own way
// with those.
import type { ActorRef } from '@kylewillett/troupe';
import type { EntityType } from '@kylewillett/troupe/cluster';
import type { DispatcherMsg } from '../dispatcher/index.js';
import type { InterlockingMsg, RouteReply } from '../interlocking/index.js';
import type { Layout } from '../layout/index.js';
import type { Plant } from '../plant/index.js';
import { faultTarget, railwayFaultOf } from './faults.js';
import type { Line } from './lines.js';
import type { Command } from './protocol.js';

/** How long a route request waits for its area to answer, in ms of the railway's time. */
export const ROUTE_ASK_MS = 5_000;

export interface WorksOptions {
  readonly layout: Layout;
  readonly plant: Plant;
  /** The areas and the dispatcher, as reached now: a member that joins again has new refs. */
  readonly areas: () => EntityType<InterlockingMsg>;
  readonly dispatcher: () => ActorRef<DispatcherMsg> | null;
  /** Logs a line, now. */
  readonly log: (line: Line) => void;
  /** Hears the headcode of each train whose radio is cut or restored, for the log's line. */
  readonly named: (train: string, headcode: string) => void;
}

export interface Works {
  /** Does what a command asks of the railway, or logs why it couldn't. */
  apply(command: Command): void;
}

/** The railway, worked by commands. */
export function railwayWorks(options: WorksOptions): Works {
  const { layout, plant, log, named } = options;
  /** The id the plant gave each fault made here and not ended, by its kind and where. */
  const faults = new Map<string, number>();
  const ignore = (asked: unknown, why: string): void => {
    log({ kind: 'ignored', asked, why });
  };

  const route = (command: Extract<Command, { route: string }>): void => {
    const found = layout.routeTable.find((x) => x.id === command.route);
    const area = found === undefined ? undefined : layout.signalAreas[found.entrance];
    if (area === undefined) {
      ignore(command, `The layout has no route ${command.route}`);
      return;
    }
    const { type: request, route: id } = command;
    options
      .areas()
      .ref(area)
      .ask<RouteReply>((replyTo) => ({ type: request, route: id, replyTo }), {
        timeoutMs: ROUTE_ASK_MS,
      })
      .then(
        (reply) => {
          log({ kind: 'route', request, route: id, reply });
        },
        () => {
          log({ kind: 'route', request, route: id, reply: null });
        },
      );
  };

  /** Cuts or restores a train's radio. Told once the plant has, from its record. */
  const radio = (command: Extract<Command, { type: 'cutRadio' }>): void => {
    // Its own, since a command from outside the process may name anything, `constructor` too.
    const { trains } = plant.snapshot();
    const train = Object.hasOwn(trains, command.train) ? trains[command.train] : undefined;
    if (train === undefined || typeof command.cut !== 'boolean') {
      ignore(command, `${command.train} isn't on the railway`);
      return;
    }
    named(train.id, train.headcode);
    plant.cutRadio(command.train, command.cut);
  };

  /** Fails or repairs a track circuit. Told once the plant has, from its record. */
  const trackCircuit = (command: Extract<Command, { type: 'failTrackCircuit' }>): void => {
    if (
      !Object.hasOwn(plant.snapshot().sections, command.section) ||
      typeof command.failed !== 'boolean'
    ) {
      ignore(command, `There is no section ${command.section}`);
      return;
    }
    plant.failTrackCircuit(command.section, command.failed);
  };

  /** Begins or ends a fault the panel makes. Told once the plant has begun or ended it. */
  const fault = (command: Extract<Command, { type: 'fault' }>): void => {
    const target = faultTarget(command.fault);
    if (target === undefined || typeof command.on !== 'boolean') {
      ignore(command, 'Not a command the railway knows');
      return;
    }
    const key = `${command.fault.kind} ${target}`;
    const begun = faults.get(key);
    if (!command.on) {
      if (begun === undefined) {
        ignore(command, `There is no such fault on ${target} to end`);
        return;
      }
      faults.delete(key);
      plant.endFault(begun);
      return;
    }
    if (begun !== undefined) {
      ignore(command, `That fault is already on ${target}`);
      return;
    }
    const made = railwayFaultOf(layout, plant.snapshot(), command.fault);
    if (typeof made === 'string') {
      ignore(command, made);
      return;
    }
    faults.set(key, plant.beginFault(made));
  };

  return {
    apply(command) {
      switch (command.type) {
        case 'setRoute':
        case 'cancelRoute':
          route(command);
          return;
        case 'dispatcher': {
          const dispatcher = options.dispatcher();
          if (dispatcher === null || typeof command.on !== 'boolean') {
            ignore(command, 'There is no dispatcher to turn on or off');
            return;
          }
          dispatcher.tell({ type: command.on ? 'resume' : 'pause' });
          log({ kind: 'dispatcher', on: command.on });
          return;
        }
        case 'cutRadio':
          radio(command);
          return;
        case 'failTrackCircuit':
          trackCircuit(command);
          return;
        case 'fault':
          fault(command);
          return;
        default:
          ignore(command, 'Not a command the railway knows');
      }
    },
  };
}
