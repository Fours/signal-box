// The safety invariants on the plant's record (decision 0019): each a pure function of a run's
// history, judged on the truth the plant noted, never on what the control system believed
// (decision 0001). Where the plant records an incident, the invariant reports it, and the first
// two also find the same fact from occupancy, so a bug in how the plant judges an incident can't
// hide one.
import type { CabAuthority } from '../field/index.js';
import { type Layout, type PointsId, type SectionId, type Step } from '../layout/index.js';
import {
  aheadOf,
  beyond,
  signalKey,
  trackOf,
  type Incident,
  type PlantRecord,
  type Track,
  type TrainId,
} from '../plant/index.js';
import { plantRecords, railwayOf, ticksOf, type Railway, type Tick } from './notes.js';
import { episodes, sorted, type Episodes, type RailwayInvariant } from './violations.js';

/** The invariants' names, as each violation carries them. */
export const NO_COLLISION = 'noCollision';
export const NO_POINTS_UNDER_TRAIN = 'noPointsUnderTrain';
export const NO_RUN_THROUGH = 'noRunThrough';
export const NO_OVERRUN = 'noOverrun';
export const NO_UNSAFE_AUTHORITY = 'noUnsafeAuthority';

type IncidentOf<K extends Incident['kind']> = Extract<PlantRecord, { kind: K }>;

/** The tick's incidents of the given kinds. */
function incidents<K extends Incident['kind']>(tick: Tick, ...kinds: K[]): IncidentOf<K>[] {
  return tick.records.filter(
    (r): r is IncidentOf<K> => r.type === 'incident' && (kinds as string[]).includes(r.kind),
  );
}

/**
 * Replays the record a tick at a time, calling `judge` once each tick's entries are all in, then
 * closes whatever it no longer sees.
 */
function judgeTicks(
  layout: Layout,
  history: Parameters<RailwayInvariant['check']>[0],
  judge: (tick: Tick, railway: Railway, found: Episodes) => void,
): Episodes {
  const railway = railwayOf(layout);
  const found = episodes();
  for (const tick of ticksOf(plantRecords(history))) {
    for (const record of tick.records) railway.apply(record);
    judge(tick, railway, found);
    found.end(tick.at);
  }
  return found;
}

/** The trains on each section, a crossing's two sections counted as one, under the first's id. */
function trainsBySection(track: Track, railway: Railway): Map<SectionId, Map<TrainId, SectionId>> {
  const on = new Map<SectionId, Map<TrainId, SectionId>>();
  for (const [id, train] of railway.trains) {
    for (const section of train.sections) {
      const partner = track.partner.get(section);
      const key = partner !== undefined && partner < section ? partner : section;
      const trains = on.get(key) ?? new Map<TrainId, SectionId>();
      if (!trains.has(id)) trains.set(id, section);
      on.set(key, trains);
    }
  }
  return on;
}

const pairKey = (a: TrainId, b: TrainId): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Never two trains on one section at once, or on the two sections of one crossing, from where the
 * record puts each train; and no `collision` incident. Nor a train striking an obstruction
 * (milestone 5, T3): one whose head runs on out of a section an obstruction lay on since before
 * its head entered it must have passed it; and no `obstructionStruck` incident the record doesn't
 * already show that way. A train stopping short of an obstruction on its section is no violation.
 */
