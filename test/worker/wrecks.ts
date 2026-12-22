// Incidents the control system never lets happen (milestone 6, T7), made on the real plant with
// trains driven into place by hand, and written as a run's history has them: the plant's record as
// its notes, the trains sampled once a second, and the end of the run. No run the hunt has recorded
// has two trains meeting, or points moved under one (docs/milestone-6.md), so the replay and the
// scene are tested on these.
import type { History, HistoryEntry } from '@kylewillett/troupe/rehearsal';
import type { TrainState } from '../../src/plant/index.js';
import { SAMPLE_EVERY_MS, SAMPLE_NOTE, sampledTrains } from '../../src/rehearsal/index.js';
import { builtIn, setup, train } from '../plant/helpers.js';
import { history } from '../rehearsal/histories.js';

export const network = builtIn('network');

export interface Wreck {
  readonly history: History;
  /** Every train at every tick, as the plant had them: the truth the history has once a second. */
  readonly truth: ReadonlyMap<number, Readonly<Record<string, TrainState>>>;
  readonly endsAt: number;
}

type Plant = ReturnType<typeof setup>;

/** The plant on the demo network, set up by `prepare` and run to `endsAt`, a tick at a time. */
function wreck(endsAt: number, prepare: (p: Plant) => void, then?: (p: Plant, at: number) => void) {
  const p = setup({ layout: network, points: { throwMs: [1_000, 1_000] } });
  prepare(p);
  const truth = new Map<number, Readonly<Record<string, TrainState>>>();
  const samples: HistoryEntry[] = [];
  for (let at = 100; at <= endsAt; at += 100) {
    p.to(at);
    const now = p.plant.snapshot();
    truth.set(at, now.trains);
    if (at % SAMPLE_EVERY_MS === 0) {
      const data = { startsAt: 0, trains: sampledTrains(now) };
      samples.push({ kind: 'worldNote', time: at, name: SAMPLE_NOTE, data: data as never });
    }
    then?.(p, at);
  }
  const made = history({ records: p.plant.record, extra: samples });
  // The run ends where it was stopped, which can be before its next sample.
  const ended = made.map((e) => (e.kind === 'journal' ? { ...e, time: endsAt } : e));
  return { history: ended, truth, endsAt } satisfies Wreck;
}

/** A and B head to head on J_T6, 200 m apart and closing at 26 m/s, until just after they meet. */
export const headOn = (endsAt = 8_300): Wreck =>
  wreck(endsAt, ({ plant }) => {
    const [length, speed] = [80, 13];
    plant.placeTrain(
      train('A', { section: 'J_T6', offset: 100, direction: 'up' }, { length, speed }),
    );
    plant.placeTrain(
      train('B', { section: 'J_T6', offset: 100, direction: 'down' }, { length, speed }),
    );
    plant.driveByHand('A', speed);
    plant.driveByHand('B', speed);
  });

/** A runs from J_T1 through to J_T4, into the back of B, which stands there. */
export const rearEnd = (): Wreck =>
  wreck(30_000, ({ plant }) => {
    plant.placeTrain(train('A', { section: 'J_T1', offset: 350, direction: 'up' }, { speed: 14 }));
    plant.placeTrain(train('B', { section: 'J_T4', offset: 200, direction: 'up' }));
    plant.driveByHand('A', 14);
    plant.driveByHand('B', 0);
  });

/** A stands across J_P1, which is thrown under it at 2.4 s. */
export const pointsUnder = (endsAt = 5_000): Wreck =>
  wreck(
    endsAt,
    ({ plant }) => {
      plant.placeTrain(
        train('A', { section: 'J_T4', offset: 45, direction: 'up' }, { length: 80 }),
      );
      plant.driveByHand('A', 0);
    },
    ({ plant }, at) => {
      if (at === 2_300) plant.field.command({ type: 'throw', points: 'J_P1', to: 'reverse' });
    },
  );

/** A runs down J_T4 to J_P1, which lies reverse against it, and stops on it. */
export const runThrough = (): Wreck =>
  wreck(9_200, ({ plant }) => {
    plant.field.command({ type: 'throw', points: 'J_P1', to: 'reverse' });
    plant.placeTrain(
      train('A', { section: 'J_T4', offset: 210, direction: 'down' }, { length: 80, speed: 10 }),
    );
    plant.driveByHand('A', 10);
  });
