// Milestone 5, T1: a run recorded before the single lines had axle counters heard only their track
// circuits. Folded on today's layout, every section with a counter would stay unknown, waiting for
// a reading that never comes, so `replayOf` folds such a run's areas on the layout without them, and
// draws its single lines as they were drawn when it was recorded.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { recordedRunOf } from '../../src/worker/recorded.js';
import { replayOf } from '../../src/worker/replay.js';
import { timetable } from '../dispatcher/helpers.js';

const rush = timetable('network-rush');
const RUNS = new URL('../../docs/decisions/data/0021-runs-2026-12-15/', import.meta.url);
const counted = rush.layout.sections.filter((s) => s.axleCounter === true).map((s) => s.id);

/** How often a section with a counter is drawn unknown, of every sampled second of the run. */
function unknownShare(name: string): number {
  const run = recordedRunOf(JSON.parse(readFileSync(new URL(`${name}.json`, RUNS), 'utf8')));
  const replay = replayOf(run.history, rush);
  const span = replay.span ?? { from: 0, to: 0 };
  let unknown = 0;
  let all = 0;
  for (let t = span.from; t <= span.to; t += 1_000) {
    const view = replay.viewAt(t);
    for (const id of counted) {
      all += 1;
      if (view?.sections[id]?.indication === 'unknown') unknown += 1;
    }
  }
  return unknown / all;
}

describe('a run recorded before axle counters', () => {
  it('draws its single lines from their track circuits, as when it was recorded', () => {
    expect(counted.length).toBeGreaterThan(0);
    // no-conflict-check's run has no railway fault on the single line and no restart there, so
    // its sections are known nearly throughout, once the field's first report is in.
    expect(unknownShare('no-conflict-check')).toBeLessThan(0.05);
  });
});