export function noCollision(layout: Layout): RailwayInvariant {
  const track = trackOf(layout);
  return {
    name: NO_COLLISION,
    check(history) {
      const struck = obstructionsStruck();
      return judgeTicks(layout, history, (tick, railway, found) => {
        const meeting = new Set<string>();
        for (const [key, trains] of trainsBySection(track, railway)) {
          const ids = sorted(trains.keys());
          for (const [i, a] of ids.entries()) {
            for (const b of ids.slice(i + 1)) {
              meeting.add(pairKey(a, b));
              const sections = sorted([trains.get(a) as SectionId, trains.get(b) as SectionId]);
              found.see(`${pairKey(a, b)}@${key}`, () => ({
                invariant: NO_COLLISION,
                message: `Trains ${a} and ${b} are on ${sections.join(' and ')} at once`,
                time: tick.at,
                about: { trains: [a, b], sections },
              }));
            }
          }
        }
        for (const incident of incidents(tick, 'collision')) {
          const [a, b] = incident.trains;
          if (meeting.has(pairKey(a, b))) continue;
          found.add({
            invariant: NO_COLLISION,
            message: `The plant recorded trains ${a} and ${b} colliding on ${sorted(incident.sections).join(' and ')}`,
            time: tick.at,
            about: { trains: sorted(incident.trains), sections: sorted(incident.sections) },
          });
        }
        const ranThrough = struck.judge(tick);
        for (const { train, section } of ranThrough) {
          found.add({
            invariant: NO_COLLISION,
            message: `Train ${train} ran through the obstruction on ${section}`,
            time: tick.at,
            about: { trains: [train], sections: [section] },
          });
        }
        for (const incident of incidents(tick, 'obstructionStruck')) {
          if (ranThrough.some((r) => r.train === incident.train && r.fault === incident.fault)) {
            continue;
          }
          found.add({
            invariant: NO_COLLISION,
            message: `The plant recorded train ${incident.train} striking the obstruction on ${incident.section}`,
            time: tick.at,
            about: { trains: [incident.train], sections: [incident.section] },
          });
        }
      }).found;
    },
  };
}

/** A train that ran through an obstruction, as the record shows it. */
interface RanThrough {
  readonly train: TrainId;
  readonly section: SectionId;
  /** The id of the `obstruction` fault. */
  readonly fault: number;
}

/**
 * The trains that ran through an obstruction, a tick at a time: each whose head entered another
 * section from one an obstruction lay on since before its head entered it, and still lay on as the
 * trains moved. The plant moves trains before it carries out a tick's inputs, so an obstruction
 * that begins or ends on a tick lay on the track as the trains moved only if it ends then.
 */
function obstructionsStruck(): { readonly judge: (tick: Tick) => RanThrough[] } {
  // Each train's head section, and when its head entered it.
  const heads = new Map<TrainId, { section: SectionId; at: number }>();
  const lying = new Map<number, { section: SectionId; began: number }>();
  /** The trains whose head ran out of an obstruction's section on this tick. */
  const ranThrough = (tick: Tick): RanThrough[] =>
    tick.records.flatMap((r) => {
      if (r.type !== 'trainEntered') return [];
      const head = heads.get(r.train);
      if (head === undefined || head.section === r.section) return [];
      return [...lying]
        .filter(([, o]) => o.section === head.section && o.began <= head.at)
        .map(([fault, o]) => ({ train: r.train, section: o.section, fault }));
    });
  /** Moves the heads and the obstructions on by a tick's entries. */
  const apply = (r: PlantRecord): void => {
    switch (r.type) {
      case 'trainPlaced': {
        const section = r.sections.at(-1);
        if (section !== undefined) heads.set(r.train, { section, at: r.at });
        return;
      }
      case 'trainEntered':
        heads.set(r.train, { section: r.section, at: r.at });
        return;
      case 'endsChanged':
        heads.set(r.train, { section: r.head, at: r.at });
        return;
      case 'trainGone':
        heads.delete(r.train);
        return;
      case 'fault':
        if (r.fault.kind !== 'obstruction') return;
        if (r.phase === 'begin') lying.set(r.id, { section: r.fault.section, began: r.at });
        else lying.delete(r.id);
        return;
      default:
        return;
    }
  };
  return {
    judge(tick) {
      const found = ranThrough(tick);
      for (const r of tick.records) apply(r);
      return found;
    },
  };
}

/**
 * No points move while their section is occupied, from `pointsMoving` and occupancy, judged once
 * each tick is whole as the plant judges it; and no `pointsMovedUnderTrain` incident.
 */
