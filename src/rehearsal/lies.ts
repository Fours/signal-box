// The lies on the plant's record (milestone 5, T2): each lie that began, when it began and ended,
// and the stretches it hid something, as the plant's `hiding` entries say. The plant judges what
// a lie hides on the truth each tick (`src/plant/step.ts`), so a lie that hid nothing, such as a
// track circuit reading clear over clear track, has no stretch. T2 counts them to set the weights,
// and T3's `liesNoticed` judges each stretch, on the plant's record and the area's journal.
import type { History } from '@kylewillett/troupe/rehearsal';
import type { Occupancy } from '../interlocking/index.js';
import type { Layout } from '../layout/index.js';
import type { LieKind, PlantRecord, RailwayFault } from '../plant/index.js';
import type { PlantedBug } from '../sim/planted.js';
import { areaBeliefs, firstIn, valueAt, type AreaBeliefs, type Timeline } from './areas.js';
import { plantRecords, spansOf, type OnSection } from './notes.js';
import { sorted, type RailwayInvariant, type RailwayViolation } from './violations.js';

export const LIES_NOTICED = 'liesNoticed';

/** The kinds of fault that lie, in the order `LIE_FAULT_KINDS` declares them. */
export const LIE_KINDS: readonly LieKind[] = [
  'trackCircuitClear',
  'axleCounterClear',
  'detectionStuck',
  'detectionBypassed',
];

/** Whether a fault is one of the lies. */
export const isLie = (fault: RailwayFault): fault is Extract<RailwayFault, { kind: LieKind }> =>
  (LIE_KINDS as readonly string[]).includes(fault.kind);

/** A stretch of time, in ms: from `from`, to `to`, or to the end of the record if null. */
export interface Stretch {
  readonly from: number;
  readonly to: number | null;
}

/** A lie, as the plant's record tells it. */
export interface LieOnRecord {
  /** The plant's id for it. */
  readonly id: number;
  readonly fault: Extract<RailwayFault, { kind: LieKind }>;
  readonly began: number;
  /** When it ended, or null if it hadn't by the end of the record. */
  readonly ended: number | null;
  /** Each stretch it hid something, in order. */
  readonly hid: readonly Stretch[];
}

/** Every lie the record begins, in the order they began. */
export function liesOf(records: readonly PlantRecord[]): LieOnRecord[] {
  const lies = new Map<number, { -readonly [K in keyof LieOnRecord]: LieOnRecord[K] }>();
  for (const r of records) {
    if (r.type === 'fault' && isLie(r.fault)) {
      if (r.phase === 'begin') {
        lies.set(r.id, { id: r.id, fault: r.fault, began: r.at, ended: null, hid: [] });
      } else {
        const lie = lies.get(r.id);
        if (lie !== undefined) lie.ended = r.at;
      }
    }
    if (r.type === 'hiding') {
      const lie = lies.get(r.fault);
      if (lie === undefined) continue;
      if (r.hiding) {
        lie.hid = [...lie.hid, { from: r.at, to: null }];
        continue;
      }
      const last = lie.hid.at(-1);
      if (last?.to === null) lie.hid = [...lie.hid.slice(0, -1), { from: last.from, to: r.at }];
    }
  }
  return [...lies.values()];
}

/** A lie that hid something. */
type Lie = LieOnRecord['fault'];

/**
 * Whether the area has noticed a lie, from what it believes: a section lying clear is suspect, or
 * read occupied by its other detector (T4), and points detected where they don't lie read
 * undetected, or unknown. T5 adds correspondence.
 */
function noticedBy(area: AreaBeliefs, lie: Lie): Timeline<boolean> {
  const never: Timeline<boolean> = { initial: false, changes: [] };
  const map = <T>(t: Timeline<T> | undefined, test: (value: T) => boolean): Timeline<boolean> =>
    t === undefined
      ? never
      : {
          initial: test(t.initial),
          changes: t.changes.map((c) => ({ time: c.time, value: test(c.value) })),
        };
  const either = (a: Timeline<boolean>, b: Timeline<boolean>): Timeline<boolean> => {
    const times = [...new Set([...a.changes, ...b.changes].map((c) => c.time))].sort(
      (x, y) => x - y,
    );
    return {
      initial: a.initial || b.initial,
      changes: times.map((time) => ({ time, value: valueAt(a, time) || valueAt(b, time) })),
    };
  };
  const suspect = (section: string) => area.suspect.get(section) ?? never;
  switch (lie.kind) {
    case 'trackCircuitClear':
      return either(
        suspect(lie.section),
        map(area.readings.get(lie.section), (r) => r?.axleCounter === true),
      );
    case 'axleCounterClear':
      return either(
        suspect(lie.section),
        map(area.readings.get(lie.section), (r) => r?.trackCircuit === true),
      );
    case 'detectionStuck':
    case 'detectionBypassed':
      // Unknown, as after indications are lost, is undetected to the area: it's fail safe (T8).
      return map(area.detected.get(lie.points), (d) => d === 'none' || d === 'unknown');
  }
}

