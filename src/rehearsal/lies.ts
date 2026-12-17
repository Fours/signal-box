// The lies on the plant's record (milestone 5, T2): each lie that began, when it began and ended,
// and the stretches it hid something, as the plant's `hiding` entries say. The plant judges what
// a lie hides on the truth each tick (`src/plant/step.ts`), so a lie that hid nothing, such as a
// track circuit reading clear over clear track, has no stretch. T2 counts them to set the weights,
// and T3's `liesNoticed` judges each stretch.
import type { LieKind, PlantRecord, RailwayFault } from '../plant/index.js';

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