export function noPointsUnderTrain(layout: Layout): RailwayInvariant {
  const track = trackOf(layout);
  return {
    name: NO_POINTS_UNDER_TRAIN,
    check(history) {
      // When each set of points began its current run, so a run is reported once.
      const throws = new Map<PointsId, number>();
      return judgeTicks(layout, history, (tick, railway, found) => {
        for (const r of tick.records) if (r.type === 'pointsMoving') throws.set(r.points, r.at);
        const under = new Set<PointsId>();
        for (const points of layout.points) {
          if (railway.points[points.id]?.lying !== 'moving') continue;
          if (railway.occupied.get(points.section) !== true) continue;
          under.add(points.id);
          const trains = sorted(trainsOn(track, railway, points.section));
          found.see(`${points.id}@${String(throws.get(points.id))}`, () => ({
            invariant: NO_POINTS_UNDER_TRAIN,
            message:
              `Points ${points.id} are moving with ${points.section} occupied` +
              (trains.length > 0 ? ` by ${trains.join(' and ')}` : ''),
            time: tick.at,
            about: { points: [points.id], sections: [points.section], trains },
          }));
        }
        for (const incident of incidents(tick, 'pointsMovedUnderTrain')) {
          if (under.has(incident.points)) continue;
          found.add({
            invariant: NO_POINTS_UNDER_TRAIN,
            message: `The plant recorded points ${incident.points} moving with ${incident.section} occupied`,
            time: tick.at,
            about: { points: [incident.points], sections: [incident.section] },
          });
        }
      }).found;
    },
  };
}

/** The trains on a section, or on the other section of its crossing. */
function trainsOn(track: Track, railway: Railway, section: SectionId): TrainId[] {
  const partner = track.partner.get(section);
  return [...railway.trains]
    .filter(([, t]) => t.sections.some((s) => s === section || s === partner))
    .map(([id]) => id);
}

/** No train runs through trailing points set against it or moving, or derails at facing points. */
export function noRunThrough(layout: Layout): RailwayInvariant {
  return {
    name: NO_RUN_THROUGH,
    check(history) {
      return judgeTicks(layout, history, (tick, _railway, found) => {
        for (const incident of incidents(tick, 'runThrough', 'derailment')) {
          const what =
            incident.kind === 'runThrough'
              ? 'ran through trailing points'
              : 'derailed at facing points';
          found.add({
            invariant: NO_RUN_THROUGH,
            message: `Train ${incident.train} ${what} ${incident.points}`,
            time: tick.at,
            about: { trains: [incident.train], points: [incident.points] },
          });
        }
      }).found;
    },
  };
}

/** Where an authority ends, in words. */
function endText(display: CabAuthority): string {
  if (display === null) return 'none';
  return 'signal' in display.end ? `signal ${display.end.signal}` : `joint ${display.end.joint}`;
}

/**
 * No cab train passes the end of authority its cab shows, or moves with none
 * (`authorityOverrun`), and no train driven by sight passes a signal at danger (`spad`). One
 * braking late, within the layout's shortest overlap, is `expected` by `beyond.ts`'s `lateBraking`
 * (decisions 0011 and 0022): a train braking worse than that, or at its full rate, is a violation.
 */
export function noOverrun(layout: Layout): RailwayInvariant {
  return {
    name: NO_OVERRUN,
    check(history) {
      return judgeTicks(layout, history, (tick, _railway, found) => {
        for (const incident of incidents(tick, 'authorityOverrun', 'spad')) {
          if (incident.kind === 'spad') {
            found.add({
              invariant: NO_OVERRUN,
              message: `Train ${incident.train} passed signal ${incident.signal} at danger`,
              time: tick.at,
              about: { trains: [incident.train], signals: [incident.signal] },
            });
            continue;
          }
          const { display } = incident;
          found.add({
            invariant: NO_OVERRUN,
            message:
              display === null
                ? `Train ${incident.train} moved with no authority on its cab`
                : `Train ${incident.train} passed the end of its authority, ${endText(display)}`,
            time: tick.at,
            about: {
              trains: [incident.train],
              ...(display !== null && 'signal' in display.end
                ? { signals: [display.end.signal] }
                : {}),
            },
          });
        }
      }).found;
    },
  };
}

