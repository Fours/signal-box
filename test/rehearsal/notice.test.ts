// Milestone 5, T3: how long an area takes to notice what it has evidence of, measured on the rush
// with no faults, against `noticeMsOf`, the bound `liesNoticed` and `insideBraking` give it. The
// measure is the sum of three: a change on the railway reaching the area's belief through the
// field, a decision reaching the cab through the radio, there and back, and a section's two
// detectors seeing one train a moment apart across a joint.
import type { Run } from '@kylewillett/troupe/rehearsal';
import { beforeAll, describe, expect, it } from 'vitest';
import { areaStreamId, type InterlockingEvent } from '../../src/interlocking/index.js';
import type { PlantRecord } from '../../src/plant/index.js';
import {
  areaBeliefs,
  noticeMsOf,
  plantRecords,
  railwayScenario,
  streamEvents,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';

const rush = timetable('network-rush');
const { layout } = rush;
const areaOf = new Map(layout.sections.map((s) => [s.id, s.area]));
const pointsArea = new Map(layout.points.map((p) => [p.id, areaOf.get(p.section) ?? '']));

describe('noticeMs', () => {
  let run: Run;
  let records: PlantRecord[];
  beforeAll(async () => {
    run = await railwayScenario({ layout, timetable: rush }).run({ seed: 1 });
    records = plantRecords(run.history);
  }, 60_000);

  /** The longest a change on the railway took to reach the area's belief through the field. */
  function fieldMs(): number {
    const beliefs = areaBeliefs(layout, run.history);
    let worst = 0;
    for (const r of records) {
      if (r.type !== 'occupancy' && r.type !== 'pointsDetected') continue;
      const id = r.type === 'occupancy' ? r.section : r.points;
      const area = beliefs.get(
        r.type === 'occupancy' ? (areaOf.get(id) ?? '') : (pointsArea.get(id) ?? ''),
      );
      const timeline = r.type === 'occupancy' ? area?.occupied.get(id) : area?.detected.get(id);
      const truth = r.type === 'occupancy' ? r.occupied : r.position;
      // The next change of the truth, which a belief that never caught up would be judged against.
      const next = records.find(
        (n) =>
          n.at > r.at &&
          n.type === r.type &&
          (n.type === 'occupancy' ? n.section : n.points) === id,
      );
      if (timeline === undefined || (next !== undefined && next.at - r.at < 2_000)) continue;
      const caught = [{ time: 0, value: timeline.initial }, ...timeline.changes].find(
        (c, i, all) => c.value === truth && (all[i + 1]?.time ?? Infinity) > r.at,
      );
      expect(caught, `${id} at ${String(r.at)}`).toBeDefined();
      worst = Math.max(worst, Math.max(caught?.time ?? 0, r.at) - r.at);
    }
    return worst;
  }

  /** The longest a granted authority took to reach the train's cab, there and back. */
  function radioMs(): number {
    let worst = 0;
    for (const { id: area } of layout.areas) {
      const events = streamEvents<InterlockingEvent>(run.history, areaStreamId(layout, area));
      for (const { time, event } of events) {
        if (event.type !== 'authorityGranted') continue;
        const shown = records.find(
          (r) =>
            r.type === 'cabDisplay' &&
            r.train === event.train &&
            r.at >= time &&
            r.display !== null &&
            JSON.stringify(r.display.end) === JSON.stringify(event.end),
        );
        // An authority the cab already showed, or never came to show, before the next replaced it.
        if (shown === undefined || shown.at - time > 10_000) continue;
        worst = Math.max(worst, shown.at - time);
      }
    }
    return 2 * worst;
  }

  /** The longest a counted section's two detectors disagreed about one train crossing a joint. */
  function jointMs(): number {
    let worst = 0;
    for (const r of records) {
      if (r.type !== 'axleCount' || r.cause !== 'counted') continue;
      const tc = records.filter((o) => o.type === 'occupancy' && o.section === r.section);
      const nearest = Math.min(...tc.map((o) => Math.abs(o.at - r.at)));
      if (nearest < 5_000) worst = Math.max(worst, nearest);
    }
    return worst;
  }

  it('covers the field, a radio round trip and a joint, on the site timings', () => {
    // Measured at T3, on seed 1: the field 147 ms, the radio 1,380 ms there and back, and the joint
    // 0 ms, since the plant counts a train in on the tick its head enters the section.
    const measured = { field: fieldMs(), radio: radioMs(), joint: jointMs() };
    expect(measured.field).toBeGreaterThan(0);
    expect(measured.radio).toBeGreaterThan(0);
    expect(measured.field + measured.radio + measured.joint).toBeLessThanOrEqual(
      noticeMsOf('site'),
    );
    expect(noticeMsOf('site')).toBe(3_000);
    expect(noticeMsOf('tight')).toBe(9_000);
  });
});
