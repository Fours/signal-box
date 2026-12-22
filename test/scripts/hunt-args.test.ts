// Milestone 4, T5 and T6: the pure parts of `npm run hunt`: its options, the mode and version a
// replay line names, and which violations fail a seed, given what's ignored and what an earlier
// hunt already found. Milestone 5, T7: what a planted bug's run marked expected that its run
// without the bug didn't.
import { describe, expect, it } from 'vitest';
import {
  excusedBy,
  failingOf,
  firstOfEach,
  HuntUsageError,
  knownFrom,
  modeOfLine,
  parseHunt,
  parseSeeds,
  limitReplayed,
  scenarioOfLine,
  seedCount,
  takeSeeds,
  type SeedCursor,
} from '../../scripts/hunt-args.ts';

/** A Mac like the one the hunt runs on: 18 cores and 24 GB. */
const MAC = { cores: 18, memoryMb: 24_576 };

const lineOf = (value: unknown): string =>
  btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

describe('parseHunt', () => {
  it('runs seeds 1 to 1000 of the all mix in contract mode on every core but one by default', () => {
    expect(parseHunt([], MAC)).toEqual({
      seeds: [{ from: 1, to: 1000 }],
      // Half of 24 GB is 12 GB, which takes 12 workers at 768 MB of heap and 256 MB besides.
      workers: 12,
      memoryMb: 12_288,
      workerHeapMb: 768,
      mode: 'contract',
      mix: 'all',
      timings: 'site',
      railway: 'network',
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
    expect(parseHunt([], { cores: 1, memoryMb: 24_576 }).workers).toBe(1);
  });

  it('reads every option', () => {
    const argv = [
      '--seeds',
      '5..9',
      '--workers',
      '3',
      '--memory',
      '6',
      '--worker-heap',
      '512',
      '--mode',
      'chaos',
      '--mix',
      'railway',
      '--timings',
      'tight',
      '--railway',
      'little-railway',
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
    expect(parseHunt(argv, MAC)).toEqual({
      seeds: [{ from: 5, to: 9 }],
      workers: 3,
      memoryMb: 6_144,
      workerHeapMb: 512,
      mode: 'chaos',
      mix: 'railway',
      timings: 'tight',
      railway: 'little-railway',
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
    expect(parseHunt(['--replay', 'eyJ9'], MAC).replay).toBe('eyJ9');
    expect(
      parseHunt(['--replay', 'eyJ9', '--record', 'runs/no-conflict-check.json'], MAC),
    ).toMatchObject({
      replay: 'eyJ9',
      record: 'runs/no-conflict-check.json',
    });
    expect(parseHunt([], MAC).record).toBeUndefined();
  });

  it.each([
    [['--seed', '1..2'], 'unknown option --seed'],
    [['--seeds'], '--seeds needs a value'],
    [['--mix', '--mode'], '--mix needs a value'],
    [['--seeds', '1-2'], '--seeds must be a..b, a seed, or several by commas, got 1-2'],
    [['--seeds', '1..5,,7'], '--seeds must be a..b, a seed, or several by commas, got 1..5,,7'],
    [['--seeds', '1,9..2'], '--seeds must run upwards, got 9..2'],
    [['--memory', '0'], '--memory must be a number of GB above 0'],
    [['--memory', 'lots'], '--memory must be a number of GB above 0'],
    [['--worker-heap', '64'], '--worker-heap must be a whole number from 128'],
    [
      ['--memory', '0.5'],
      '--memory of 0.5 GB has no room for one worker, at --worker-heap 768 MB and 256 MB besides',
    ],
    [
      ['--workers', '13'],
      '--workers 13 would take 13.0 GB, past --memory of 12.0 GB: at --worker-heap 768 MB, 12 fit',
    ],
    [['--mode', 'loud'], '--mode must be contract or chaos, got loud'],
    [['--railway', 'terminus'], '--railway must be network or little-railway, got terminus'],
    [['--timings', 'slack'], '--timings must be site or tight, got slack'],
    [
      ['--mix', 'clocks'],
      '--mix must be one of all, nodes, network, railway, heavy, lies, got clocks',
    ],
    [['--workers', '0'], '--workers must be a whole number from 1'],
    [['--determinism-every', '1.5'], '--determinism-every must be a whole number from 0'],
    [['--planted'], '--planted needs a value'],
    [['--record', 'a.json'], '--record needs --replay'],
    [
      ['--replay', 'eyJ9', '--record', 'runs/No Conflict.json'],
      '--record writes <name>.json, the name in lower case, digits and dashes, got runs/No Conflict.json',
    ],
  ])('refuses %j', (argv, message) => {
    expect(() => parseHunt(argv, MAC)).toThrow(new HuntUsageError(message));
  });
});

describe('the hunt’s workers', () => {
  it('are every core but one, as many as fit in --memory, and at least one', () => {
    expect(parseHunt([], { cores: 4, memoryMb: 16_384 }).workers).toBe(3);
    expect(parseHunt(['--memory', '4'], MAC).workers).toBe(4);
    expect(parseHunt(['--memory', '4', '--worker-heap', '256'], MAC).workers).toBe(8);
    expect(parseHunt(['--memory', '1'], MAC).workers).toBe(1);
    expect(parseHunt(['--memory', '4', '--workers', '2'], MAC).workers).toBe(2);
  });
});

describe('the seeds', () => {
  it('are a range, a seed, or several by commas, sorted and joined', () => {
    expect(parseSeeds('1..1000')).toEqual([{ from: 1, to: 1000 }]);
    expect(parseSeeds('114')).toEqual([{ from: 114, to: 114 }]);
    expect(parseSeeds('300..310,122,114,115,305..320,1..3')).toEqual([
      { from: 1, to: 3 },
      { from: 114, to: 115 },
      { from: 122, to: 122 },
      { from: 300, to: 320 },
    ]);
    expect(seedCount(parseSeeds('1..3,10,20..29'))).toBe(14);
  });

  it('are handed out in batches, each within one range, until there are none', () => {
    const seeds = parseSeeds('1..5,9,20..21');
    const batches: [number, number][] = [];
    let cursor: SeedCursor = { range: 0, next: 1 };
    for (;;) {
      const taken = takeSeeds(seeds, cursor, 3);
      if (taken === undefined) break;
      batches.push([taken.from, taken.count]);
      cursor = taken.cursor;
    }
    expect(batches).toEqual([
      [1, 3],
      [4, 2],
      [9, 1],
      [20, 2],
    ]);
    expect(takeSeeds([], { range: 0, next: 0 }, 3)).toBeUndefined();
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
    ).toEqual({ mode: 'chaos', scenarioVersion: version, violation: undefined });
    expect(scenarioOfLine(lineOf({ seed: 1, mode: 'contract', plan: [] }))).toEqual({
      mode: 'contract',
      scenarioVersion: undefined,
      violation: undefined,
    });
    expect(
      scenarioOfLine(lineOf({ seed: 1, mode: 'contract', plan: [], scenarioVersion: 7 }))
        .scenarioVersion,
    ).toBeUndefined();
  });

  it('reads the violation a line was recorded for, if it names one whole', () => {
    const violation = { invariant: 'noCollision', message: 'u1 struck it' };
    expect(
      scenarioOfLine(lineOf({ seed: 1, mode: 'contract', plan: [], violation })).violation,
    ).toEqual(violation);
    expect(
      scenarioOfLine(
        lineOf({ seed: 1, mode: 'contract', plan: [], violation: { invariant: 'noCollision' } }),
      ).violation,
    ).toBeUndefined();
  });
});

describe('limitReplayed', () => {
  const own = { invariant: 'noCollision', message: 'u1 struck it' };
  const marked = { ...own, expected: 'it fell too close', limit: 'insideBraking' };

  it("finds the line's own violation among those marked expected as a limit", () => {
    expect(limitReplayed(own, [marked])).toEqual({
      limit: 'insideBraking',
      why: 'it fell too close',
    });
  });

  it('is undefined for no violation named, another one marked, or one marked by no limit', () => {
    expect(limitReplayed(undefined, [marked])).toBeUndefined();
    expect(limitReplayed({ ...own, message: 'u2 struck it' }, [marked])).toBeUndefined();
    expect(limitReplayed(own, [{ ...own, expected: 'waiting for a signaller' }])).toBeUndefined();
  });
});

describe('what fails a seed', () => {
  const v = (invariant: string, time = 1) => ({ invariant, message: `${invariant} broke`, time });

  it('keeps the first violation of each invariant, with what it is about if it says', () => {
    expect(firstOfEach([v('a', 1), v('b', 2), v('a', 3)])).toEqual([v('a', 1), v('b', 2)]);
    const about = { trains: ['u1'], sections: ['L_T5'] };
    expect(firstOfEach([{ ...v('a'), about }])).toEqual([{ ...v('a'), about }]);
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

describe('the narrowness check', () => {
  const mark = (invariant: string, limit?: string, message = `${invariant} expected`) => ({
    invariant,
    message,
    time: 1,
    why: 'a stated limit',
    ...(limit === undefined ? {} : { limit }),
  });
  const caughtBy = ['liesNoticed', 'noCollision'];
  // The limits that read what an area believed or did, as beyond.ts lists them.
  const AREA = ['unseenUnheard', 'resetOverTrain'];

  it('is every mark with the bug beyond those without it, by invariant and limit', () => {
    expect(excusedBy([], [], caughtBy, AREA)).toEqual([]);
    expect(excusedBy([mark('noCollision', 'unseenUnheard')], [], caughtBy, AREA)).toEqual([
      mark('noCollision', 'unseenUnheard'),
    ]);
    // The same mark, moved in time by the bug, with another message, excuses nothing.
    expect(
      excusedBy(
        [mark('noCollision', 'unseenUnheard', 'u1 met b2 at 300 s')],
        [mark('noCollision', 'unseenUnheard', 'u1 met b2 at 290 s')],
        caughtBy,
        AREA,
      ),
    ).toEqual([]);
    // Another limit, or another invariant that catches the bug, does.
    expect(
      excusedBy(
        [mark('noCollision', 'resetOverTrain')],
        [mark('noCollision', 'unseenUnheard')],
        caughtBy,
        AREA,
      ),
    ).toEqual([mark('noCollision', 'resetOverTrain')]);
    expect(
      excusedBy(
        [mark('liesNoticed', 'unseenUnheard')],
        [mark('noCollision', 'unseenUnheard')],
        caughtBy,
        AREA,
      ),
    ).toEqual([mark('liesNoticed', 'unseenUnheard')]);
  });

  it('counts marks, so one more than without the bug is excused', () => {
    const one = mark('liesNoticed', 'unseenUnheard');
    expect(excusedBy([one, one], [one], caughtBy, AREA)).toEqual([one]);
    expect(excusedBy([one], [one, one], caughtBy, AREA)).toEqual([]);
  });

  it('counts only what a bug could bring about, on an invariant that catches it', () => {
    // A train the bug had struck stands for good, and liveness marks it: that follows from the
    // collision the run broke, and excuses nothing.
    expect(excusedBy([mark('timetableRecovers')], [], caughtBy, AREA)).toEqual([]);
    // Unless the bug is one liveness catches, as a dispatcher's is.
    expect(excusedBy([mark('timetableRecovers')], [], ['timetableRecovers'], AREA)).toEqual([
      mark('timetableRecovers'),
    ]);
    // Nor a train braking late in the bug's run and not the other's, as timings part ways.
    expect(excusedBy([mark('noOverrun', 'lateBraking')], [], caughtBy, AREA)).toEqual([]);
    // Nor a limit judged on the plant's record alone, wherever the bug put the train.
    for (const limit of [
      'insideBraking',
      'stopUnheard',
      'alreadyOccupied',
      'bothDetectors',
      'stuckMidThrow',
    ]) {
      expect(excusedBy([mark('noCollision', limit)], [], caughtBy, AREA)).toEqual([]);
    }
  });
});
