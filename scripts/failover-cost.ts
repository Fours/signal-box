// What killing a node cost the railway, read from what was recorded (milestone 7, T6; decision 0033):
// the plant's record, the areas' journals, and the lines the processes wrote, all on one clock.
// Apart from scripts/cluster-numbers.ts, which kills the nodes, so it can be tested.
import type { InterlockingEvent, Layout, PlantRecord, SignalId, TrainId } from 'signal-box';

/** How long an area may take to be back after a kill, in ms. */
export const BACK_WITHIN_MS = 15_000;

/** A kill, and what the harness saw of it. Times are in ms since the Unix epoch. */
export interface Kill {
  readonly node: string;
  readonly at: number;
  /** When the next node was killed, or the run ended: what happened before then is this kill's. */
  readonly until: number;
  /** What the node held: `area/single`, `train/u1`, `dispatcher/main`. */
  readonly held: readonly string[];
  /** When each train's computer and the dispatcher started on another node. */
  readonly startedAt: ReadonlyMap<string, number>;
}

/** A train that began to move, or came to a stand, as the plant's process said. */
export interface Motion {
  readonly at: number;
  readonly train: TrainId;
  readonly moving: boolean;
  /** The section its head was in. */
  readonly section: string;
}

/** What a run recorded. */
export interface Recorded {
  readonly layout: Layout;
  readonly record: readonly PlantRecord[];
  /** Each area's events, in order, with when each was stored. */
  readonly events: ReadonlyMap<string, readonly { at: number; event: InterlockingEvent }[]>;
  readonly motions: readonly Motion[];
  /** Where each train stands with no node killed, as {@link standsAt} names it. */
  readonly timetabled: ReadonlySet<string>;
}

/** A signal at proceed as its area's node was killed. */
export interface SignalCost {
  readonly signal: SignalId;
  /**
   * `cleared`: it dropped to danger and cleared again. `passed`: a train passed it first, which puts
   * it to danger anyway. `kept`: it never dropped. `danger`: it was still at danger at the end.
   */
  readonly how: 'cleared' | 'passed' | 'kept' | 'danger';
  /** Kill to clear again, in ms, and how long it was at danger, for one that cleared again. */
  readonly clearedMs?: number;
  readonly dangerMs?: number;
}

export interface Stand {
  readonly train: TrainId;
  readonly section: string;
  /** Kill to stand, in ms. */
  readonly afterMs: number;
  /** How long it stood, in ms, or null if it hadn't moved by the run's end. */
  readonly ms: number | null;
}

/** What one kill cost. Every time is in ms. */
export interface KillCost {
  readonly node: string;
  readonly held: readonly string[];
  /** Kill to each area answering again: the `started` it journals once it has its state back. */
  readonly areas: Readonly<Record<string, number | null>>;
  /** Kill to the dispatcher starting elsewhere, if the node had it. */
  readonly dispatcherMs?: number;
  /** Kill to each train's computer starting elsewhere. */
  readonly trains: Readonly<Record<TrainId, number>>;
  readonly signals: readonly SignalCost[];
  /** Each cab that braked on its own, hearing no computer, and for how long. */
  readonly cabs: readonly { readonly train: TrainId; readonly ms: number | null }[];
  /** Trains that came to a stand where the timetable never has them stand. */
  readonly stands: readonly Stand[];
  /** Trains that stood where they do anyway, but with their cab braking on its own. */
  readonly early: readonly Stand[];
  readonly lapsed: readonly TrainId[];
  readonly emergencyStops: readonly TrainId[];
  readonly incidents: number;
}

/** Each signal's lamp after every entry of the record up to `until`. */
export function lampsAt(record: readonly PlantRecord[], until: number): Map<SignalId, string> {
  const lamps = new Map<SignalId, string>();
  for (const r of record) {
    if (r.at > until) break;
    if (r.type === 'lamp') lamps.set(r.signal, r.lamp);
  }
  return lamps;
}

/** A train standing in a section, in any cycle of the timetable: `u1_2` is `u1`, the next hour. */
export const standsAt = (train: TrainId, section: string): string =>
  `${train.replace(/_\d+$/, '')} ${section}`;

function signalCost(run: Recorded, signal: SignalId, kill: Kill): SignalCost {
  const { layout, record } = run;
  const beyond = new Set(
    layout.routeTable.filter((r) => r.entrance === signal).map((r) => r.steps[0]?.section),
  );
  let droppedAt: number | undefined;
  for (const r of record) {
    if (r.at <= kill.at) continue;
    if (r.at >= kill.until) break;
    if (r.type === 'trainEntered' && beyond.has(r.section)) return { signal, how: 'passed' };
    if (r.type !== 'lamp' || r.signal !== signal) continue;
    if (r.lamp === 'danger') droppedAt ??= r.at;
    else if (droppedAt !== undefined) {
      const [clearedMs, dangerMs] = [r.at - kill.at, r.at - droppedAt];
      return { signal, how: 'cleared', clearedMs, dangerMs };
    }
  }
  return { signal, how: droppedAt === undefined ? 'kept' : 'danger' };
}

