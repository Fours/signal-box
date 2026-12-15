// Milestone 4, T5 and T6: the pure parts of `npm run hunt`: its options, the mode and version a
// replay line names, and which violations fail a seed, given what's ignored and what an earlier
// hunt already found.
import { describe, expect, it } from 'vitest';
import {
  failingOf,
  firstOfEach,
  HuntUsageError,
  knownFrom,
  modeOfLine,
  parseHunt,
  scenarioOfLine,
} from '../../scripts/hunt-args.ts';

const lineOf = (value: unknown): string =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

describe('parseHunt', () => {
  it('runs seeds 1 to 1000 of the all mix in contract mode on every core but one by default', () => {
    expect(parseHunt([], 18)).toEqual({
      from: 1,
      to: 1000,
      workers: 17,
      mode: 'contract',
      mix: 'all',
      ignore: [],
      determinismEvery: 0,
      maxShrinkRuns: 500,
      maxShrinks: Number.MAX_SAFE_INTEGER,
      json: undefined,
      known: undefined,
      replay: undefined,
      planted: undefined,
      worker: false,
    });
    expect(parseHunt([], 1).workers).toBe(1);
  });

  it('reads every option', () => {
    const argv = [
      '--seeds',
      '5..9',
      '--workers',
      '3',
      '--mode',
      'chaos',
      '--mix',
      'railway',
      '--ignore',
      'recovers,,stall',
      '--determinism-every',
      '10',
      '--max-shrink-runs',
      '0',
      '--max-shrinks',
      '2',
      '--json',
      'out.json',
      '--known',
      'known.json',
      '--planted',
      'points-unlocked',
      '--worker',
    ];
    expect(parseHunt(argv, 8)).toEqual({
      from: 5,
      to: 9,
      workers: 3,
      mode: 'chaos',
      mix: 'railway',
      ignore: ['recovers', 'stall'],
      determinismEvery: 10,
      maxShrinkRuns: 0,
      maxShrinks: 2,
      json: 'out.json',
      known: 'known.json',
      replay: undefined,
      planted: 'points-unlocked',
      worker: true,
    });
    expect(parseHunt(['--replay', 'eyJ9'], 8).replay).toBe('eyJ9');
    expect(
      parseHunt(['--replay', 'eyJ9', '--record', 'runs/no-conflict-check.json'], 8),
    ).toMatchObject({
      replay: 'eyJ9',
      record: 'runs/no-conflict-check.json',
    });
    expect(parseHunt([], 8).record).toBeUndefined();
  });

  it.each([
    [['--seed', '1..2'], 'unknown option --seed'],
    [['--seeds'], '--seeds needs a value'],
    [['--mix', '--mode'], '--mix needs a value'],
    [['--seeds', '1-2'], '--seeds must be a..b, got 1-2'],
    [['--seeds', '9..2'], '--seeds must run upwards, got 9..2'],
    [['--mode', 'loud'], '--mode must be contract or chaos, got loud'],
    [['--mix', 'clocks'], '--mix must be one of all, nodes, network, railway, heavy, got clocks'],
    [['--workers', '0'], '--workers must be a whole number from 1'],
    [['--determinism-every', '1.5'], '--determinism-every must be a whole number from 0'],
    [['--planted'], '--planted needs a value'],
    [['--record', 'a.json'], '--record needs --replay'],
    [
      ['--replay', 'eyJ9', '--record', 'runs/No Conflict.json'],
      '--record writes <name>.json, the name in lower case, digits and dashes, got runs/No Conflict.json',
    ],
  ])('refuses %j', (argv, message) => {
    expect(() => parseHunt(argv, 4)).toThrow(new HuntUsageError(message));
  });
});

describe('modeOfLine', () => {
  it('reads the network mode a replay line was recorded in', () => {
    expect(modeOfLine(lineOf({ seed: 1, mode: 'chaos', plan: [] }))).toBe('chaos');
    expect(modeOfLine(lineOf({ seed: 1, mode: 'contract', plan: [], s: '??>>' }))).toBe('contract');
  });

  it('refuses what is not a line', () => {
    expect(() => modeOfLine('not a line!')).toThrow(HuntUsageError);
    expect(() => modeOfLine(lineOf({ seed: 1 }))).toThrow(/names no network mode/);
    expect(() => modeOfLine(lineOf(null))).toThrow(/names no network mode/);
  });
});

describe('scenarioOfLine', () => {
  it('reads the version a line was recorded at, which names a planted bug', () => {
    const version = 'abc1234+planted=points-unlocked';
    expect(
      scenarioOfLine(lineOf({ seed: 1, mode: 'chaos', plan: [], scenarioVersion: version })),
    ).toEqual({ mode: 'chaos', scenarioVersion: version });
    expect(scenarioOfLine(lineOf({ seed: 1, mode: 'contract', plan: [] }))).toEqual({
      mode: 'contract',
      scenarioVersion: undefined,
    });
    expect(
      scenarioOfLine(lineOf({ seed: 1, mode: 'contract', plan: [], scenarioVersion: 7 }))
        .scenarioVersion,
    ).toBeUndefined();
  });
});

describe('what fails a seed', () => {
  const v = (invariant: string, time = 1) => ({ invariant, message: `${invariant} broke`, time });

  it('keeps the first violation of each invariant', () => {
    expect(firstOfEach([v('a', 1), v('b', 2), v('a', 3)])).toEqual([v('a', 1), v('b', 2)]);
  });

  it('is what is neither ignored nor known for that seed', () => {
    const known = knownFrom({ failingSeeds: [{ seed: 4, violations: [v('a')] }] });
    expect(failingOf(4, [v('a'), v('b'), v('c')], ['c'], known)).toEqual([v('b')]);
    expect(failingOf(5, [v('a')], [], known)).toEqual([v('a')]);
  });

  it('knows only a summary the hunt wrote', () => {
    expect(() => knownFrom({})).toThrow(HuntUsageError);
    expect(() => knownFrom(null)).toThrow(HuntUsageError);
  });
});
