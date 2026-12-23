// One incarnation's view of the world (decisions 0015 and 0018): what it hooks onto the railway is
// called through its hop, and never once it has ended, while the railway runs on.
import { ManualScheduler, seededRandom } from '@kylewillett/troupe/testkit';
import { describe, expect, it } from 'vitest';
import { createWorld, incarnationView } from '../../src/sim/index.js';
import { timetable } from '../dispatcher/helpers.js';

const rush = timetable('network-rush');

function setup() {
  const scheduler = new ManualScheduler();
  const world = createWorld({
    layout: rush.layout,
    scheduler,
    random: seededRandom(1),
    timetable: rush,
  });
  const hops: (() => void)[] = [];
  const view = incarnationView(world, (run) => hops.push(run));
  const heard: string[] = [];
  view.world.plant.field.onTick(() => heard.push('tick'));
  view.world.onTimetableStarted(() => heard.push('started'));
  view.world.onTrainPlaced((train) => heard.push(train));
  /** Runs what waits to hop. */
  const hop = () => {
    for (const run of hops.splice(0)) run();
  };
  return { scheduler, world, view, heard, hop, hops };
}

describe('incarnationView', () => {
  it('hears the ticks, the start and each train, once hopped', () => {
    const t = setup();
    t.world.startTimetable(0);
    t.scheduler.advanceTo(100);
    expect(t.heard).toEqual([]);
    t.hop();
    expect(t.heard).toContain('started');
    expect(t.heard).toContain('tick');
    expect(t.heard).toContain('u1');
    t.world.stop();
  });

  it('hears nothing once ended, not even what was waiting to hop, as the railway runs on', () => {
    const t = setup();
    t.scheduler.advanceTo(100);
    expect(t.hops.length).toBeGreaterThan(0);
    t.view.end();
    t.hop();
    t.scheduler.advanceTo(1_000);
    expect(t.hops).toEqual([]);
    expect(t.heard).toEqual([]);
    // Nor does anything hooked after: a member that has ended may still be running its setup.
    t.view.world.plant.field.onTick(() => t.heard.push('late'));
    t.scheduler.advanceTo(1_200);
    expect(t.hops).toEqual([]);

    const next = incarnationView(t.world, (run) => {
      run();
    });
    const heard: number[] = [];
    next.world.plant.field.onTick((at) => heard.push(at));
    t.scheduler.advanceTo(1_300);
    expect(heard).toEqual([1_300]);
    t.world.stop();
  });

  it('stops one listener without the rest', () => {
    const t = setup();
    const stop = t.view.world.plant.field.onTick(() => t.heard.push('second'));
    stop();
    t.scheduler.advanceTo(100);
    t.hop();
    expect(t.heard).toEqual(['tick']);
    t.world.stop();
  });
});
