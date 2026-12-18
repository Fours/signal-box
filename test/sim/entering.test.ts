// Placing a timetable's trains: one that enters at an edge is placed once it's due and the edge
// section is clear. Two due at the same edge on the same tick go one at a time, since a train
// placed on a tick isn't in the plant until the next (found by milestone 4's rush, T2).
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import { expect, it } from 'vitest';
import { createPlant } from '../../src/plant/index.js';
import { placeTimetabledTrains } from '../../src/sim/index.js';
import { loadTimetable } from '../../src/timetable/index.js';
import { builtIn } from '../plant/helpers.js';

const layout = builtIn('network');
const branch = (headcode: string, train: string) => ({
  headcode,
  train,
  starts: { enters: 'J_J1', at: 0 },
  routes: ['J_S1-J_S4', 'J_S4-J_J15'],
  calls: [],
});
const plan = loadTimetable(
  {
    id: 'two-at-once',
    layout: 'network',
    trains: ['b1', 'b2'].map((id) => ({
      id,
      length: 80,
      maxSpeed: 25,
      acceleration: 0.8,
      braking: 0.8,
      emergencyBraking: 1.2,
    })),
    workings: [branch('1B01', 'b1'), branch('1B02', 'b2')],
  },
  layout,
);

it('places two trains due at one edge on one tick one at a time, never both on its section', () => {
  const scheduler = new ManualScheduler();
  const plant = createPlant({ layout, scheduler, random: seededRandom(1) });
  const woken: string[] = [];
  placeTimetabledTrains(plant, plan, (train) => woken.push(train));
  for (let at = 100; at <= 10_000; at += 100) scheduler.advanceTo(at);
  // The first stands on the edge section, unrouted, so the second waits behind it.
  expect(woken).toEqual(['b1']);
  expect(Object.keys(plant.snapshot().trains)).toEqual(['b1']);
  expect(plant.record.filter((r) => r.type === 'incident')).toEqual([]);
});
