// Milestone 4, T5: the hunt's fault mixes. Each draws what the spec's table says, in either
// network mode, with the railway's own faults beside Rehearsal's, and the scenario takes a mix and
// a mode, or faults of its own, never both.
import type { Fault, FaultPlan } from '@kylewillett/troupe/rehearsal';
import { describe, expect, it } from 'vitest';
import {
  faultsOf,
  isMix,
  MIXES,
  railwayScenario,
  railwayScenarioOptions,
  RAILWAY_FAULT_KINDS,
} from '../../src/rehearsal/index.js';
import { timetable } from '../dispatcher/helpers.js';

const rush = timetable('network-rush');
const { layout } = rush;
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

/** A fault's kind: the world fault's name, a disk fault's, or the built-in kind its key names. */
function kindOf(fault: Fault): string {
  if ('world' in fault) return fault.world;
  if ('disk' in fault) return fault.disk;
  const kinds = ['kill', 'pause', 'leave', 'join', 'partition', 'reset', 'delay', 'reorder'];
  const more = ['lose', 'duplicate', 'cut', 'jump', 'drift'];
  return [...kinds, ...more].find((k) => k in fault) ?? '?';
}

function kinds(mix: (typeof MIXES)[number], mode: 'contract' | 'chaos' = 'contract'): Set<string> {
  const scenario = railwayScenario({ layout, timetable: rush, mix, mode, invariants: [] });
  const plans: FaultPlan[] = SEEDS.map((seed) => scenario.plan(seed));
  return new Set(plans.flat().map(kindOf));
}

const railway = new Set<string>(RAILWAY_FAULT_KINDS);
const builtIn = (found: Set<string>): string[] => [...found].filter((k) => !railway.has(k)).sort();

describe('the mixes', () => {
  it('are the five the hunt runs, by name', () => {
    expect(MIXES).toEqual(['all', 'nodes', 'network', 'railway', 'heavy']);
    expect(isMix('railway')).toBe(true);
    expect(isMix('clocks')).toBe(false);
  });

  it("draw the railway's own faults in every mix", () => {
    for (const mix of MIXES)
      expect([...kinds(mix)].filter((k) => railway.has(k)).sort(), mix).toEqual(
        [...railway].sort(),
      );
  });

  it("draw the railway's own alone in railway, at twice the rate", () => {
    expect(builtIn(kinds('railway'))).toEqual([]);
    expect(faultsOf(layout, 'contract', 'railway')).toMatchObject({ only: [], perMinute: 12 });
  });

  it('draw node and disk faults in nodes, and the network alone in network', () => {
    expect(builtIn(kinds('nodes'))).toEqual([
      'cut',
      'error',
      'hang',
      'kill',
      'leave',
      'lostReplies',
      'pause',
      'slow',
    ]);
    expect(builtIn(kinds('network'))).toEqual(['delay', 'partition', 'reorder', 'reset']);
    expect(builtIn(kinds('network', 'chaos'))).toEqual([
      'delay',
      'duplicate',
      'lose',
      'partition',
      'reorder',
      'reset',
    ]);
  });

  it('draw every kind in all, and twice as many, three at once, in heavy', () => {
    const all = builtIn(kinds('all'));
    for (const k of ['kill', 'drift', 'partition', 'slow', 'cut']) expect(all).toContain(k);
    expect(builtIn(kinds('heavy'))).toEqual(expect.arrayContaining(all));
    expect(faultsOf(layout, 'chaos', 'heavy')).toMatchObject({
      network: 'chaos',
      perMinute: 12,
      concurrent: 3,
    });
    const count = (mix: 'all' | 'heavy') => {
      const s = railwayScenario({ layout, timetable: rush, mix, invariants: [] });
      return SEEDS.reduce((n, seed) => n + s.plan(seed).length, 0);
    };
    expect(count('heavy')).toBeGreaterThan(1.5 * count('all'));
  });

  it('refuse a mix or mode that is not one', () => {
    expect(() => faultsOf(layout, 'contract', 'clocks' as never)).toThrow(TypeError);
    expect(() => faultsOf(layout, 'loud' as never, 'all')).toThrow(TypeError);
  });
});

describe("the scenario's faults", () => {
  it('takes a mix and a mode, or faults of its own, never both', () => {
    const base = { layout, timetable: rush };
    const { own, ...faults } =
      railwayScenarioOptions({ ...base, mix: 'nodes', mode: 'chaos' }).faults ?? {};
    const { own: expected, ...rest } = faultsOf(layout, 'chaos', 'nodes');
    expect(faults).toEqual(rest);
    expect(Object.keys(own ?? {})).toEqual(Object.keys(expected ?? {}));
    expect(() => railwayScenario({ ...base, mix: 'all', faults: {} })).toThrow(TypeError);
    expect(() => railwayScenario({ ...base, mode: 'chaos', faults: {} })).toThrow(TypeError);
  });

  it('draws nothing with no mix, in either mode, so a replay runs its own plan', () => {
    const base = { layout, timetable: rush, invariants: [] };
    expect(railwayScenario(base).plan(1)).toEqual([]);
    const chaos = railwayScenario({ ...base, mode: 'chaos' });
    expect(chaos.mode).toBe('chaos');
    expect(chaos.plan(1)).toEqual([]);
  });
});