/** Something unsafe a cab's authority runs over. */
/** What's unsafe ahead, and the facing points the walk went through to it, as they lay. */
type Unsafe = (
  | { readonly kind: 'train'; readonly train: TrainId; readonly section: SectionId }
  | { readonly kind: 'moving' | 'against'; readonly points: PointsId }
) & { readonly via: readonly PointsId[] };

/**
 * What's unsafe on the track from a cab train's head to the end its cab shows, walking it as the
 * points lie. Nothing if the walk never reaches the end, as when the train has passed it already:
 * then its authority lies behind it, and covers nothing ahead.
 */
function unsafeAhead(
  track: Track,
  railway: Railway,
  id: TrainId,
  head: Step,
  display: Exclude<CabAuthority, null>,
): Unsafe[] {
  const { end } = display;
  const found: Unsafe[] = [];
  const visited = new Set<SectionId>([head.section]);
  const via: PointsId[] = [];
  let step = head;
  for (;;) {
    const joint = aheadOf(track, step);
    const reached =
      'signal' in end
        ? track.signals.get(signalKey(step.section, joint)) === end.signal
        : end.joint === joint;
    if (reached) return found;
    const next = beyond(track, railway.points, step.section, joint);
    if (next.kind === 'end') return [];
    if (next.kind !== 'step') {
      // The plant's walk counts trailing points that are moving as against the train too.
      const lying = railway.points[next.points]?.lying;
      const kind = lying === 'moving' ? 'moving' : next.kind;
      return [...found, { kind, points: next.points, via: [...via] }];
    }
    const facing = track.pointsAt.get(joint);
    if (facing !== undefined && facing.toe === step.section) via.push(facing.id);
    step = next.step;
    if (visited.has(step.section)) return [];
    visited.add(step.section);
    for (const other of trainsOn(track, railway, step.section)) {
      if (other !== id) {
        found.push({ kind: 'train', train: other, section: step.section, via: [...via] });
      }
    }
  }
}

/**
 * No cab shows authority over a section another train is on, or across points that are moving or
 * lie against it, along the track from its head as the points lie, unless the plant recorded the
 * train's head passing the end it shows: then it lies behind it. Judged on what the cabs show,
 * not the lamps: a train that can't stop short of a shortening rightly runs on past a signal at
 * danger (decision 0011).
 */
export function noUnsafeAuthority(layout: Layout): RailwayInvariant {
  const track = trackOf(layout);
  return {
    name: NO_UNSAFE_AUTHORITY,
    check(history) {
      return judgeTicks(layout, history, (tick, railway, found) => {
        for (const [id, train] of railway.trains) {
          const { display } = train;
          const section = train.sections.at(-1);
          // An authority the train has run past covers nothing ahead of it: `noOverrun` judges it.
          if (display === null || train.passed || section === undefined) continue;
          const head = { section, direction: train.direction };
          for (const unsafe of unsafeAhead(track, railway, id, head, display)) {
            const to = endText(display);
            const signals = 'signal' in display.end ? [display.end.signal] : [];
            if (unsafe.kind === 'train') {
              found.see(`${id}|train|${unsafe.train}|${unsafe.section}`, () => ({
                invariant: NO_UNSAFE_AUTHORITY,
                message: `Train ${id}'s cab shows authority to ${to} over ${unsafe.section}, where train ${unsafe.train} is`,
                time: tick.at,
                about: {
                  trains: [id, unsafe.train],
                  sections: [unsafe.section],
                  signals,
                  ...(unsafe.via.length > 0 ? { points: [...unsafe.via] } : {}),
                },
              }));
            } else {
              const lie = unsafe.kind === 'moving' ? 'are moving' : 'lie against it';
              found.see(`${id}|${unsafe.kind}|${unsafe.points}`, () => ({
                invariant: NO_UNSAFE_AUTHORITY,
                message: `Train ${id}'s cab shows authority to ${to} across points ${unsafe.points}, which ${lie}`,
                time: tick.at,
                about: { trains: [id], points: [unsafe.points, ...unsafe.via], signals },
              }));
            }
          }
        }
      }).found;
    },
  };
}
