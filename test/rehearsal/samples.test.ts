// Milestone 4, T7: sampling the trains for the panel changes nothing in a run. A history with
// samples, less its `sample` notes, is the history without them, byte for byte, on a seed whose
// mix draws every kind of fault; and the samples are every whole second, after the plant's tick.
import type { History } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import {
  railwayScenario,
  SAMPLE_EVERY_MS,
  SAMPLE_NOTE,
  type Sample,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';

const rush = timetable('network-rush');
const UNTIL_MS = 300_000;

const run = (samples: boolean): Promise<History> =>
  railwayScenario({ layout: rush.layout, timetable: rush, mix: 'all', samples })
    .run({ seed: 3, untilMs: UNTIL_MS })
    .then((r) => r.history);

describe('samples', () => {
  it('change nothing else in the run', async () => {
    const [plain, sampled] = await Promise.all([run(false), run(true)]);
    const notes = sampled.filter((e) => e.kind === 'worldNote' && e.name === SAMPLE_NOTE);
    expect(notes.length).toBe(UNTIL_MS / SAMPLE_EVERY_MS);
    expect(plain.some((e) => e.kind === 'worldNote' && e.name === SAMPLE_NOTE)).toBe(false);
    expect(plain.some((e) => e.kind === 'fault')).toBe(true);
    const less = sampled.filter((e) => !(e.kind === 'worldNote' && e.name === SAMPLE_NOTE));
    expect(JSON.stringify(less)).toBe(JSON.stringify(plain));
  }, 60_000);

  it('are each whole second, with every train and the timetable start', async () => {
    const sampled = await run(true);
    const samples = sampled.flatMap((e) =>
      e.kind === 'worldNote' && e.name === SAMPLE_NOTE
        ? [{ time: e.time, sample: e.data as unknown as Sample }]
        : [],
    );
    expect(samples.map((s) => s.time)).toEqual(samples.map((_, i) => (i + 1) * SAMPLE_EVERY_MS));
    const later = samples.filter((s) => s.sample.startsAt !== null);
    expect(new Set(later.map((s) => s.sample.startsAt)).size).toBe(1);
    expect(later.some((s) => s.sample.trains.length > 0)).toBe(true);
    const train = later.flatMap((s) => s.sample.trains)[0];
    expect(Object.keys(train ?? {}).sort()).toEqual(
      ['authority', 'headcode', 'id', 'length', 'offset', 'speed', 'steps'].sort(),
    );
  }, 60_000);
});