/** What a lie hid, in words, with the trains it hid. */
function hidText(lie: Lie, trains: readonly string[]): string {
  const over = trains.length > 0 ? trains.join(' and ') : 'an obstruction';
  switch (lie.kind) {
    case 'trackCircuitClear':
      return `${lie.section}'s track circuit read clear over ${over}`;
    case 'axleCounterClear':
      return `${lie.section}'s axle counter read clear over ${over}`;
    case 'detectionStuck':
      return `points ${lie.points} read detected ${lie.position} where they didn't lie`;
    case 'detectionBypassed':
      return `points ${lie.points}' bypassed detection read where they didn't lie`;
  }
}

/** What `liesNoticed` needs to know: how long an area has to notice a lie. */
export interface LiesNoticedOptions {
  /** How long an area has to notice a lie that hides something, in ms (`NOTICE_MS`). */
  readonly noticeMs: number;
  /** The bug the run planted, so each area's journal is folded with the rules it kept. */
  readonly planted?: PlantedBug;
}

/**
 * Every lie that hid something is noticed by its area within `noticeMs` of beginning to hide it,
 * or of the area starting again, whichever is later: a section lying clear with a train or an
 * obstruction on it is suspect, or reads occupied by its other detector, or points detected where they don't lie
 * read undetected (milestone 5, "Invariants"). A lie that hid nothing isn't judged, nor one that
 * stopped hiding before its time was up, nor one in an area whose journal the history doesn't
 * hold. Judged on the plant's record of what each lie hid, and the area's journal of what it
 * believed (decision 0019).
 */
export function liesNoticed(layout: Layout, options: LiesNoticedOptions): RailwayInvariant {
  const judged = liesJudged(layout, options);
  return {
    name: LIES_NOTICED,
    check(history) {
      return judged(history)
        .flatMap((j) => j.violations)
        .sort((a, b) => a.time - b.time);
    },
  };
}

/** A lie on the record, and what `liesNoticed` found of it. */
export interface JudgedLie {
  readonly lie: LieOnRecord;
  /**
   * Whether it was judged: it hid something, in an area whose journal the history holds and that
   * ran. A lie that hid nothing isn't judged.
   */
  readonly judged: boolean;
  /** Each stretch its area didn't notice within `noticeMs`, in order. */
  readonly violations: readonly RailwayViolation[];
}

/**
 * Every lie the record begins, each with what `liesNoticed` finds of it, so the hunt can count
 * lies by kind as well as judge them (T8).
 * @throws RangeError for a `noticeMs` that isn't above 0.
 */
export function liesJudged(
  layout: Layout,
  options: LiesNoticedOptions,
): (history: History) => JudgedLie[] {
  const { noticeMs } = options;
  if (!Number.isFinite(noticeMs) || noticeMs <= 0) {
    throw new RangeError(`liesNoticed's noticeMs must be above 0, not ${String(noticeMs)}`);
  }
  const areaOf = new Map(layout.sections.map((s) => [s.id, s.area]));
  const pointsArea = new Map(layout.points.map((p) => [p.id, areaOf.get(p.section)]));
  // A track circuit on a crossing is the two halves', so a lie on it hides a train on either.
  const partner = new Map<string, string>();
  for (const { sections } of layout.crossings) {
    partner.set(sections[0], sections[1]).set(sections[1], sections[0]);
  }
  return (history) => {
    const records = plantRecords(history);
    const lies = liesOf(records);
    if (lies.length === 0) return [];
    let areas: ReadonlyMap<string, AreaBeliefs> | undefined;
    const spans = spansOf(records);
    const end = history.at(-1)?.time ?? records.at(-1)?.at ?? 0;
    return lies.map((lie): JudgedLie => {
      if (lie.hid.length === 0) return { lie, judged: false, violations: [] };
      const { fault } = lie;
      const id = 'section' in fault ? areaOf.get(fault.section) : pointsArea.get(fault.points);
      areas ??= areaBeliefs(layout, history, options.planted);
      const area = areas.get(id ?? '');
      if (area?.ran !== true) return { lie, judged: false, violations: [] };
      const hides =
        'section' in fault && fault.kind === 'trackCircuitClear' && partner.has(fault.section)
          ? [fault.section, partner.get(fault.section) ?? '']
          : 'section' in fault
            ? [fault.section]
            : [];
      return {
        lie,
        judged: true,
        violations: unnoticed(lie, area, spans, end, noticeMs, hides),
      };
    });
  };
}

