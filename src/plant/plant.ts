// The plant: the railway itself, stepped on a fixed tick from the scheduler it's handed
// (decisions 0001 and 0003). Plain code, not an actor. The field actor fronts it.
import type { Scheduler } from '@kylewillett/troupe';
import type { FieldControl, Indication } from '../field/index.js';
import type { AreaId, Layout, SectionId } from '../layout/index.js';
import { initialState, step, stepContext } from './step.js';
import type { Plant, PlantInput, PlantRecord, PlantState } from './types.js';

export interface PlantOptions {
  layout: Layout;
  scheduler: Scheduler;
  /** A seeded stream in [0, 1), for points' throw times. */
  random: () => number;
  /** How often the plant steps, in ms of the scheduler's time. Default 100. */
  tickMs?: number;
  points?: {
    /** The range a points motor's run time is drawn from, in ms. Default [3_000, 5_000]. */
    throwMs?: readonly [min: number, max: number];
  };
  signals?: {
    /** How long a signal holds its lamp without a command before it drops to danger. Default 2_000. */
    holdMs?: number;
  };
}

export const DEFAULT_TICK_MS = 100;
export const DEFAULT_THROW_MS: readonly [number, number] = [3_000, 5_000];
export const DEFAULT_HOLD_MS = 2_000;

/**
 * Creates the plant for a layout and starts its tick. Everything starts safe: sections clear,
 * points lying normal, signals at danger.
 * @throws RangeError if an option is out of range.
 */
export function createPlant(options: PlantOptions): Plant {
  const { layout, scheduler, random } = options;
  const tickMs = options.tickMs ?? DEFAULT_TICK_MS;
  const throwMs = options.points?.throwMs ?? DEFAULT_THROW_MS;
  const holdMs = options.signals?.holdMs ?? DEFAULT_HOLD_MS;
  positive('tickMs', tickMs);
  positive('points.throwMs[0]', throwMs[0]);
  positive('points.throwMs[1]', throwMs[1]);
  if (throwMs[1] < throwMs[0]) {
    throw new RangeError(
      `points.throwMs must be [min, max] with min <= max, got [${String(throwMs[0])}, ${String(throwMs[1])}]`,
    );
  }
  positive('signals.holdMs', holdMs);

  const ctx = stepContext(layout, [throwMs[0], throwMs[1]], holdMs);
  const areas = areaMembers(layout);
  const record: PlantRecord[] = [];
  let state: PlantState = initialState(layout, scheduler.now());
  let inputs: PlantInput[] = [];
  let stopped = false;

  const tick = (): void => {
    const next = step(ctx, state, inputs, random, scheduler.now());
    inputs = [];
    state = next.state;
    record.push(...next.changes);
    cancel = scheduler.setTimer(tick, tickMs);
  };
  let cancel = scheduler.setTimer(tick, tickMs);

  const accept = (input: PlantInput): void => {
    if (!stopped) inputs.push(input);
  };

  return {
    layout,
    record,
    snapshot: () => state,
    occupyByHand(section, occupied) {
      known('section', section, state.sections);
      accept({ at: scheduler.now(), type: 'occupyByHand', section, occupied });
    },
    field: {
      read(area) {
        const members = areas.get(area);
        if (members === undefined) throw new RangeError(`No area ${area} in ${layout.id}`);
        return indications(state, members);
      },
      command(control: FieldControl) {
        if (control.type === 'throw') known('points', control.points, state.points);
        else known('signal', control.signal, state.signals);
        accept({ ...control, at: scheduler.now() });
      },
    },
    stop() {
      stopped = true;
      inputs = [];
      cancel();
    },
  };
}

interface AreaMembers {
  readonly sections: readonly SectionId[];
  readonly points: readonly string[];
  readonly signals: readonly string[];
}

/** Each area's sections, and the points and signals that stand in them, in layout order. */
function areaMembers(layout: Layout): ReadonlyMap<AreaId, AreaMembers> {
  const areaOf = new Map(layout.sections.map((s) => [s.id, s.area]));
  const inArea = (area: AreaId) => (item: { section: SectionId }) =>
    areaOf.get(item.section) === area;
  return new Map(
    layout.areas.map(({ id }) => [
      id,
      {
        sections: layout.sections.filter((s) => s.area === id).map((s) => s.id),
        points: layout.points.filter(inArea(id)).map((p) => p.id),
        signals: layout.signals.filter(inArea(id)).map((s) => s.id),
      },
    ]),
  );
}

function indications(state: PlantState, members: AreaMembers): Indication[] {
  const values: Indication[] = [];
  for (const id of members.sections) {
    values.push({ kind: 'section', id, occupied: state.sections[id]?.occupied ?? true });
  }
  for (const id of members.points) {
    const lying = state.points[id]?.lying ?? 'moving';
    values.push({ kind: 'points', id, detected: lying === 'moving' ? 'none' : lying });
  }
  for (const id of members.signals) {
    values.push({ kind: 'signal', id, lamp: state.signals[id]?.lamp ?? 'danger' });
  }
  return values;
}

function positive(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive number of ms, got ${String(value)}`);
  }
}

function known(kind: string, id: string, ids: Readonly<Record<string, unknown>>): void {
  if (!Object.hasOwn(ids, id)) throw new RangeError(`No ${kind} ${id} in the plant`);
}
