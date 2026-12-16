// Milestone 4, T8: tight timings, for one round of the hunt. A scenario on them names them in its
// version, so every line it prints replays on them, and runs every member on them: the areas'
// authority shorter, the field and the cabs reporting three times as seldom.
import { scenario, type Run } from '@kylewillett/troupe/rehearsal';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  plantedOf,
  railwayScenario,
  railwayScenarioOptions,
  TIGHT_TIMINGS,
  timingsOf,
  timingsVersion,
  type RailwayScenarioOptions,
  type Timings,
} from '../../src/rehearsal/index.js';
import type { RailwayConfig } from '../../src/sim/members.js';
import { timetable } from '../dispatcher/helpers.js';

const rush = timetable('network-rush');
const base: RailwayScenarioOptions = { layout: rush.layout, timetable: rush };

describe('timings in a version', () => {
  it('leaves a version on the site’s timings as it is, and marks tight ones', () => {
    expect(timingsVersion('abc1234', 'site')).toBe('abc1234');
    expect(timingsVersion(undefined, 'site')).toBeUndefined();
    expect(timingsVersion('abc1234', 'tight')).toBe('abc1234+timings=tight');
    expect(timingsVersion(undefined, 'tight')).toBe('+timings=tight');
  });

  it('reads them back, the site’s unless a version names others', () => {
    expect(timingsOf('abc1234+timings=tight')).toBe('tight');
    expect(timingsOf('abc1234+changes+timings=tight+planted=points-unlocked')).toBe('tight');
    expect(timingsOf('abc1234+planted=points-unlocked')).toBe('site');
    expect(timingsOf(undefined)).toBe('site');
    expect(() => timingsOf('abc1234+timings=slack')).toThrow(RangeError);
  });
});

describe('a scenario on tight timings', () => {
  it('names them in its version, before a planted bug, which reads back as well', () => {
    const tight = railwayScenario({ ...base, version: 'abc1234', timings: 'tight' });
    expect(tight.version).toBe('abc1234+timings=tight');
    const planted = railwayScenario({
      ...base,
      version: 'abc1234',
      timings: 'tight',
      planted: 'points-unlocked',
    });
    expect(planted.version).toBe('abc1234+timings=tight+planted=points-unlocked');
    expect(timingsOf(planted.version)).toBe('tight');
    expect(plantedOf(planted.version)).toBe('points-unlocked');
    expect(railwayScenario({ ...base, version: 'abc1234', timings: 'site' }).version).toBe(
      'abc1234',
    );
  });

  it('refuses timings there aren’t, as it is made', () => {
    expect(() => railwayScenario({ ...base, timings: 'slack' as Timings })).toThrow(
      /No timings are called slack: there are site, tight/,
    );
  });

  describe('run with no faults', () => {
    let run: Run;
    let config: RailwayConfig | undefined;

    beforeAll(async () => {
      const opts = railwayScenarioOptions({ ...base, timings: 'tight' });
      const build = opts.world;
      const s = scenario({
        ...opts,
        ...(build === undefined
          ? {}
          : {
              world: (ctx) => {
                const world = build(ctx);
                config = world.config;
                return world;
              },
            }),
      });
      run = await s.run({ seed: 1 });
    }, 120_000);

    it('sets every member up on them', () => {
      expect(config?.interlocking).toEqual(TIGHT_TIMINGS.interlocking);
      expect(config?.field).toEqual(TIGHT_TIMINGS.field);
    });

    it('runs otherwise than on the site’s timings', async () => {
      const site = await railwayScenario(base).run({ seed: 1 });
      expect(JSON.stringify(run.history)).not.toBe(JSON.stringify(site.history));
    }, 120_000);

    it('passes every invariant', () => {
      expect(run.violations).toEqual([]);
    });
  });
});