/** The violations of a lie's stretches its area didn't notice within `noticeMs`. */
function unnoticed(
  lie: LieOnRecord,
  area: AreaBeliefs,
  spans: readonly OnSection[],
  end: number,
  noticeMs: number,
  hides: readonly string[],
): RailwayViolation[] {
  const { fault } = lie;
  const noticed = noticedBy(area, fault);
  const blind = [
    ...area.away,
    ...('section' in fault ? unknownIn(area.occupied.get(fault.section)) : []),
  ];
  return lie.hid.flatMap((stretch): RailwayViolation[] => {
    const missed = missedIn(area, blind, noticed, stretch, stretch.to ?? end, noticeMs);
    if (missed === undefined) return [];
    // Only the trains it hid as the clock began: one that had left by then, the clock begun again
    // as the area came back, is no longer under it (milestone 7, T1: seed 143 of `heavy` on Little
    // Railway, b1 gone 14 s, and an obstruction left there), and one that came onto the section
    // since has `noticeMs` of its own (T8's hunt: seed 73 of `heavy` on tight timings, a lie over an
    // obstruction unnoticed 9 s on, and u2 on the section only the last 0.7 s of it).
    const trains = hiddenTrains(spans, hides, missed - noticeMs, missed - noticeMs);
    return [
      {
        invariant: LIES_NOTICED,
        message: `Area ${area.area} didn't notice, ${(noticeMs / 1_000).toFixed(1)} s on, that ${hidText(fault, trains)}`,
        time: missed,
        entity: `area/${area.area}`,
        about: {
          areas: [area.area],
          ...('section' in fault ? { sections: [fault.section] } : { points: [fault.points] }),
          ...(trains.length > 0 ? { trains } : {}),
        },
      },
    ];
  });
}

/**
 * When a stretch's lie went unnoticed for `noticeMs`, or undefined if it never did. The clock
 * starts as the lie begins to hide, and again each time the area starts, since a restarted area
 * knows nothing until the field reports again. A lie that begins to hide before the area's first
 * `started` is judged from that start: until then there's no area to notice it (T5). Nor is the
 * area judged while it's away, as `AreaBeliefs.away` has it, its node killed or paused, cut off
 * from the database or the plant: the clock starts again as it comes back (T8). Nor while the
 * section is unknown to it, which is occupied to the area, as when its field hasn't reported since
 * it started: the clock starts again as it knows it (T8's last round: seed 1314 of chaos `heavy`,
 * the terminus started with no field to hear for 3 s). `blind` holds both. A journal with no
 * `started` at all, as a hand-written one may be, is judged from the lie.
 */
function missedIn(
  area: AreaBeliefs,
  blind: readonly { readonly from: number; readonly to: number | null }[],
  noticed: Timeline<boolean>,
  stretch: Stretch,
  to: number,
  noticeMs: number,
): number | undefined {
  const first = area.started[0];
  const begun = first === undefined || first <= stretch.from;
  const inside = (t: number) => t > stretch.from && t < to;
  const awayAt = (t: number) => blind.some((a) => a.from <= t && (a.to === null || t < a.to));
  const starts = [
    ...(begun ? [stretch.from] : []),
    ...area.started.filter(inside),
    ...blind.flatMap((a) => (a.to !== null && inside(a.to) ? [a.to] : [])),
  ]
    .filter((t) => !awayAt(t))
    .sort((a, b) => a - b);
  const leaves = blind.map((a) => a.from).filter(inside);
  for (const [i, from] of starts.entries()) {
    const deadline = from + noticeMs;
    const next = Math.min(
      starts[i + 1] ?? Number.POSITIVE_INFINITY,
      ...leaves.filter((t) => t > from),
    );
    if (deadline > to || deadline >= next) continue;
    if (firstIn(noticed, from, deadline, (n) => n) === undefined) return deadline;
  }
  return undefined;
}

/** The stretches an occupancy timeline reads unknown. */
function unknownIn(
  timeline: Timeline<Occupancy> | undefined,
): { readonly from: number; readonly to: number | null }[] {
  if (timeline === undefined) return [];
  const stretches: { from: number; to: number | null }[] = [];
  let open: number | null = timeline.initial === 'unknown' ? 0 : null;
  for (const c of timeline.changes) {
    if (c.value === 'unknown' && open === null) open = c.time;
    if (c.value !== 'unknown' && open !== null) {
      stretches.push({ from: open, to: c.time });
      open = null;
    }
  }
  if (open !== null) stretches.push({ from: open, to: null });
  return stretches;
}

/** The trains on any of the sections at some moment from `from` to `to`, in id order. */
function hiddenTrains(
  spans: readonly OnSection[],
  sections: readonly string[],
  from: number,
  to: number,
): string[] {
  return sorted(
    spans
      .filter(
        (s) => sections.includes(s.section) && s.from <= to && (s.to === null || s.to >= from),
      )
      .map((s) => s.train),
  );
}