/** What a kill cost the railway, from what the run recorded. */
export function costOf(run: Recorded, kill: Kill): KillCost {
  const { layout, record, events, motions, timetabled } = run;
  const during = ({ at }: { readonly at: number }): boolean => at > kill.at && at < kill.until;
  const of = (kind: string): string[] =>
    kill.held.filter((e) => e.startsWith(`${kind}/`)).map((e) => e.slice(kind.length + 1));

  const areas = of('area');
  const back = areas.map((area): [string, number | null] => {
    const started = events.get(area)?.find((e) => during(e) && e.event.type === 'started');
    return [area, started === undefined ? null : started.at - kill.at];
  });
  const started = (entity: string): number | undefined => {
    const at = kill.startedAt.get(entity);
    return at === undefined ? undefined : at - kill.at;
  };
  const dispatcherMs = of('dispatcher').map((id) => started(`dispatcher/${id}`))[0];
  const trains = of('train').flatMap((id) => {
    const ms = started(`train/${id}`);
    return ms === undefined ? [] : [[id, ms] as const];
  });

  const lamps = lampsAt(record, kill.at);
  const signals = layout.signals
    .filter((s) => areas.includes(layout.signalAreas[s.id] ?? '') && lamps.get(s.id) === 'proceed')
    .map((s) => signalCost(run, s.id, kill));

  const holds = record.filter((r) => r.type === 'cabHeld');
  const cabs = holds
    .filter((r) => r.held && during(r))
    .map(({ train, at }) => {
      const freed = holds.find((r) => r.train === train && r.at > at && !r.held);
      return { train, ms: freed === undefined ? null : freed.at - at };
    });
  const heldAt = (train: TrainId, at: number): boolean =>
    holds.findLast((r) => r.train === train && r.at <= at)?.held ?? false;

  const stands: Stand[] = [];
  const early: Stand[] = [];
  for (const { train, section, at } of motions.filter((m) => !m.moving && during(m))) {
    const moved = motions.find((m) => m.moving && m.train === train && m.at > at);
    const ms = moved === undefined ? null : moved.at - at;
    const stand = { train, section, afterMs: at - kill.at, ms };
    if (!timetabled.has(standsAt(train, section))) stands.push(stand);
    else if (heldAt(train, at)) early.push(stand);
  }

  const journaled = [...events.values()].flat().filter(during);
  const trainsOf = (type: 'authorityLapsed' | 'emergencyStopped'): TrainId[] =>
    journaled.flatMap(({ event }) => (event.type === type ? [event.train] : []));
  return {
    node: kill.node,
    held: kill.held,
    areas: Object.fromEntries(back),
    ...(dispatcherMs === undefined ? {} : { dispatcherMs }),
    trains: Object.fromEntries(trains),
    signals,
    cabs,
    stands,
    early,
    lapsed: trainsOf('authorityLapsed'),
    emergencyStops: trainsOf('emergencyStopped'),
    incidents: record.filter((r) => r.type === 'incident' && during(r)).length,
  };
}

/** Some times' middle and worst, in ms, and how many there were. Null for none. */
export interface Spread {
  readonly count: number;
  readonly median: number;
  readonly worst: number;
}

export function spread(times: readonly number[]): Spread | null {
  const sorted = [...times].sort((a, b) => a - b);
  const worst = sorted.at(-1);
  if (worst === undefined) return null;
  const middle = sorted.slice(Math.ceil(sorted.length / 2) - 1, Math.floor(sorted.length / 2) + 1);
  const median = Math.round(middle.reduce((sum, ms) => sum + ms, 0) / middle.length);
  return { count: sorted.length, median, worst };
}

const known = (times: readonly (number | null | undefined)[]): number[] =>
  times.filter((ms) => typeof ms === 'number');

/** Every kill's numbers together. */
export function summaryOf(costs: readonly KillCost[]) {
  const signals = costs.flatMap((c) => c.signals);
  const count = (how: SignalCost['how']): number => signals.filter((s) => s.how === how).length;
  const stands = costs.flatMap((c) => c.stands);
  return {
    kills: costs.length,
    areaBackMs: spread(known(costs.flatMap((c) => Object.values(c.areas)))),
    firstClearedMs: spread(
      costs.flatMap(({ signals: of }) => {
        const cleared = known(of.map((s) => s.clearedMs));
        return cleared.length === 0 ? [] : [Math.min(...cleared)];
      }),
    ),
    signalDangerMs: spread(known(signals.map((s) => s.dangerMs))),
    signals: {
      cleared: count('cleared'),
      passed: count('passed'),
      kept: count('kept'),
      danger: count('danger'),
    },
    dispatcherBackMs: spread(known(costs.map((c) => c.dispatcherMs))),
    trainBackMs: spread(costs.flatMap((c) => Object.values(c.trains))),
    cabHeldMs: spread(known(costs.flatMap((c) => c.cabs.map(({ ms }) => ms)))),
    stands: stands.length,
    standMs: spread(known(stands.map(({ ms }) => ms))),
    early: costs.flatMap((c) => c.early).length,
    lapsed: costs.flatMap((c) => c.lapsed).length,
    emergencyStops: costs.flatMap((c) => c.emergencyStops).length,
    incidents: costs.reduce((n, c) => n + c.incidents, 0),
  };
}

/** What a kill did that it mustn't: an area not back in time, an authority lapsed, or an incident. */
export function brokenBy(costs: readonly KillCost[]): string[] {
  return costs.flatMap((c, i) => {
    const kill = `Kill ${String(i + 1)}, of ${c.node}`;
    return [
      ...Object.entries(c.areas)
        .filter(([, ms]) => ms === null || ms > BACK_WITHIN_MS)
        .map(([area, ms]) =>
          ms === null
            ? `${kill}: ${area} never came back`
            : `${kill}: ${area} took ${String(ms)} ms to be back`,
        ),
      ...c.lapsed.map((train) => `${kill}: ${train}'s authority lapsed`),
      ...(c.incidents === 0 ? [] : [`${kill}: ${String(c.incidents)} incidents`]),
    ];
  });
}
